//! Git calls that take a [`GitAuth`] (none, SSH key or HTTPS token) instead of only an SSH
//! key, plus the `origin` remote helpers. The older SSH-only functions stay as they are.

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

use zarkey_core::git::{self, Auth, Author, GitOptions, PullOutcome, Repo};
use zeroize::Zeroizing;

use crate::{
    COMMIT_AUTHOR_EMAIL, COMMIT_AUTHOR_NAME, FfiResult, SyncStatus, blocking, outcome_name,
    sync_view,
};

/// How to authenticate to the remote. `Https` suits a token such as a GitHub personal access
/// token (use any username, for example `x-access-token`).
#[derive(Clone, uniffi::Enum)]
pub enum GitAuth {
    None,
    Ssh {
        private_key: String,
        passphrase: Option<String>,
    },
    Https {
        username: String,
        token: String,
    },
}

impl std::fmt::Debug for GitAuth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            GitAuth::None => f.write_str("GitAuth::None"),
            GitAuth::Ssh { .. } => f.write_str("GitAuth::Ssh(..)"),
            GitAuth::Https { username, .. } => write!(f, "GitAuth::Https({username}, ..)"),
        }
    }
}

impl From<GitAuth> for Auth {
    fn from(auth: GitAuth) -> Self {
        match auth {
            GitAuth::None => Auth::None,
            GitAuth::Ssh {
                private_key,
                passphrase,
            } => Auth::SshKey {
                private_key: Zeroizing::new(private_key),
                passphrase: passphrase.map(Zeroizing::new),
            },
            GitAuth::Https { username, token } => Auth::HttpsToken {
                username,
                token: Zeroizing::new(token),
            },
        }
    }
}

pub(crate) fn git_options_for(auth: GitAuth) -> GitOptions {
    GitOptions {
        auth: auth.into(),
        ..GitOptions::default()
    }
}

/// Result of `connect_remote`. Only `Connected` changes `origin`.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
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

impl From<git::ConnectOutcome> for ConnectOutcome {
    fn from(outcome: git::ConnectOutcome) -> Self {
        match outcome {
            git::ConnectOutcome::Connected => ConnectOutcome::Connected,
            git::ConnectOutcome::OtherStore { branch } => ConnectOutcome::OtherStore { branch },
            git::ConnectOutcome::NotEmpty => ConnectOutcome::NotEmpty,
            git::ConnectOutcome::Diverged => ConnectOutcome::Diverged,
            git::ConnectOutcome::ChooseBranch => ConnectOutcome::ChooseBranch,
            git::ConnectOutcome::Cancelled => ConnectOutcome::Cancelled,
        }
    }
}

/// Result of `clone_store_from`. `NoStore` and `ChooseBranch` leave no new folder behind.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum CloneOutcome {
    Cloned,
    /// The remote has no branch at all; the clone is there, on an unborn branch.
    Empty,
    /// The remote has branches, but none that was looked at holds a store.
    NoStore,
    /// Several branches hold a store and the default branch is not one of them.
    ChooseBranch,
}

impl From<git::CloneOutcome> for CloneOutcome {
    fn from(outcome: git::CloneOutcome) -> Self {
        match outcome {
            git::CloneOutcome::Cloned => CloneOutcome::Cloned,
            git::CloneOutcome::Empty => CloneOutcome::Empty,
            git::CloneOutcome::NoStore => CloneOutcome::NoStore,
            git::CloneOutcome::ChooseBranch => CloneOutcome::ChooseBranch,
        }
    }
}

/// Stops a running `connect_remote` before it uploads anything. May be set from any thread.
#[derive(Debug, Default, uniffi::Object)]
pub struct CancelFlag(AtomicBool);

#[uniffi::export]
impl CancelFlag {
    #[uniffi::constructor]
    pub fn new() -> Arc<Self> {
        Arc::default()
    }

    pub fn cancel(&self) {
        self.0.store(true, Ordering::SeqCst);
    }
}

