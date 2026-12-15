use std::{fs, path::Path};

use git2::{IndexAddOption, RepositoryInitOptions, Signature, Time};
use tempfile::TempDir;
use zarkey_core::{
    Error,
    git::{self, GitOptions, PullOutcome, Repo},
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn on(branch: &str) -> GitOptions {
    GitOptions {
        branch: Some(branch.to_owned()),
        ..GitOptions::default()
    }
}

/// Stage everything in `dir` and commit it at a chosen unix time.
fn commit_at(dir: &Path, msg: &str, secs: i64) -> TestResult {
    let repo = git2::Repository::open(dir)?;
    let mut index = repo.index()?;
    index.add_all(["*"], IndexAddOption::DEFAULT, None)?;
    index.update_all(["*"], None)?;
    index.write()?;
    let tree = repo.find_tree(index.write_tree()?)?;
    let sig = Signature::new("Test", "test@example.invalid", &Time::new(secs, 0))?;
    let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    let parents: Vec<&git2::Commit<'_>> = parent.iter().collect();
    repo.commit(Some("HEAD"), &sig, &sig, msg, &tree, &parents)?;
    Ok(())
}

fn new_repo(tmp: &Path) -> Result<std::path::PathBuf, Box<dyn std::error::Error>> {
    let path = tmp.join("store");
    let mut init = RepositoryInitOptions::new();
    init.initial_head("main");
    git2::Repository::init_opts(&path, &init)?;
    Ok(path)
}

#[test]
fn last_changed_tracks_new_modified_untouched_and_renamed_entries() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let dir = new_repo(tmp.path())?;
    fs::create_dir(dir.join("web"))?;
    fs::write(dir.join("web/a.gpg"), "a1")?;
    fs::write(dir.join("b.gpg"), "b1")?;
    commit_at(&dir, "add a and b", 1_000)?;

    fs::write(dir.join("web/a.gpg"), "a2")?;
    commit_at(&dir, "modify a", 2_000)?;

    fs::write(dir.join("c.gpg"), "c1")?;
    commit_at(&dir, "add c", 3_000)?;

    fs::rename(dir.join("b.gpg"), dir.join("b2.gpg"))?;
    commit_at(&dir, "rename b", 4_000)?;

    // New entry: the commit that added it.
    assert_eq!(git::entry_last_changed(&dir, "c"), Some(3_000));
    // Modified entry: the modifying commit, not the one that added it.
    assert_eq!(git::entry_last_changed(&dir, "web/a"), Some(2_000));
    // Untouched since the first commit, despite later commits elsewhere.
    fs::write(dir.join("d.gpg"), "d1")?;
    commit_at(&dir, "add d", 5_000)?;
    assert_eq!(git::entry_last_changed(&dir, "c"), Some(3_000));
    // The new name of a renamed entry starts at the rename.
    assert_eq!(git::entry_last_changed(&dir, "b2"), Some(4_000));
    // The old name is gone.
    assert_eq!(git::entry_last_changed(&dir, "b"), None);
    assert_eq!(git::entry_last_changed(&dir, "missing"), None);
    Ok(())
}

#[test]
fn last_changed_is_none_without_a_repo_or_a_commit() -> TestResult {
    let tmp = tempfile::tempdir()?;
    assert_eq!(git::entry_last_changed(tmp.path(), "a"), None);
    let dir = new_repo(tmp.path())?;
    assert_eq!(git::entry_last_changed(&dir, "a"), None);
    fs::write(dir.join("a.gpg"), "x")?;
    assert_eq!(git::entry_last_changed(&dir, "a"), None);
    Ok(())
}

struct Remote {
    _dir: TempDir,
    url: String,
    path: std::path::PathBuf,
}

/// A bare remote with `main` and `dev` branches, each with one commit.
fn remote_with_dev(tmp: &Path) -> Result<Remote, Box<dyn std::error::Error>> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("remote.git");
    let mut init = RepositoryInitOptions::new();
    init.bare(true).initial_head("main");
    git2::Repository::init_opts(&path, &init)?;
    let url = format!("file://{}", path.display());
    let remote = Remote {
        _dir: dir,
        url,
        path,
    };

    let seed = new_repo(tmp)?;
    fs::write(seed.join("main.txt"), "m\n")?;
    commit_at(&seed, "main", 1_000)?;
    let repo = git2::Repository::open(&seed)?;
    repo.remote("origin", &remote.url)?;
    let head = repo.head()?.peel_to_commit()?;
    repo.branch("dev", &head, false)?;
    repo.set_head("refs/heads/dev")?;
    fs::write(seed.join("dev.txt"), "d\n")?;
    commit_at(&seed, "dev", 2_000)?;
    repo.find_remote("origin")?
        .push(&["refs/heads/main", "refs/heads/dev"], None)?;
    Ok(remote)
}

#[test]
fn clone_of_a_non_default_branch_then_pull_and_push_on_it() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = remote_with_dev(&tmp.path().join("seed"))?;
    let opts = on("dev");

    let a = git::clone(&remote.url, tmp.path().join("a"), &opts)?;
    assert_eq!(a.branch()?, "dev");
    assert_eq!(git::current_branch(a.path()).as_deref(), Some("dev"));
    assert!(a.path().join("dev.txt").exists());

    // Without a branch the remote default is cloned.
    let d = git::clone(&remote.url, tmp.path().join("d"), &GitOptions::default())?;
    assert_eq!(d.branch()?, "main");
    assert!(!d.path().join("dev.txt").exists());

    // Push on dev, pull from a second clone of dev.
    let b = git::clone(&remote.url, tmp.path().join("b"), &opts)?;
    fs::write(a.path().join("new.txt"), "n\n")?;
    let id = a
        .commit_all("on dev", "Test", "test@example.invalid")?
        .ok_or("expected a commit")?;
    a.push(&opts)?;
    match b.pull(&opts)? {
        PullOutcome::FastForwarded { to, .. } => assert_eq!(to, id),
        other => return Err(format!("unexpected outcome {other:?}").into()),
    }
    assert!(b.path().join("new.txt").exists());

    // The remote's main did not move.
    let bare = git2::Repository::open(&remote.path)?;
    assert_ne!(bare.refname_to_id("refs/heads/main")?.to_string(), id);
    assert_eq!(bare.refname_to_id("refs/heads/dev")?.to_string(), id);

    let status = b.fetch_status(&opts)?;
    assert_eq!(
        (status.ahead, status.behind, status.has_upstream),
        (0, 0, true)
    );
    Ok(())
}

#[test]
fn a_branch_that_is_not_checked_out_is_refused() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = remote_with_dev(&tmp.path().join("seed"))?;
    let repo = git::clone(&remote.url, tmp.path().join("a"), &on("dev"))?;
    for result in [
        repo.pull(&on("main")).map(|_| ()),
        repo.push(&on("main")),
        repo.fetch_status(&on("main")).map(|_| ()),
    ] {
        let err: Error = result.err().ok_or("a wrong branch must fail")?;
        assert_eq!(err.kind(), "invalid-input");
    }
    Ok(())
}

#[test]
fn current_branch_is_none_outside_a_repo() -> TestResult {
    let tmp = tempfile::tempdir()?;
    assert_eq!(git::current_branch(tmp.path()), None);
    let dir = new_repo(tmp.path())?;
    assert_eq!(git::current_branch(&dir).as_deref(), Some("main"));
    let _ = Repo::open(&dir)?;
    Ok(())
}
