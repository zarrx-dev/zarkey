//! On-device check of git sync.
//!
//! Usage:
//!   git_check ssh   <ssh-url>   <work-dir> <private-key-file>
//!   git_check https <https-url> <work-dir>
//!
//! ssh mode: clone, write zarkey-check/last-run.txt, commit, push, pull.
//! https mode: clone only and print HEAD. Set ZARKEY_SSL_CERT_DIR to force a CA directory.

use std::{
    fs,
    path::PathBuf,
    process::ExitCode,
    time::{Instant, SystemTime, UNIX_EPOCH},
};

use zarkey_core::git::{self, Auth, GitOptions, Repo};
use zeroize::Zeroizing;

fn step<T, E: std::fmt::Display>(name: &str, f: impl FnOnce() -> Result<T, E>) -> Option<T> {
    let start = Instant::now();
    let result = f();
    let ms = start.elapsed().as_millis();
    match result {
        Ok(v) => {
            println!("PASS {name} ({ms} ms)");
            Some(v)
        }
        Err(e) => {
            println!("FAIL {name} ({ms} ms): {e}");
            None
        }
    }
}

fn device_info() -> String {
    let uname = std::process::Command::new("uname")
        .arg("-srm")
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned())
        .unwrap_or_default();
    format!(
        "{} {} {uname}",
        std::env::consts::OS,
        std::env::consts::ARCH
    )
}

fn base_options(auth: Auth) -> GitOptions {
    let ssl_cert_dir = std::env::var_os("ZARKEY_SSL_CERT_DIR").map(PathBuf::from);
    println!(
        "INFO ssl cert dir: {:?}",
        ssl_cert_dir.clone().or_else(git::default_ssl_dir)
    );
    GitOptions {
        auth,
        ssl_cert_dir,
        known_hosts: Vec::new(),
        branch: None,
    }
}

fn run_ssh(url: &str, dir: &str, key_file: &str) -> Option<()> {
    let key = Zeroizing::new(step("read key file", || fs::read_to_string(key_file))?);
    let opts = base_options(Auth::SshKey {
        private_key: key,
        passphrase: None,
    });

    let repo: Repo = step("clone", || git::clone(url, dir, &opts))?;
    let head = step("head", || repo.head_commit())?;
    println!("INFO HEAD after clone: {head:?}");

    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let dir_path = repo.path().join("zarkey-check");
    step("write last-run.txt", || {
        fs::create_dir_all(&dir_path)?;
        fs::write(
            dir_path.join("last-run.txt"),
            format!("unix time: {secs}\ndevice: {}\n", device_info()),
        )
    })?;

    let commit = step("commit_all", || {
        repo.commit_all(
            &format!("check: device run at {secs}"),
            "Zarkey Check",
            "check@zarkey.invalid",
        )
    })?;
    println!("INFO commit: {commit:?}");

    step("push", || repo.push(&opts))?;
    let outcome = step("pull", || repo.pull(&opts))?;
    println!("INFO pull outcome: {outcome:?}");
    Some(())
}

fn run_https(url: &str, dir: &str) -> Option<()> {
    let opts = base_options(Auth::None);
    let repo = step("clone", || git::clone(url, dir, &opts))?;
    let head = step("head", || repo.head_commit())?;
    println!("INFO HEAD: {head:?}");
    Some(())
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let ok = match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["ssh", url, dir, key] => run_ssh(url, dir, key),
        ["https", url, dir] => run_https(url, dir),
        _ => {
            eprintln!("usage: git_check ssh <url> <dir> <key-file> | git_check https <url> <dir>");
            return ExitCode::from(2);
        }
    };
    if ok.is_some() {
        println!("RESULT PASS");
        ExitCode::SUCCESS
    } else {
        println!("RESULT FAIL");
        ExitCode::FAILURE
    }
}
