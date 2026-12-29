//! Import: logins from another password manager's CSV export and one-time codes from an
//! authenticator app.
//!
//! The parsed rows stay inside an [`ImportSession`] in Rust memory; the app only gets counts
//! and names. Scanned one-time codes stay inside a [`CodeCollection`] the same way: the app
//! gets issuer, account and counts, never the `otpauth://` URI. Nothing is written until
//! `apply`, which encrypts new entries with public keys only (no passphrase). Reading the
//! duplicates needs the passphrase, once. The session is wiped after `apply` or `wipe`.

use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex, MutexGuard},
};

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

    /// Keep usernames out of entry names: a new login is named for its site and has a
    /// `username:` line inside. Off by default. A change drops what `resolve_duplicates` found
    /// and the conflict choices; call `preview` again afterwards.
    pub fn set_encrypt_names(&self, on: bool) {
        self.lock().set_encrypt_names(on);
    }

    /// Whether, with encrypted usernames, `resolve_duplicates` has to run before it is known which
    /// rows the store has already. `preview` counts those rows as new until then.
    pub fn needs_compare(&self) -> bool {
        self.lock().needs_compare()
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

    #[test]
    fn encrypted_names_keep_the_username_out_of_paths_and_the_commit() {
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
                   Example,https://example.com,zed,fake-1,\n\
                   zed,https://other.example.com,zed,fake-2,\n";
        let runtime = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let import = || {
            let session = import_parse_csv(dest.clone(), csv.as_bytes().to_vec()).unwrap();
            session.set_encrypt_names(true);
            session
        };

        let session = import();
        assert!(!session.needs_compare());
        let outcome = runtime
            .block_on(session.apply(
                dest.clone(),
                key.public_key.clone(),
                vec![key.fingerprint.clone()],
            ))
            .unwrap();
        assert_eq!(outcome.commit_message, "Import 2 entries from Chrome");
        assert!(outcome.commit_id.is_some());
        assert_eq!(
            store.list().unwrap(),
            ["example.com/Example", "other.example.com/login"]
        );

        let again = import();
        assert!(again.needs_compare());
        assert_eq!(again.preview().duplicates, 0);
        let report = runtime
            .block_on(again.clone().resolve_duplicates(
                dest.clone(),
                vec![key.secret_key.to_string()],
                PASS.to_owned(),
            ))
            .unwrap();
        assert_eq!(report.identical.len(), 2);
        let preview = again.preview();
        assert_eq!((preview.new_entries, preview.duplicates), (0, 2));
        assert!(!again.needs_compare());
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
            let collection = CodeCollection::new();
            let scan = runtime
                .block_on(
                    collection
                        .clone()
                        .add_protected(core_fixture(name), "test-password-1".to_owned()),
                )
                .unwrap();
            assert_eq!((scan.source.as_str(), scan.added), (source, 3));
            assert_eq!(collection.codes().len(), 3);
            let err = runtime
                .block_on(
                    CodeCollection::new().add_protected(core_fixture(name), "nope".to_owned()),
                )
                .err()
                .unwrap();
            assert!(err.to_string().starts_with("wrong-file-password"), "{err}");
        }
        assert!(import_detect_protected(core_fixture("aegis.json")).is_none());
    }

    #[test]
    fn a_scanned_code_is_decoded_and_junk_is_refused() {
        let collection = CodeCollection::new();
        let scan = collection
            .add(b"otpauth://totp/Example:me?secret=JBSWY3DPEHPK3PXP&issuer=Example".to_vec())
            .unwrap();
        assert_eq!(scan.source, "a QR code");
        assert_eq!(collection.codes()[0].kind, "totp");
        let err = collection.add(b"hello".to_vec()).unwrap_err();
        assert!(err.to_string().starts_with("unrecognised-format"), "{err}");
    }

    /// A Google Authenticator transfer URI with two accounts, as part `index` of 2.
    fn transfer_part(index: u8, name: &str) -> Vec<u8> {
        // Protobuf: one otp_parameters (secret "Hello!\xDE\xAD\xBE\xEF", name, TOTP), then
        // version 1, batch_size 2, batch_index, batch_id 7.
        let mut params = vec![0x0A, 0x0A];
        params.extend_from_slice(b"Hello!\xDE\xAD\xBE\xEF");
        params.extend([0x12, u8::try_from(name.len()).unwrap()]);
        params.extend_from_slice(name.as_bytes());
        params.extend([0x28, 0x01, 0x30, 0x02]);
        let mut payload = vec![0x0A, u8::try_from(params.len()).unwrap()];
        payload.extend(params);
        payload.extend([0x10, 0x01, 0x18, 0x02, 0x20, index, 0x28, 0x07]);
        const ALPHABET: &[u8; 64] =
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        // URL-safe base64 without padding.
        let mut data = String::new();
        for chunk in payload.chunks(3) {
            let n = chunk
                .iter()
                .enumerate()
                .fold(0u32, |acc, (i, b)| acc | (u32::from(*b) << (16 - 8 * i)));
            for i in 0..=chunk.len() {
                data.push(char::from(ALPHABET[((n >> (18 - 6 * i)) & 63) as usize]));
            }
        }
        format!("otpauth-migration://offline?data={data}").into_bytes()
    }

    #[test]
    fn a_collection_counts_scans_and_repeats_and_keeps_the_secrets() {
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
        let dest = root.display().to_string();
        let collection = CodeCollection::new();

        let qr = b"otpauth://totp/Example:me?secret=JBSWY3DPEHPK3PXP&issuer=Example".to_vec();
        let first = collection.add(qr.clone()).unwrap();
        assert_eq!((first.outcome, first.added), (ScanOutcome::Added, 1));
        assert_eq!(first.state.codes, 1);
        // The same QR code again adds nothing.
        let again = collection.add(qr).unwrap();
        assert_eq!((again.outcome, again.added), (ScanOutcome::Repeat, 0));
        assert_eq!(again.state.codes, 1);

        // A transfer part counts once; the same part again is a repeat.
        let part = collection.add(transfer_part(0, "Acme:bob")).unwrap();
        assert_eq!(part.outcome, ScanOutcome::Added);
        let progress = part.state.batch.unwrap();
        assert_eq!((progress.scanned, progress.size), (1, 2));
        assert_eq!(part.state.codes, 2);
        let repeat = collection.add(transfer_part(0, "Acme:bob")).unwrap();
        assert_eq!(repeat.outcome, ScanOutcome::Repeat);
        assert_eq!(repeat.state.codes, 2);
        let second = collection.add(transfer_part(1, "Other:amy")).unwrap();
        assert_eq!(second.state.batch.unwrap().scanned, 2);
        assert_eq!(collection.state().codes, 3);
        assert_eq!(collection.source(), "Google Authenticator");

        // Match, then write the codes through a session built from the collection.
        let targets = collection.match_store(dest.clone()).unwrap();
        assert_eq!(targets.len(), 3);
        assert!(
            collection
                .session(dest.clone(), vec!["a/b".to_owned()])
                .is_err()
        );
        let session = collection
            .session(
                dest.clone(),
                vec![
                    "example.com/me".into(),
                    "acme/bob".into(),
                    "other/amy".into(),
                ],
            )
            .unwrap();
        assert_eq!(session.preview().total, 3);
        let runtime = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let outcome = runtime
            .block_on(session.apply(dest, key.public_key.clone(), vec![key.fingerprint.clone()]))
            .unwrap();
        assert_eq!(outcome.added, 3);
        let ring = {
            let mut ring = zarkey_core::Keyring::new();
            store.load_public_keys(&mut ring).unwrap();
            ring.set_secret_key(key.secret_key.as_bytes()).unwrap();
            ring
        };
        let text = store
            .read("example.com/me", &ring, PASS)
            .unwrap()
            .serialize()
            .to_string();
        assert!(
            text.contains("otpauth://totp/Example:me?secret=JBSWY3DPEHPK3PXP"),
            "{text}"
        );

        collection.wipe();
        assert_eq!(collection.state().codes, 0);
        assert!(collection.codes().is_empty());
    }
}

