//! Import: logins from another password manager's CSV export and one-time codes from an
//! authenticator app.
//!
//! The parsed rows stay inside an [`ImportSession`] in Rust memory; the app only gets counts
//! and names. Nothing is written until `apply`, which encrypts new entries with public keys
//! only (no passphrase). Reading the duplicates needs the passphrase, once. The session is
//! wiped after `apply` or `wipe`.

use std::sync::{Arc, Mutex, MutexGuard};

use zarkey_core::{
    Error, Store,
    git::Repo,
    import::{
        AuthCode, AuthImport, Batch, CodeKind, CodeMatch, ImportItem, ProtectedFlow, ProtonImport,
        csv, match_codes as core_match_codes, otp_sources, protected, proton,
    },
    keys,
};
use zeroize::Zeroizing;

use crate::{
    COMMIT_AUTHOR_EMAIL, COMMIT_AUTHOR_NAME, FfiResult, blocking, extras::with_own_fingerprint,
    public_keyring_for_store,
};

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// What the preview screen shows.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ImportPreview {
    /// For example `Bitwarden` or `Google Authenticator`.
    pub source: String,
    pub total: u32,
    pub new_entries: u32,
    /// Entries whose name exists in the store already.
    pub duplicates: u32,
    pub with_one_time_code: u32,
    pub with_extra_fields: u32,
    /// Rows left out: not logins, or empty.
    pub skipped: u32,
}

/// An entry that differs from the stored one.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ImportConflict {
    pub name: String,
    /// The fields that differ; the password is `password`, the one-time code is `otp`.
    pub keys: Vec<String>,
}

/// A field both the stored entry and the import have, with different values.
#[derive(Debug, Clone, uniffi::Record)]
pub struct FieldDifference {
    /// `password`, `otp` (the one-time code), or the field name.
    pub key: String,
    pub current: String,
    pub imported: String,
}

/// A field only the import has.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ImportedField {
    pub key: String,
    pub value: String,
}

/// What the compare screen of one conflict shows.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ImportConflictDetail {
    pub differing: Vec<FieldDifference>,
    pub added: Vec<ImportedField>,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct ImportFailure {
    pub name: String,
    pub message: String,
}

/// How the duplicates came out after reading them.
#[derive(Debug, Clone, uniffi::Record)]
pub struct DuplicateReport {
    /// Same as the stored entry: skipped.
    pub identical: Vec<String>,
    /// The stored entry plus fields only the import had: added automatically.
    pub merged: Vec<String>,
    /// Keep current (the default) or use imported, per entry; see `set_conflict`.
    pub conflicts: Vec<ImportConflict>,
    /// Could not be read; left alone.
    pub failed: Vec<ImportFailure>,
}

/// What `apply` did.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ImportOutcome {
    pub added: u32,
    pub merged: u32,
    pub replaced: u32,
    pub unchanged: u32,
    /// Duplicates that were not read first, so nothing was written for them.
    pub unresolved: u32,
    pub failed: Vec<ImportFailure>,
    /// Entries written: added + merged + replaced.
    pub written: u32,
    /// The local commit, or `None` when nothing was written. It is not pushed yet.
    pub commit_id: Option<String>,
    /// The commit message, for example `Import 212 entries from Bitwarden`.
    pub commit_message: String,
}

/// A parsed import. Hold it while the screens run; call `apply` last.
#[derive(uniffi::Object)]
pub struct ImportSession {
    batch: Mutex<Batch>,
}

impl ImportSession {
    fn new(batch: Batch) -> Arc<ImportSession> {
        Arc::new(ImportSession {
            batch: Mutex::new(batch),
        })
    }

    fn lock(&self) -> MutexGuard<'_, Batch> {
        self.batch.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[uniffi::export]
impl ImportSession {
    pub fn preview(&self) -> ImportPreview {
        let batch = self.lock();
        let counts = batch.counts();
        ImportPreview {
            source: batch.source().to_owned(),
            total: count(counts.total),
            new_entries: count(counts.new),
            duplicates: count(counts.duplicates),
            with_one_time_code: count(counts.with_otp),
            with_extra_fields: count(counts.with_extra_fields),
            skipped: count(counts.skipped),
        }
    }

