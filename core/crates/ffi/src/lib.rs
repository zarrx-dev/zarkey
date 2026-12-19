//! UniFFI surface of Zarkey for the mobile app.
//!
//! A small, coarse API over `zarkey-core`. This crate only converts types: git, crypto and
//! store logic stay in the core. Long operations are `async` and run on a blocking thread so
//! the JavaScript thread is never held.

use zarkey_core::{
    Entry, Keyring, Line, Store,
    git::{self, Auth, GitOptions, PullOutcome, Repo},
};
use zeroize::Zeroizing;

mod extras;
mod git_auth;
mod import;
mod settings;

pub use extras::*;
pub use git_auth::*;
pub use import::*;
pub use settings::*;

uniffi::setup_scaffolding!();

pub(crate) const COMMIT_AUTHOR_NAME: &str = "Zarkey";
pub(crate) const COMMIT_AUTHOR_EMAIL: &str = "zarkey@zarkey.invalid";

/// The only error type of the API: the core error kind (a short stable name such as
/// `git` or `pgp`) and its message. Messages never contain secret data.
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum FfiError {
    #[error("{kind}: {message}")]
    Core { kind: String, message: String },
}

impl From<zarkey_core::Error> for FfiError {
    fn from(e: zarkey_core::Error) -> Self {
        FfiError::Core {
            kind: e.kind().to_owned(),
            message: e.to_string(),
        }
    }
}

pub(crate) type FfiResult<T> = Result<T, FfiError>;

/// A `key: value` line of an entry.
#[derive(Debug, Clone, uniffi::Record)]
pub struct Field {
    pub key: String,
    pub value: String,
}

/// A decrypted entry. On write, `login` and `url` are added as `login` and `url` fields when
/// set, then `fields`, `otp_uri` and `notes` follow in that order.
#[derive(Debug, Clone, uniffi::Record)]
pub struct EntryView {
    pub password: String,
    pub login: Option<String>,
    pub url: Option<String>,
    pub otp_uri: Option<String>,
    /// Every `key: value` line, including those that `login` and `url` came from.
    pub fields: Vec<Field>,
    pub notes: Vec<String>,
    /// The full decrypted text, exactly as stored. Read only: ignored on write.
    pub raw: String,
}

impl From<&Entry> for EntryView {
    fn from(entry: &Entry) -> Self {
        let mut fields = Vec::new();
        let mut notes = Vec::new();
        for line in entry.lines() {
            match line {
                Line::Field { key, value, .. } => fields.push(Field {
                    key: key.to_string(),
                    value: value.to_string(),
                }),
                Line::Note(text) => notes.push(text.to_string()),
                Line::Otp(_) => {}
            }
        }
        EntryView {
            password: entry.password().to_owned(),
            login: entry.login().map(str::to_owned),
            url: entry.url().map(str::to_owned),
            otp_uri: entry.otp_uri().map(str::to_owned),
            fields,
            notes,
            raw: entry.serialize().to_string(),
        }
    }
}

fn entry_from_view(view: EntryView) -> Entry {
    let view = Zeroizing::new(view);
    let mut entry = Entry::new(&view.password);
    if let Some(login) = &view.login {
        entry.push_field("login", login);
    }
    if let Some(url) = &view.url {
        entry.push_field("url", url);
    }
    for field in &view.fields {
        entry.push_field(&field.key, &field.value);
    }
    if let Some(otp) = &view.otp_uri {
        entry.push_note(otp);
    }
    for note in &view.notes {
        entry.push_note(note);
    }
    entry
}

