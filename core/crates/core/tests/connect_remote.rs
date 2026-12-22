//! Connecting an existing store to a remote without losing data on either side, and the pieces
//! around it: pull from an empty remote, creating a store in an empty clone, replacing a store.

use std::{
    cell::Cell,
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};

use git2::RepositoryInitOptions;
use zarkey_core::{
    Store,
    git::{self, Author, CloneOutcome, ConnectOutcome, GitOptions, PullOutcome, Repo},
    keys,
    store::{Recipient, recover_store, remove_store, replace_store},
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

struct Remote {
    path: PathBuf,
    url: String,
}

impl Remote {
    fn new(tmp: &Path, name: &str) -> Result<Remote, git2::Error> {
        let path = tmp.join(name);
        let mut init = RepositoryInitOptions::new();
        init.bare(true).initial_head("main");
        git2::Repository::init_opts(&path, &init)?;
        let url = format!("file://{}", path.display());
        Ok(Remote { path, url })
    }

    /// Every ref of the bare repository with its target.
    fn refs(&self) -> Result<Vec<(String, String)>, git2::Error> {
        refs_of(&self.path, "refs/")
    }

    fn head(&self, branch: &str) -> Result<String, git2::Error> {
        let repo = git2::Repository::open(&self.path)?;
        Ok(repo
            .refname_to_id(&format!("refs/heads/{branch}"))?
            .to_string())
    }

    /// Make every update of `branch` fail, as a remote that refuses the push would.
    fn refuse_updates(&self, branch: &str) -> std::io::Result<()> {
        fs::write(self.path.join(format!("refs/heads/{branch}.lock")), "")
    }
}

fn refs_of(repo: &Path, prefix: &str) -> Result<Vec<(String, String)>, git2::Error> {
    let repo = git2::Repository::open(repo)?;
    let mut out = Vec::new();
    for reference in repo.references()? {
        let reference = reference?;
        let name = reference.name()?.to_owned();
        if name.starts_with(prefix) {
            out.push((name, format!("{:?}", reference.target())));
        }
    }
    out.sort();
    Ok(out)
}

fn author() -> Author {
    Author {
        name: "Test".to_owned(),
        email: "test@example.invalid".to_owned(),
    }
}

fn opts() -> GitOptions {
    GitOptions::default()
}

fn on(branch: &str) -> GitOptions {
    GitOptions {
        branch: Some(branch.to_owned()),
        ..GitOptions::default()
    }
}

fn connect(dir: &Path, url: &str) -> Result<ConnectOutcome, zarkey_core::Error> {
    git::connect_remote(dir, url, &author(), &opts(), None, &|| false)
}

fn connect_to(dir: &Path, url: &str, branch: &str) -> Result<ConnectOutcome, zarkey_core::Error> {
    git::connect_remote(dir, url, &author(), &opts(), Some(branch), &|| false)
}

fn other_store(branch: &str) -> ConnectOutcome {
    ConnectOutcome::OtherStore {
        branch: Some(branch.to_owned()),
    }
}

fn commit(repo: &Repo) -> Result<Option<String>, zarkey_core::Error> {
    repo.commit_all("change", "Test", "test@example.invalid")
}

fn write(dir: &Path, name: &str, text: &str) -> std::io::Result<()> {
    let path = dir.join(name);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(path, text)
}

/// A store folder that is not a git repository.
fn plain_store(tmp: &Path, name: &str, id: &str) -> std::io::Result<PathBuf> {
    let dir = tmp.join(name);
    write(&dir, ".gpg-id", &format!("{id}\n"))?;
    write(&dir, "web/a.gpg", id)?;
    Ok(dir)
}

fn git_store(tmp: &Path, name: &str, id: &str) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let dir = plain_store(tmp, name, id)?;
    git::init(&dir, &author())?;
    Ok(dir)
}

/// Push one commit holding `files` to `branch` of the remote.
fn seed(tmp: &Path, remote: &Remote, branch: &str, files: &[&str]) -> TestResult {
    let dir = tmp.join(format!("seed-{branch}-{}", files.len()));
    let repo = git::clone(&remote.url, &dir, &opts())?;
    git2::Repository::open(&dir)?.set_head(&format!("refs/heads/{branch}"))?;
    for file in files {
        write(&dir, file, "seed\n")?;
    }
    commit(&repo)?.ok_or("expected a commit")?;
    repo.push(&on(branch))?;
    Ok(())
}

/// A store connected to a fresh remote, and a second clone of that remote.
fn shared(tmp: &Path) -> Result<(Remote, PathBuf, Repo), Box<dyn std::error::Error>> {
    let remote = Remote::new(tmp, "remote.git")?;
    let dir = git_store(tmp, "store", "AAAA")?;
    assert_eq!(connect(&dir, &remote.url)?, ConnectOutcome::Connected);
    let other = git::clone(&remote.url, tmp.join("other"), &opts())?;
    Ok((remote, dir, other))
}

fn head(dir: &Path) -> Result<Option<String>, zarkey_core::Error> {
    Ok(Repo::open(dir)?.head_commit()?.map(|c| c.id))
}