    /// Names that exist in the store already.
    pub fn duplicate_names(&self) -> Vec<String> {
        self.lock().duplicate_names()
    }

    /// For one conflict: use the imported values (`true`) or keep the current ones (`false`,
    /// the default). Returns false when the name is not a conflict.
    pub fn set_conflict(&self, name: String, use_imported: bool) -> bool {
        self.lock().choose(&name, use_imported)
    }

    /// For one conflict: the fields that differ with both values, and the fields the import
    /// adds either way. Values include secrets; show them masked. `None` when the name is not
    /// a conflict (or the session was wiped).
    pub fn conflict_detail(&self, name: String) -> Option<ImportConflictDetail> {
        let detail = self.lock().conflict_detail(&name)?;
        Some(ImportConflictDetail {
            differing: detail
                .differing
                .into_iter()
                .map(|(key, current, imported)| FieldDifference {
                    key,
                    current,
                    imported,
                })
                .collect(),
            added: detail
                .added
                .into_iter()
                .map(|(key, value)| ImportedField { key, value })
                .collect(),
        })
    }

    /// The same choice for every conflict.
    pub fn set_all_conflicts(&self, use_imported: bool) {
        self.lock().choose_all(use_imported);
    }

    /// Drop every parsed row from memory (the secrets are zeroized).
    pub fn wipe(&self) {
        self.lock().wipe();
    }
}

#[uniffi::export(async_runtime = "tokio")]
impl ImportSession {
    /// Decrypt the duplicates (the one unlock of the import) and work out, for each, whether
    /// it is the same, can be merged, or conflicts. A wrong passphrase fails the call with
    /// the kind `wrong-passphrase`; an entry that is not for any of the keys is listed as
    /// failed and left alone.
    pub async fn resolve_duplicates(
        self: Arc<Self>,
        dest_dir: String,
        armored_secret_keys: Vec<String>,
        passphrase: String,
    ) -> FfiResult<DuplicateReport> {
        let armored_secret_keys: Vec<Zeroizing<String>> = armored_secret_keys
            .into_iter()
            .map(Zeroizing::new)
            .collect();
        let passphrase = Zeroizing::new(passphrase);
        blocking(move || {
            let mut keys = Vec::with_capacity(armored_secret_keys.len());
            for armored in &armored_secret_keys {
                keys.push(zarkey_core::crypto::read_secret_key(armored.as_bytes())?);
            }
            let store = Store::open(&dest_dir)?;
            // Fail the whole call on a wrong passphrase instead of listing every entry.
            let mut checked = Err(Error::NoSecretKey);
            for key in &keys {
                checked = keys::check_passphrase(key, &passphrase);
                if checked.is_ok() {
                    break;
                }
            }
            checked?;
            let summary = self
                .lock()
                .resolve(&mut |name| store.read_any(name, &keys, &passphrase));
            Ok(DuplicateReport {
                identical: summary.identical,
                merged: summary.merged,
                conflicts: summary
                    .conflicts
                    .into_iter()
                    .map(|c| ImportConflict {
                        name: c.name,
                        keys: c.keys,
                    })
                    .collect(),
                failed: summary
                    .failed
                    .into_iter()
                    .map(|(name, message)| ImportFailure { name, message })
                    .collect(),
            })
        })
        .await
    }

