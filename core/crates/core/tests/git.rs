use std::{fs, path::Path};

use git2::RepositoryInitOptions;
use tempfile::TempDir;
use zarkey_core::{
    Error,
    git::{self, GitOptions, PullOutcome, Repo},
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

struct Remote {
    _dir: TempDir,
    url: String,
}

fn bare_remote() -> Result<Remote, Box<dyn std::error::Error>> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("remote.git");
    let mut init = RepositoryInitOptions::new();
    init.bare(true).initial_head("main");
    git2::Repository::init_opts(&path, &init)?;
    let url = format!("file://{}", path.display());
    Ok(Remote { _dir: dir, url })
}

fn commit(repo: &Repo, msg: &str) -> Result<Option<String>, Error> {
    repo.commit_all(msg, "Test", "test@example.invalid")
}

fn clone_into(remote: &Remote, name: &str, tmp: &Path) -> Result<Repo, Error> {
    git::clone(&remote.url, tmp.join(name), &GitOptions::default())
}

/// A remote holding one pushed commit with `a.txt`, plus a first clone of it.
fn seeded(tmp: &Path) -> Result<(Remote, Repo), Box<dyn std::error::Error>> {
    let remote = bare_remote()?;
    let a = clone_into(&remote, "a", tmp)?;
    fs::write(a.path().join("a.txt"), "one\n")?;
    assert!(commit(&a, "add a")?.is_some());
    a.push(&GitOptions::default())?;
    Ok((remote, a))
}

#[test]
fn commit_all_covers_add_modify_delete_and_reports_no_change() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = bare_remote()?;
    let a = clone_into(&remote, "a", tmp.path())?;
    assert_eq!(a.head_commit()?, None);

    assert_eq!(commit(&a, "empty")?, None);

    fs::write(a.path().join("a.txt"), "one\n")?;
    fs::create_dir(a.path().join("sub"))?;
    fs::write(a.path().join("sub/b.txt"), "two\n")?;
    let first = commit(&a, "add")?.ok_or("expected a commit")?;
    assert_eq!(a.head_commit()?.map(|c| c.id), Some(first.clone()));
    assert_eq!(commit(&a, "again")?, None);

    fs::write(a.path().join("a.txt"), "changed\n")?;
    let second = commit(&a, "modify")?.ok_or("expected a commit")?;
    assert_ne!(first, second);

    fs::remove_file(a.path().join("sub/b.txt"))?;
    commit(&a, "delete")?.ok_or("deletion should commit")?;
    assert_eq!(commit(&a, "again")?, None);
    Ok(())
}

#[test]
fn push_then_second_clone_fast_forwards_through_add_modify_delete() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (remote, a) = seeded(tmp.path())?;
    let opts = GitOptions::default();

    let b = clone_into(&remote, "b", tmp.path())?;
    assert_eq!(fs::read_to_string(b.path().join("a.txt"))?, "one\n");
    assert_eq!(b.pull(&opts)?, PullOutcome::UpToDate);

    fs::write(a.path().join("a.txt"), "two\n")?;
    fs::write(a.path().join("new.txt"), "new\n")?;
    let id = commit(&a, "modify and add")?.ok_or("expected a commit")?;
    a.push(&opts)?;

    match b.pull(&opts)? {
        PullOutcome::FastForwarded { to, .. } => assert_eq!(to, id),
        other => return Err(format!("unexpected outcome {other:?}").into()),
    }
    assert_eq!(fs::read_to_string(b.path().join("a.txt"))?, "two\n");
    assert_eq!(fs::read_to_string(b.path().join("new.txt"))?, "new\n");
    assert_eq!(b.head_commit()?.map(|c| c.id), Some(id));

    fs::remove_file(a.path().join("a.txt"))?;
    commit(&a, "delete")?.ok_or("expected a commit")?;
    a.push(&opts)?;
    assert!(matches!(b.pull(&opts)?, PullOutcome::FastForwarded { .. }));
    assert!(!b.path().join("a.txt").exists());
    Ok(())
}

#[test]
fn local_ahead_is_not_a_pull_problem() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (_remote, a) = seeded(tmp.path())?;
    fs::write(a.path().join("local.txt"), "x\n")?;
    commit(&a, "local only")?.ok_or("expected a commit")?;
    assert_eq!(a.pull(&GitOptions::default())?, PullOutcome::Ahead);
    Ok(())
}

#[test]
fn divergence_is_detected_and_leaves_the_working_tree_alone() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (remote, a) = seeded(tmp.path())?;
    let opts = GitOptions::default();
    let b = clone_into(&remote, "b", tmp.path())?;

    fs::write(a.path().join("a.txt"), "from a\n")?;
    commit(&a, "a edits")?.ok_or("expected a commit")?;
    a.push(&opts)?;

    fs::write(b.path().join("b.txt"), "from b\n")?;
    let b_head = commit(&b, "b adds")?.ok_or("expected a commit")?;

    match b.pull(&opts)? {
        PullOutcome::Diverged { local, .. } => assert_eq!(local, b_head),
        other => return Err(format!("unexpected outcome {other:?}").into()),
    }
    assert_eq!(fs::read_to_string(b.path().join("a.txt"))?, "one\n");
    assert_eq!(fs::read_to_string(b.path().join("b.txt"))?, "from b\n");
    assert_eq!(b.head_commit()?.map(|c| c.id), Some(b_head));

    let err = b.push(&opts).err().ok_or("push should be rejected")?;
    // libgit2 refuses a non-fast-forward itself on some transports and the remote does on others.
    assert!(matches!(err.kind(), "git" | "push-rejected"), "{err}");
    Ok(())
}