/// A one-time code as the app lists it: no secret.
#[derive(Debug, Clone, uniffi::Record)]
pub struct AuthCodeView {
    pub issuer: String,
    pub account: String,
    /// `totp` or `hotp`.
    pub kind: String,
}

/// The latest Google Authenticator transfer: its QR codes scanned so far and how many it has.
#[derive(Debug, Clone, uniffi::Record)]
pub struct TransferProgress {
    pub scanned: u32,
    pub size: u32,
}

/// The codes collected so far.
#[derive(Debug, Clone, uniffi::Record)]
pub struct CollectionState {
    pub codes: u32,
    /// Entries left out: types this app cannot use, and unreadable secrets.
    pub skipped: u32,
    pub batch: Option<TransferProgress>,
}

/// What adding a scan or a file did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ScanOutcome {
    /// New codes (or a new transfer part) were added.
    Added,
    /// Nothing new: the same QR code or the same codes again.
    Repeat,
    /// A readable scan that holds no codes.
    Invalid,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct ScanSummary {
    pub outcome: ScanOutcome,
    /// `Google Authenticator`, `Aegis`, `2FAS` or `a QR code`.
    pub source: String,
    /// New codes this scan added.
    pub added: u32,
    /// The collection after the scan.
    pub state: CollectionState,
}