impl zeroize::Zeroize for EntryView {
    fn zeroize(&mut self) {
        self.password.zeroize();
        self.login.zeroize();
        self.url.zeroize();
        self.otp_uri.zeroize();
        for field in &mut self.fields {
            field.key.zeroize();
            field.value.zeroize();
        }
        for note in &mut self.notes {
            note.zeroize();
        }
        self.raw.zeroize();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raw_is_the_decrypted_text() {
        let text = "first\nzeta: 1\nplain line\nalpha: 2\n\nlast\n";
        let view = EntryView::from(&Entry::parse(text));
        assert_eq!(view.raw, text);
        let no_newline = "only\nkey: value";
        assert_eq!(EntryView::from(&Entry::parse(no_newline)).raw, no_newline);
    }

    /// What Forget does: read the entry, drop its `app:` field, write the rest back.
    #[test]
    fn dropping_the_app_field_removes_only_that_line() {
        for text in [
            "pw\nlogin: alice\nurl: androidapp://in.zarrx.autofilltest\napp: in.zarrx.autofilltest\nnote line\n",
            "pw\nlogin: alice\napp: in.zarrx.autofilltest",
        ] {
            let mut view = EntryView::from(&Entry::parse(text));
            assert!(view.fields.iter().any(|f| f.key == "app"));
            view.fields.retain(|f| !f.key.eq_ignore_ascii_case("app"));
            // The app clears these two, as `withoutAppLine` does; they are rebuilt from fields.
            view.login = None;
            view.url = None;
            let out = entry_from_view(view).serialize().to_string();
            assert!(!out.contains("\napp:"), "{out}");
            assert!(out.contains("login: alice"), "{out}");
            assert_ne!(out, text);
        }
    }
}

fn git_options(ssh_private_key: String, ssh_passphrase: Option<String>) -> GitOptions {
    GitOptions {
        auth: Auth::SshKey {
            private_key: Zeroizing::new(ssh_private_key),
            passphrase: ssh_passphrase.map(Zeroizing::new),
        },
        ..GitOptions::default()
    }
}

/// The secret key plus every public key the store keeps in `.public-keys/`, so entries can
/// be encrypted to all recipients. Unusable files in that folder do not stop the write; a
/// recipient that stays unknown fails with `recipient-not-found`.
pub(crate) fn keyring_for_store(
    store: &Store,
    armored_secret_key: &str,
) -> zarkey_core::Result<Keyring> {
    let mut ring = Keyring::new();
    store.load_public_keys(&mut ring)?;
    ring.set_secret_key(armored_secret_key.as_bytes())?;
    // Self-heal: publish the public keys of recipients this device holds but the store
    // lacks (for example the original key, named by email). Best effort; a read-only or
    // odd store must not stop the write.
    let _ = store.publish_recipient_keys(&ring);
    Ok(ring)
}

/// Like `keyring_for_store`, but from public keys only: `.public-keys/` plus this device's own
/// public key. No secret key and no passphrase are involved, so a new entry can be written
/// without unlocking.
pub(crate) fn public_keyring_for_store(
    store: &Store,
    own_public_key: &str,
) -> zarkey_core::Result<Keyring> {
    let mut ring = Keyring::new();
    store.load_public_keys(&mut ring)?;
    ring.add_public_keys(own_public_key.as_bytes())?;
    let _ = store.publish_recipient_keys(&ring);
    Ok(ring)
}

pub(crate) fn outcome_name(outcome: &PullOutcome) -> &'static str {
    match outcome {
        PullOutcome::UpToDate => "up-to-date",
        PullOutcome::FastForwarded { .. } => "fast-forwarded",
        PullOutcome::Ahead => "ahead",
        PullOutcome::Diverged { .. } => "diverged",
    }
}

/// Run blocking core work off the caller's thread.
pub(crate) async fn blocking<T, F>(work: F) -> FfiResult<T>
where
    T: Send + 'static,
    F: FnOnce() -> zarkey_core::Result<T> + Send + 'static,
{
    match tokio::task::spawn_blocking(work).await {
        Ok(result) => result.map_err(FfiError::from),
        Err(e) => Err(FfiError::Core {
            kind: "internal".to_owned(),
            message: format!("background task failed: {e}"),
        }),
    }
}

/// Clone the store repository at `url` into `dest_dir` over SSH.
#[uniffi::export(async_runtime = "tokio")]
pub async fn clone_store(
    url: String,
    dest_dir: String,
    ssh_private_key: String,
    ssh_passphrase: Option<String>,
) -> FfiResult<()> {
    blocking(move || {
        let opts = git_options(ssh_private_key, ssh_passphrase);
        git::clone(&url, &dest_dir, &opts).map(|_| ())
    })
    .await
}