fn origin(dir: &Path) -> Result<Option<String>, zarkey_core::Error> {
    Repo::open(dir)?.remote_url()
}

fn no_temp_refs(dir: &Path) -> TestResult {
    assert_eq!(refs_of(dir, "refs/zarkey-connect/")?, []);
    Ok(())
}

fn assert_synced(dir: &Path, remote: &Remote) -> TestResult {
    assert_eq!(origin(dir)?.as_deref(), Some(remote.url.as_str()));
    assert_eq!(head(dir)?, Some(remote.head("main")?));
    let status = Repo::open(dir)?.sync_status()?;
    assert_eq!(
        (status.ahead, status.behind, status.has_upstream),
        (0, 0, true)
    );
    no_temp_refs(dir)
}

#[test]
fn an_empty_remote_receives_the_store() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = Remote::new(tmp.path(), "remote.git")?;
    let dir = git_store(tmp.path(), "store", "AAAA")?;
    write(&dir, "uncommitted.gpg", "new")?;
    assert_eq!(connect(&dir, &remote.url)?, ConnectOutcome::Connected);
    assert_synced(&dir, &remote)?;
    let copy = tmp.path().join("copy");
    git::clone(&remote.url, &copy, &opts())?;
    assert_eq!(Store::open(&copy)?.list()?, ["uncommitted", "web/a"]);
    Ok(())
}

#[test]
fn a_store_without_git_becomes_a_repository_and_connects() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = Remote::new(tmp.path(), "remote.git")?;
    let dir = plain_store(tmp.path(), "store", "AAAA")?;
    assert_eq!(connect(&dir, &remote.url)?, ConnectOutcome::Connected);
    assert_eq!(git::current_branch(&dir).as_deref(), Some("main"));
    assert_synced(&dir, &remote)?;
    assert_eq!(Store::open(&dir)?.list()?, ["web/a"]);
    Ok(())
}

#[test]
fn a_refused_connection_leaves_a_store_without_git_as_it_was() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let store_remote = Remote::new(tmp.path(), "store.git")?;
    seed(tmp.path(), &store_remote, "main", &[".gpg-id", "x.gpg"])?;
    let readme_remote = Remote::new(tmp.path(), "readme.git")?;
    seed(tmp.path(), &readme_remote, "main", &["README.md"])?;
    let dir = plain_store(tmp.path(), "store", "AAAA")?;

    for (remote, expected) in [
        (&store_remote, other_store("main")),
        (&readme_remote, ConnectOutcome::NotEmpty),
    ] {
        let before = remote.refs()?;
        assert_eq!(connect(&dir, &remote.url)?, expected);
        assert!(!dir.join(".git").exists());
        assert_eq!(remote.refs()?, before);
    }
    let err = connect(&dir, "file:///nonexistent/zarkey-test.git")
        .err()
        .ok_or("must fail")?;
    assert_eq!(err.kind(), "git");
    assert!(!dir.join(".git").exists());

    assert_eq!(fs::read_to_string(dir.join("web/a.gpg"))?, "AAAA");
    assert_eq!(fs::read_to_string(dir.join(".gpg-id"))?, "AAAA\n");
    assert!(!dir.join("x.gpg").exists() && !dir.join("README.md").exists());
    Ok(())
}

#[test]
fn a_remote_with_unrelated_content_is_left_alone() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let cases: [(&str, &str, &[&str], ConnectOutcome); 4] = [
        ("other.git", "main", &[".gpg-id"], other_store("main")),
        (
            "readme.git",
            "main",
            &["README.md"],
            ConnectOutcome::NotEmpty,
        ),
        // The bare HEAD names `main`, which these two do not have.
        (
            "master.git",
            "master",
            &["README.md"],
            ConnectOutcome::NotEmpty,
        ),
        (
            "master-store.git",
            "master",
            &[".gpg-id"],
            other_store("master"),
        ),
    ];
    let dir = git_store(tmp.path(), "store", "AAAA")?;
    let local = head(&dir)?;
    let previous = "file:///nonexistent/previous.git";

    for (index, (name, branch, files, expected)) in cases.into_iter().enumerate() {
        let remote = Remote::new(tmp.path(), name)?;
        let work = tmp.path().join(format!("work-{index}"));
        fs::create_dir(&work)?;
        seed(&work, &remote, branch, files)?;
        let before = remote.refs()?;

        // Without an origin first, then with one.
        for url in [None, Some(previous)] {
            if let Some(url) = url {
                Repo::open(&dir)?.set_remote(url)?;
            }
            assert_eq!(connect(&dir, &remote.url)?, expected, "{name}");
            assert_eq!(origin(&dir)?.as_deref(), url);
            assert_eq!(head(&dir)?, local);
            assert_eq!(remote.refs()?, before);
            no_temp_refs(&dir)?;
            assert_eq!(refs_of(&dir, "refs/remotes/")?, []);
            assert_eq!(refs_of(&dir, "refs/tags/")?, []);
        }
        git2::Repository::open(&dir)?.remote_delete("origin")?;
    }
    Ok(())
}

