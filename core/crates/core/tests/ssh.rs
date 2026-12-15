//! A generated SSH key works with the git layer, straight from memory. Runs a throwaway
//! `sshd` on 127.0.0.1 (random port, this user, temp config) in front of a local bare repo,
//! and skips itself when `sshd` or `ssh-keygen` is not installed.

use std::{
    fs,
    net::TcpListener,
    path::Path,
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};

use zarkey_core::{
    git::{self, Auth, GitOptions, KnownHost},
    sshkey::generate_ssh_key,
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

struct Sshd(Child);

impl Drop for Sshd {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn find(program: &str) -> Option<String> {
    ["/usr/sbin", "/usr/bin", "/sbin", "/bin"]
        .iter()
        .map(|dir| format!("{dir}/{program}"))
        .find(|p| Path::new(p).exists())
}

fn free_port() -> Result<u16, Box<dyn std::error::Error>> {
    Ok(TcpListener::bind("127.0.0.1:0")?.local_addr()?.port())
}

#[test]
fn generated_ssh_key_clones_commits_and_pushes_over_ssh() -> TestResult {
    let (Some(sshd), Some(keygen)) = (find("sshd"), find("ssh-keygen")) else {
        eprintln!("skipped: sshd or ssh-keygen not installed");
        return Ok(());
    };
    let user = std::env::var("USER").or_else(|_| std::env::var("LOGNAME"))?;
    let tmp = tempfile::tempdir()?;
    let dir = tmp.path();
    fs::set_permissions(dir, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;

    // Server side: host key, authorised key, bare repository.
    let host_key = dir.join("host_ed25519");
    let status = Command::new(&keygen)
        .args(["-q", "-t", "ed25519", "-N", "", "-f"])
        .arg(&host_key)
        .status()?;
    assert!(status.success());
    let host_pub = fs::read_to_string(dir.join("host_ed25519.pub"))?;
    let host_blob = host_pub
        .split_whitespace()
        .nth(1)
        .ok_or("host key blob")?
        .to_owned();

    let pair = generate_ssh_key()?;
    fs::write(
        dir.join("authorized_keys"),
        format!("{}\n", pair.public_key),
    )?;

    let bare = dir.join("remote.git");
    let mut init = git2::RepositoryInitOptions::new();
    init.bare(true).initial_head("main");
    git2::Repository::init_opts(&bare, &init)?;

    let port = free_port()?;
    let config = dir.join("sshd_config");
    fs::write(
        &config,
        format!(
            "Port {port}\nListenAddress 127.0.0.1\nHostKey {host}\nPidFile {pid}\n\
             AuthorizedKeysFile {auth}\nPasswordAuthentication no\n\
             KbdInteractiveAuthentication no\nPubkeyAuthentication yes\nUsePAM no\n\
             StrictModes no\nAllowUsers {user}\n",
            host = host_key.display(),
            pid = dir.join("sshd.pid").display(),
            auth = dir.join("authorized_keys").display(),
        ),
    )?;
    let _server = Sshd(
        Command::new(&sshd)
            .args(["-D", "-e", "-f"])
            .arg(&config)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?,
    );
    let deadline = Instant::now() + Duration::from_secs(10);
    while std::net::TcpStream::connect(("127.0.0.1", port)).is_err() {
        assert!(Instant::now() < deadline, "sshd did not start");
        std::thread::sleep(Duration::from_millis(100));
    }

    let url = format!("ssh://{user}@127.0.0.1:{port}{}", bare.display());
    let opts = GitOptions {
        auth: Auth::SshKey {
            private_key: pair.private_key.clone(),
            passphrase: None,
        },
        known_hosts: vec![KnownHost {
            host: "127.0.0.1".to_owned(),
            key_type: "ssh-ed25519".to_owned(),
            key_base64: host_blob,
        }],
        ..GitOptions::default()
    };

    let repo = git::clone(&url, dir.join("work"), &opts)?;
    fs::write(repo.path().join("a.txt"), "hello\n")?;
    repo.commit_all("add a", "Test", "test@example.invalid")?
        .ok_or("expected a commit")?;
    repo.push(&opts)?;

    let status = repo.fetch_status(&opts)?;
    assert_eq!(
        (status.ahead, status.behind, status.has_upstream),
        (0, 0, true)
    );
    let remote_head = git2::Repository::open(&bare)?
        .head()?
        .peel_to_commit()?
        .id();
    assert_eq!(
        repo.head_commit()?.map(|c| c.id),
        Some(remote_head.to_string())
    );

    // A different key is refused.
    let stranger = generate_ssh_key()?;
    let bad = GitOptions {
        auth: Auth::SshKey {
            private_key: stranger.private_key.clone(),
            passphrase: None,
        },
        known_hosts: opts.known_hosts.clone(),
        ..GitOptions::default()
    };
    assert!(git::clone(&url, dir.join("work2"), &bad).is_err());
    Ok(())
}
