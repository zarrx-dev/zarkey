use std::fs;

use zarkey_core::git::{self, Author};

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn author() -> Author {
    Author {
        name: "Test".to_owned(),
        email: "test@example.invalid".to_owned(),
    }
}

/// A process killed during a commit leaves `index.lock`, `HEAD.lock` and ref locks behind.
/// The next commit of a later run must still succeed.
#[test]
fn commit_recovers_from_locks_left_by_a_killed_process() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let dir = tmp.path().join("store");
    fs::create_dir_all(&dir)?;
    fs::write(dir.join("a.gpg"), b"one")?;
    let repo = git::init(&dir, &author())?;

    fs::write(dir.join("b.gpg"), b"two")?;
    let git_dir = dir.join(".git");
    fs::write(git_dir.join("index.lock"), b"")?;
    fs::write(git_dir.join("HEAD.lock"), b"")?;
    fs::write(git_dir.join("refs/heads/main.lock"), b"")?;

    let id = repo.commit_all("Add b", "Test", "test@example.invalid")?;
    assert!(id.is_some(), "the commit went through");
    assert!(!git_dir.join("index.lock").exists());
    assert!(!git_dir.join("HEAD.lock").exists());
    assert!(!git_dir.join("refs/heads/main.lock").exists());
    Ok(())
}