#[test]
fn the_same_store_is_added_again_when_equal_ahead_or_behind() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (remote, dir, other) = shared(tmp.path())?;
    let forget = || -> TestResult {
        git2::Repository::open(&dir)?.remote_delete("origin")?;
        Ok(())
    };

    // Equal.
    forget()?;
    let before = remote.refs()?;
    assert_eq!(connect(&dir, &remote.url)?, ConnectOutcome::Connected);
    assert_eq!(remote.refs()?, before);
    assert_synced(&dir, &remote)?;

    // Ahead, by an uncommitted entry.
    forget()?;
    write(&dir, "b.gpg", "b")?;
    assert_eq!(connect(&dir, &remote.url)?, ConnectOutcome::Connected);
    assert_synced(&dir, &remote)?;

    // Behind.
    forget()?;
    other.pull(&opts())?;
    write(other.path(), "c.gpg", "c")?;
    commit(&other)?.ok_or("expected a commit")?;
    other.push(&opts())?;
    assert_eq!(connect(&dir, &remote.url)?, ConnectOutcome::Connected);
    assert_eq!(fs::read_to_string(dir.join("c.gpg"))?, "c");
    assert_synced(&dir, &remote)
}

#[test]
fn both_sides_moved_is_diverged_and_changes_nothing() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (remote, dir, other) = shared(tmp.path())?;
    write(other.path(), "theirs.gpg", "t")?;
    commit(&other)?.ok_or("expected a commit")?;
    other.push(&opts())?;
    write(&dir, "ours.gpg", "o")?;
    commit(&Repo::open(&dir)?)?.ok_or("expected a commit")?;
    Repo::open(&dir)?.set_remote("file:///nonexistent/previous.git")?;

    let (local, before) = (head(&dir)?, remote.refs()?);
    assert_eq!(connect(&dir, &remote.url)?, ConnectOutcome::Diverged);
    assert_eq!(head(&dir)?, local);
    assert_eq!(remote.refs()?, before);
    assert_eq!(
        origin(&dir)?.as_deref(),
        Some("file:///nonexistent/previous.git")
    );
    assert!(!dir.join("theirs.gpg").exists());
    no_temp_refs(&dir)
}

fn rename_on(remote: &Remote, from: &str, to: &str) -> TestResult {
    let bare = git2::Repository::open(&remote.path)?;
    let tip = bare.refname_to_id(&format!("refs/heads/{from}"))?;
    bare.reference(&format!("refs/heads/{to}"), tip, true, "test")?;
    bare.find_reference(&format!("refs/heads/{from}"))?
        .delete()?;
    Ok(())
}

fn set_default(remote: &Remote, branch: &str) -> TestResult {
    git2::Repository::open(&remote.path)?.set_head(&format!("refs/heads/{branch}"))?;
    Ok(())
}

fn branches(remote: &Remote) -> Result<Vec<String>, git2::Error> {
    Ok(remote.refs()?.into_iter().map(|(name, _)| name).collect())
}

fn assert_on(dir: &Path, remote: &Remote, branch: &str) -> TestResult {
    assert_eq!(git::current_branch(dir).as_deref(), Some(branch));
    assert_eq!(origin(dir)?.as_deref(), Some(remote.url.as_str()));
    assert_eq!(head(dir)?, Some(remote.head(branch)?));
    let status = Repo::open(dir)?.sync_status()?;
    assert_eq!(
        (status.ahead, status.behind, status.has_upstream),
        (0, 0, true)
    );
    let tracking: Vec<String> = refs_of(dir, "refs/remotes/")?
        .into_iter()
        .map(|(name, _)| name)
        .collect();
    assert_eq!(tracking, [format!("refs/remotes/origin/{branch}")]);
    assert_eq!(refs_of(dir, "refs/heads/")?.len(), 1);
    no_temp_refs(dir)
}

fn push_entry(repo: &Repo, name: &str) -> TestResult {
    write(repo.path(), name, name)?;
    commit(repo)?.ok_or("expected a commit")?;
    repo.push(&opts())?;
    Ok(())
}

#[test]
fn the_local_branch_follows_a_renamed_remote_branch() -> TestResult {
    for (ahead, behind) in [(false, false), (false, true), (true, false)] {
        let tmp = tempfile::tempdir()?;
        let (remote, dir, other) = shared(tmp.path())?;
        if behind {
            push_entry(&other, "theirs.gpg")?;
        }
        if ahead {
            write(&dir, "ours.gpg", "o")?;
        }
        rename_on(&remote, "main", "master")?;

        assert_eq!(connect(&dir, &remote.url)?, ConnectOutcome::Connected);
        assert_on(&dir, &remote, "master")?;
        assert_eq!(branches(&remote)?, ["refs/heads/master"]);
        assert_eq!(dir.join("theirs.gpg").exists(), behind);

        // Later pulls and pushes use the new name.
        set_default(&remote, "master")?;
        let third = git::clone(&remote.url, tmp.path().join("third"), &opts())?;
        push_entry(&third, "later.gpg")?;
        let repo = Repo::open(&dir)?;
        assert!(matches!(
            repo.pull(&opts())?,
            PullOutcome::FastForwarded { .. }
        ));
        push_entry(&repo, "mine.gpg")?;
        assert_on(&dir, &remote, "master")?;
        assert_eq!(branches(&remote)?, ["refs/heads/master"]);
    }
    Ok(())
}

