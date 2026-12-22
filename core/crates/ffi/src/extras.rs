//! Phase 1 additions to the UniFFI surface: keys, new stores, `.gpg-id`, re-encryption,
//! entry moves, one-time codes, the password generator, the SSH key and sync status.

use std::sync::Arc;

use zarkey_core::{
    Store,
    generator::{self, CharsOptions, Separator, WordsOptions},
    git::{Author, Repo},
    keys, otp, sshkey,
    store::Recipient,
};
use zeroize::Zeroizing;

use crate::{
    COMMIT_AUTHOR_EMAIL, COMMIT_AUTHOR_NAME, EntryView, FfiResult, blocking, entry_from_view,
    git_options, keyring_for_store, public_keyring_for_store,
};

// ---------------------------------------------------------------------------------------
// Keys

/// A new key. The secret part is protected by the passphrase given at creation.
#[derive(Debug, Clone, uniffi::Record)]
pub struct GeneratedKey {
    pub public_key: String,
    pub secret_key: String,
    /// Upper-case hex, 40 characters.
    pub fingerprint: String,
}

/// A secret key that was accepted with its passphrase.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ImportedKey {
    pub public_key: String,
    pub secret_key: String,
    pub fingerprint: String,
    pub user_ids: Vec<String>,
}

/// Generate an OpenPGP key: Ed25519 primary (certify, sign) and a Curve25519 encryption
/// subkey, both locked by `passphrase`.
#[uniffi::export(async_runtime = "tokio")]
pub async fn generate_key(user_id: String, passphrase: String) -> FfiResult<GeneratedKey> {
    let passphrase = Zeroizing::new(passphrase);
    blocking(move || {
        let key = keys::generate_key(&user_id, &passphrase)?;
        Ok(GeneratedKey {
            public_key: key.public_key.clone(),
            secret_key: key.secret_key.to_string(),
            fingerprint: key.fingerprint.clone(),
        })
    })
    .await
}

/// Check an armored secret key against its passphrase. A wrong passphrase fails with the
/// error kind `wrong-passphrase`.
#[uniffi::export(async_runtime = "tokio")]
pub async fn import_secret_key(
    armored_secret_key: String,
    passphrase: String,
) -> FfiResult<ImportedKey> {
    let armored_secret_key = Zeroizing::new(armored_secret_key);
    let passphrase = Zeroizing::new(passphrase);
    blocking(move || {
        let key = keys::import_secret_key(armored_secret_key.as_bytes(), &passphrase)?;
        Ok(ImportedKey {
            public_key: key.public_key.clone(),
            secret_key: key.secret_key.to_string(),
            fingerprint: key.fingerprint.clone(),
            user_ids: key.user_ids.clone(),
        })
    })
    .await
}

/// Like `import_secret_key`, for the raw bytes of a key file, armored or binary (for example
/// `gpg --export-secret-keys` without `--armor`).
#[uniffi::export(async_runtime = "tokio")]
pub async fn import_secret_key_bytes(data: Vec<u8>, passphrase: String) -> FfiResult<ImportedKey> {
    let data = Zeroizing::new(data);
    let passphrase = Zeroizing::new(passphrase);
    blocking(move || {
        let key = keys::import_secret_key(&data, &passphrase)?;
        Ok(ImportedKey {
            public_key: key.public_key.clone(),
            secret_key: key.secret_key.to_string(),
            fingerprint: key.fingerprint.clone(),
            user_ids: key.user_ids.clone(),
        })
    })
    .await
}

/// The fingerprint and armored public key of an armored secret key, without its passphrase.
#[uniffi::export]
pub fn public_key_of_secret(secret_key: String) -> FfiResult<RecipientInput> {
    let secret_key = Zeroizing::new(secret_key);
    let (fingerprint, public_key) = keys::public_key_of_secret(secret_key.as_bytes())?;
    Ok(RecipientInput {
        fingerprint,
        public_key,
    })
}

