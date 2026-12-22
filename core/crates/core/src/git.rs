//! Git sync for the store: clone, pull (fast-forward only), commit and push with libgit2.

use std::{
    cell::{Cell, RefCell},
    fmt,
    path::{Path, PathBuf},
    sync::Mutex,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use git2::{
    AutotagOption, BranchType, CertificateCheckStatus, Cred, CredentialType, Direction, ErrorCode,
    FetchOptions, IndexAddOption, ObjectType, PushOptions, RemoteCallbacks, Signature,
    build::CheckoutBuilder, build::RepoBuilder,
};
use zeroize::Zeroizing;

use crate::error::{Error, Result};

fn is_temp_file(path: &Path) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.starts_with(crate::store::TMP_PREFIX))
}

const REMOTE: &str = "origin";
const HEADS: &str = "refs/heads/";
const DEFAULT_BRANCH: &str = "main";
/// Where `connect_remote` holds the remote's branches while it compares them.
const CONNECT_REFS: &str = "refs/zarkey-connect/";

/// GitHub's published SSH host keys, from `ssh_keys` at https://api.github.com/meta,
/// fetched 2026-12-04. Entries are (key type, base64 key blob).
const GITHUB_HOST_KEYS: &[(&str, &str)] = &[
    (
        "ssh-ed25519",
        "AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl",
    ),
    (
        "ecdsa-sha2-nistp256",
        "AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBEmKSENjQEezOmxkZMy7opKgwFB9nkt5YRrYMjNuG5N87uRgg6CLrbo5wAdT/y6v0mKV0U2w0WZ2YB/++Tpockg=",
    ),
    (
        "ssh-rsa",
        "AAAAB3NzaC1yc2EAAAADAQABAAABgQCj7ndNxQowgcQnjshcLrqPEiiphnt+VTTvDP6mHBL9j1aNUkY4Ue1gvwnGLVlOhGeYrnZaMgRK6+PKCUXaDbC7qtbW8gIkhL7aGCsOr/C56SJMy/BCZfxd1nWzAOxSDPgVsmerOBYfNqltV9/hWCqBywINIR+5dIg6JTJ72pcEpEjcYgXkE2YEFXV1JHnsKgbLWNlhScqb2UmyRkQyytRLtL+38TGxkxCflmO+5Z8CSSNY7GidjMIZ7Q4zMjA2n1nGrlTDkzwDCsw+wqFPGQA179cnfGWOWRVruj16z6XyvxvjJwbz0wQZ75XK5tKSb7FNyeIEs4TT4jk+S4dhPeAUC5y+bDYirYgM4GC7uEnztnZyaVWQ7B381AK4Qdrwt51ZqExKbQpTUNn+EjqoTwvqNj4kqx5QUCI0ThS/YkOxJCXmPUWZbhjpCg56i+2aB6CmK2JGhn57K5mj0MNdBXA4/WnwH6XoPWJzK5Nyu2zB3nAZp+S5hpQs+p1vN1/wsjk=",
    ),
];

/// Where Android keeps its CA certificates (hashed PEM files). The conscrypt APEX copy is
/// the live one on recent Android versions.
const ANDROID_CA_DIRS: &[&str] = &[
    "/apex/com.android.conscrypt/cacerts",
    "/system/etc/security/cacerts",
];

/// How to authenticate to the remote.
pub enum Auth {
    None,
    /// An SSH private key held in memory (OpenSSH or PEM text).
    SshKey {
        private_key: Zeroizing<String>,
        passphrase: Option<Zeroizing<String>>,
    },
    HttpsToken {
        username: String,
        token: Zeroizing<String>,
    },
}

impl fmt::Debug for Auth {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Auth::None => f.write_str("Auth::None"),
            Auth::SshKey { .. } => f.write_str("Auth::SshKey(..)"),
            Auth::HttpsToken { username, .. } => write!(f, "Auth::HttpsToken({username}, ..)"),
        }
    }
}

/// An extra trusted SSH host key, in the same form as a `known_hosts` line.
#[derive(Debug, Clone)]
pub struct KnownHost {
    pub host: String,
    /// For example `ssh-ed25519`.
    pub key_type: String,
    /// The base64 key blob.
    pub key_base64: String,
}

#[derive(Debug)]
pub struct GitOptions {
    pub auth: Auth,
    /// Directory of PEM CA certificates for HTTPS. On Android it defaults to the first
    /// system directory that exists. Certificates are read into libgit2's process-wide
    /// trust store, once per directory.
    pub ssl_cert_dir: Option<PathBuf>,
    /// Trusted SSH host keys in addition to the pinned GitHub keys.
    pub known_hosts: Vec<KnownHost>,
    /// The branch to clone, pull, push and fetch. `None` uses the remote's default branch on
    /// clone and the checked-out branch everywhere else. A repository that is on another
    /// branch than this one is refused rather than switched.
    pub branch: Option<String>,
}

impl Default for GitOptions {
    fn default() -> Self {
        GitOptions {
            auth: Auth::None,
            ssl_cert_dir: None,
            known_hosts: Vec::new(),
            branch: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PullOutcome {
    UpToDate,
    FastForwarded {
        from: Option<String>,
        to: String,
    },
    /// Local has commits the remote lacks; nothing to pull.
    Ahead,
    /// Both sides have new commits. The working tree was not touched.
    Diverged {
        local: String,
        remote: String,
    },
}

/// Result of `connect_remote`. Only `Connected` changes `origin`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConnectOutcome {
    Connected,
    /// The remote holds a password store with an unrelated history, on `branch`, or on
    /// several branches when `None`.
    OtherStore {
        branch: Option<String>,
    },
    /// The remote has other content with an unrelated history.
    NotEmpty,
    /// The same store, with new commits on both sides.
    Diverged,
    /// Several remote branches share the store's history and none is the obvious one.
    ChooseBranch,
    Cancelled,
}

/// Result of `clone_store`. `NoStore` and `ChooseBranch` leave no new folder behind.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloneOutcome {
    Cloned,
    /// The remote has no branch at all; the clone is there, on an unborn branch.
    Empty,
    /// The remote has branches, but none that was looked at holds a store.
    NoStore,
    /// Several branches hold a store and the default branch is not one of them.
    ChooseBranch,
}

/// Which of a remote's branches holds the password store.
enum StoreBranch {
    One(String),
    Several,
    Missing,
}

/// What one `connect_remote` call works with.
struct Connect<'a> {
    url: &'a str,
    opts: &'a GitOptions,
    cancelled: &'a dyn Fn() -> bool,
    /// Set once the remote may have received something.
    pushed: Cell<bool>,
}