#[test]
fn a_renamed_remote_branch_that_cannot_be_joined_changes_nothing() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (remote, dir, other) = shared(tmp.path())?;
    let previous = "file:///nonexistent/previous.git";
    Repo::open(&dir)?.set_remote(previous)?;
    let unchanged = |local: &Option<String>| -> TestResult {
        assert_eq!(git::current_branch(&dir).as_deref(), Some("main"));
        assert_eq!(&head(&dir)?, local);
        assert_eq!(origin(&dir)?.as_deref(), Some(previous));
        assert_eq!(refs_of(&dir, "refs/heads/")?.len(), 1);
        no_temp_refs(&dir)
    };

    // A refused push.
    write(&dir, "ours.gpg", "o")?;
    commit(&Repo::open(&dir)?)?.ok_or("expected a commit")?;
    rename_on(&remote, "main", "master")?;
    remote.refuse_updates("master")?;
    let (local, before) = (head(&dir)?, remote.refs()?);
    assert!(connect(&dir, &remote.url).is_err());
    unchanged(&local)?;
    assert_eq!(remote.refs()?, before);
    fs::remove_file(remote.path.join("refs/heads/master.lock"))?;

    // Both sides moved.
    rename_on(&remote, "master", "main")?;
    push_entry(&other, "theirs.gpg")?;
    rename_on(&remote, "main", "master")?;
    let before = remote.refs()?;
    assert_eq!(connect(&dir, &remote.url)?, ConnectOutcome::Diverged);
    unchanged(&local)?;
    assert_eq!(remote.refs()?, before);
    Ok(())
}

#[test]
fn another_local_branch_is_not_overwritten_by_the_rename() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (remote, dir, _other) = shared(tmp.path())?;
    let repo = git2::Repository::open(&dir)?;
    let base = repo.head()?.peel_to_commit()?;
    let who = git2::Signature::now("Test", "test@example.invalid")?;
    let side = repo.commit(None, &who, &who, "side", &base.tree()?, &[&base])?;
    repo.reference("refs/heads/master", side, false, "test")?;
    rename_on(&remote, "main", "master")?;

    let err = connect(&dir, &remote.url).err().ok_or("must fail")?;
    assert_eq!(err.kind(), "invalid-input");
    assert_eq!(git::current_branch(&dir).as_deref(), Some("main"));
    assert_eq!(repo.refname_to_id("refs/heads/master")?, side);
    Ok(())
}

#[test]
fn several_shared_branches_need_a_choice() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (remote, dir, _other) = shared(tmp.path())?;
    rename_on(&remote, "main", "one")?;
    let bare = git2::Repository::open(&remote.path)?;
    let tip = bare.refname_to_id("refs/heads/one")?;
    bare.reference("refs/heads/two", tip, true, "test")?;
    let before = remote.refs()?;

    assert_eq!(connect(&dir, &remote.url)?, ConnectOutcome::ChooseBranch);
    assert_eq!(git::current_branch(&dir).as_deref(), Some("main"));
    assert_eq!(remote.refs()?, before);
    no_temp_refs(&dir)?;

    // The default branch settles it, and a named branch comes before that.
    set_default(&remote, "one")?;
    assert_eq!(connect(&dir, &remote.url)?, ConnectOutcome::Connected);
    assert_on(&dir, &remote, "one")?;
    assert_eq!(
        connect_to(&dir, &remote.url, "two")?,
        ConnectOutcome::Connected
    );
    assert_on(&dir, &remote, "two")?;
    assert_eq!(remote.refs()?, before);
    Ok(())
}

/// Push a first commit holding `files`, with no history in common with anything, to `branch`.
fn plant(tmp: &Path, remote: &Remote, branch: &str, files: &[&str]) -> TestResult {
    let dir = tmp.join(format!(
        "plant-{branch}-{}",
        remote
            .path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or("name")?
    ));
    let mut init = RepositoryInitOptions::new();
    init.initial_head(branch);
    git2::Repository::init_opts(&dir, &init)?;
    for file in files {
        write(&dir, file, branch)?;
    }
    let repo = Repo::open(&dir)?;
    commit(&repo)?.ok_or("expected a commit")?;
    repo.set_remote(&remote.url)?;
    repo.push(&opts())?;
    Ok(())
}

#[test]
fn a_named_branch_is_the_only_one_looked_at() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = Remote::new(tmp.path(), "remote.git")?;
    plant(tmp.path(), &remote, "main", &["README.md"])?;
    plant(tmp.path(), &remote, "work", &[".gpg-id"])?;
    let dir = plain_store(tmp.path(), "store", "AAAA")?;
    let before = remote.refs()?;

    let err = connect_to(&dir, &remote.url, "nope")
        .err()
        .ok_or("must fail")?;
    assert_eq!(err.kind(), "invalid-input");
    assert!(err.to_string().contains("no branch nope"), "{err}");
    assert_eq!(connect_to(&dir, &remote.url, "work")?, other_store("work"));
    assert_eq!(
        connect_to(&dir, &remote.url, "main")?,
        ConnectOutcome::NotEmpty
    );
    // Blank is no name: the default branch holds no store, so the only one that does.
    assert_eq!(connect_to(&dir, &remote.url, "  ")?, other_store("work"));
    assert!(!dir.join(".git").exists());
    assert_eq!(remote.refs()?, before);
    Ok(())
}