    /// Write the import and make one local commit, `Import N entries from <source>`, when the
    /// store is a git repository (a local-only store has none: `commit_id` is then `None`).
    /// New entries are encrypted to the trusted recipients with public keys only. Push it with
    /// `commit_and_push_with_auth` (which pushes earlier local commits even when there is
    /// nothing new to commit). The parsed rows are wiped afterwards, so call this once.
    pub async fn apply(
        self: Arc<Self>,
        dest_dir: String,
        own_public_key: String,
        trusted_fingerprints: Vec<String>,
    ) -> FfiResult<ImportOutcome> {
        blocking(move || {
            let store = Store::open(&dest_dir)?;
            let ring = public_keyring_for_store(&store, &own_public_key)?;
            let trusted = with_own_fingerprint(trusted_fingerprints, &own_public_key)?;
            let mut batch = self.lock();
            let report = batch.apply(&store, &ring, Some(&trusted));
            let written = report.written();
            let message = batch.commit_message(written);
            // A local-only store has no repository and nothing to commit to.
            let is_repo = std::path::Path::new(&dest_dir).join(".git").exists();
            let commit_id = if written > 0 && is_repo {
                Repo::open(&dest_dir)?.commit_all(
                    &message,
                    COMMIT_AUTHOR_NAME,
                    COMMIT_AUTHOR_EMAIL,
                )?
            } else {
                None
            };
            Ok(ImportOutcome {
                added: count(report.added),
                merged: count(report.merged),
                replaced: count(report.replaced),
                unchanged: count(report.unchanged),
                unresolved: count(report.unresolved),
                failed: report
                    .failed
                    .into_iter()
                    .map(|(name, message)| ImportFailure { name, message })
                    .collect(),
                written: count(written),
                commit_id,
                commit_message: message,
            })
        })
        .await
    }
}

/// Parse a CSV export (the bytes of the file) against the store's existing entries. Fails
/// with the kind `unrecognised-format` when the header matches no known manager. A file that
/// is not CSV at all fails the same way; check `import_detect_protected` first for a
/// password-protected export.
#[uniffi::export]
pub fn import_parse_csv(dest_dir: String, data: Vec<u8>) -> FfiResult<Arc<ImportSession>> {
    let data = Zeroizing::new(data);
    let parsed = csv::parse(&data)?;
    let existing = Store::open(&dest_dir)?.list()?;
    Ok(ImportSession::new(Batch::new(
        parsed.source.name(),
        parsed.items,
        parsed.skipped,
        &existing,
    )))
}

#[cfg(test)]
#[allow(clippy::items_after_test_module)]
mod tests {
    use super::*;
    use zarkey_core::{git::Author, keys, store::Recipient};

    const PASS: &str = "pw";

    #[test]
    fn csv_import_end_to_end_with_one_commit() {
        let key = keys::generate_key("Own <own@zarkey.test>", PASS).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("store");
        let author = Author {
            name: COMMIT_AUTHOR_NAME.to_owned(),
            email: COMMIT_AUTHOR_EMAIL.to_owned(),
        };
        let store = Store::create(
            &root,
            &[Recipient {
                fingerprint: key.fingerprint.clone(),
                public_key: key.public_key.clone(),
            }],
            Some(&author),
        )
        .unwrap();
        let dest = root.display().to_string();
        let csv = "name,url,username,password,note\n\
                   Example,https://example.com,me,fake-1,\n\
                   Other,https://other.example.com,me,fake-2,hello\n";

        let session = import_parse_csv(dest.clone(), csv.as_bytes().to_vec()).unwrap();
        let preview = session.preview();
        assert_eq!(
            (
                preview.source.as_str(),
                preview.total,
                preview.new_entries,
                preview.duplicates
            ),
            ("Chrome", 2, 2, 0)
        );

        let runtime = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let outcome = runtime
            .block_on(session.clone().apply(
                dest.clone(),
                key.public_key.clone(),
                vec![key.fingerprint.clone()],
            ))
            .unwrap();
        assert_eq!((outcome.added, outcome.written), (2, 2));
        assert_eq!(outcome.commit_message, "Import 2 entries from Chrome");
        assert!(outcome.commit_id.is_some());
        assert_eq!(
            store.list().unwrap(),
            ["example.com/me", "other.example.com/me"]
        );
        // The rows are gone.
        assert_eq!(session.preview().total, 0);

        // The same file again: both are duplicates, identical, nothing to commit.
        let again = import_parse_csv(dest.clone(), csv.as_bytes().to_vec()).unwrap();
        assert_eq!(again.preview().duplicates, 2);
        let report = runtime
            .block_on(again.clone().resolve_duplicates(
                dest.clone(),
                vec![key.secret_key.to_string()],
                PASS.to_owned(),
            ))
            .unwrap();
        assert_eq!(report.identical.len(), 2);
        let outcome = runtime
            .block_on(again.apply(dest.clone(), key.public_key.clone(), vec![]))
            .unwrap();
        assert_eq!((outcome.written, outcome.unchanged), (0, 2));
        assert!(outcome.commit_id.is_none());

        // A wrong passphrase fails the whole call.
        let third = import_parse_csv(dest, csv.as_bytes().to_vec()).unwrap();
        let err = runtime
            .block_on(third.resolve_duplicates(
                root.display().to_string(),
                vec![key.secret_key.to_string()],
                "wrong".to_owned(),
            ))
            .unwrap_err();
        assert!(err.to_string().starts_with("wrong-passphrase"), "{err}");
    }