/// Whether `tree` has a `.gpg-id` or an entry anywhere outside hidden folders.
fn tree_holds_store(repo: &git2::Repository, tree: &git2::Tree<'_>) -> Result<bool> {
    for entry in tree.iter() {
        let name = entry.name_bytes();
        match entry.kind() {
            Some(ObjectType::Blob) if name == b".gpg-id" || name.ends_with(b".gpg") => {
                return Ok(true);
            }
            Some(ObjectType::Tree)
                if !name.starts_with(b".")
                    && tree_holds_store(repo, &repo.find_tree(entry.id())?)? =>
            {
                return Ok(true);
            }
            _ => {}
        }
    }
    Ok(false)
}

/// What has to happen for a connected store and its remote to agree.
enum Step {
    Nothing,
    Push,
    FastForward(git2::Oid),
}

/// The branches a remote advertised, and the one its HEAD names.
struct Fetched {
    heads: Vec<(String, git2::Oid)>,
    default: Option<String>,
}

fn branch_heads(heads: &[git2::RemoteHead<'_>]) -> Vec<(String, git2::Oid)> {
    heads
        .iter()
        .filter_map(|head| {
            let name = head.name().strip_prefix(HEADS)?;
            Some((name.to_owned(), head.oid()))
        })
        .collect()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitInfo {
    pub id: String,
    pub summary: String,
}

/// The CA directory used when `GitOptions::ssl_cert_dir` is not set (Android only).
pub fn default_ssl_dir() -> Option<PathBuf> {
    if !cfg!(target_os = "android") {
        return None;
    }
    ANDROID_CA_DIRS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_dir())
}

fn apply_ssl(opts: &GitOptions) -> Result<()> {
    set_network_timeouts();
    if let Some(dir) = opts.ssl_cert_dir.clone().or_else(default_ssl_dir) {
        load_ca_dir(&dir)?;
    }
    Ok(())
}

static LOADED_CA_DIRS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// Serialises the git operations of this process that write to a repository. While it is
/// held, no other operation of this process is running, so any lock file found in the
/// repository was left behind by a process that was killed.
static GIT_WRITE: Mutex<()> = Mutex::new(());

fn git_write_guard() -> std::sync::MutexGuard<'static, ()> {
    GIT_WRITE.lock().unwrap_or_else(|e| e.into_inner())
}

/// Milliseconds libgit2 waits to connect to a remote, and for any single read or write on
/// the connection. Without them a dropped network leaves a push waiting forever.
const NETWORK_TIMEOUT_MS: i32 = 30_000;

static TIMEOUTS_SET: std::sync::Once = std::sync::Once::new();

fn set_network_timeouts() {
    TIMEOUTS_SET.call_once(|| {
        // SAFETY: these only set process-wide integers in libgit2, which `git2` initialises
        // before first use; the call happens before any network operation starts.
        unsafe {
            let _ = git2::opts::set_server_connect_timeout_in_milliseconds(NETWORK_TIMEOUT_MS);
            let _ = git2::opts::set_server_timeout_in_milliseconds(NETWORK_TIMEOUT_MS);
        }
    });
}

/// Remove `*.lock` files under `dir` (refs and their folders), returning how many went.
fn remove_locks_in(dir: &Path) -> usize {
    let Ok(read) = std::fs::read_dir(dir) else {
        return 0;
    };
    let mut removed = 0;
    for entry in read.flatten() {
        let path = entry.path();
        if path.is_dir() {
            removed += remove_locks_in(&path);
        } else if path.extension().is_some_and(|e| e == "lock")
            && std::fs::remove_file(&path).is_ok()
        {
            removed += 1;
        }
    }
    removed
}

/// Read every PEM certificate in `dir` into libgit2's OpenSSL trust store.
///
/// The Android build of vendored OpenSSL is configured `no-stdio`, so OpenSSL cannot open
/// files itself and `set_ssl_cert_dir` / `set_ssl_cert_file` always fail there. Parsing the
/// PEM from memory works, and libgit2 accepts X509 objects directly.
fn load_ca_dir(dir: &Path) -> Result<()> {
    let mut loaded = LOADED_CA_DIRS.lock().unwrap_or_else(|e| e.into_inner());
    if loaded.iter().any(|d| d == dir) {
        return Ok(());
    }
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.is_file())
        .collect();
    files.sort();

    libgit2_sys::init();
    let mut count = 0usize;
    for file in files {
        let Ok(pem) = std::fs::read(&file) else {
            continue;
        };
        let Ok(len) = i32::try_from(pem.len()) else {
            continue;
        };
        // SAFETY: the memory BIO borrows `pem`, which outlives it. Every X509 returned by
        // the PEM reader is owned by us; libgit2 takes its own reference when adding it, so
        // we free ours. libgit2 is initialised above, so its OpenSSL context exists.
        unsafe {
            let bio = openssl_sys::BIO_new_mem_buf(pem.as_ptr().cast(), len);
            if bio.is_null() {
                continue;
            }
            loop {
                let x509 = openssl_sys::PEM_read_bio_X509(
                    bio,
                    std::ptr::null_mut(),
                    None,
                    std::ptr::null_mut(),
                );
                if x509.is_null() {
                    break;
                }
                let rc = libgit2_sys::git_libgit2_opts(
                    libgit2_sys::GIT_OPT_ADD_SSL_X509_CERT as std::ffi::c_int,
                    x509.cast::<std::ffi::c_void>(),
                );
                openssl_sys::X509_free(x509);
                if rc == 0 {
                    count += 1;
                }
            }
            openssl_sys::BIO_free_all(bio);
            // Reaching the end of the data leaves a harmless "no start line" error behind.
            openssl_sys::ERR_clear_error();
        }
    }
    if count == 0 {
        return Err(Error::CaCerts(dir.display().to_string()));
    }
    loaded.push(dir.to_path_buf());
    Ok(())
}

