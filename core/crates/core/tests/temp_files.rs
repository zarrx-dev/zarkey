use std::fs;

use zarkey_core::git::{self, Author};

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn author() -> Author {
    Author {
        name: "Test".to_owned(),
        email: "test@example.invalid".to_owned(),
    }
}

fn committed_files(dir: &std::path::Path) -> Result<Vec<String>, Box<dyn std::error::Error>> {
    let repo = git2::Repository::open(dir)?;
    let tree = repo.head()?.peel_to_commit()?.tree()?;
    let mut names = Vec::new();
    tree.walk(git2::TreeWalkMode::PreOrder, |root, e| {
        names.push(format!("{root}{}", e.name().unwrap_or("")));
        0
    })?;
    Ok(names)
}

fn setup() -> Result<(tempfile::TempDir, std::path::PathBuf, git::Repo), Box<dyn std::error::Error>>
{
    let tmp = tempfile::tempdir()?;
    let dir = tmp.path().join("store");
    fs::create_dir_all(&dir)?;
    fs::write(dir.join("a.gpg"), b"one")?;
    let repo = git::init(&dir, &author())?;
    Ok((tmp, dir, repo))
}

/// A temp file from a dead process is deleted and never committed.
#[test]
fn foreign_pid_temp_file_is_removed_and_not_committed() -> TestResult {
    let (_tmp, dir, repo) = setup()?;
    let foreign = std::process::id().wrapping_add(1);
    fs::create_dir_all(dir.join("sub"))?;
    let stale = dir.join(format!(".zarkey-tmp-{foreign}-0"));
    let stale_sub = dir.join("sub").join(format!(".zarkey-tmp-{foreign}-1"));
    fs::write(&stale, b"half")?;
    fs::write(&stale_sub, b"half")?;
    fs::write(dir.join("b.gpg"), b"two")?;

    repo.commit_all("Add b", "Test", "test@example.invalid")?;
    assert!(!stale.exists());
    assert!(!stale_sub.exists());
    let files = committed_files(&dir)?;
    assert!(files.iter().all(|f| !f.contains(".zarkey-tmp-")));
    Ok(())
}

/// A temp file of this process may be in flight: not committed, left on disk.
#[test]
fn current_pid_temp_file_is_not_committed_but_kept() -> TestResult {
    let (_tmp, dir, repo) = setup()?;
    let mine = dir.join(format!(".zarkey-tmp-{}-0", std::process::id()));
    fs::write(&mine, b"in flight")?;
    fs::write(dir.join("b.gpg"), b"two")?;

    repo.commit_all("Add b", "Test", "test@example.invalid")?;
    assert!(mine.exists());
    let files = committed_files(&dir)?;
    assert!(files.iter().all(|f| !f.contains(".zarkey-tmp-")));
    Ok(())
}

/// Normal entries still commit, and unrelated dotfiles are untouched.
#[test]
fn normal_entries_still_commit() -> TestResult {
    let (_tmp, dir, repo) = setup()?;
    fs::write(dir.join(".zarkey-other"), b"keep")?;
    fs::write(dir.join("b.gpg"), b"two")?;

    let id = repo.commit_all("Add b", "Test", "test@example.invalid")?;
    assert!(id.is_some());
    assert!(dir.join(".zarkey-other").exists());
    let files = committed_files(&dir)?;
    assert!(files.contains(&"a.gpg".to_owned()));
    assert!(files.contains(&"b.gpg".to_owned()));
    assert!(files.contains(&".zarkey-other".to_owned()));
    Ok(())
}