/// A code held in the collection.
struct Held {
    code: AuthCode,
    /// Added from a plain `otpauth://` URI or file, so a second copy is a repeat. Codes of a
    /// transfer are deduplicated by their QR part instead.
    plain: bool,
}

#[derive(Default)]
struct Collected {
    held: Vec<Held>,
    /// Transfer parts scanned: (transfer id, part index).
    parts_seen: HashSet<(i32, i32)>,
    /// Per transfer id: parts scanned and the number of parts.
    transfers: HashMap<i32, (u32, i32)>,
    latest_transfer: Option<i32>,
    source: String,
    skipped: usize,
}

impl Collected {
    fn state(&self) -> CollectionState {
        let batch = self
            .latest_transfer
            .and_then(|id| self.transfers.get(&id))
            .map(|(scanned, size)| TransferProgress {
                scanned: *scanned,
                size: u32::try_from(*size).unwrap_or(0),
            });
        CollectionState {
            codes: count(self.held.len()),
            skipped: count(self.skipped),
            batch,
        }
    }

    /// Add what a scan or an export file holds; a repeat adds nothing.
    fn merge(&mut self, parsed: AuthImport) -> ScanSummary {
        let source = parsed.source.name().to_owned();
        let summary = |this: &Collected, outcome, added| ScanSummary {
            outcome,
            source: source.clone(),
            added,
            state: this.state(),
        };
        let (fresh, plain): (Vec<AuthCode>, bool) = if let Some(part) = parsed.batch {
            if !self.parts_seen.insert((part.id, part.index)) {
                return summary(self, ScanOutcome::Repeat, 0);
            }
            let entry = self.transfers.entry(part.id).or_insert((0, part.size));
            entry.0 += 1;
            self.latest_transfer = Some(part.id);
            (parsed.codes, false)
        } else {
            if parsed.codes.is_empty() {
                return summary(self, ScanOutcome::Invalid, 0);
            }
            let fresh: Vec<AuthCode> = parsed
                .codes
                .into_iter()
                .filter(|c| !self.held.iter().any(|h| h.plain && h.code.uri == c.uri))
                .collect();
            if fresh.is_empty() {
                return summary(self, ScanOutcome::Repeat, 0);
            }
            (fresh, true)
        };
        let added = count(fresh.len());
        self.held
            .extend(fresh.into_iter().map(|code| Held { code, plain }));
        self.skipped += parsed.skipped;
        if self.source.is_empty() || source != "a QR code" {
            self.source.clone_from(&source);
        }
        summary(self, ScanOutcome::Added, added)
    }
}

/// The one-time codes collected from scanned QR codes or an export file. The `otpauth://`
/// URIs (with the secrets) stay in Rust memory; the app lists issuer and account only.
#[derive(uniffi::Object)]
pub struct CodeCollection {
    inner: Mutex<Collected>,
}

impl CodeCollection {
    fn lock(&self) -> MutexGuard<'_, Collected> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[uniffi::export]
impl CodeCollection {
    #[uniffi::constructor]
    #[allow(clippy::new_without_default)]
    pub fn new() -> Arc<CodeCollection> {
        Arc::new(CodeCollection {
            inner: Mutex::new(Collected::default()),
        })
    }