fn host_key_trusted(host: &str, key_type: &str, blob: &[u8], extra: &[KnownHost]) -> bool {
    let matches = |t: &str, b64: &str| {
        t == key_type && STANDARD.decode(b64).is_ok_and(|expected| expected == blob)
    };
    if host.eq_ignore_ascii_case("github.com")
        && GITHUB_HOST_KEYS.iter().any(|(t, b)| matches(t, b))
    {
        return true;
    }
    extra
        .iter()
        .any(|k| k.host.eq_ignore_ascii_case(host) && matches(&k.key_type, &k.key_base64))
}

fn auth_error(message: &str) -> git2::Error {
    git2::Error::new(ErrorCode::Auth, git2::ErrorClass::Http, message)
}

fn callbacks<'a>(opts: &'a GitOptions) -> RemoteCallbacks<'a> {
    let mut cb = RemoteCallbacks::new();
    let mut tried = false;
    cb.credentials(move |_url, user, allowed| {
        let user = user.unwrap_or("git");
        if allowed == CredentialType::USERNAME {
            return Cred::username(user);
        }
        // libgit2 calls again after a failure; stop after one attempt instead of looping.
        if tried {
            return Err(auth_error("authentication failed"));
        }
        tried = true;
        match &opts.auth {
            Auth::SshKey {
                private_key,
                passphrase,
            } if allowed.contains(CredentialType::SSH_KEY) => Cred::ssh_key_from_memory(
                user,
                None,
                private_key,
                passphrase.as_ref().map(|p| p.as_str()),
            ),
            Auth::HttpsToken { username, token }
                if allowed.contains(CredentialType::USER_PASS_PLAINTEXT) =>
            {
                Cred::userpass_plaintext(username, token)
            }
            _ => Err(auth_error("no usable credentials configured")),
        }
    });
    cb.certificate_check(move |cert, host| {
        let Some(hostkey) = cert.as_hostkey() else {
            // TLS certificates are verified by OpenSSL against the CA directory.
            return Ok(CertificateCheckStatus::CertificatePassthrough);
        };
        let trusted = match (hostkey.hostkey_type(), hostkey.hostkey()) {
            (Some(t), Some(blob)) => host_key_trusted(host, t.name(), blob, &opts.known_hosts),
            _ => false,
        };
        if trusted {
            Ok(CertificateCheckStatus::CertificateOk)
        } else {
            Err(git2::Error::from_str(&format!(
                "SSH host key for {host} is not trusted"
            )))
        }
    });
    cb
}

/// The branches `url` advertises.
fn advertised_heads(url: &str, opts: &GitOptions) -> Result<Vec<(String, git2::Oid)>> {
    let mut remote = git2::Remote::create_detached(url)?;
    let connection = remote.connect_auth(Direction::Fetch, Some(callbacks(opts)), None)?;
    Ok(branch_heads(connection.list()?))
}

/// Clone `url` into `dest`.
pub fn clone(url: &str, dest: impl AsRef<Path>, opts: &GitOptions) -> Result<Repo> {
    apply_ssl(opts)?;
    let mut fo = FetchOptions::new();
    fo.remote_callbacks(callbacks(opts));
    let mut builder = RepoBuilder::new();
    builder.fetch_options(fo);
    if let Some(branch) = opts.branch.as_deref().filter(|b| !b.is_empty()) {
        // libgit2 cannot check out a branch of an empty remote, so ask what is there first.
        // Refusing here also means that nothing is written to `dest`.
        let heads = advertised_heads(url, opts)?;
        if heads.iter().any(|(name, _)| name == branch) {
            builder.branch(branch);
        } else if !heads.is_empty() {
            return Err(Error::InvalidInput(format!(
                "the remote has no branch {branch}"
            )));
        }
    }
    let inner = builder.clone(url, dest.as_ref())?;
    // Cloning an empty remote leaves an unborn HEAD named by the machine's
    // `init.defaultBranch` (often `master`), not by the remote. Pin it so the first push
    // lands on the branch the app, and the remote's HEAD, use.
    if inner
        .head()
        .is_err_and(|e| e.code() == ErrorCode::UnbornBranch)
    {
        let wanted = opts
            .branch
            .as_deref()
            .filter(|b| !b.is_empty())
            .unwrap_or(DEFAULT_BRANCH);
        inner.set_head(&format!("{HEADS}{wanted}"))?;
    }
    Ok(Repo { inner })
}

/// Clone the password store at `url` into `dest`.
///
/// With `opts.branch` that branch is cloned, and a missing one fails as in `clone`. Without it
/// the default branch is checked out when it holds a store, and else the only branch that
/// does, also when the remote's HEAD names no existing branch. A `dest` that did not exist is
/// only left behind for `Cloned` and `Empty`.
pub fn clone_store(url: &str, dest: impl AsRef<Path>, opts: &GitOptions) -> Result<CloneOutcome> {
    let dest = dest.as_ref();
    let existed = dest.try_exists()?;
    let named = opts.branch.as_deref().is_some_and(|b| !b.is_empty());
    let result = clone(url, dest, opts).and_then(|repo| repo.check_out_store(named));
    if !existed && !matches!(result, Ok(CloneOutcome::Cloned | CloneOutcome::Empty)) {
        let _ = std::fs::remove_dir_all(dest);
    }
    result
}

/// The checked-out branch of the repository at `path`, or `None` when it is not a git
/// repository or HEAD is detached. An unborn branch still has a name.
pub fn current_branch(path: impl AsRef<Path>) -> Option<String> {
    Repo::open(path).ok()?.branch().ok()
}