#[test]
fn several_other_stores_are_reported_without_a_branch() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = Remote::new(tmp.path(), "remote.git")?;
    plant(tmp.path(), &remote, "main", &["README.md", ".hidden/x.gpg"])?;
    plant(tmp.path(), &remote, "one", &[".gpg-id"])?;
    // No `.gpg-id` at all, only an entry in a folder.
    plant(tmp.path(), &remote, "two", &["web/a.gpg"])?;
    let dir = plain_store(tmp.path(), "store", "AAAA")?;
    assert_eq!(
        connect(&dir, &remote.url)?,
        ConnectOutcome::OtherStore { branch: None }
    );

    let dest = tmp.path().join("dest");
    assert_eq!(
        git::clone_store(&remote.url, &dest, &opts())?,
        CloneOutcome::ChooseBranch
    );
    assert!(!dest.exists());
    assert_eq!(
        git::clone_store(&remote.url, &dest, &on("main"))?,
        CloneOutcome::NoStore
    );
    assert!(!dest.exists());
    let err = git::clone_store(&remote.url, &dest, &on("nope"))
        .err()
        .ok_or("must fail")?;
    assert!(err.to_string().contains("no branch nope"), "{err}");
    assert!(!dest.exists());
    assert_eq!(
        git::clone_store(&remote.url, &dest, &on("two"))?,
        CloneOutcome::Cloned
    );
    assert_eq!(git::current_branch(&dest).as_deref(), Some("two"));
    assert_eq!(head(&dest)?, Some(remote.head("two")?));
    assert!(dest.join("web/a.gpg").is_file());

    // The default branch wins over the others once it holds a store.
    set_default(&remote, "one")?;
    assert_eq!(connect(&dir, &remote.url)?, other_store("one"));
    Ok(())
}

#[test]
fn a_store_off_the_default_branch_is_cloned_and_checked_out() -> TestResult {
    // The remote's HEAD names a missing branch in the first two, and in the third a branch
    // without a store.
    for (default, store, extra) in [
        ("master", "main", None),
        ("main", "master", None),
        ("docs", "main", Some("docs")),
    ] {
        let tmp = tempfile::tempdir()?;
        let remote = Remote::new(tmp.path(), "remote.git")?;
        plant(tmp.path(), &remote, store, &[".gpg-id", "web/a.gpg"])?;
        if let Some(extra) = extra {
            plant(tmp.path(), &remote, extra, &["README.md", "notes/b.txt"])?;
        }
        set_default(&remote, default)?;

        let dir = plain_store(tmp.path(), "store", "AAAA")?;
        assert_eq!(connect(&dir, &remote.url)?, other_store(store), "{default}");

        let dest = tmp.path().join("dest");
        assert_eq!(
            git::clone_store(&remote.url, &dest, &opts())?,
            CloneOutcome::Cloned
        );
        assert_eq!(git::current_branch(&dest).as_deref(), Some(store));
        assert_eq!(head(&dest)?, Some(remote.head(store)?));
        assert!(dest.join(".gpg-id").is_file());
        assert_eq!(Store::open(&dest)?.list()?, ["web/a"]);
        assert!(!dest.join("README.md").exists() && !dest.join("notes").exists());
        let cloned = git2::Repository::open(&dest)?;
        assert!(cloned.statuses(None)?.is_empty());
        let repo = Repo::open(&dest)?;
        let status = repo.sync_status()?;
        assert_eq!(
            (status.ahead, status.behind, status.has_upstream),
            (0, 0, true)
        );
        assert_eq!(repo.pull(&opts())?, PullOutcome::UpToDate);
        push_entry(&repo, "new.gpg")?;
        assert_eq!(head(&dest)?, Some(remote.head(store)?));
    }
    Ok(())
}

#[test]
fn cloning_without_a_store_tells_empty_from_other_content() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = Remote::new(tmp.path(), "remote.git")?;
    let dest = tmp.path().join("dest");
    for (options, branch) in [(opts(), "main"), (on("dev"), "dev")] {
        assert_eq!(
            git::clone_store(&remote.url, &dest, &options)?,
            CloneOutcome::Empty
        );
        assert_eq!(git::current_branch(&dest).as_deref(), Some(branch));
        assert_eq!(head(&dest)?, None);
        assert!(git::is_empty_clone(&dest)?);
        fs::remove_dir_all(&dest)?;
    }

    plant(tmp.path(), &remote, "main", &["README.md"])?;
    assert_eq!(
        git::clone_store(&remote.url, &dest, &opts())?,
        CloneOutcome::NoStore
    );
    assert!(!dest.exists());
    assert!(git::clone_store("file:///nonexistent/zarkey-test.git", &dest, &opts()).is_err());
    assert!(!dest.exists());

    // HEAD on a branch without commits is not an empty clone while there are refs.
    git::clone(&remote.url, &dest, &opts())?;
    fs::remove_file(dest.join("README.md"))?;
    git2::Repository::open(&dest)?.set_head("refs/heads/unborn")?;
    assert!(!git::is_empty_clone(&dest)?);
    Ok(())
}