#[test]
fn pull_with_conflicting_local_edit_fails_without_losing_it() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (remote, a) = seeded(tmp.path())?;
    let opts = GitOptions::default();
    let b = clone_into(&remote, "b", tmp.path())?;

    fs::write(a.path().join("a.txt"), "from a\n")?;
    commit(&a, "a edits")?.ok_or("expected a commit")?;
    a.push(&opts)?;

    fs::write(b.path().join("a.txt"), "uncommitted\n")?;
    assert!(b.pull(&opts).is_err());
    assert_eq!(fs::read_to_string(b.path().join("a.txt"))?, "uncommitted\n");
    Ok(())
}

#[test]
fn clone_of_unreachable_url_is_a_git_error() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let err = git::clone(
        "file:///nonexistent/zarkey-test.git",
        tmp.path().join("x"),
        &GitOptions::default(),
    )
    .err()
    .ok_or("clone should fail")?;
    assert_eq!(err.kind(), "git");
    Ok(())
}

#[test]
fn open_reads_an_existing_clone() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (_remote, a) = seeded(tmp.path())?;
    let reopened = Repo::open(a.path())?;
    assert_eq!(reopened.head_commit()?, a.head_commit()?);
    Ok(())
}

#[test]
fn sync_status_counts_ahead_and_behind_after_fetch() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = bare_remote()?;
    let opts = GitOptions::default();
    let a = clone_into(&remote, "a", tmp.path())?;

    // Empty remote: a fetch succeeds, there is nothing to compare with, and it counts as a sync.
    assert_eq!(a.last_sync(), None);
    let status = a.fetch_status(&opts)?;
    assert!(!status.has_upstream);
    assert_eq!((status.ahead, status.behind), (0, 0));
    assert!(status.last_sync.is_some());

    fs::write(a.path().join("a.txt"), "one\n")?;
    commit(&a, "add a")?.ok_or("expected a commit")?;
    fs::write(a.path().join("b.txt"), "two\n")?;
    commit(&a, "add b")?.ok_or("expected a commit")?;
    let status = a.sync_status()?;
    assert_eq!(
        (status.ahead, status.behind, status.has_upstream),
        (2, 0, false)
    );

    a.push(&opts)?;
    let status = a.fetch_status(&opts)?;
    assert_eq!(
        (status.ahead, status.behind, status.has_upstream),
        (0, 0, true)
    );

    // Another clone pushes two commits; a is behind by two after fetching, ahead by one.
    let b = clone_into(&remote, "b", tmp.path())?;
    for name in ["x.txt", "y.txt"] {
        fs::write(b.path().join(name), "x\n")?;
        commit(&b, name)?.ok_or("expected a commit")?;
    }
    b.push(&opts)?;
    fs::write(a.path().join("local.txt"), "l\n")?;
    commit(&a, "local")?.ok_or("expected a commit")?;
    assert_eq!(
        a.sync_status()?.behind,
        0,
        "no fetch yet, so nothing is known"
    );
    let status = a.fetch_status(&opts)?;
    assert_eq!((status.ahead, status.behind), (1, 2));

    // The last-sync time lives in a small file inside .git.
    let marker = fs::read_to_string(a.path().join(".git/zarkey-last-sync"))?;
    assert_eq!(marker.trim().parse::<i64>().ok(), status.last_sync);
    assert_eq!(Repo::open(a.path())?.last_sync(), status.last_sync);
    Ok(())
}

#[test]
fn pull_and_push_record_the_last_sync() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = bare_remote()?;
    let opts = GitOptions::default();
    let a = clone_into(&remote, "a", tmp.path())?;
    fs::write(a.path().join("a.txt"), "one\n")?;
    commit(&a, "add a")?.ok_or("expected a commit")?;
    assert_eq!(a.last_sync(), None);
    a.push(&opts)?;
    assert!(a.last_sync().is_some());
    fs::remove_file(a.path().join(".git/zarkey-last-sync"))?;
    a.pull(&opts)?;
    assert!(a.last_sync().is_some());
    Ok(())
}

#[test]
fn fetch_of_unreachable_remote_fails_and_does_not_record_a_sync() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (remote, a) = seeded(tmp.path())?;
    drop(remote);
    fs::remove_file(a.path().join(".git/zarkey-last-sync"))?;
    // The temp remote directory is gone, so fetching must fail.
    let err = a
        .fetch_status(&GitOptions::default())
        .err()
        .ok_or("fetch should fail")?;
    assert_eq!(err.kind(), "git");
    assert_eq!(a.last_sync(), None);
    Ok(())
}

#[test]
fn set_remote_adds_replaces_and_reports_origin() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = bare_remote()?;
    let local = git::init(
        tmp.path().join("local"),
        &git::Author {
            name: "Test".into(),
            email: "test@example.invalid".into(),
        },
    )?;
    assert_eq!(local.remote_url()?, None);
    local.set_remote(&remote.url)?;
    assert_eq!(local.remote_url()?.as_deref(), Some(remote.url.as_str()));
    local.set_remote("https://example.invalid/other.git")?;
    assert_eq!(
        local.remote_url()?.as_deref(),
        Some("https://example.invalid/other.git")
    );
    let err = local.set_remote("  ").err().ok_or("empty url must fail")?;
    assert_eq!(err.kind(), "invalid-input");
    Ok(())
}

#[test]
fn rejected_credentials_have_the_auth_failed_kind() {
    let err = Error::Git(git2::Error::new(
        git2::ErrorCode::Auth,
        git2::ErrorClass::Http,
        "401",
    ));
    assert_eq!(err.kind(), "auth-failed");
}