/// Unix time (seconds) of the latest commit that changed `<entry_name>.gpg`, walking back
/// from HEAD and stopping at the first commit whose version of the file differs from its
/// first parent's (or that adds it). `None` when the path is not a git repository, nothing
/// is committed, or the entry is not in the latest commit.
pub fn entry_last_changed(path: impl AsRef<Path>, entry_name: &str) -> Option<i64> {
    let repo = git2::Repository::open(path).ok()?;
    let file = PathBuf::from(format!("{entry_name}.gpg"));
    let head = repo.head().ok()?.peel_to_commit().ok()?;
    head.tree().ok()?.get_path(&file).ok()?;

    let mut walk = repo.revwalk().ok()?;
    walk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME)
        .ok()?;
    walk.push(head.id()).ok()?;
    for oid in walk {
        let commit = repo.find_commit(oid.ok()?).ok()?;
        let here = commit.tree().ok()?.get_path(&file).ok().map(|e| e.id());
        let before = match commit.parent(0) {
            Ok(parent) => parent.tree().ok()?.get_path(&file).ok().map(|e| e.id()),
            Err(_) => None,
        };
        if here != before {
            return Some(commit.time().seconds());
        }
    }
    None
}

pub struct Repo {
    inner: git2::Repository,
}

/// Name and email for commits made by the core.
#[derive(Debug, Clone)]
pub struct Author {
    pub name: String,
    pub email: String,
}

/// How a local repository stands against `origin` after the last fetch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncStatus {
    /// Commits on the local branch that the remote branch lacks.
    pub ahead: usize,
    /// Commits on the remote branch that the local branch lacks.
    pub behind: usize,
    /// False when the remote has no branch of this name yet (nothing to compare with).
    pub has_upstream: bool,
    /// Unix time (seconds) of the last successful fetch, pull or push, if any.
    pub last_sync: Option<i64>,
}

const LAST_SYNC_FILE: &str = "zarkey-last-sync";

fn now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

/// Create a new repository at `path` on branch `main` and make an initial commit of every
/// file already there.
pub fn init(path: impl AsRef<Path>, author: &Author) -> Result<Repo> {
    let mut init = git2::RepositoryInitOptions::new();
    init.initial_head(DEFAULT_BRANCH);
    git2::Repository::init_opts(path.as_ref(), &init)?;
    commit_initial(path, author)
}

/// Commit the first files of a new store in the repository at `path`.
pub(crate) fn commit_initial(path: impl AsRef<Path>, author: &Author) -> Result<Repo> {
    let repo = Repo::open(path)?;
    repo.commit_all("Initialize password store", &author.name, &author.email)?;
    Ok(repo)
}

/// Whether the directory holds only the `.git` of a repository without any commit, which is
/// what cloning an empty remote leaves.
pub fn is_empty_clone(path: &Path) -> Result<bool> {
    if !path.is_dir() {
        return Ok(false);
    }
    for item in std::fs::read_dir(path)? {
        let item = item?;
        if item.file_name() != ".git" || !item.file_type()?.is_dir() {
            return Ok(false);
        }
    }
    let Ok(repo) = git2::Repository::open(path) else {
        return Ok(false);
    };
    let unborn = repo
        .head()
        .is_err_and(|e| e.code() == ErrorCode::UnbornBranch);
    Ok(unborn && repo.references()?.next().is_none())
}

impl Repo {
    fn last_sync_path(&self) -> PathBuf {
        self.inner.path().join(LAST_SYNC_FILE)
    }

    /// Remove the lock files a killed process left in this repository (`index.lock`,
    /// `HEAD.lock`, `shallow.lock` and ref locks). Call it only while holding `GIT_WRITE`.
    /// Returns how many files were removed.
    fn clear_stale_locks(&self) -> usize {
        let git_dir = self.inner.path();
        let mut removed = 0;
        for name in ["index.lock", "HEAD.lock", "shallow.lock"] {
            if std::fs::remove_file(git_dir.join(name)).is_ok() {
                removed += 1;
            }
        }
        removed + remove_locks_in(&git_dir.join("refs"))
    }

    /// Record a successful sync. A failure to write the marker never fails the sync itself.
    fn mark_synced(&self) {
        let _ = std::fs::write(self.last_sync_path(), format!("{}\n", now_unix()));
    }

    /// Unix time of the last successful fetch, pull or push, from `.git/zarkey-last-sync`.
    pub fn last_sync(&self) -> Option<i64> {
        std::fs::read_to_string(self.last_sync_path())
            .ok()
            .and_then(|text| text.trim().parse().ok())
    }

    /// Ahead and behind counts against the remote branch as of the last fetch. No network.
    pub fn sync_status(&self) -> Result<SyncStatus> {
        let branch = self.branch()?;
        let remote = match self
            .inner
            .refname_to_id(&format!("refs/remotes/{REMOTE}/{branch}"))
        {
            Ok(oid) => Some(oid),
            Err(e) if e.code() == ErrorCode::NotFound => None,
            Err(e) => return Err(e.into()),
        };
        let local = self.local_oid(&branch)?;
        let (ahead, behind, has_upstream) = match (local, remote) {
            (Some(local), Some(remote)) => {
                let (ahead, behind) = self.inner.graph_ahead_behind(local, remote)?;
                (ahead, behind, true)
            }
            (None, Some(remote)) => {
                let mut walk = self.inner.revwalk()?;
                walk.push(remote)?;
                (0, walk.count(), true)
            }
            (Some(local), None) => {
                let mut walk = self.inner.revwalk()?;
                walk.push(local)?;
                (walk.count(), 0, false)
            }
            (None, None) => (0, 0, false),
        };
        Ok(SyncStatus {
            ahead,
            behind,
            has_upstream,
            last_sync: self.last_sync(),
        })
    }

    /// Fetch `origin` (updating the remote-tracking branch only) and return the status.
    /// A remote that does not have the branch yet counts as a successful fetch.
    pub fn fetch_status(&self, opts: &GitOptions) -> Result<SyncStatus> {
        apply_ssl(opts)?;
        let _guard = git_write_guard();
        self.clear_stale_locks();
        let branch = self.target_branch(opts)?;
        let mut fo = FetchOptions::new();
        fo.remote_callbacks(callbacks(opts));
        let fetched = self.inner.find_remote(REMOTE)?.fetch(
            &[format!("+{HEADS}{branch}:refs/remotes/{REMOTE}/{branch}")],
            Some(&mut fo),
            None,
        );
        match fetched {
            Ok(()) => {}
            // The remote has no branch of this name yet (for example an empty repository).
            Err(e) if e.code() == ErrorCode::NotFound => {}
            Err(e) => return Err(e.into()),
        }
        self.mark_synced();
        self.sync_status()
    }