/// Connect the existing store in `dest_dir` to the remote at `url` without losing data on
/// either side. The store does not have to be a git repository yet.
#[uniffi::export(async_runtime = "tokio")]
pub async fn connect_remote(
    dest_dir: String,
    url: String,
    auth: GitAuth,
    branch: Option<String>,
    cancel: Arc<CancelFlag>,
) -> FfiResult<ConnectOutcome> {
    blocking(move || {
        let author = Author {
            name: COMMIT_AUTHOR_NAME.to_owned(),
            email: COMMIT_AUTHOR_EMAIL.to_owned(),
        };
        git::connect_remote(
            &dest_dir,
            &url,
            &author,
            &git_options_for(auth),
            branch.as_deref(),
            &|| cancel.0.load(Ordering::SeqCst),
        )
        .map(Into::into)
    })
    .await
}

/// Clone the password store at `url` into `dest_dir`, from `branch` or else from the branch
/// that holds the store (see `CloneOutcome`).
#[uniffi::export(async_runtime = "tokio")]
pub async fn clone_store_from(
    url: String,
    dest_dir: String,
    auth: GitAuth,
    branch: Option<String>,
) -> FfiResult<CloneOutcome> {
    let branch = branch
        .map(|b| b.trim().to_owned())
        .filter(|b| !b.is_empty());
    blocking(move || {
        git::clone_store(&url, &dest_dir, &git_options_on(auth, branch)).map(Into::into)
    })
    .await
}

/// Delete the store in `dest_dir`, and any old one a `replace_store` left aside.
#[uniffi::export]
pub fn remove_store(dest_dir: String) -> FfiResult<()> {
    Ok(zarkey_core::store::remove_store(&dest_dir)?)
}

/// Whether `dir` holds only the `.git` of a clone of an empty remote. False on any error.
#[uniffi::export]
pub fn is_empty_clone(dir: String) -> bool {
    git::is_empty_clone(std::path::Path::new(&dir)).unwrap_or(false)
}

/// Put the fully cloned folder `incoming_dir` in the place of the store in `dest_dir`.
#[uniffi::export]
pub fn replace_store(incoming_dir: String, dest_dir: String) -> FfiResult<()> {
    Ok(zarkey_core::store::replace_store(&incoming_dir, &dest_dir)?)
}

/// Put back the store that a `replace_store` cut short left aside, when `dest_dir` is missing,
/// and return true. When `dest_dir` is there, what was left aside is deleted.
#[uniffi::export]
pub fn recover_store(dest_dir: String) -> FfiResult<bool> {
    Ok(zarkey_core::store::recover_store(&dest_dir)?)
}

/// Clone the store repository at `url` into `dest_dir`.
#[uniffi::export(async_runtime = "tokio")]
pub async fn clone_store_with_auth(url: String, dest_dir: String, auth: GitAuth) -> FfiResult<()> {
    blocking(move || zarkey_core::git::clone(&url, &dest_dir, &git_options_for(auth)).map(|_| ()))
        .await
}

/// Fetch and fast-forward. Returns `up-to-date`, `fast-forwarded`, `ahead` or `diverged`.
#[uniffi::export(async_runtime = "tokio")]
pub async fn pull_store_with_auth(dest_dir: String, auth: GitAuth) -> FfiResult<String> {
    blocking(move || {
        let outcome: PullOutcome = Repo::open(&dest_dir)?.pull(&git_options_for(auth))?;
        Ok(outcome_name(&outcome).to_owned())
    })
    .await
}

/// Commit every change in the store and push the current branch. Returns the new commit id,
/// or `None` when there was nothing to commit (any earlier local commits are still pushed).
#[uniffi::export(async_runtime = "tokio")]
pub async fn commit_and_push_with_auth(
    dest_dir: String,
    message: String,
    auth: GitAuth,
) -> FfiResult<Option<String>> {
    blocking(move || {
        let repo = Repo::open(&dest_dir)?;
        let id = repo.commit_all(&message, COMMIT_AUTHOR_NAME, COMMIT_AUTHOR_EMAIL)?;
        repo.push(&git_options_for(auth))?;
        Ok(id)
    })
    .await
}

/// Fetch the remote, then return the sync status. Records the sync time on success.
#[uniffi::export(async_runtime = "tokio")]
pub async fn fetch_sync_status_with_auth(dest_dir: String, auth: GitAuth) -> FfiResult<SyncStatus> {
    blocking(move || {
        Ok(sync_view(
            Repo::open(&dest_dir)?.fetch_status(&git_options_for(auth))?,
        ))
    })
    .await
}

fn git_options_on(auth: GitAuth, branch: Option<String>) -> GitOptions {
    GitOptions {
        branch,
        ..git_options_for(auth)
    }
}