#[test]
fn a_cancelled_connection_changes_nothing() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (remote, dir, _other) = shared(tmp.path())?;
    let previous = "file:///nonexistent/previous.git";
    Repo::open(&dir)?.set_remote(previous)?;
    let empty = Remote::new(tmp.path(), "empty.git")?;
    let plain = plain_store(tmp.path(), "plain", "BBBB")?;

    let cancelled =
        |dir: &Path, url: &str| git::connect_remote(dir, url, &author(), &opts(), None, &|| true);
    write(&dir, "ours.gpg", "o")?;
    let (local, before) = (head(&dir)?, remote.refs()?);
    assert_eq!(cancelled(&dir, &remote.url)?, ConnectOutcome::Cancelled);
    assert_eq!(head(&dir)?, local);
    assert_eq!(origin(&dir)?.as_deref(), Some(previous));
    assert_eq!(remote.refs()?, before);
    assert_eq!(cancelled(&plain, &empty.url)?, ConnectOutcome::Cancelled);
    assert!(!plain.join(".git").exists());

    // Cancelled on the second question, after the fetch, and on the third, before the push.
    rename_on(&remote, "main", "master")?;
    let before = remote.refs()?;
    for at in [2, 3] {
        for (dir, remote) in [(&dir, &remote), (&plain, &empty)] {
            let asked = Cell::new(0);
            let outcome = git::connect_remote(dir, &remote.url, &author(), &opts(), None, &|| {
                asked.set(asked.get() + 1);
                asked.get() >= at
            })?;
            assert_eq!(outcome, ConnectOutcome::Cancelled);
            assert_eq!(asked.get(), at);
        }
        assert_eq!(git::current_branch(&dir).as_deref(), Some("main"));
        assert_eq!(origin(&dir)?.as_deref(), Some(previous));
        assert_eq!(remote.refs()?, before);
        assert_eq!(empty.refs()?, []);
        assert!(!plain.join(".git").exists());
        no_temp_refs(&dir)?;
    }

    // Once the push has started the flag is not asked again.
    let asked = Cell::new(0);
    let outcome = git::connect_remote(&plain, &empty.url, &author(), &opts(), None, &|| {
        asked.set(asked.get() + 1);
        asked.get() > 3
    })?;
    assert_eq!(outcome, ConnectOutcome::Connected);
    Ok(())
}

#[test]
fn a_failed_push_keeps_the_new_repository_for_a_retry() -> TestResult {
    let tmp = tempfile::tempdir()?;
    for taken in [false, true] {
        let remote = Remote::new(tmp.path(), &format!("remote-{taken}.git"))?;
        let dir = plain_store(tmp.path(), &format!("store-{taken}"), "AAAA")?;
        remote.refuse_updates("main")?;
        assert!(connect(&dir, &remote.url).is_err());
        assert!(dir.join(".git").exists());
        assert_eq!(origin(&dir)?, None);
        fs::remove_file(remote.path.join("refs/heads/main.lock"))?;

        if taken {
            // As if the server had taken the commit and only its reply was lost.
            let repo = Repo::open(&dir)?;
            repo.set_remote(&remote.url)?;
            repo.push(&opts())?;
            git2::Repository::open(&dir)?.remote_delete("origin")?;
        }
        assert_eq!(connect(&dir, &remote.url)?, ConnectOutcome::Connected);
        assert_synced(&dir, &remote)?;
    }
    Ok(())
}

#[test]
fn a_removed_store_stays_removed() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let dest = tmp.path().join("store");
    let aside = tmp.path().join("store.zarkey-old");
    remove_store(&dest)?;

    folder(tmp.path(), "store")?;
    folder(tmp.path(), "store.zarkey-old")?;
    remove_store(&dest)?;
    assert!(!dest.exists() && !aside.exists());
    assert!(!recover_store(&dest)?);

    folder(tmp.path(), "store.zarkey-old")?;
    remove_store(&dest)?;
    assert!(!aside.exists());

    folder(tmp.path(), "store")?;
    remove_store(&dest)?;
    assert!(!dest.exists());
    Ok(())
}

#[test]
fn a_failed_push_puts_origin_back() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (remote, dir, _other) = shared(tmp.path())?;
    write(&dir, "b.gpg", "b")?;
    remote.refuse_updates("main")?;
    let before = remote.refs()?;

    let previous = "file:///nonexistent/previous.git";
    Repo::open(&dir)?.set_remote(previous)?;
    assert!(connect(&dir, &remote.url).is_err());
    assert_eq!(origin(&dir)?.as_deref(), Some(previous));
    no_temp_refs(&dir)?;

    git2::Repository::open(&dir)?.remote_delete("origin")?;
    assert!(connect(&dir, &remote.url).is_err());
    assert_eq!(origin(&dir)?, None);
    assert_eq!(remote.refs()?, before);
    assert_eq!(fs::read_to_string(dir.join("b.gpg"))?, "b");
    no_temp_refs(&dir)
}

