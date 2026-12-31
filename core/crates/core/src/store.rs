//! A `pass` store directory: listing, raw ciphertext access, `.gpg-id` recipients.

use std::{
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

use pgp::composed::{SignedPublicKey, SignedSecretKey};

use crate::{
    crypto::{self, Keyring},
    entry::Entry,
    error::{Error, Result},
    git::{self, Author},
    keys,
};

const EXT: &str = "gpg";
const GPG_ID: &str = ".gpg-id";
const PUBLIC_KEYS: &str = ".public-keys";

/// File-name prefix of the temp files `write_atomic` creates (`<prefix><pid>-<counter>`).
pub(crate) const TMP_PREFIX: &str = ".zarkey-tmp-";

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone)]
pub struct Store {
    root: PathBuf,
}

/// A recipient of a new store: fingerprint and the matching armored public key.
#[derive(Debug, Clone)]
pub struct Recipient {
    pub fingerprint: String,
    pub public_key: String,
}

/// Result of `Store::load_public_keys`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PublicKeyLoad {
    /// Keys added to the keyring.
    pub loaded: usize,
    /// (file name, message) for each file in `.public-keys/` that is not a usable key.
    pub failed: Vec<(String, String)>,
}

/// An entry that `Store::reencrypt_all` could not process.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EntryFailure {
    pub entry: String,
    /// The core error kind, for example `pgp` or `recipient-not-found`.
    pub kind: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReencryptReport {
    pub total: usize,
    pub succeeded: usize,
    pub failed: Vec<EntryFailure>,
}

/// Result of `Store::entries_missing_key`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MissingKeyEntries {
    /// Entries whose recipients include the key but whose file is not encrypted to it.
    pub missing: Vec<String>,
    /// Entries whose header could not be read.
    pub unreadable: Vec<String>,
}

/// A line of a `.gpg-id` and the key it resolved to, if any.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecipientInfo {
    pub spec: String,
    /// Upper-case hex fingerprint of the primary key.
    pub fingerprint: Option<String>,
    pub user_id: Option<String>,
}

fn parse_gpg_id(text: &str) -> Vec<String> {
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(str::to_owned)
        .collect()
}

fn clean_recipients(recipients: &[String]) -> Result<Vec<String>> {
    let ids: Vec<String> = recipients.iter().map(|r| r.trim().to_owned()).collect();
    if ids.is_empty()
        || ids
            .iter()
            .any(|r| r.is_empty() || r.contains(['\n', '\r', '\0']))
    {
        return Err(Error::InvalidInput("invalid recipient list".to_owned()));
    }
    Ok(ids)
}