/// Fetch and fast-forward. Returns `up-to-date`, `fast-forwarded`, `ahead` or `diverged`.
#[uniffi::export(async_runtime = "tokio")]
pub async fn pull_store(
    dest_dir: String,
    ssh_private_key: String,
    ssh_passphrase: Option<String>,
) -> FfiResult<String> {
    blocking(move || {
        let opts = git_options(ssh_private_key, ssh_passphrase);
        let outcome = Repo::open(&dest_dir)?.pull(&opts)?;
        Ok(outcome_name(&outcome).to_owned())
    })
    .await
}

/// All entry paths of the store, sorted, without the `.gpg` suffix.
#[uniffi::export]
pub fn list_entries(dest_dir: String) -> FfiResult<Vec<String>> {
    Ok(Store::open(&dest_dir)?.list()?)
}

/// Decrypt and parse one entry with whichever of the secret keys it is encrypted for. The
/// keys are tried in the order given (the phone key first); all are protected by the same
/// passphrase. `not-for-this-key` is given only when none of them matches.
#[uniffi::export(async_runtime = "tokio")]
pub async fn read_entry(
    dest_dir: String,
    entry_path: String,
    armored_secret_keys: Vec<String>,
    passphrase: String,
) -> FfiResult<EntryView> {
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
        let entry = Store::open(&dest_dir)?.read_any(&entry_path, &keys, &passphrase)?;
        Ok(EntryView::from(&entry))
    })
    .await
}

/// Decrypt and parse an entry that is protected with a password only (`gpg -c`). A wrong
/// password fails with the error kind `wrong-passphrase`. The password is not kept.
#[uniffi::export(async_runtime = "tokio")]
pub async fn read_entry_with_password(
    dest_dir: String,
    entry_path: String,
    password: String,
) -> FfiResult<EntryView> {
    let password = Zeroizing::new(password);
    blocking(move || {
        let entry = Store::open(&dest_dir)?.read_with_password(&entry_path, &password)?;
        Ok(EntryView::from(&entry))
    })
    .await
}

/// The key IDs an entry is encrypted to: 16 upper-case hex digits each, all zeros for an
/// anonymous recipient. Used with the error kind `not-for-this-key`.
#[uniffi::export]
pub fn entry_key_ids(dest_dir: String, entry_path: String) -> FfiResult<Vec<String>> {
    Ok(Store::open(&dest_dir)?.entry_key_ids(&entry_path)?)
}

/// Encrypt an entry to the store's `.gpg-id` recipients that are in `trusted_fingerprints`
/// (primary-key fingerprints, upper-case hex) and write it. This device's own key always
/// counts as trusted; other recipients are skipped without an error. If no recipient is left
/// it fails with the kind `no-trusted-recipients`. The secret key is only used as the source
/// of the public key; no passphrase is needed.
#[uniffi::export(async_runtime = "tokio")]
pub async fn write_entry(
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
        let value = entry_from_view(entry);
        store.write(&entry_path, &value, &ring, Some(&trusted_fingerprints))
    })
    .await
}

/// Commit every change in the store and push the current branch. Returns the new commit id,
/// or `None` when there was nothing to commit (any earlier local commits are still pushed).
#[uniffi::export(async_runtime = "tokio")]
pub async fn commit_and_push(
    dest_dir: String,
    message: String,
    ssh_private_key: String,
    ssh_passphrase: Option<String>,
) -> FfiResult<Option<String>> {
    blocking(move || {
        let opts = git_options(ssh_private_key, ssh_passphrase);
        let repo = Repo::open(&dest_dir)?;
        let id = repo.commit_all(&message, COMMIT_AUTHOR_NAME, COMMIT_AUTHOR_EMAIL)?;
        repo.push(&opts)?;
        Ok(id)
    })
    .await
}