#[test]
fn a_failed_fast_forward_puts_origin_back() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (remote, dir, other) = shared(tmp.path())?;
    write(other.path(), "web/b.gpg", "b")?;
    commit(&other)?.ok_or("expected a commit")?;
    other.push(&opts())?;
    git2::Repository::open(&dir)?.remote_delete("origin")?;
    let local = head(&dir)?;

    let folder = dir.join("web");
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o500))?;
    let result = connect(&dir, &remote.url);
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o700))?;
    assert!(result.is_err());
    assert_eq!(origin(&dir)?, None);
    assert_eq!(head(&dir)?, local);
    no_temp_refs(&dir)
}

#[test]
fn connect_refuses_a_blank_url_and_a_missing_store() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let dir = plain_store(tmp.path(), "store", "AAAA")?;
    let err = connect(&dir, "  ").err().ok_or("must fail")?;
    assert_eq!(err.kind(), "invalid-input");
    assert!(!dir.join(".git").exists());
    let err = connect(&tmp.path().join("nothing"), "file:///x")
        .err()
        .ok_or("must fail")?;
    assert_eq!(err.kind(), "store-not-found");
    Ok(())
}

#[test]
fn pull_from_an_empty_remote_leaves_the_push_to_the_caller() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = Remote::new(tmp.path(), "remote.git")?;
    let fresh = git::clone(&remote.url, tmp.path().join("fresh"), &opts())?;
    assert_eq!(fresh.pull(&opts())?, PullOutcome::UpToDate);

    let dir = git_store(tmp.path(), "store", "AAAA")?;
    let repo = Repo::open(&dir)?;
    repo.set_remote(&remote.url)?;
    assert_eq!(repo.pull(&opts())?, PullOutcome::Ahead);
    repo.push(&opts())?;
    assert_eq!(repo.pull(&opts())?, PullOutcome::UpToDate);
    Ok(())
}

#[test]
fn pull_tells_a_missing_branch_from_an_empty_remote() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let (remote, dir, _other) = shared(tmp.path())?;
    let repo = Repo::open(&dir)?;
    let tracking = "refs/remotes/origin/main";
    assert_eq!(refs_of(&dir, tracking)?.len(), 1);

    // The remote loses `main` but keeps another branch; the tracking ref is now stale.
    let bare = git2::Repository::open(&remote.path)?;
    let main = bare.refname_to_id("refs/heads/main")?;
    bare.reference("refs/heads/other", main, true, "test")?;
    bare.find_reference("refs/heads/main")?.delete()?;
    let err = repo.pull(&opts()).err().ok_or("must fail")?;
    assert_eq!(err.kind(), "invalid-input");
    assert!(err.to_string().contains("no branch main"), "{err}");
    assert_eq!(refs_of(&dir, tracking)?, []);

    // Then it has no branch at all.
    bare.find_reference("refs/heads/other")?.delete()?;
    repo.push(&opts())?;
    bare.find_reference("refs/heads/main")?.delete()?;
    assert_eq!(repo.pull(&opts())?, PullOutcome::Ahead);
    assert_eq!(refs_of(&dir, tracking)?, []);
    assert!(!repo.sync_status()?.has_upstream);
    Ok(())
}

fn recipient() -> Result<Recipient, zarkey_core::Error> {
    let key = keys::generate_key("owner <owner@zarkey.test>", "passphrase")?;
    Ok(Recipient {
        fingerprint: key.fingerprint.clone(),
        public_key: key.public_key.clone(),
    })
}

#[test]
fn a_store_is_created_in_the_clone_of_an_empty_remote() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = Remote::new(tmp.path(), "remote.git")?;
    let dir = tmp.path().join("store");
    // A name other than the default, to see that it is kept.
    git::clone(&remote.url, &dir, &on("dev"))?;
    assert_eq!(git::current_branch(&dir).as_deref(), Some("dev"));
    assert_eq!(head(&dir)?, None);

    Store::create(&dir, &[recipient()?], Some(&author()))?;
    assert_eq!(origin(&dir)?.as_deref(), Some(remote.url.as_str()));
    assert_eq!(git::current_branch(&dir).as_deref(), Some("dev"));
    let repo = Repo::open(&dir)?;
    repo.push(&opts())?;
    assert_eq!(head(&dir)?, Some(remote.head("dev")?));
    Ok(())
}

#[test]
fn cloning_a_branch_the_remote_lacks_writes_nothing() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = Remote::new(tmp.path(), "remote.git")?;
    seed(tmp.path(), &remote, "main", &["a.txt"])?;
    let dir = tmp.path().join("store");

    let err = git::clone(&remote.url, &dir, &on("dev"))
        .err()
        .ok_or("must fail")?;
    assert_eq!(err.kind(), "invalid-input");
    assert!(err.to_string().contains("no branch dev"), "{err}");
    assert!(!dir.exists());

    let repo = git::clone(&remote.url, &dir, &on("main"))?;
    assert_eq!(
        repo.head_commit()?.map(|c| c.id),
        Some(remote.head("main")?)
    );
    Ok(())
}