/// What a key file holds, found without any password.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum KeyFileKind {
    /// A password-encrypted file (an OpenKeychain backup or `gpg -c`); needs a backup code.
    Wrapped,
    /// A secret key. `protected` is true when a passphrase locks it.
    SecretKey {
        protected: bool,
        fingerprint: String,
        user_ids: Vec<String>,
    },
    /// No secret key in it: a public key only, or some other file.
    NotAKey,
}

/// Look at a key file (armored or binary) without any password.
#[uniffi::export(async_runtime = "tokio")]
pub async fn inspect_key_file(data: Vec<u8>) -> FfiResult<KeyFileKind> {
    let data = Zeroizing::new(data);
    blocking(move || {
        Ok(match keys::inspect_key_file(&data)? {
            keys::KeyFileKind::Wrapped => KeyFileKind::Wrapped,
            keys::KeyFileKind::SecretKey {
                protected,
                fingerprint,
                user_ids,
            } => KeyFileKind::SecretKey {
                protected,
                fingerprint,
                user_ids,
            },
            keys::KeyFileKind::NotAKey => KeyFileKind::NotAKey,
        })
    })
    .await
}

/// Decrypt a password-encrypted key file and return the inner file. A wrong backup code fails
/// with the error kind `wrong-passphrase`.
#[uniffi::export(async_runtime = "tokio")]
pub async fn unwrap_key_file(data: Vec<u8>, backup_code: String) -> FfiResult<Vec<u8>> {
    let data = Zeroizing::new(data);
    let backup_code = Zeroizing::new(backup_code);
    blocking(move || keys::unwrap_key_file(&data, &backup_code)).await
}

/// A new backup code: 36 digits in nine groups of four joined by "-", always starting with
/// "77".
#[uniffi::export]
pub fn generate_backup_code() -> String {
    keys::generate_backup_code().to_string()
}

/// Wrap an armored secret key (as stored, still protected by its own passphrase) in a
/// password-encrypted file that OpenKeychain and GnuPG can open with `backup_code`.
#[uniffi::export(async_runtime = "tokio")]
pub async fn wrap_key_file(secret_key_armored: String, backup_code: String) -> FfiResult<String> {
    let secret_key_armored = Zeroizing::new(secret_key_armored);
    let backup_code = Zeroizing::new(backup_code);
    blocking(move || keys::wrap_key_file(&secret_key_armored, &backup_code)).await
}

/// Import a secret key that has no passphrase. With `new_passphrase` the returned key is
/// protected by it; with `None` it is returned as it is. A key that is protected already
/// fails with the error kind `key-is-protected`.
#[uniffi::export(async_runtime = "tokio")]
pub async fn import_unprotected_key(
    data: Vec<u8>,
    new_passphrase: Option<String>,
) -> FfiResult<ImportedKey> {
    let data = Zeroizing::new(data);
    let new_passphrase = new_passphrase.map(Zeroizing::new);
    blocking(move || {
        let key =
            keys::import_unprotected_key(&data, new_passphrase.as_deref().map(String::as_str))?;
        Ok(ImportedKey {
            public_key: key.public_key.clone(),
            secret_key: key.secret_key.to_string(),
            fingerprint: key.fingerprint.clone(),
            user_ids: key.user_ids.clone(),
        })
    })
    .await
}

/// Protect a secret key (armored or binary) with `new_passphrase` instead of its own
/// `current_passphrase`, primary key and all subkeys. A wrong current passphrase fails with
/// the error kind `wrong-passphrase`.
#[uniffi::export(async_runtime = "tokio")]
pub async fn reprotect_key(
    data: Vec<u8>,
    current_passphrase: String,
    new_passphrase: String,
) -> FfiResult<ImportedKey> {
    let data = Zeroizing::new(data);
    let current_passphrase = Zeroizing::new(current_passphrase);
    let new_passphrase = Zeroizing::new(new_passphrase);
    blocking(move || {
        let key = keys::reprotect_key(&data, &current_passphrase, &new_passphrase)?;
        Ok(ImportedKey {
            public_key: key.public_key.clone(),
            secret_key: key.secret_key.to_string(),
            fingerprint: key.fingerprint.clone(),
            user_ids: key.user_ids.clone(),
        })
    })
    .await
}