    #[test]
    fn import_into_a_store_without_git_writes_and_skips_the_commit() {
        let key = keys::generate_key("Own <own@zarkey.test>", PASS).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("store");
        let store = Store::create(
            &root,
            &[Recipient {
                fingerprint: key.fingerprint.clone(),
                public_key: key.public_key.clone(),
            }],
            None,
        )
        .unwrap();
        assert!(!root.join(".git").exists());
        let dest = root.display().to_string();
        let csv = "name,url,username,password,note\n\
                   Example,https://example.com,me,fake-1,\n";
        let session = import_parse_csv(dest.clone(), csv.as_bytes().to_vec()).unwrap();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let outcome = runtime
            .block_on(session.apply(dest, key.public_key.clone(), vec![key.fingerprint.clone()]))
            .unwrap();
        assert_eq!((outcome.added, outcome.written), (1, 1));
        assert!(outcome.commit_id.is_none());
        assert_eq!(store.list().unwrap(), ["example.com/me"]);
    }

    fn core_fixture(name: &str) -> Vec<u8> {
        let path = format!(
            "{}/../core/tests/fixtures/import/{name}",
            env!("CARGO_MANIFEST_DIR")
        );
        std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
    }

    #[test]
    fn protected_files_are_detected_and_opened_with_a_password() {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("store");
        let key = keys::generate_key("Own <own@zarkey.test>", PASS).unwrap();
        Store::create(
            &root,
            &[Recipient {
                fingerprint: key.fingerprint.clone(),
                public_key: key.public_key.clone(),
            }],
            None,
        )
        .unwrap();
        let dest = root.display().to_string();

        let info = import_detect_protected(core_fixture("protonpass_export.zip")).unwrap();
        assert_eq!(
            (info.source.as_str(), info.flow.as_str()),
            ("Proton Pass", "passwords")
        );
        let session = runtime
            .block_on(import_open_protected_passwords(
                dest.clone(),
                core_fixture("protonpass_export.zip"),
                "test-password-1".to_owned(),
            ))
            .unwrap();
        let preview = session.preview();
        assert_eq!(
            (preview.source.as_str(), preview.total, preview.skipped),
            ("Proton Pass", 3, 3)
        );
        let err = runtime
            .block_on(import_open_protected_passwords(
                dest.clone(),
                core_fixture("protonpass_export.zip"),
                "nope".to_owned(),
            ))
            .err()
            .unwrap();
        assert!(err.to_string().starts_with("wrong-file-password"), "{err}");
        // Unprotected exports go through the other function.
        let plain = import_parse_proton(dest, core_fixture("protonpass_plain.zip")).unwrap();
        assert_eq!(plain.preview().total, 3);

        for (name, source) in [
            ("aegis_protected.json", "Aegis"),
            ("2fas_protected.2fas", "2FAS"),
        ] {
            let info = import_detect_protected(core_fixture(name)).unwrap();
            assert_eq!(
                (info.source.as_str(), info.flow.as_str()),
                (source, "codes")
            );
            let scan = runtime
                .block_on(import_open_protected_codes(
                    core_fixture(name),
                    "test-password-1".to_owned(),
                ))
                .unwrap();
            assert_eq!((scan.source.as_str(), scan.codes.len()), (source, 3));
            let err = runtime
                .block_on(import_open_protected_codes(
                    core_fixture(name),
                    "nope".to_owned(),
                ))
                .err()
                .unwrap();
            assert!(err.to_string().starts_with("wrong-file-password"), "{err}");
        }
        assert!(import_detect_protected(core_fixture("aegis.json")).is_none());
    }