/// Clone one branch of the store repository (`None`: the remote's default branch).
#[uniffi::export(async_runtime = "tokio")]
pub async fn clone_store_branch(
    url: String,
    dest_dir: String,
    auth: GitAuth,
    branch: Option<String>,
) -> FfiResult<()> {
    blocking(move || {
        zarkey_core::git::clone(&url, &dest_dir, &git_options_on(auth, branch)).map(|_| ())
    })
    .await
}

/// Like `pull_store_with_auth`, on `branch` (`None`: the checked-out branch).
#[uniffi::export(async_runtime = "tokio")]
pub async fn pull_store_branch(
    dest_dir: String,
    auth: GitAuth,
    branch: Option<String>,
) -> FfiResult<String> {
    blocking(move || {
        let outcome: PullOutcome = Repo::open(&dest_dir)?.pull(&git_options_on(auth, branch))?;
        Ok(outcome_name(&outcome).to_owned())
    })
    .await
}

/// Like `commit_and_push_with_auth`, on `branch` (`None`: the checked-out branch).
#[uniffi::export(async_runtime = "tokio")]
pub async fn commit_and_push_branch(
    dest_dir: String,
    message: String,
    auth: GitAuth,
    branch: Option<String>,
) -> FfiResult<Option<String>> {
    blocking(move || {
        let repo = Repo::open(&dest_dir)?;
        let id = repo.commit_all(&message, COMMIT_AUTHOR_NAME, COMMIT_AUTHOR_EMAIL)?;
        repo.push(&git_options_on(auth, branch))?;
        Ok(id)
    })
    .await
}

/// Like `fetch_sync_status_with_auth`, on `branch` (`None`: the checked-out branch).
#[uniffi::export(async_runtime = "tokio")]
pub async fn fetch_sync_status_branch(
    dest_dir: String,
    auth: GitAuth,
    branch: Option<String>,
) -> FfiResult<SyncStatus> {
    blocking(move || {
        Ok(sync_view(
            Repo::open(&dest_dir)?.fetch_status(&git_options_on(auth, branch))?,
        ))
    })
    .await
}

/// The checked-out branch of the store, or `None` when it is not a git repository.
#[uniffi::export]
pub fn current_branch(dest_dir: String) -> Option<String> {
    zarkey_core::git::current_branch(&dest_dir)
}

/// Unix seconds of the latest commit that changed the entry, or `None` for a store that is
/// not a git repository or an entry that is not committed.
#[uniffi::export]
pub fn entry_last_changed(dest_dir: String, entry_name: String) -> Option<i64> {
    zarkey_core::git::entry_last_changed(&dest_dir, &entry_name)
}

/// Set the URL of `origin`, adding the remote when the repository has none.
#[uniffi::export]
pub fn set_remote(dest_dir: String, url: String) -> FfiResult<()> {
    Ok(Repo::open(&dest_dir)?.set_remote(&url)?)
}

/// The URL of `origin`, or `None` when there is no remote.
#[uniffi::export]
pub fn remote_url(dest_dir: String) -> FfiResult<Option<String>> {
    Ok(Repo::open(&dest_dir)?.remote_url()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn none_maps_to_none() {
        assert!(matches!(Auth::from(GitAuth::None), Auth::None));
    }

    #[test]
    fn ssh_maps_to_ssh_key() {
        let auth = Auth::from(GitAuth::Ssh {
            private_key: "KEY".into(),
            passphrase: Some("pw".into()),
        });
        match auth {
            Auth::SshKey {
                private_key,
                passphrase,
            } => {
                assert_eq!(private_key.as_str(), "KEY");
                assert_eq!(passphrase.as_deref().map(|p| p.as_str()), Some("pw"));
            }
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn https_maps_to_https_token() {
        let auth = Auth::from(GitAuth::Https {
            username: "x-access-token".into(),
            token: "ghp_secret".into(),
        });
        match auth {
            Auth::HttpsToken { username, token } => {
                assert_eq!(username, "x-access-token");
                assert_eq!(token.as_str(), "ghp_secret");
            }
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn debug_hides_secrets() {
        let text = format!(
            "{:?}",
            GitAuth::Https {
                username: "u".into(),
                token: "ghp_secret".into()
            }
        );
        assert!(!text.contains("ghp_secret"));
    }
}