#[test]
fn a_store_left_aside_by_a_crash_is_recovered() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let dest = tmp.path().join("store");
    assert!(!recover_store(&dest)?);
    assert!(!dest.exists());

    let aside = folder(tmp.path(), "store.zarkey-old")?;
    assert!(recover_store(&dest)?);
    assert_eq!(marker(&dest)?, "store.zarkey-old");
    assert!(!aside.exists());

    // With a store in place the swap was finished, so the leftover goes.
    write(&dest, "marker", "current")?;
    folder(tmp.path(), "store.zarkey-old")?;
    assert!(!recover_store(&dest)?);
    assert_eq!(marker(&dest)?, "current");
    assert!(!aside.exists());

    // A file of that name is not a store.
    fs::remove_dir_all(&dest)?;
    fs::write(&aside, "file")?;
    assert!(!recover_store(&dest)?);
    assert!(!dest.exists() && aside.is_file());
    Ok(())
}

#[test]
fn a_store_is_not_created_over_other_content() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let remote = Remote::new(tmp.path(), "remote.git")?;
    let owner = [recipient()?];
    let refused = |dir: &Path, author: Option<&Author>| -> TestResult {
        let err = Store::create(dir, &owner, author).err().ok_or("accepted")?;
        assert_eq!(err.kind(), "already-exists");
        assert!(!dir.join(".gpg-id").exists());
        Ok(())
    };

    let with_file = tmp.path().join("with-file");
    git::clone(&remote.url, &with_file, &opts())?;
    write(&with_file, "README.md", "hi")?;
    refused(&with_file, Some(&author()))?;

    let without_git = tmp.path().join("without-git");
    git::clone(&remote.url, &without_git, &opts())?;
    refused(&without_git, None)?;

    // Commits exist, even though HEAD names a branch that has none.
    let used = tmp.path().join("used");
    let repo = git::clone(&remote.url, &used, &opts())?;
    write(&used, "a.txt", "a")?;
    commit(&repo)?.ok_or("expected a commit")?;
    fs::remove_file(used.join("a.txt"))?;
    refused(&used, Some(&author()))?;
    git2::Repository::open(&used)?.set_head("refs/heads/unborn")?;
    refused(&used, Some(&author()))?;

    let fake = tmp.path().join("fake");
    fs::create_dir_all(fake.join(".git"))?;
    refused(&fake, Some(&author()))
}

fn folder(tmp: &Path, name: &str) -> std::io::Result<PathBuf> {
    let dir = tmp.join(name);
    write(&dir, "marker", name)?;
    Ok(dir)
}

fn marker(dir: &Path) -> std::io::Result<String> {
    fs::read_to_string(dir.join("marker"))
}

#[test]
fn replace_store_swaps_in_the_new_folder() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let dest = folder(tmp.path(), "store")?;
    let aside = tmp.path().join("store.zarkey-old");

    replace_store(folder(tmp.path(), "first")?, &dest)?;
    assert_eq!(marker(&dest)?, "first");
    assert!(!aside.exists() && !tmp.path().join("first").exists());

    // A leftover from an earlier crash does not get in the way.
    folder(tmp.path(), "store.zarkey-old")?;
    replace_store(folder(tmp.path(), "second")?, &dest)?;
    assert_eq!(marker(&dest)?, "second");
    assert!(!aside.exists());

    fs::remove_dir_all(&dest)?;
    replace_store(folder(tmp.path(), "third")?, &dest)?;
    assert_eq!(marker(&dest)?, "third");
    Ok(())
}

#[test]
fn replace_store_keeps_the_old_store_when_it_cannot_finish() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let dest = folder(tmp.path(), "store")?;

    let err = replace_store(tmp.path().join("nothing"), &dest)
        .err()
        .ok_or("must fail")?;
    assert_eq!(err.kind(), "store-not-found");
    assert_eq!(marker(&dest)?, "store");

    assert!(replace_store(&dest, &dest).is_err());
    assert_eq!(marker(&dest)?, "store");

    // The rename of the new folder fails, so the old one is moved back.
    let locked = tmp.path().join("locked");
    let incoming = folder(&locked, "incoming")?;
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o500))?;
    let result = replace_store(&incoming, &dest);
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o700))?;
    assert!(result.is_err());
    assert_eq!(marker(&dest)?, "store");
    assert!(!tmp.path().join("store.zarkey-old").exists());

    // With no store in place, the leftover may be the only copy.
    fs::remove_dir_all(&dest)?;
    let aside = folder(tmp.path(), "store.zarkey-old")?;
    let err = replace_store(&incoming, &dest).err().ok_or("must fail")?;
    assert_eq!(err.kind(), "already-exists");
    assert_eq!(marker(&aside)?, "store.zarkey-old");
    assert!(incoming.exists() && !dest.exists());
    Ok(())
}
