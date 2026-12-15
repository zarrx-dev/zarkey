//! Git calls that take a [`GitAuth`] (none, SSH key or HTTPS token) instead of only an SSH
//! key, plus the `origin` remote helpers. The older SSH-only functions stay as they are.

use zarkey_core::git::{Auth, GitOptions, PullOutcome, Repo};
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