// ---------------------------------------------------------------------------------------
// Stores

/// A recipient of a new store.
#[derive(Debug, Clone, uniffi::Record)]
pub struct RecipientInput {
    pub fingerprint: String,
    pub public_key: String,
}

/// Create a new store directory with `.gpg-id` and `.public-keys/`. With `init_git`, also run
/// `git init` on branch `main` and commit those files. The directory must not exist or be empty.
#[uniffi::export(async_runtime = "tokio")]
pub async fn create_store(
    dest_dir: String,
    recipients: Vec<RecipientInput>,
    init_git: bool,
) -> FfiResult<()> {
    blocking(move || {
        let recipients: Vec<Recipient> = recipients
            .into_iter()
            .map(|r| Recipient {
                fingerprint: r.fingerprint,
                public_key: r.public_key,
            })
            .collect();
        let author = Author {
            name: COMMIT_AUTHOR_NAME.to_owned(),
            email: COMMIT_AUTHOR_EMAIL.to_owned(),
        };
        Store::create(&dest_dir, &recipients, init_git.then_some(&author)).map(|_| ())
    })
    .await
}

/// The recipient lines of this folder's own `.gpg-id` (`""` is the store root).
#[uniffi::export]
pub fn read_gpg_id(dest_dir: String, folder: String) -> FfiResult<Vec<String>> {
    Ok(Store::open(&dest_dir)?.read_gpg_id(&folder)?)
}

/// Write the `.gpg-id` of a folder (`""` is the store root). Does not re-encrypt; call
/// `reencrypt_all` afterwards.
#[uniffi::export]
pub fn write_gpg_id(dest_dir: String, folder: String, recipients: Vec<String>) -> FfiResult<()> {
    Ok(Store::open(&dest_dir)?.write_gpg_id(&folder, &recipients)?)
}

/// Whether a `.gpg-id` line (email, user id, key id or fingerprint of the key or a subkey,
/// optional `0x` prefix and trailing `!`) refers to this armored public key.
#[uniffi::export]
pub fn key_matches_recipient(public_key_armored: String, spec: String) -> FfiResult<bool> {
    Ok(keys::public_key_matches_recipient(
        public_key_armored.as_bytes(),
        &spec,
    )?)
}

/// The primary user id of an armored public key, if it has one.
#[uniffi::export]
pub fn public_key_user_id(public_key: String) -> FfiResult<Option<String>> {
    Ok(keys::public_key_user_id(public_key.as_bytes())?)
}

/// Whether this armored public key is really a recipient of the store root: named by
/// fingerprint or key id, or named by email and the entries are encrypted to it.
#[uniffi::export]
pub fn is_store_recipient(dest_dir: String, public_key_armored: String) -> FfiResult<bool> {
    Ok(Store::open(&dest_dir)?.is_root_recipient(public_key_armored.as_bytes())?)
}

/// A line of the store root's `.gpg-id` and the key it resolved to.
#[derive(Debug, Clone, uniffi::Record)]
pub struct RecipientInfo {
    pub spec: String,
    /// Upper-case hex, of the primary key.
    pub fingerprint: Option<String>,
    pub user_id: Option<String>,
}

/// Resolve each line of the store root's `.gpg-id` against `.public-keys/` and an optional
/// extra armored public key (for example this phone's).
#[uniffi::export]
pub fn describe_recipients(
    dest_dir: String,
    extra_public_key: Option<String>,
) -> FfiResult<Vec<RecipientInfo>> {
    let infos = Store::open(&dest_dir)?
        .describe_root_recipients(extra_public_key.as_deref().map(str::as_bytes))?;
    Ok(infos
        .into_iter()
        .map(|i| RecipientInfo {
            spec: i.spec,
            fingerprint: i.fingerprint,
            user_id: i.user_id,
        })
        .collect())
}