/// Write a file via a temp file in the same directory, then rename it over the target.
/// Creates missing parent directories.
pub(crate) fn write_atomic(path: &Path, data: &[u8]) -> Result<()> {
    let dir = path
        .parent()
        .ok_or_else(|| Error::InvalidPath(path.display().to_string()))?;
    fs::create_dir_all(dir)?;

    let tmp = dir.join(format!(
        "{TMP_PREFIX}{}-{}",
        std::process::id(),
        TMP_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let result = (|| -> std::io::Result<()> {
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
        let mut file = opts.open(&tmp)?;
        file.write_all(data)?;
        file.sync_all()?;
        fs::rename(&tmp, path)
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&tmp);
        return Err(e.into());
    }
    Ok(())
}

/// Delete temp files left by a dead process: `<TMP_PREFIX><pid>-*` under `root` (skipping
/// `.git`) whose pid is not this process. Files of this process may be in flight on another
/// thread and are left alone. Errors are ignored.
pub(crate) fn remove_stale_temp_files(root: &Path) {
    let me = std::process::id().to_string();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(read) = fs::read_dir(&dir) else {
            continue;
        };
        for item in read.flatten() {
            let name = item.file_name();
            let Some(name) = name.to_str() else {
                continue;
            };
            let Ok(kind) = item.file_type() else {
                continue;
            };
            if kind.is_dir() {
                if name != ".git" {
                    stack.push(item.path());
                }
            } else if kind.is_file()
                && let Some(rest) = name.strip_prefix(TMP_PREFIX)
                && let Some((pid, _)) = rest.split_once('-')
                && !pid.is_empty()
                && pid.bytes().all(|b| b.is_ascii_digit())
                && pid != me
            {
                let _ = fs::remove_file(item.path());
            }
        }
    }
}

/// Validate a store-relative entry path (no `.gpg` suffix) and return its components.
fn validate(entry: &str) -> Result<Vec<&str>> {
    let bad = || Error::InvalidPath(entry.to_owned());
    if entry.is_empty() || entry.contains('\0') || entry.contains('\\') {
        return Err(bad());
    }
    let mut parts = Vec::new();
    for part in entry.split('/') {
        // Dot-prefixed names cover "." and ".." and keep entries out of .git and .gpg-id.
        if part.is_empty() || part.starts_with('.') {
            return Err(bad());
        }
        parts.push(part);
    }
    // Belt and braces: the std parser must agree that this is a plain relative path.
    if !Path::new(entry)
        .components()
        .all(|c| matches!(c, Component::Normal(_)))
    {
        return Err(bad());
    }
    Ok(parts)
}

impl Store {
    pub fn open(root: impl Into<PathBuf>) -> Result<Store> {
        let root = root.into();
        if !root.is_dir() {
            return Err(Error::StoreNotFound(root.display().to_string()));
        }
        Ok(Store { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn file_path(&self, entry: &str) -> Result<PathBuf> {
        let parts = validate(entry)?;
        let mut path = self.root.clone();
        path.extend(&parts);
        let mut name = path.file_name().map(|n| n.to_owned()).unwrap_or_default();
        name.push(format!(".{EXT}"));
        path.set_file_name(name);
        Ok(path)
    }

    /// All entries as store-relative paths without `.gpg`, sorted.
    pub fn list(&self) -> Result<Vec<String>> {
        let mut out = Vec::new();
        self.walk(&self.root, "", &mut out)?;
        out.sort();
        Ok(out)
    }

    fn walk(&self, dir: &Path, prefix: &str, out: &mut Vec<String>) -> Result<()> {
        for item in fs::read_dir(dir)? {
            let item = item?;
            let name = item.file_name();
            let Some(name) = name.to_str() else { continue };
            if name.starts_with('.') {
                continue;
            }
            let file_type = item.file_type()?;
            if file_type.is_dir() {
                self.walk(&item.path(), &format!("{prefix}{name}/"), out)?;
            } else if let Some(stem) = name.strip_suffix(&format!(".{EXT}"))
                && !stem.is_empty()
                && (file_type.is_file() || fs::metadata(item.path())?.is_file())
            {
                out.push(format!("{prefix}{stem}"));
            }
        }
        Ok(())
    }

    pub fn read_ciphertext(&self, entry: &str) -> Result<Vec<u8>> {
        let path = self.file_path(entry)?;
        match fs::read(&path) {
            Ok(data) => Ok(data),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                Err(Error::NotFound(entry.to_owned()))
            }
            Err(e) => Err(e.into()),
        }
    }

    /// Write via a temp file in the same directory, then rename over the target.
    pub fn write_ciphertext(&self, entry: &str, data: &[u8]) -> Result<()> {
        let path = self.file_path(entry)?;
        write_atomic(&path, data)
    }

    /// Remove folders that became empty after a delete or move, up to (not including) the root.
    fn prune_empty_dirs(&self, mut dir: Option<&Path>) {
        while let Some(d) = dir {
            if d == self.root || fs::remove_dir(d).is_err() {
                break;
            }
            dir = d.parent();
        }
    }

    /// Delete an entry and any parent folders that become empty (never the root).
    pub fn delete(&self, entry: &str) -> Result<()> {
        let path = self.file_path(entry)?;
        match fs::remove_file(&path) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err(Error::NotFound(entry.to_owned()));
            }
            Err(e) => return Err(e.into()),
        }
        self.prune_empty_dirs(path.parent());
        Ok(())
    }

    /// Rename or move an entry, creating the target folders. Fails if the target exists.
    ///
    /// The ciphertext is moved as it is. When the new folder has different recipients, run
    /// `reencrypt_all` afterwards.
    pub fn rename(&self, from: &str, to: &str) -> Result<()> {
        let source = self.file_path(from)?;
        let target = self.file_path(to)?;
        if !source.is_file() {
            return Err(Error::NotFound(from.to_owned()));
        }
        if source == target {
            return Ok(());
        }
        if target.exists() {
            return Err(Error::AlreadyExists(to.to_owned()));
        }
        if let Some(dir) = target.parent() {
            fs::create_dir_all(dir)?;
        }
        fs::rename(&source, &target)?;
        self.prune_empty_dirs(source.parent());
        Ok(())
    }

    /// Whether an entry exists.
    pub fn exists(&self, entry: &str) -> Result<bool> {
        Ok(self.file_path(entry)?.is_file())
    }

    /// The folder path as a directory, validated. An empty string is the store root.
    fn folder_path(&self, folder: &str) -> Result<PathBuf> {
        let folder = folder.trim_matches('/');
        if folder.is_empty() {
            return Ok(self.root.clone());
        }
        let mut path = self.root.clone();
        path.extend(validate(folder)?);
        Ok(path)
    }

    /// The recipients listed in the `.gpg-id` of exactly this folder (`""` is the root),
    /// without looking at parent folders.
    pub fn read_gpg_id(&self, folder: &str) -> Result<Vec<String>> {
        let path = self.folder_path(folder)?.join(GPG_ID);
        let text = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err(Error::NoRecipients(folder.to_owned()));
            }
            Err(e) => return Err(e.into()),
        };
        let ids = parse_gpg_id(&text);
        if ids.is_empty() {
            return Err(Error::NoRecipients(folder.to_owned()));
        }
        Ok(ids)
    }

    /// Write the `.gpg-id` of a folder (`""` is the root), creating the folder if needed.
    /// This does not re-encrypt anything.
    pub fn write_gpg_id(&self, folder: &str, recipients: &[String]) -> Result<()> {
        let ids = clean_recipients(recipients)?;
        let dir = self.folder_path(folder)?;
        fs::create_dir_all(&dir)?;
        write_atomic(
            &dir.join(GPG_ID),
            format!("{}\n", ids.join("\n")).as_bytes(),
        )
    }

    /// Store a recipient's public key as `.public-keys/<FINGERPRINT>.asc`. Returns the
    /// fingerprint.
    pub fn save_public_key(&self, public_key: &[u8]) -> Result<String> {
        let (fingerprint, armored) = keys::normalize_public_key(public_key)?;
        write_atomic(
            &self
                .root
                .join(PUBLIC_KEYS)
                .join(format!("{fingerprint}.asc")),
            armored.as_bytes(),
        )?;
        Ok(fingerprint)
    }

    /// Write `.public-keys/<FINGERPRINT>.asc` for every `.gpg-id` recipient (of any folder)
    /// whose public key is in the keyring but not yet in `.public-keys/`. Only writes when
    /// something is missing. Returns the fingerprints written.
    pub fn publish_recipient_keys(&self, keyring: &Keyring) -> Result<Vec<String>> {
        let mut specs: Vec<String> = Vec::new();
        self.collect_gpg_id_specs(&self.root, &mut specs)?;
        if specs.is_empty() {
            return Ok(Vec::new());
        }
        let published: std::collections::HashSet<String> =
            match fs::read_dir(self.root.join(PUBLIC_KEYS)) {
                Ok(items) => items
                    .filter_map(|i| i.ok())
                    .filter_map(|i| {
                        i.path()
                            .file_stem()
                            .map(|s| s.to_string_lossy().to_uppercase())
                    })
                    .collect(),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Default::default(),
                Err(e) => return Err(e.into()),
            };
        let mut written = Vec::new();
        for spec in &specs {
            let Some(key) = keyring.first_match(spec) else {
                continue;
            };
            let fingerprint = crypto::fingerprint_hex(key);
            if published.contains(&fingerprint) || written.contains(&fingerprint) {
                continue;
            }
            write_atomic(
                &self
                    .root
                    .join(PUBLIC_KEYS)
                    .join(format!("{fingerprint}.asc")),
                keys::armor_public(key)?.as_bytes(),
            )?;
            written.push(fingerprint);
        }
        Ok(written)
    }

    /// Every distinct recipient line of the `.gpg-id` files under `dir` (hidden folders
    /// skipped).
    fn collect_gpg_id_specs(&self, dir: &Path, out: &mut Vec<String>) -> Result<()> {
        match fs::read_to_string(dir.join(GPG_ID)) {
            Ok(text) => {
                for line in parse_gpg_id(&text) {
                    if !out.contains(&line) {
                        out.push(line);
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
        for item in fs::read_dir(dir)? {
            let item = item?;
            let name = item.file_name();
            if name.to_str().is_none_or(|n| n.starts_with('.')) {
                continue;
            }
            let path = item.path();
            if path.is_dir() {
                self.collect_gpg_id_specs(&path, out)?;
            }
        }
        Ok(())
    }

    /// Add every key in `.public-keys/` to the keyring. Files that cannot be read as a key
    /// are reported, not skipped silently.
    pub fn load_public_keys(&self, keyring: &mut Keyring) -> Result<PublicKeyLoad> {
        let mut load = PublicKeyLoad::default();
        let dir = self.root.join(PUBLIC_KEYS);
        let items = match fs::read_dir(&dir) {
            Ok(items) => items,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(load),
            Err(e) => return Err(e.into()),
        };
        let mut files: Vec<PathBuf> = items
            .filter_map(|i| i.ok().map(|i| i.path()))
            .filter(|p| p.is_file())
            .collect();
        files.sort();
        for file in files {
            let name = file
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let result = fs::read(&file)
                .map_err(Error::from)
                .and_then(|data| keyring.add_public_keys(&data));
            match result {
                Ok(count) => load.loaded += count,
                Err(e) => load.failed.push((name, e.to_string())),
            }
        }
        Ok(load)
    }

    /// The line of the store root's `.gpg-id` that refers to this armored (or binary) public
    /// key, or `None` if no line does (or the store has no root `.gpg-id`).
    pub fn matching_root_recipient(&self, public_key: &[u8]) -> Result<Option<String>> {
        let keys = crypto::parse_keys::<SignedPublicKey>(public_key)?;
        let lines = match self.read_gpg_id("") {
            Ok(lines) => lines,
            Err(Error::NoRecipients(_)) => return Ok(None),
            Err(e) => return Err(e),
        };
        let ring = self.ring_with(&keys)?;
        Ok(lines.into_iter().find(|line| {
            keys.iter()
                .any(|k| line_names_key(ring.public_keys(), line, k))
        }))
    }

    /// A keyring of `.public-keys/` plus `extra`, the candidates a `.gpg-id` line resolves
    /// among.
    fn ring_with(&self, extra: &[SignedPublicKey]) -> Result<Keyring> {
        let mut ring = Keyring::new();
        self.load_public_keys(&mut ring)?;
        ring.add_extra_keys(extra);
        Ok(ring)
    }

    /// Whether this public key really is a recipient of the store root.
    ///
    /// True when a root `.gpg-id` line names the key by fingerprint or key id (primary or any
    /// subkey). A line that only names an email or user id counts only when an existing entry
    /// in the root's scope (not under a folder with its own `.gpg-id`) is encrypted to the
    /// key's primary or an encryption subkey id. A store with no such entry gives false.
    pub fn is_root_recipient(&self, public_key: &[u8]) -> Result<bool> {
        let keys = crypto::parse_keys::<SignedPublicKey>(public_key)?;
        let lines = match self.read_gpg_id("") {
            Ok(lines) => lines,
            Err(Error::NoRecipients(_)) => return Ok(false),
            Err(e) => return Err(e),
        };
        if lines
            .iter()
            .any(|l| keys.iter().any(|k| crypto::key_matches_id_spec(k, l)))
        {
            return Ok(true);
        }
        let ring = self.ring_with(&keys)?;
        let named: Vec<&SignedPublicKey> = keys
            .iter()
            .filter(|k| {
                lines
                    .iter()
                    .any(|l| line_names_key(ring.public_keys(), l, k))
            })
            .collect();
        if named.is_empty() {
            return Ok(false);
        }
        let mut files = Vec::new();
        self.root_scope_files(&self.root, &mut files)?;
        files.sort();
        for file in files {
            let Ok(data) = fs::read(&file) else { continue };
            let Ok(ids) = crypto::recipient_key_ids(&data) else {
                continue;
            };
            if ids.is_empty() {
                continue;
            }
            return Ok(named.iter().any(|k| {
                crypto::encryption_key_ids(k)
                    .iter()
                    .any(|id| ids.contains(id))
            }));
        }
        Ok(false)
    }

    /// `.gpg` files under `dir`, skipping hidden names and folders with their own `.gpg-id`
    /// (the root itself is always included).
    fn root_scope_files(&self, dir: &Path, out: &mut Vec<PathBuf>) -> Result<()> {
        for item in fs::read_dir(dir)? {
            let item = item?;
            let name = item.file_name();
            let Some(name) = name.to_str() else { continue };
            if name.starts_with('.') {
                continue;
            }
            let path = item.path();
            if path.is_dir() {
                if !path.join(GPG_ID).is_file() {
                    self.root_scope_files(&path, out)?;
                }
            } else if name.ends_with(&format!(".{EXT}")) && path.is_file() {
                out.push(path);
            }
        }
        Ok(())
    }

    /// Resolve each line of the store root's `.gpg-id` against the keys in `.public-keys/`
    /// and an optional extra key (for example this device's own). A line with no key found
    /// still appears, with no fingerprint or user ID.
    pub fn describe_root_recipients(
        &self,
        extra_public_key: Option<&[u8]>,
    ) -> Result<Vec<RecipientInfo>> {
        let lines = match self.read_gpg_id("") {
            Ok(lines) => lines,
            Err(Error::NoRecipients(_)) => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        let mut ring = Keyring::new();
        self.load_public_keys(&mut ring)?;
        if let Some(extra) = extra_public_key {
            ring.add_public_keys(extra)?;
        }
        Ok(lines
            .into_iter()
            .map(|spec| {
                let key = ring
                    .find_recipients(&spec)
                    .ok()
                    .and_then(|keys| keys.first().copied())
                    .or_else(|| ring.first_match(&spec));
                RecipientInfo {
                    fingerprint: key.map(crypto::fingerprint_hex),
                    user_id: key.and_then(crypto::primary_user_id),
                    spec,
                }
            })
            .collect())
    }

    /// Create a new store at `root`, which must not exist or must be an empty directory. With
    /// `git`, it may also hold just the `.git` of a clone of an empty remote, which is then
    /// committed to as it is.
    ///
    /// Writes `.gpg-id` with the recipient fingerprints and `.public-keys/<FPR>.asc` with each
    /// recipient's public key. With `git`, also runs `git init` (branch `main`) and commits
    /// those files.
    pub fn create(
        root: impl Into<PathBuf>,
        recipients: &[Recipient],
        git: Option<&Author>,
    ) -> Result<Store> {
        let root = root.into();
        if recipients.is_empty() {
            return Err(Error::InvalidInput("a store needs a recipient".to_owned()));
        }
        let mut prepared = Vec::new();
        for r in recipients {
            let wanted = r
                .fingerprint
                .trim()
                .trim_start_matches("0x")
                .replace(' ', "")
                .to_uppercase();
            let (fingerprint, armored) = keys::normalize_public_key(r.public_key.as_bytes())?;
            if fingerprint != wanted {
                return Err(Error::InvalidInput(format!(
                    "public key does not match fingerprint {wanted}"
                )));
            }
            prepared.push((fingerprint, armored));
        }
        let mut cloned = false;
        if root.exists() {
            let empty = root.is_dir() && fs::read_dir(&root)?.next().is_none();
            if !empty {
                cloned = git.is_some() && git::is_empty_clone(&root)?;
                if !cloned {
                    return Err(Error::AlreadyExists(root.display().to_string()));
                }
            }
        }
        fs::create_dir_all(&root)?;

        let store = Store { root };
        let ids: Vec<String> = prepared.iter().map(|(f, _)| f.clone()).collect();
        store.write_gpg_id("", &ids)?;
        for (fingerprint, armored) in &prepared {
            write_atomic(
                &store
                    .root
                    .join(PUBLIC_KEYS)
                    .join(format!("{fingerprint}.asc")),
                armored.as_bytes(),
            )?;
        }
        if let Some(author) = git {
            if cloned {
                git::commit_initial(&store.root, author)?;
            } else {
                git::init(&store.root, author)?;
            }
        }
        Ok(store)
    }

    /// The keys an entry is encrypted to: the `.gpg-id` recipients, narrowed to the trusted
    /// ones when `trusted` is given.
    ///
    /// `trusted` holds primary-key fingerprints (see `normalize_fingerprints`). The keyring's
    /// own secret key always counts as trusted. A recipient that resolves only to untrusted
    /// keys is skipped without an error; a line that matches no key at all still fails with
    /// `recipient-not-found`. If nothing is left, fails with `no-trusted-recipients`.
    fn recipient_keys<'k>(
        &self,
        entry: &str,
        keyring: &'k Keyring,
        trusted: Option<&[String]>,
    ) -> Result<Vec<&'k SignedPublicKey>> {
        let allowed: Option<Vec<String>> = trusted.map(|t| {
            let mut set = normalize_fingerprints(t);
            if let Some(secret) = keyring.secret_key() {
                set.push(crypto::fingerprint_hex(&secret.primary_key));
            }
            set
        });
        let mut keys: Vec<&SignedPublicKey> = Vec::new();
        for id in &self.recipients(entry)? {
            let found = match &allowed {
                None => keyring.find_recipients(id)?,
                Some(set) => {
                    let is_trusted =
                        |k: &SignedPublicKey| set.contains(&crypto::fingerprint_hex(k));
                    match keyring.find_recipients_where(id, is_trusted) {
                        Ok(found) => found,
                        Err(Error::RecipientNotFound(_)) => {
                            // Only an unknown line is an error; a known but untrusted key is
                            // left out.
                            match keyring.find_recipients(id) {
                                Ok(_) | Err(Error::AmbiguousRecipient(_)) => continue,
                                Err(e) => return Err(e),
                            }
                        }
                        Err(e) => return Err(e),
                    }
                }
            };
            for key in found {
                if !keys.iter().any(|k| std::ptr::eq(*k, key)) {
                    keys.push(key);
                }
            }
        }
        if allowed.is_some() && keys.is_empty() {
            return Err(Error::NoTrustedRecipients(entry.to_owned()));
        }
        Ok(keys)
    }

    /// Decrypt every entry and encrypt it again, with a fresh session key, to the recipients
    /// in the `.gpg-id` that applies to it (only the trusted ones when `trusted` is given, see
    /// `write`). The keyring needs the secret key and the public key of every recipient (see
    /// `load_public_keys`).
    ///
    /// `progress(done, total)` is called once before the first entry and after each entry.
    /// An entry that fails is left untouched and listed in the report; the rest continue.
    ///
    /// An expired or revoked recipient key is different: if any entry has one, nothing is
    /// written, `progress` is not called and the result is `key-expired` or `key-revoked`.
    pub fn reencrypt_all(
        &self,
        keyring: &Keyring,
        passphrase: &str,
        trusted: Option<&[String]>,
        progress: &mut dyn FnMut(usize, usize),
    ) -> Result<ReencryptReport> {
        let entries = self.list()?;
        self.reencrypt_entries(keyring, passphrase, trusted, &entries, progress)
    }

    /// Like `reencrypt_all`, for only the given entries (store-relative paths without `.gpg`).
    /// An entry that does not exist is listed as failed. An expired or revoked recipient key
    /// of any of these entries stops the whole run before anything is written (`key-expired`
    /// or `key-revoked`).
    pub fn reencrypt_entries(
        &self,
        keyring: &Keyring,
        passphrase: &str,
        trusted: Option<&[String]>,
        entries: &[String],
        progress: &mut dyn FnMut(usize, usize),
    ) -> Result<ReencryptReport> {
        let secret = keyring.secret_key().ok_or(Error::NoSecretKey)?;
        keys::check_passphrase(secret, passphrase)?;
        // Look for unusable recipients before writing anything. Removing a device narrows
        // `.gpg-id` and then calls this: if entries failed one by one, the removed device
        // could still read them all.
        let mut checked: Vec<&SignedPublicKey> = Vec::new();
        for entry in entries {
            // Other errors are left for the loop below, which reports them entry by entry.
            let Ok(recipients) = self.recipient_keys(entry, keyring, trusted) else {
                continue;
            };
            for key in recipients {
                if checked.iter().any(|k| std::ptr::eq(*k, key)) {
                    continue;
                }
                checked.push(key);
                if let Err(e @ (Error::KeyExpired(_) | Error::KeyRevoked(_))) =
                    crypto::check_can_encrypt(key)
                {
                    return Err(e);
                }
            }
        }
        let total = entries.len();
        let mut report = ReencryptReport {
            total,
            succeeded: 0,
            failed: Vec::new(),
        };
        progress(0, total);
        for (index, entry) in entries.iter().enumerate() {
            let result = (|| -> Result<()> {
                let plain = crypto::decrypt(&self.read_ciphertext(entry)?, secret, passphrase)?;
                let recipients = self.recipient_keys(entry, keyring, trusted)?;
                let ciphertext = crypto::encrypt(&plain, &recipients)?;
                self.write_ciphertext(entry, &ciphertext)
            })();
            match result {
                Ok(()) => report.succeeded += 1,
                Err(e) => report.failed.push(EntryFailure {
                    entry: entry.clone(),
                    kind: e.kind().to_owned(),
                    message: e.to_string(),
                }),
            }
            progress(index + 1, total);
        }
        Ok(report)
    }

    /// Recipient lines of the nearest `.gpg-id` at or above the entry's folder.
    pub fn recipients(&self, entry: &str) -> Result<Vec<String>> {
        let path = self.file_path(entry)?;
        let mut dir = path.parent();
        while let Some(d) = dir {
            let candidate = d.join(GPG_ID);
            if candidate.is_file() {
                let ids = parse_gpg_id(&fs::read_to_string(&candidate)?);
                if ids.is_empty() {
                    return Err(Error::NoRecipients(entry.to_owned()));
                }
                return Ok(ids);
            }
            if d == self.root {
                break;
            }
            dir = d.parent();
        }
        Err(Error::NoRecipients(entry.to_owned()))
    }

    /// Decrypt and parse an entry.
    pub fn read(&self, entry: &str, keyring: &Keyring, passphrase: &str) -> Result<Entry> {
        let secret = keyring.secret_key().ok_or(Error::NoSecretKey)?;
        let ciphertext = self.read_ciphertext(entry)?;
        let plain = crypto::decrypt(&ciphertext, secret, passphrase)?;
        Entry::from_bytes(&plain)
    }

    /// Decrypt and parse an entry with whichever of the secret keys it is encrypted for (see
    /// `crypto::decrypt_any`). All keys must be protected by `passphrase`.
    pub fn read_any(
        &self,
        entry: &str,
        secret_keys: &[SignedSecretKey],
        passphrase: &str,
    ) -> Result<Entry> {
        let keys: Vec<&SignedSecretKey> = secret_keys.iter().collect();
        let ciphertext = self.read_ciphertext(entry)?;
        let plain = crypto::decrypt_any(&ciphertext, &keys, passphrase)?;
        Entry::from_bytes(&plain)
    }

    /// Decrypt and parse an entry that is protected with a password only (`gpg -c`).
    pub fn read_with_password(&self, entry: &str, password: &str) -> Result<Entry> {
        let ciphertext = self.read_ciphertext(entry)?;
        let plain = crypto::decrypt_with_password(&ciphertext, password)?;
        Entry::from_bytes(&plain)
    }

    /// The key IDs an entry's file is encrypted to (see `crypto::recipient_key_ids`).
    pub fn entry_key_ids(&self, entry: &str) -> Result<Vec<String>> {
        crypto::recipient_key_ids(&self.read_ciphertext(entry)?)
    }

    /// Encrypt an entry to the `.gpg-id` recipients and write it.
    ///
    /// With `trusted` (primary-key fingerprints, kept by the app outside the repository), only
    /// the recipients whose key is in that set get the entry, plus the keyring's own secret key
    /// if it is a recipient. Others are skipped without an error. If no recipient is left it
    /// fails with `no-trusted-recipients` and writes nothing. `None` means no filtering.
    ///
    /// Expired subkeys are passed over. A recipient with no usable key left because of expiry
    /// fails with `key-expired`, and one whose key is revoked with `key-revoked`; nothing is
    /// written.
    pub fn write(
        &self,
        entry: &str,
        value: &Entry,
        keyring: &Keyring,
        trusted: Option<&[String]>,
    ) -> Result<()> {
        let keys = self.recipient_keys(entry, keyring, trusted)?;
        let text = value.serialize();
        let ciphertext = crypto::encrypt(text.as_bytes(), &keys)?;
        self.write_ciphertext(entry, &ciphertext)
    }

    /// Write a new entry, creating its folders. Fails with `AlreadyExists` instead of
    /// overwriting an existing entry. `trusted` as in `write`.
    pub fn add(
        &self,
        entry: &str,
        value: &Entry,
        keyring: &Keyring,
        trusted: Option<&[String]>,
    ) -> Result<()> {
        if self.exists(entry)? {
            return Err(Error::AlreadyExists(entry.to_owned()));
        }
        self.write(entry, value, keyring, trusted)
    }

    /// The entries whose `.gpg-id` lists the key with this primary fingerprint but whose file
    /// is not encrypted to it, found from the file headers only (nothing is decrypted).
    ///
    /// The key's public part comes from `.public-keys/` or from `extra_public_key`. An entry
    /// counts as encrypted to the key when its header names the primary key ID or the ID of
    /// any encryption subkey. Entries whose `.gpg-id` does not list the key are left out, since
    /// re-encrypting would not add it. Files whose header cannot be read are in `unreadable`,
    /// not in `missing`. Fails with `recipient-not-found` when the key is in neither place.
    pub fn entries_missing_key(
        &self,
        fingerprint: &str,
        extra_public_key: Option<&[u8]>,
    ) -> Result<MissingKeyEntries> {
        let wanted = normalize_fingerprints(&[fingerprint.to_owned()]).remove(0);
        let mut ring = Keyring::new();
        self.load_public_keys(&mut ring)?;
        if let Some(extra) = extra_public_key {
            ring.add_public_keys(extra)?;
        }
        let key = ring
            .public_keys()
            .iter()
            .find(|k| crypto::fingerprint_hex(*k) == wanted)
            .ok_or_else(|| Error::RecipientNotFound(wanted.clone()))?;
        let key_ids = crypto::encryption_key_ids(key);

        let mut report = MissingKeyEntries::default();
        for entry in self.list()? {
            let lists_key = match self.recipients(&entry) {
                Ok(lines) => lines
                    .iter()
                    .any(|l| line_names_key(ring.public_keys(), l, key)),
                Err(_) => false,
            };
            if !lists_key {
                continue;
            }
            match self.entry_key_ids(&entry) {
                Ok(ids) if ids.iter().any(|id| key_ids.contains(id)) => {}
                Ok(_) => report.missing.push(entry),
                Err(_) => report.unreadable.push(entry),
            }
        }
        Ok(report)
    }
}

/// Where `replace_store` keeps the old store until the new one has taken its name.
fn aside_path(dest: &Path) -> Result<PathBuf> {
    let mut name = dest
        .file_name()
        .ok_or_else(|| Error::InvalidPath(dest.display().to_string()))?
        .to_owned();
    name.push(".zarkey-old");
    Ok(dest.with_file_name(name))
}

/// Settle what a `replace_store` cut short left aside. When nothing is at `dest` the old store
/// is put back, and the result is true. When the new store is there the old one is deleted.
pub fn recover_store(dest: impl AsRef<Path>) -> Result<bool> {
    let dest = dest.as_ref();
    let aside = aside_path(dest)?;
    if !aside.is_dir() {
        return Ok(false);
    }
    if dest.try_exists()? {
        // Only a folder at `dest` shows that the swap was finished.
        if dest.is_dir() {
            fs::remove_dir_all(&aside)?;
        }
        return Ok(false);
    }
    fs::rename(&aside, dest)?;
    Ok(true)
}

/// Delete the store at `dest`, and first any old one left aside, which `recover_store` would
/// otherwise bring back. Missing folders are fine.
pub fn remove_store(dest: impl AsRef<Path>) -> Result<()> {
    let dest = dest.as_ref();
    for dir in [aside_path(dest)?.as_path(), dest] {
        match fs::remove_dir_all(dir) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(())
}

/// Put the fully cloned folder `incoming` in the place of `dest`, which may not exist.
///
/// The old store is moved to `<dest>.zarkey-old` first and deleted only once `incoming` has
/// taken its name, so a failure or a crash leaves a whole copy of it. While `dest` is missing,
/// an existing aside folder may be the only copy, and this fails rather than delete it.
pub fn replace_store(incoming: impl AsRef<Path>, dest: impl AsRef<Path>) -> Result<()> {
    let (incoming, dest) = (incoming.as_ref(), dest.as_ref());
    if !incoming.is_dir() {
        return Err(Error::StoreNotFound(incoming.display().to_string()));
    }
    let aside = aside_path(dest)?;

    let real = incoming.canonicalize()?;
    for taken in [dest, aside.as_path()] {
        // Replacing a folder with itself or with something inside it would delete it.
        if taken.canonicalize().is_ok_and(|t| real.starts_with(t)) {
            return Err(Error::InvalidInput(
                "the new store must be a separate folder".to_owned(),
            ));
        }
    }

    let had_dest = dest.try_exists()?;
    if had_dest && !dest.is_dir() {
        return Err(Error::InvalidPath(dest.display().to_string()));
    }
    if aside.try_exists()? {
        if !had_dest {
            return Err(Error::AlreadyExists(aside.display().to_string()));
        }
        fs::remove_dir_all(&aside)?;
    }
    if had_dest {
        fs::rename(dest, &aside)?;
    }
    if let Err(e) = fs::rename(incoming, dest) {
        if had_dest {
            fs::rename(&aside, dest)?;
        }
        return Err(e.into());
    }
    if had_dest {
        // The new store is in place; a leftover is removed by the next replacement.
        let _ = fs::remove_dir_all(&aside);
    }
    Ok(())
}

/// Whether a `.gpg-id` line resolves, among `ring`, to `key` (an unknown or ambiguous line
/// names nothing).
fn line_names_key(ring: &[SignedPublicKey], line: &str, key: &SignedPublicKey) -> bool {
    let fp = crypto::fingerprint_hex(key);
    crypto::resolve_line(ring, line)
        .iter()
        .any(|k| crypto::fingerprint_hex(k) == fp)
}

/// Fingerprints as upper-case hex without spaces or a `0x` prefix.
fn normalize_fingerprints(fingerprints: &[String]) -> Vec<String> {
    fingerprints
        .iter()
        .map(|f| {
            f.trim()
                .trim_start_matches("0x")
                .replace(' ', "")
                .to_uppercase()
        })
        .collect()
}