    /// The URL of `origin`, or `None` when the repository has no such remote.
    pub fn remote_url(&self) -> Result<Option<String>> {
        match self.inner.find_remote(REMOTE) {
            Ok(remote) => Ok(remote.url().ok().map(str::to_owned)),
            Err(e) if e.code() == ErrorCode::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    /// Set the URL of `origin`, creating the remote or replacing the existing one.
    pub fn set_remote(&self, url: &str) -> Result<()> {
        if url.trim().is_empty() {
            return Err(Error::InvalidInput("remote url is empty".to_owned()));
        }
        match self.inner.find_remote(REMOTE) {
            Ok(_) => self.inner.remote_set_url(REMOTE, url)?,
            Err(e) if e.code() == ErrorCode::NotFound => {
                self.inner.remote(REMOTE, url)?;
            }
            Err(e) => return Err(e.into()),
        }
        Ok(())
    }

    pub fn open(path: impl AsRef<Path>) -> Result<Repo> {
        Ok(Repo {
            inner: git2::Repository::open(path)?,
        })
    }

    pub fn path(&self) -> &Path {
        self.inner.workdir().unwrap_or_else(|| self.inner.path())
    }

    /// The current HEAD commit, or `None` on an unborn branch.
    pub fn head_commit(&self) -> Result<Option<CommitInfo>> {
        match self.inner.head() {
            Ok(head) => {
                let commit = head.peel_to_commit()?;
                Ok(Some(CommitInfo {
                    id: commit.id().to_string(),
                    summary: commit.summary()?.unwrap_or_default().to_owned(),
                }))
            }
            Err(e) if e.code() == ErrorCode::UnbornBranch => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    /// The checked-out branch name.
    pub fn branch(&self) -> Result<String> {
        let head = self.inner.find_reference("HEAD")?;
        head.symbolic_target()?
            .and_then(|t| t.strip_prefix(HEADS))
            .map(str::to_owned)
            .ok_or(Error::DetachedHead)
    }

    /// The branch an operation works on: `opts.branch`, which must be the checked-out one,
    /// or else the checked-out branch.
    fn target_branch(&self, opts: &GitOptions) -> Result<String> {
        let head = self.branch()?;
        match opts.branch.as_deref().filter(|b| !b.is_empty()) {
            Some(wanted) if wanted != head => Err(Error::InvalidInput(format!(
                "the store is on branch {head}, not {wanted}"
            ))),
            _ => Ok(head),
        }
    }

    fn local_oid(&self, branch: &str) -> Result<Option<git2::Oid>> {
        match self.inner.refname_to_id(&format!("{HEADS}{branch}")) {
            Ok(oid) => Ok(Some(oid)),
            Err(e) if e.code() == ErrorCode::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    /// Fetch `origin` and fast-forward the current branch. Never merges or rebases.
    pub fn pull(&self, opts: &GitOptions) -> Result<PullOutcome> {
        apply_ssl(opts)?;
        let _guard = git_write_guard();
        self.clear_stale_locks();
        let branch = self.target_branch(opts)?;
        let remote_ref = format!("refs/remotes/{REMOTE}/{branch}");
        let mut fo = FetchOptions::new();
        fo.remote_callbacks(callbacks(opts));
        let mut origin = self.inner.find_remote(REMOTE)?;
        let failed = origin
            .fetch(
                &[format!("+{HEADS}{branch}:{remote_ref}")],
                Some(&mut fo),
                None,
            )
            .err();
        // A missing branch is NotFound or a silent success, so the advertised heads decide.
        let heads = match (failed, origin.list()) {
            (Some(e), _) if e.code() != ErrorCode::NotFound => return Err(e.into()),
            (_, Ok(heads)) => branch_heads(heads),
            (failed, Err(e)) => return Err(failed.unwrap_or(e).into()),
        };
        let local = self.local_oid(&branch)?;
        if !heads.iter().any(|(name, _)| *name == branch) {
            // A tracking ref left from an earlier fetch no longer describes the remote.
            match self.inner.find_reference(&remote_ref) {
                Ok(mut stale) => stale.delete()?,
                Err(e) if e.code() == ErrorCode::NotFound => {}
                Err(e) => return Err(e.into()),
            }
            if !heads.is_empty() {
                return Err(Error::InvalidInput(format!(
                    "the remote has no branch {branch}"
                )));
            }
            self.mark_synced();
            return Ok(match local {
                Some(_) => PullOutcome::Ahead,
                None => PullOutcome::UpToDate,
            });
        }
        self.mark_synced();
        let remote = self.inner.refname_to_id(&remote_ref)?;

        if let Some(local) = local {
            if local == remote {
                return Ok(PullOutcome::UpToDate);
            }
            let (ahead, behind) = self.inner.graph_ahead_behind(local, remote)?;
            if behind == 0 {
                return Ok(PullOutcome::Ahead);
            }
            if ahead > 0 {
                return Ok(PullOutcome::Diverged {
                    local: local.to_string(),
                    remote: remote.to_string(),
                });
            }
        }

        self.fast_forward(&branch, remote)?;
        Ok(PullOutcome::FastForwarded {
            from: local.map(|o| o.to_string()),
            to: remote.to_string(),
        })
    }

    /// Move the working tree and `branch` to `to`, which the caller knows is a descendant.
    fn fast_forward(&self, branch: &str, to: git2::Oid) -> Result<()> {
        // Safe checkout first: it refuses, without changes, if local edits would be lost.
        let target = self.inner.find_object(to, None)?;
        self.inner
            .checkout_tree(&target, Some(CheckoutBuilder::new().safe()))?;
        self.inner.reference(
            &format!("{HEADS}{branch}"),
            to,
            true,
            "zarkey pull: fast-forward",
        )?;
        Ok(())
    }

    /// Delete every ref under `prefix`, which ends with `/`.
    fn delete_refs(&self, prefix: &str) -> Result<()> {
        let mut names = Vec::new();
        for reference in self.inner.references()? {
            let reference = reference?;
            if let Ok(name) = reference.name()
                && name.starts_with(prefix)
            {
                names.push(name.to_owned());
            }
        }
        for name in names {
            self.inner.find_reference(&name)?.delete()?;
        }
        Ok(())
    }

    /// Stage every change (including deletions) and commit. Returns the new commit id,
    /// or `None` when nothing changed.
    pub fn commit_all(
        &self,
        message: &str,
        author_name: &str,
        author_email: &str,
    ) -> Result<Option<String>> {
        let _guard = git_write_guard();
        self.commit_locked(message, author_name, author_email)
    }

    /// `commit_all` for a caller that already holds `GIT_WRITE`.
    fn commit_locked(
        &self,
        message: &str,
        author_name: &str,
        author_email: &str,
    ) -> Result<Option<String>> {
        self.clear_stale_locks();
        let mut index = self.inner.index()?;
        crate::store::remove_stale_temp_files(self.path());
        // Skip temp files (callback returns 1), and drop any that were committed earlier.
        let mut skip_tmp = |path: &Path, _spec: &[u8]| -> i32 { i32::from(is_temp_file(path)) };
        index.add_all(["*"], IndexAddOption::DEFAULT, Some(&mut skip_tmp))?;
        index.update_all(["*"], Some(&mut skip_tmp))?;
        let tracked_tmp: Vec<PathBuf> = index
            .iter()
            .filter_map(|e| String::from_utf8(e.path).ok())
            .map(PathBuf::from)
            .filter(|p| is_temp_file(p))
            .collect();
        for p in tracked_tmp {
            index.remove_path(&p)?;
        }
        index.write()?;
        let tree_id = index.write_tree()?;

        let parent = match self.inner.head() {
            Ok(head) => Some(head.peel_to_commit()?),
            Err(e) if e.code() == ErrorCode::UnbornBranch => None,
            Err(e) => return Err(e.into()),
        };
        let unchanged = match &parent {
            Some(p) => p.tree_id() == tree_id,
            None => index.is_empty(),
        };
        if unchanged {
            return Ok(None);
        }

        let tree = self.inner.find_tree(tree_id)?;
        let sig = Signature::now(author_name, author_email)?;
        let parents: Vec<&git2::Commit<'_>> = parent.iter().collect();
        let id = self
            .inner
            .commit(Some("HEAD"), &sig, &sig, message, &tree, &parents)?;
        Ok(Some(id.to_string()))
    }

    /// Push the current branch to `origin`. Remote-side rejections become errors.
    pub fn push(&self, opts: &GitOptions) -> Result<()> {
        apply_ssl(opts)?;
        let _guard = git_write_guard();
        self.clear_stale_locks();
        let branch = self.target_branch(opts)?;
        self.push_locked(&branch, opts)
    }

    fn push_locked(&self, branch: &str, opts: &GitOptions) -> Result<()> {
        let rejections: RefCell<Vec<String>> = RefCell::new(Vec::new());
        {
            let mut cb = callbacks(opts);
            // libgit2 reports success for the push itself even when the remote refuses a ref.
            cb.push_update_reference(|name, status| {
                if let Some(msg) = status {
                    rejections.borrow_mut().push(format!("{name}: {msg}"));
                }
                Ok(())
            });
            let mut po = PushOptions::new();
            po.remote_callbacks(cb);
            self.inner
                .find_remote(REMOTE)?
                .push(&[format!("{HEADS}{branch}:{HEADS}{branch}")], Some(&mut po))?;
        }
        let rejections = rejections.into_inner();
        if rejections.is_empty() {
            self.mark_synced();
            Ok(())
        } else {
            Err(Error::PushRejected(rejections.join("; ")))
        }
    }

    /// Fetch every branch of `url` into `CONNECT_REFS`, without touching `origin`.
    fn fetch_all(&self, url: &str, opts: &GitOptions) -> Result<Fetched> {
        let mut remote = self.inner.remote_anonymous(url)?;
        let mut fo = FetchOptions::new();
        fo.remote_callbacks(callbacks(opts));
        fo.download_tags(AutotagOption::None);
        remote.fetch(&[format!("+{HEADS}*:{CONNECT_REFS}*")], Some(&mut fo), None)?;
        let heads = branch_heads(remote.list()?);
        // Fails when the remote's HEAD names no existing branch.
        let default = remote.default_branch().ok().and_then(|buf| {
            buf.as_str()
                .ok()
                .and_then(|name| name.strip_prefix(HEADS))
                .map(str::to_owned)
        });
        Ok(Fetched { heads, default })
    }

    fn holds_store(&self, commit: git2::Oid) -> Result<bool> {
        tree_holds_store(&self.inner, &self.inner.find_commit(commit)?.tree()?)
    }

    /// The default branch if it holds a store, else the only branch that does.
    fn store_branch(
        &self,
        heads: &[(String, git2::Oid)],
        default: Option<&str>,
    ) -> Result<StoreBranch> {
        if let Some((name, oid)) = heads.iter().find(|(n, _)| Some(n.as_str()) == default)
            && self.holds_store(*oid)?
        {
            return Ok(StoreBranch::One(name.clone()));
        }
        let mut found = StoreBranch::Missing;
        for (name, oid) in heads {
            if self.holds_store(*oid)? {
                if matches!(found, StoreBranch::One(_)) {
                    return Ok(StoreBranch::Several);
                }
                found = StoreBranch::One(name.clone());
            }
        }
        Ok(found)
    }

    /// The branches of `origin` as of the last fetch.
    fn tracking_heads(&self) -> Result<Vec<(String, git2::Oid)>> {
        let prefix = format!("refs/remotes/{REMOTE}/");
        let mut heads = Vec::new();
        for reference in self.inner.references()? {
            let reference = reference?;
            if let Ok(name) = reference.name()
                && let Some(branch) = name.strip_prefix(&prefix)
                && branch != "HEAD"
                && let Some(oid) = reference.target()
            {
                heads.push((branch.to_owned(), oid));
            }
        }
        Ok(heads)
    }

    /// Leave a fresh clone on the branch that holds the store. With `named`, the branch is
    /// the one already checked out.
    fn check_out_store(&self, named: bool) -> Result<CloneOutcome> {
        let heads = self.tracking_heads()?;
        if heads.is_empty() {
            return Ok(CloneOutcome::Empty);
        }
        // Unborn when the remote's HEAD names no existing branch.
        let current = match self.inner.head() {
            Ok(head) => Some((self.branch().ok(), head.peel_to_commit()?.id())),
            Err(e) if e.code() == ErrorCode::UnbornBranch => None,
            Err(e) => return Err(e.into()),
        };
        if named {
            return Ok(match current {
                Some((_, oid)) if self.holds_store(oid)? => CloneOutcome::Cloned,
                _ => CloneOutcome::NoStore,
            });
        }
        let current = current.and_then(|(name, _)| name);
        Ok(match self.store_branch(&heads, current.as_deref())? {
            StoreBranch::One(name) => {
                if current.as_deref() != Some(name.as_str())
                    && let Some((_, oid)) = heads.iter().find(|(n, _)| *n == name)
                {
                    self.check_out(&name, *oid)?;
                }
                CloneOutcome::Cloned
            }
            StoreBranch::Several => CloneOutcome::ChooseBranch,
            StoreBranch::Missing => CloneOutcome::NoStore,
        })
    }

    /// Create `branch` at `commit`, tracking `origin`, and check it out in a fresh clone.
    fn check_out(&self, branch: &str, commit: git2::Oid) -> Result<()> {
        let target = self.inner.find_object(commit, None)?;
        // Before HEAD moves, so that files of the previous branch are removed.
        self.inner
            .checkout_tree(&target, Some(CheckoutBuilder::new().force()))?;
        self.inner
            .reference(&format!("{HEADS}{branch}"), commit, true, "zarkey clone")?;
        self.inner.set_head(&format!("{HEADS}{branch}"))?;
        self.inner
            .find_branch(branch, BranchType::Local)?
            .set_upstream(Some(&format!("{REMOTE}/{branch}")))?;
        Ok(())
    }

    /// Rename the checked-out branch `from` to `to`, HEAD included. Returns where a branch
    /// `to` that this replaced pointed.
    fn rename_branch(&self, from: &str, to: &str) -> Result<Option<git2::Oid>> {
        let replaced = self.local_oid(to)?;
        if let (Some(old), Some(tip)) = (replaced, self.local_oid(from)?)
            && old != tip
            && !self.inner.graph_descendant_of(tip, old)?
        {
            return Err(Error::InvalidInput(format!(
                "the store already has a branch {to} with other changes"
            )));
        }
        self.inner
            .find_branch(from, BranchType::Local)?
            .rename(to, true)?;
        Ok(replaced)
    }

    fn undo_rename(&self, from: &str, to: &str, replaced: Option<git2::Oid>) -> Result<()> {
        self.inner
            .find_branch(to, BranchType::Local)?
            .rename(from, true)?;
        if let Some(old) = replaced {
            self.inner
                .reference(&format!("{HEADS}{to}"), old, true, "zarkey connect: undo")?;
        }
        Ok(())
    }

    /// Compare the remote with the local `branch` and connect them when nothing is at risk.
    fn connect_locked(
        &self,
        job: &Connect<'_>,
        branch: &str,
        wanted: Option<&str>,
    ) -> Result<ConnectOutcome> {
        let fetched = self.fetch_all(job.url, job.opts)?;
        if (job.cancelled)() {
            return Ok(ConnectOutcome::Cancelled);
        }
        let local = self.local_oid(branch)?;

        if fetched.heads.is_empty() {
            let step = local.map_or(Step::Nothing, |_| Step::Push);
            return self.attach(job, branch, branch, step);
        }

        let wanted = match wanted {
            Some(wanted) => Some(
                fetched
                    .heads
                    .iter()
                    .find(|(name, _)| name == wanted)
                    .ok_or_else(|| {
                        Error::InvalidInput(format!("the remote has no branch {wanted}"))
                    })?,
            ),
            None => None,
        };

        // The remote branches to compare with that share history with the store.
        let mut shared: Vec<(&str, git2::Oid)> = Vec::new();
        if let Some(local) = local {
            for (name, oid) in &fetched.heads {
                if wanted.is_some_and(|(w, _)| w != name) {
                    continue;
                }
                match self.inner.merge_base(local, *oid) {
                    Ok(_) => shared.push((name, *oid)),
                    Err(e) if e.code() == ErrorCode::NotFound => {}
                    Err(e) => return Err(e.into()),
                }
            }
        }
        let find = |wanted: &str| shared.iter().find(|(name, _)| *name == wanted).copied();
        let chosen = find(branch)
            .or_else(|| fetched.default.as_deref().and_then(find))
            .or(match shared[..] {
                [only] => Some(only),
                _ => None,
            });

        if let (Some(local), Some((target, remote))) = (local, chosen) {
            let step = if remote == local {
                Step::Nothing
            } else {
                match self.inner.graph_ahead_behind(local, remote)? {
                    (_, 0) => Step::Push,
                    (0, _) => Step::FastForward(remote),
                    _ => return Ok(ConnectOutcome::Diverged),
                }
            };
            return self.attach(job, branch, target, step);
        }
        if !shared.is_empty() {
            return Ok(ConnectOutcome::ChooseBranch);
        }

        // Nothing in common: say what the remote holds instead.
        if let Some((name, oid)) = wanted {
            return Ok(if self.holds_store(*oid)? {
                ConnectOutcome::OtherStore {
                    branch: Some(name.clone()),
                }
            } else {
                ConnectOutcome::NotEmpty
            });
        }
        Ok(
            match self.store_branch(&fetched.heads, fetched.default.as_deref())? {
                StoreBranch::One(name) => ConnectOutcome::OtherStore { branch: Some(name) },
                StoreBranch::Several => ConnectOutcome::OtherStore { branch: None },
                StoreBranch::Missing => ConnectOutcome::NotEmpty,
            },
        )
    }

    /// Point `origin` at the remote, give the local `branch` the name `target` and run `step`,
    /// putting `origin` and the name back if that fails.
    fn attach(
        &self,
        job: &Connect<'_>,
        branch: &str,
        target: &str,
        step: Step,
    ) -> Result<ConnectOutcome> {
        if (job.cancelled)() {
            return Ok(ConnectOutcome::Cancelled);
        }
        let previous = self.remote_url()?;
        self.set_remote(job.url)?;
        let renamed = target != branch;
        let done = (|| {
            let replaced = if renamed {
                self.rename_branch(branch, target)?
            } else {
                None
            };
            let done = match step {
                Step::Nothing => Ok(()),
                Step::Push => {
                    job.pushed.set(true);
                    self.push_locked(target, job.opts)
                }
                Step::FastForward(to) => self.fast_forward(target, to),
            };
            if done.is_err() && renamed {
                self.undo_rename(branch, target, replaced)?;
            }
            done
        })();
        if let Err(e) = done {
            match &previous {
                Some(old) => self.inner.remote_set_url(REMOTE, old)?,
                None => self.inner.remote_delete(REMOTE)?,
            }
            return Err(e);
        }
        // Both sides now agree. Failing to note that must not report the connection as failed.
        if previous.as_deref() != Some(job.url) {
            let _ = self.delete_refs(&format!("refs/remotes/{REMOTE}/"));
        } else if renamed
            && let Ok(mut stale) = self
                .inner
                .find_reference(&format!("refs/remotes/{REMOTE}/{branch}"))
        {
            let _ = stale.delete();
        }
        if let Ok(Some(head)) = self.local_oid(target) {
            let _ = self.inner.reference(
                &format!("refs/remotes/{REMOTE}/{target}"),
                head,
                true,
                "zarkey connect",
            );
        }
        if renamed && let Ok(mut local) = self.inner.find_branch(target, BranchType::Local) {
            let _ = local.set_upstream(Some(&format!("{REMOTE}/{target}")));
        }
        self.mark_synced();
        Ok(ConnectOutcome::Connected)
    }
}

/// Connect the store directory at `path` to the remote at `url` without losing data on either
/// side. Uncommitted changes are committed first. `origin` changes only on `Connected`, and
/// nothing is ever force-pushed.
///
/// `branch` names the remote branch to use (blank means none). The local branch takes the name
/// of the remote branch it shares history with. `cancelled` is asked before anything is
/// changed, after the fetch and before the push; once a push has started the real result is
/// returned. A directory that is not a git repository yet becomes one, and stays one only when
/// the result is `Connected` or a push was attempted.
pub fn connect_remote(
    path: impl AsRef<Path>,
    url: &str,
    author: &Author,
    opts: &GitOptions,
    branch: Option<&str>,
    cancelled: &dyn Fn() -> bool,
) -> Result<ConnectOutcome> {
    if url.trim().is_empty() {
        return Err(Error::InvalidInput("remote url is empty".to_owned()));
    }
    let path = path.as_ref();
    if !path.is_dir() {
        return Err(Error::StoreNotFound(path.display().to_string()));
    }
    apply_ssl(opts)?;
    let _guard = git_write_guard();
    if cancelled() {
        return Ok(ConnectOutcome::Cancelled);
    }
    let wanted = branch.map(str::trim).filter(|b| !b.is_empty());
    let job = Connect {
        url,
        opts,
        cancelled,
        pushed: Cell::new(false),
    };
    let git_dir = path.join(".git");
    let created = match std::fs::symlink_metadata(&git_dir) {
        Ok(_) => false,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => true,
        Err(e) => return Err(e.into()),
    };

    let result = (|| {
        let repo = if created {
            let mut init = git2::RepositoryInitOptions::new();
            init.initial_head(DEFAULT_BRANCH);
            Repo {
                inner: git2::Repository::init_opts(path, &init)?,
            }
        } else {
            Repo::open(path)?
        };
        // Before committing, so that a detached HEAD is refused untouched.
        let branch = repo.target_branch(opts)?;
        let message = if created {
            "Initialize password store"
        } else {
            "Update password store"
        };
        repo.commit_locked(message, &author.name, &author.email)?;
        repo.delete_refs(CONNECT_REFS)?;
        let outcome = repo.connect_locked(&job, &branch, wanted);
        let cleared = repo.delete_refs(CONNECT_REFS);
        let outcome = outcome?;
        // Once connected, a leftover temporary ref is not worth reporting.
        if outcome != ConnectOutcome::Connected {
            cleared?;
        }
        Ok(outcome)
    })();

    // The remote may hold the new commit even when the push reported an error: keeping the
    // repository lets a retry find that history.
    if created && !job.pushed.get() && !matches!(result, Ok(ConnectOutcome::Connected)) {
        let _ = std::fs::remove_dir_all(&git_dir);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn github_ed25519() -> Vec<u8> {
        STANDARD.decode(GITHUB_HOST_KEYS[0].1).unwrap_or_default()
    }

    #[test]
    fn pinned_github_key_is_trusted() {
        let blob = github_ed25519();
        assert!(!blob.is_empty());
        assert!(host_key_trusted("github.com", "ssh-ed25519", &blob, &[]));
        assert!(host_key_trusted("GitHub.com", "ssh-ed25519", &blob, &[]));
    }

    #[test]
    fn github_key_is_not_trusted_for_other_hosts_or_types() {
        let blob = github_ed25519();
        assert!(!host_key_trusted("evil.example", "ssh-ed25519", &blob, &[]));
        assert!(!host_key_trusted("github.com", "ssh-rsa", &blob, &[]));
    }

    #[test]
    fn changed_key_is_rejected() {
        let mut blob = github_ed25519();
        if let Some(last) = blob.last_mut() {
            *last ^= 1;
        }
        assert!(!host_key_trusted("github.com", "ssh-ed25519", &blob, &[]));
    }

    #[test]
    fn extra_known_hosts_are_honoured() {
        let extra = [KnownHost {
            host: "git.example".into(),
            key_type: "ssh-ed25519".into(),
            key_base64: STANDARD.encode(b"some-key-blob"),
        }];
        assert!(host_key_trusted(
            "git.example",
            "ssh-ed25519",
            b"some-key-blob",
            &extra
        ));
        assert!(!host_key_trusted(
            "git.example",
            "ssh-ed25519",
            b"other",
            &extra
        ));
    }
}