/// Keep a recipient's public key in `.public-keys/<FINGERPRINT>.asc`. Returns the fingerprint.
#[uniffi::export]
pub fn save_public_key(dest_dir: String, public_key: String) -> FfiResult<String> {
    Ok(Store::open(&dest_dir)?.save_public_key(public_key.as_bytes())?)
}

/// The fingerprint (upper-case hex) of an armored public key.
#[uniffi::export]
pub fn public_key_fingerprint(public_key: String) -> FfiResult<String> {
    Ok(keys::public_key_fingerprint(public_key.as_bytes())?)
}

/// A trimmed copy of an armored public key (one user id, valid encryption subkeys, no
/// third-party certifications) with the same fingerprint, small enough for a QR code.
#[uniffi::export]
pub fn minimal_public_key_armored(public_key: String) -> FfiResult<String> {
    Ok(keys::minimal_public_key_armored(&public_key)?)
}

/// Called by `reencrypt_all` before the first entry and after each one.
#[uniffi::export(with_foreign)]
pub trait ProgressListener: Send + Sync {
    fn on_progress(&self, done: u32, total: u32);
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct EntryFailure {
    pub entry: String,
    /// The core error kind, for example `pgp`.
    pub kind: String,
    pub message: String,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct ReencryptReport {
    pub total: u32,
    pub succeeded: u32,
    pub failed: Vec<EntryFailure>,
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

fn report_view(report: zarkey_core::store::ReencryptReport) -> ReencryptReport {
    ReencryptReport {
        total: count(report.total),
        succeeded: count(report.succeeded),
        failed: report
            .failed
            .into_iter()
            .map(|f| EntryFailure {
                entry: f.entry,
                kind: f.kind,
                message: f.message,
            })
            .collect(),
    }
}

/// `trusted_fingerprints` plus this device's own key, for the calls that have no secret key.
pub(crate) fn with_own_fingerprint(
    trusted: Vec<String>,
    own_public_key: &str,
) -> zarkey_core::Result<Vec<String>> {
    let mut trusted = trusted;
    trusted.push(keys::public_key_fingerprint(own_public_key.as_bytes())?);
    Ok(trusted)
}

/// Encrypt every entry again, with fresh session keys, to the recipients of the `.gpg-id`
/// that applies to it, only those in `trusted_fingerprints` (primary-key fingerprints,
/// upper-case hex; this device's own key always counts). An entry that fails is left as it
/// was and listed in the report; an entry with no trusted recipient fails with the kind
/// `no-trusted-recipients`. A wrong passphrase fails the whole call with the kind
/// `wrong-passphrase`.
#[uniffi::export(async_runtime = "tokio")]
pub async fn reencrypt_all(
    dest_dir: String,
    armored_secret_key: String,
    passphrase: String,
    trusted_fingerprints: Vec<String>,
    progress: Arc<dyn ProgressListener>,
) -> FfiResult<ReencryptReport> {
    let armored_secret_key = Zeroizing::new(armored_secret_key);
    let passphrase = Zeroizing::new(passphrase);
    blocking(move || {
        let store = Store::open(&dest_dir)?;
        let ring = keyring_for_store(&store, &armored_secret_key)?;
        let report = store.reencrypt_all(
            &ring,
            &passphrase,
            Some(&trusted_fingerprints),
            &mut |done, total| progress.on_progress(count(done), count(total)),
        )?;
        Ok(report_view(report))
    })
    .await
}

/// Like `reencrypt_all`, for only the listed entries (paths without `.gpg`), for example those
/// found by `entries_missing_key`.
#[uniffi::export(async_runtime = "tokio")]
pub async fn reencrypt_entries(
    dest_dir: String,
    armored_secret_key: String,
    passphrase: String,
    trusted_fingerprints: Vec<String>,
    entries: Vec<String>,
    progress: Arc<dyn ProgressListener>,
) -> FfiResult<ReencryptReport> {
    let armored_secret_key = Zeroizing::new(armored_secret_key);
    let passphrase = Zeroizing::new(passphrase);
    blocking(move || {
        let store = Store::open(&dest_dir)?;
        let ring = keyring_for_store(&store, &armored_secret_key)?;
        let report = store.reencrypt_entries(
            &ring,
            &passphrase,
            Some(&trusted_fingerprints),
            &entries,
            &mut |done, total| progress.on_progress(count(done), count(total)),
        )?;
        Ok(report_view(report))
    })
    .await
}

/// Entries that should be encrypted to the key with this primary fingerprint (the `.gpg-id`
/// lists it) but are not, from the file headers only. The public key is taken from
/// `.public-keys/` or `extra_public_key`; the kind `recipient-not-found` if neither has it.
#[derive(Debug, Clone, uniffi::Record)]
pub struct MissingKeyEntries {
    pub missing: Vec<String>,
    /// Entries whose header could not be read.
    pub unreadable: Vec<String>,
}

/// List the entries that are not encrypted to the key with this fingerprint (see
/// `MissingKeyEntries`). No passphrase is needed.
#[uniffi::export]
pub fn entries_missing_key(
    dest_dir: String,
    fingerprint: String,
    extra_public_key: Option<String>,
) -> FfiResult<MissingKeyEntries> {
    let found = Store::open(&dest_dir)?
        .entries_missing_key(&fingerprint, extra_public_key.as_deref().map(str::as_bytes))?;
    Ok(MissingKeyEntries {
        missing: found.missing,
        unreadable: found.unreadable,
    })
}

/// Write a new entry to the trusted recipients (see `write_entry`). Fails with
/// `already-exists` instead of overwriting.
#[uniffi::export(async_runtime = "tokio")]
pub async fn add_entry(
    dest_dir: String,
    entry_path: String,
    entry: EntryView,
    armored_secret_key: String,
    trusted_fingerprints: Vec<String>,
) -> FfiResult<()> {
    let armored_secret_key = Zeroizing::new(armored_secret_key);
    blocking(move || {
        let store = Store::open(&dest_dir)?;
        let ring = keyring_for_store(&store, &armored_secret_key)?;
        store.add(
            &entry_path,
            &entry_from_view(entry),
            &ring,
            Some(&trusted_fingerprints),
        )
    })
    .await
}

/// Write a new entry from public keys only: the keys in `.public-keys/` and this device's own
/// public key, encrypted to the trusted recipients (see `write_entry`; the own key counts as
/// trusted). No secret key and no passphrase are needed. Fails with `already-exists` instead
/// of overwriting.
#[uniffi::export(async_runtime = "tokio")]
pub async fn add_entry_public(
    dest_dir: String,
    entry_path: String,
    entry: EntryView,
    own_public_key: String,
    trusted_fingerprints: Vec<String>,
) -> FfiResult<()> {
    blocking(move || {
        let store = Store::open(&dest_dir)?;
        let ring = public_keyring_for_store(&store, &own_public_key)?;
        let trusted = with_own_fingerprint(trusted_fingerprints, &own_public_key)?;
        store.add(&entry_path, &entry_from_view(entry), &ring, Some(&trusted))
    })
    .await
}

/// Replace one entry from public keys only, and move it when `new_path` differs from
/// `old_path`: the new file is written first, then the old one is removed. Fails with
/// `not-found` when `old_path` does not exist and with `already-exists` when `new_path` is
/// taken by another entry. No other entry is touched. No secret key and no passphrase are
/// needed. Encrypted to the trusted recipients as in `add_entry_public`.
#[uniffi::export(async_runtime = "tokio")]
pub async fn replace_entry_public(
    dest_dir: String,
    old_path: String,
    new_path: String,
    entry: EntryView,
    own_public_key: String,
    trusted_fingerprints: Vec<String>,
) -> FfiResult<()> {
    blocking(move || {
        let store = Store::open(&dest_dir)?;
        if !store.exists(&old_path)? {
            return Err(zarkey_core::Error::NotFound(old_path));
        }
        let moved = old_path != new_path;
        if moved && store.exists(&new_path)? {
            return Err(zarkey_core::Error::AlreadyExists(new_path));
        }
        let ring = public_keyring_for_store(&store, &own_public_key)?;
        let trusted = with_own_fingerprint(trusted_fingerprints, &own_public_key)?;
        store.write(&new_path, &entry_from_view(entry), &ring, Some(&trusted))?;
        if moved {
            store.delete(&old_path)?;
        }
        Ok(())
    })
    .await
}

/// Rename or move an entry, creating folders. Fails with `already-exists` if the target is taken.
#[uniffi::export]
pub fn rename_entry(dest_dir: String, from: String, to: String) -> FfiResult<()> {
    Ok(Store::open(&dest_dir)?.rename(&from, &to)?)
}

/// Delete an entry and any folders that become empty.
#[uniffi::export]
pub fn delete_entry(dest_dir: String, entry_path: String) -> FfiResult<()> {
    Ok(Store::open(&dest_dir)?.delete(&entry_path)?)
}

// ---------------------------------------------------------------------------------------
// One-time codes

#[derive(Debug, Clone, uniffi::Record)]
pub struct OtpCode {
    pub code: String,
    pub seconds_left: u32,
    pub period: u32,
    pub digits: u32,
}

fn otp_view(code: otp::OtpCode) -> OtpCode {
    OtpCode {
        code: code.code.to_string(),
        seconds_left: code.seconds_left,
        period: code.period,
        digits: code.digits,
    }
}

/// The current code for an `otpauth://totp/...` URI. Error kind `otp` if it cannot be used.
#[uniffi::export]
pub fn totp_now(otp_uri: String) -> FfiResult<OtpCode> {
    let otp_uri = Zeroizing::new(otp_uri);
    Ok(otp_view(otp::totp_now(&otp_uri)?))
}

/// The code for an `otpauth://totp/...` URI at a Unix time in seconds.
#[uniffi::export]
pub fn totp_at(otp_uri: String, unix_time: u64) -> FfiResult<OtpCode> {
    let otp_uri = Zeroizing::new(otp_uri);
    Ok(otp_view(otp::totp_at(&otp_uri, unix_time)?))
}

// ---------------------------------------------------------------------------------------
// Password generator

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum WordSeparator {
    Hyphen,
    Dot,
    Space,
    Underscore,
}

impl From<WordSeparator> for Separator {
    fn from(s: WordSeparator) -> Self {
        match s {
            WordSeparator::Hyphen => Separator::Hyphen,
            WordSeparator::Dot => Separator::Dot,
            WordSeparator::Space => Separator::Space,
            WordSeparator::Underscore => Separator::Underscore,
        }
    }
}

impl From<Separator> for WordSeparator {
    fn from(s: Separator) -> Self {
        match s {
            Separator::Hyphen => WordSeparator::Hyphen,
            Separator::Dot => WordSeparator::Dot,
            Separator::Space => WordSeparator::Space,
            Separator::Underscore => WordSeparator::Underscore,
        }
    }
}

/// Length 8 to 64; at least one of letters, digits or symbols.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CharsGeneratorOptions {
    pub length: u32,
    pub letters: bool,
    pub digits: bool,
    pub symbols: bool,
}

/// 3 to 8 words from the EFF large wordlist.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WordsGeneratorOptions {
    pub count: u32,
    pub separator: WordSeparator,
    pub capitalize: bool,
    /// Append one random digit to one random word.
    pub add_number: bool,
}

impl From<CharsGeneratorOptions> for CharsOptions {
    fn from(o: CharsGeneratorOptions) -> Self {
        CharsOptions {
            length: o.length,
            letters: o.letters,
            digits: o.digits,
            symbols: o.symbols,
        }
    }
}

impl From<CharsOptions> for CharsGeneratorOptions {
    fn from(o: CharsOptions) -> Self {
        CharsGeneratorOptions {
            length: o.length,
            letters: o.letters,
            digits: o.digits,
            symbols: o.symbols,
        }
    }
}

impl From<WordsGeneratorOptions> for WordsOptions {
    fn from(o: WordsGeneratorOptions) -> Self {
        WordsOptions {
            count: o.count,
            separator: o.separator.into(),
            capitalize: o.capitalize,
            add_number: o.add_number,
        }
    }
}

impl From<WordsOptions> for WordsGeneratorOptions {
    fn from(o: WordsOptions) -> Self {
        WordsGeneratorOptions {
            count: o.count,
            separator: o.separator.into(),
            capitalize: o.capitalize,
            add_number: o.add_number,
        }
    }
}

/// Random characters from the OS random generator, with at least one of each enabled kind.
/// Error kind `invalid-input` for options out of range.
#[uniffi::export]
pub fn generate_password_chars(options: CharsGeneratorOptions) -> FfiResult<String> {
    Ok(generator::generate_chars(&options.into())?.to_string())
}

/// Random words from the EFF large wordlist, using the OS random generator.
#[uniffi::export]
pub fn generate_password_words(options: WordsGeneratorOptions) -> FfiResult<String> {
    Ok(generator::generate_words(&options.into())?.to_string())
}

// ---------------------------------------------------------------------------------------
// SSH key for git

#[derive(Debug, Clone, uniffi::Record)]
pub struct SshKeyPair {
    /// OpenSSH private key text, not encrypted. Pass it as `ssh_private_key` to the git calls.
    pub private_key: String,
    /// `ssh-ed25519 AAAA... zarkey`
    pub public_key: String,
}

/// Generate an ed25519 key pair for git over SSH.
#[uniffi::export]
pub fn generate_ssh_key() -> FfiResult<SshKeyPair> {
    let pair = sshkey::generate_ssh_key()?;
    Ok(SshKeyPair {
        private_key: pair.private_key.to_string(),
        public_key: pair.public_key.clone(),
    })
}

// ---------------------------------------------------------------------------------------
// Sync status

#[derive(Debug, Clone, uniffi::Record)]
pub struct SyncStatus {
    pub ahead: u32,
    pub behind: u32,
    /// False when the remote has no branch of this name yet.
    pub has_upstream: bool,
    /// Unix time in seconds of the last successful fetch, pull or push.
    pub last_sync: Option<i64>,
}

pub(crate) fn sync_view(s: zarkey_core::git::SyncStatus) -> SyncStatus {
    SyncStatus {
        ahead: count(s.ahead),
        behind: count(s.behind),
        has_upstream: s.has_upstream,
        last_sync: s.last_sync,
    }
}

/// Ahead and behind counts as of the last fetch, and the last sync time. No network.
#[uniffi::export]
pub fn sync_status(dest_dir: String) -> FfiResult<SyncStatus> {
    Ok(sync_view(Repo::open(&dest_dir)?.sync_status()?))
}

/// Fetch the remote, then return the sync status. Records the sync time on success.
#[uniffi::export(async_runtime = "tokio")]
pub async fn fetch_sync_status(
    dest_dir: String,
    ssh_private_key: String,
    ssh_passphrase: Option<String>,
) -> FfiResult<SyncStatus> {
    blocking(move || {
        let opts = git_options(ssh_private_key, ssh_passphrase);
        Ok(sync_view(Repo::open(&dest_dir)?.fetch_status(&opts)?))
    })
    .await
}