    /// Add a scanned QR string (as UTF-8 bytes) or the bytes of an Aegis or 2FAS export file:
    /// a Google Authenticator transfer, an `otpauth://` URI, or a plain JSON export. The same
    /// QR code (or the same codes) again adds nothing. An encrypted export with a password
    /// fails with the kind `encrypted-export` (ask for the password and use
    /// `add_protected`); anything else unknown with `unrecognised-format`.
    pub fn add(&self, data: Vec<u8>) -> FfiResult<ScanSummary> {
        let data = Zeroizing::new(data);
        let parsed = otp_sources::parse(&data)?;
        Ok(self.lock().merge(parsed))
    }

    /// The codes so far, without their secrets.
    pub fn state(&self) -> CollectionState {
        self.lock().state()
    }

    /// The name of the source for the session and the commit message: the file's app, or
    /// `a QR code`. Empty before anything was added.
    pub fn source(&self) -> String {
        self.lock().source.clone()
    }

    /// Every code, in the order they were added.
    pub fn codes(&self) -> Vec<AuthCodeView> {
        self.lock()
            .held
            .iter()
            .map(|h| AuthCodeView {
                issuer: h.code.issuer.clone(),
                account: h.code.account.clone(),
                kind: match h.code.kind {
                    CodeKind::Totp => "totp".to_owned(),
                    CodeKind::Hotp => "hotp".to_owned(),
                },
            })
            .collect()
    }

    /// Match each code to the store's logins (issuer against the site, account against the
    /// username). The result has one target per code, in the same order as `codes`.
    pub fn match_store(&self, dest_dir: String) -> FfiResult<Vec<CodeTarget>> {
        let names = Store::open(&dest_dir)?.list()?;
        let codes: Vec<AuthCode> = self.lock().held.iter().map(|h| h.code.clone()).collect();
        Ok(core_match_codes(&codes, &names)
            .into_iter()
            .map(|m| match m {
                CodeMatch::Attach(entry) => CodeTarget::Attach { entry },
                CodeMatch::NewEntry(entry) => CodeTarget::NewEntry { entry },
                CodeMatch::Choose(candidates) => CodeTarget::Choose { candidates },
            })
            .collect())
    }

    /// Make an import session from the matched codes. `entries` has, for each code (same
    /// order as `codes`), the name of the entry it goes to: an existing login (the code is
    /// added to it) or a new name (a codes-only entry). A name that is used twice is written
    /// once. The session then goes through `resolve_duplicates` and `apply` like a CSV
    /// import: a login that already has a different code is a conflict. The collection stays
    /// as it is; wipe it when the import is over.
    pub fn session(&self, dest_dir: String, entries: Vec<String>) -> FfiResult<Arc<ImportSession>> {
        let store = Store::open(&dest_dir)?;
        let existing = store.list()?;
        let collected = self.lock();
        if entries.len() != collected.held.len() {
            return Err(Error::InvalidInput("one entry name per code".to_owned()).into());
        }
        let mut named = Vec::with_capacity(entries.len());
        for (held, entry) in collected.held.iter().zip(entries) {
            let code = &held.code;
            let mut item = if store.exists(&entry)? {
                ImportItem::new("", "", "", "")
            } else {
                ImportItem::new(&code.issuer, "", &code.account, "")
            };
            item.otp_uri = Some(code.uri.clone());
            named.push((entry, item));
        }
        Ok(ImportSession::new(Batch::with_names(
            &collected.source,
            named,
            &existing,
        )))
    }

    /// Drop every code and what was scanned (the secrets are zeroized).
    pub fn wipe(&self) {
        *self.lock() = Collected::default();
    }
}

#[uniffi::export(async_runtime = "tokio")]
impl CodeCollection {
    /// Open a protected Aegis or 2FAS export (`flow` = `codes`) with its password and add its
    /// codes, as `add` does for the plain file. Errors as for `import_open_protected_passwords`.
    /// Key derivation runs off the caller's thread.
    pub async fn add_protected(
        self: Arc<Self>,
        data: Vec<u8>,
        password: String,
    ) -> FfiResult<ScanSummary> {
        let data = Zeroizing::new(data);
        let password = Zeroizing::new(password);
        let parsed = blocking(move || protected::open_codes(&data, &password)).await?;
        Ok(self.lock().merge(parsed))
    }
}

/// What a password-protected export file is, found without the password.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ProtectedFile {
    /// `Proton Pass`, `Aegis` or `2FAS`.
    pub source: String,
    /// `passwords` (open it with `import_open_protected_passwords`, then continue like a CSV
    /// import) or `codes` (open it with `CodeCollection::add_protected`, then continue like an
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