    #[test]
    fn a_scanned_code_is_decoded_and_junk_is_refused() {
        let scan = import_decode_authenticator(
            b"otpauth://totp/Example:me?secret=JBSWY3DPEHPK3PXP&issuer=Example".to_vec(),
        )
        .unwrap();
        assert_eq!(scan.source, "a QR code");
        assert_eq!(scan.codes[0].kind, "totp");
        let err = import_decode_authenticator(b"hello".to_vec()).unwrap_err();
        assert!(err.to_string().starts_with("unrecognised-format"), "{err}");
    }
}

/// A one-time code from an authenticator app.
#[derive(Debug, Clone, uniffi::Record)]
pub struct AuthCodeView {
    pub issuer: String,
    pub account: String,
    /// The `otpauth://` URI, with the secret.
    pub uri: String,
    /// `totp` or `hotp`.
    pub kind: String,
}

/// Which part of a Google Authenticator transfer a QR code is. A QR code with the same `id`
/// and `index` as an earlier scan is a repeat.
#[derive(Debug, Clone, uniffi::Record)]
pub struct TransferBatch {
    /// From 0.
    pub index: i32,
    pub size: i32,
    pub id: i32,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct AuthenticatorScan {
    /// `Google Authenticator`, `Aegis`, `2FAS` or `a QR code`.
    pub source: String,
    pub codes: Vec<AuthCodeView>,
    pub batch: Option<TransferBatch>,
    /// Entries left out: types this app cannot use, and unreadable secrets.
    pub skipped: u32,
}

/// Decode a scanned QR string (as UTF-8 bytes) or the bytes of an Aegis or 2FAS export file:
/// a Google Authenticator transfer, an `otpauth://` URI, or a plain JSON export. An encrypted
/// export with a password fails with the kind `encrypted-export` (ask for the password and
/// use `import_open_protected_codes`); anything else unknown with `unrecognised-format`.
#[uniffi::export]
pub fn import_decode_authenticator(data: Vec<u8>) -> FfiResult<AuthenticatorScan> {
    let data = Zeroizing::new(data);
    Ok(scan_of(otp_sources::parse(&data)?))
}

fn scan_of(parsed: AuthImport) -> AuthenticatorScan {
    AuthenticatorScan {
        source: parsed.source.name().to_owned(),
        codes: parsed
            .codes
            .iter()
            .map(|c| AuthCodeView {
                issuer: c.issuer.clone(),
                account: c.account.clone(),
                uri: c.uri.to_string(),
                kind: match c.kind {
                    CodeKind::Totp => "totp".to_owned(),
                    CodeKind::Hotp => "hotp".to_owned(),
                },
            })
            .collect(),
        batch: parsed.batch.map(|b| TransferBatch {
            index: b.index,
            size: b.size,
            id: b.id,
        }),
        skipped: count(parsed.skipped),
    }
}

/// What a password-protected export file is, found without the password.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ProtectedFile {
    /// `Proton Pass`, `Aegis` or `2FAS`.
    pub source: String,
    /// `passwords` (open it with `import_open_protected_passwords`, then continue like a CSV
    /// import) or `codes` (open it with `import_open_protected_codes`, then continue like an
    /// authenticator import).
    pub flow: String,
}

/// Tell whether the file is an export protected by a password, and which flow opens it, so
/// the app can show the File password screen. `None` for every other file (plain exports,
/// CSV files, junk): parse those with the usual functions.
#[uniffi::export]
pub fn import_detect_protected(data: Vec<u8>) -> Option<ProtectedFile> {
    let data = Zeroizing::new(data);
    let kind = protected::detect(&data)?;
    Some(ProtectedFile {
        source: kind.name().to_owned(),
        flow: match kind.flow() {
            ProtectedFlow::Passwords => "passwords".to_owned(),
            ProtectedFlow::Codes => "codes".to_owned(),
        },
    })
}

fn proton_session(dest_dir: &str, parsed: ProtonImport) -> FfiResult<Arc<ImportSession>> {
    let existing = Store::open(dest_dir)?.list()?;
    Ok(ImportSession::new(Batch::new(
        "Proton Pass",
        parsed.items,
        parsed.skipped,
        &existing,
    )))
}

/// Open a protected Proton Pass export (`flow` = `passwords`) with its password. The session
/// is the same as `import_parse_csv` gives, with the sites, custom fields and one-time codes
/// of each login. A wrong password fails with the kind `wrong-file-password` (the typed
/// password can stay in the field); a file that is not a protected Proton Pass export fails
/// with `unrecognised-format`. The password and the decrypted data are wiped after parsing.
/// Decryption runs off the caller's thread.
#[uniffi::export(async_runtime = "tokio")]
pub async fn import_open_protected_passwords(
    dest_dir: String,
    data: Vec<u8>,
    password: String,
) -> FfiResult<Arc<ImportSession>> {
    let data = Zeroizing::new(data);
    let password = Zeroizing::new(password);
    let parsed = blocking(move || protected::open_passwords(&data, &password)).await?;
    proton_session(&dest_dir, parsed)
}

/// Open a protected Aegis or 2FAS export (`flow` = `codes`) with its password. The result is
/// the same as `import_decode_authenticator` gives for the plain file. Errors as for
/// `import_open_protected_passwords`. Key derivation runs off the caller's thread.
#[uniffi::export(async_runtime = "tokio")]
pub async fn import_open_protected_codes(
    data: Vec<u8>,
    password: String,
) -> FfiResult<AuthenticatorScan> {
    let data = Zeroizing::new(data);
    let password = Zeroizing::new(password);
    Ok(scan_of(
        blocking(move || protected::open_codes(&data, &password)).await?,
    ))
}

/// Parse a Proton Pass export that has no password (its zip, or the `data.json` inside).
/// Fails with `encrypted-export` when the export has a password (see
/// `import_detect_protected`) and `unrecognised-format` for any other file.
#[uniffi::export]
pub fn import_parse_proton(dest_dir: String, data: Vec<u8>) -> FfiResult<Arc<ImportSession>> {
    let data = Zeroizing::new(data);
    proton_session(&dest_dir, proton::parse(&data)?)
}

/// Where a code goes.
#[derive(Debug, Clone, uniffi::Enum)]
pub enum CodeTarget {
    /// Add the code to this existing login.
    Attach { entry: String },
    /// No login fits: make a codes-only entry with this name.
    NewEntry { entry: String },
    /// Several logins fit; the person picks one, or a separate entry.
    Choose { candidates: Vec<String> },
}

/// Match each code to the store's logins (issuer against the site, account against the
/// username). The result has one target per code, in the same order.
#[uniffi::export]
pub fn import_match_codes(
    dest_dir: String,
    codes: Vec<AuthCodeView>,
) -> FfiResult<Vec<CodeTarget>> {
    let names = Store::open(&dest_dir)?.list()?;
    let codes: Vec<AuthCode> = codes
        .into_iter()
        .map(|c| AuthCode {
            issuer: c.issuer,
            account: c.account,
            uri: Zeroizing::new(c.uri),
            kind: if c.kind == "hotp" {
                CodeKind::Hotp
            } else {
                CodeKind::Totp
            },
        })
        .collect();
    Ok(core_match_codes(&codes, &names)
        .into_iter()
        .map(|m| match m {
            CodeMatch::Attach(entry) => CodeTarget::Attach { entry },
            CodeMatch::NewEntry(entry) => CodeTarget::NewEntry { entry },
            CodeMatch::Choose(candidates) => CodeTarget::Choose { candidates },
        })
        .collect())
}

/// A code and the entry it goes to, after matching and the person's picks.
#[derive(Debug, Clone, uniffi::Record)]
pub struct CodeAssignment {
    /// An existing login (the code is added to it) or a new name (a codes-only entry).
    pub entry: String,
    pub issuer: String,
    pub account: String,
    pub uri: String,
}

/// Make an import session from matched codes. `source` is the name from
/// `AuthenticatorScan`. A name that is used twice is written once. The session then goes
/// through `resolve_duplicates` and `apply` like a CSV import: a login that already has a
/// different code is a conflict.
#[uniffi::export]
pub fn import_session_for_codes(
    dest_dir: String,
    source: String,
    assignments: Vec<CodeAssignment>,
) -> FfiResult<Arc<ImportSession>> {
    let store = Store::open(&dest_dir)?;
    let existing = store.list()?;
    let mut named = Vec::with_capacity(assignments.len());
    for a in assignments {
        let mut item = if store.exists(&a.entry)? {
            ImportItem::new("", "", "", "")
        } else {
            ImportItem::new(&a.issuer, "", &a.account, "")
        };
        item.otp_uri = Some(Zeroizing::new(a.uri));
        named.push((a.entry, item));
    }
    Ok(ImportSession::new(Batch::with_names(
        &source, named, &existing,
    )))
}
