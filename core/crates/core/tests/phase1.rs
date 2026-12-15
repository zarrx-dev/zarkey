//! Phase 1 core features checked against the gpg CLI. Every gpg call uses a throwaway
//! GNUPGHOME inside a temp directory.

use std::{
    fs,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};

use tempfile::TempDir;
use zarkey_core::{
    Entry, Error, Keyring, Store,
    git::{Author, Repo},
    keys::{self, GeneratedKey},
    store::Recipient,
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

const PASS: &str = "phase1-passphrase";

struct Gpg {
    home: TempDir,
}

impl Gpg {
    fn new() -> Result<Gpg, Box<dyn std::error::Error>> {
        let home = tempfile::tempdir()?;
        fs::set_permissions(
            home.path(),
            std::os::unix::fs::PermissionsExt::from_mode(0o700),
        )?;
        Ok(Gpg { home })
    }

    fn run(&self, args: &[&str], stdin: &[u8]) -> std::process::Output {
        let mut child = Command::new("gpg")
            .env("GNUPGHOME", self.home.path())
            .args(["--batch", "--yes", "--pinentry-mode", "loopback"])
            .args(["--passphrase", PASS])
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn gpg");
        let mut pipe = child.stdin.take().expect("stdin");
        pipe.write_all(stdin).expect("write stdin");
        drop(pipe);
        child.wait_with_output().expect("gpg output")
    }

    fn ok(&self, args: &[&str], stdin: &[u8]) -> Vec<u8> {
        let out = self.run(args, stdin);
        assert!(
            out.status.success(),
            "gpg {args:?} failed: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        out.stdout
    }
}

impl Drop for Gpg {
    fn drop(&mut self) {
        let _ = Command::new("gpgconf")
            .env("GNUPGHOME", self.home.path())
            .args(["--kill", "gpg-agent"])
            .output();
    }
}

fn author() -> Author {
    Author {
        name: "Test".to_owned(),
        email: "test@example.invalid".to_owned(),
    }
}

fn new_key(name: &str) -> Result<GeneratedKey, Error> {
    keys::generate_key(&format!("{name} <{name}@zarkey.test>"), PASS)
}

fn recipient(key: &GeneratedKey) -> Recipient {
    Recipient {
        fingerprint: key.fingerprint.clone(),
        public_key: key.public_key.clone(),
    }
}

fn keyring(store: &Store, key: &GeneratedKey) -> Result<Keyring, Error> {
    let mut ring = Keyring::new();
    store.load_public_keys(&mut ring)?;
    ring.set_secret_key(key.secret_key.as_bytes())?;
    Ok(ring)
}

fn gpg_decrypt(gpg: &Gpg, store: &Store, entry: &str) -> Vec<u8> {
    let path = store.root().join(format!("{entry}.gpg"));
    gpg.ok(&["--decrypt", path.to_str().expect("utf8 path")], b"")
}

#[test]
fn generated_key_is_accepted_by_gpg_and_readable_by_us() -> TestResult {
    let key = new_key("gen")?;
    let gpg = Gpg::new()?;
    gpg.ok(&["--import"], key.public_key.as_bytes());

    // The key has the requested shape: EdDSA primary (certify + sign), ECDH cv25519 subkey.
    let colons =
        String::from_utf8(gpg.ok(&["--with-colons", "--list-keys", &key.fingerprint], b""))?;
    let pub_line = colons
        .lines()
        .find(|l| l.starts_with("pub:"))
        .ok_or("no pub")?;
    let fields: Vec<&str> = pub_line.split(':').collect();
    assert_eq!(fields[3], "22", "EdDSA primary: {pub_line}");
    assert_eq!(fields[4].len(), 16);
    assert!(
        fields[11].contains('c') && fields[11].contains('s'),
        "{pub_line}"
    );
    let sub_line = colons
        .lines()
        .find(|l| l.starts_with("sub:"))
        .ok_or("no sub")?;
    let sub: Vec<&str> = sub_line.split(':').collect();
    assert_eq!(sub[3], "18", "ECDH subkey: {sub_line}");
    assert_eq!(sub[16], "cv25519", "{sub_line}");
    assert!(sub[11].contains('e'), "{sub_line}");
    let fpr = colons
        .lines()
        .find(|l| l.starts_with("fpr:"))
        .and_then(|l| l.split(':').nth(9))
        .ok_or("no fpr")?;
    assert_eq!(fpr, key.fingerprint);

    // gpg encrypts to it, we decrypt.
    let ct = gpg.ok(
        &[
            "--trust-model",
            "always",
            "--encrypt",
            "--recipient",
            &key.fingerprint,
        ],
        b"from gpg\n",
    );
    let mut ring = Keyring::new();
    ring.set_secret_key(key.secret_key.as_bytes())?;
    let plain = zarkey_core::crypto::decrypt(&ct, ring.secret_key().ok_or("no key")?, PASS)?;
    assert_eq!(&**plain, b"from gpg\n");

    // The secret half imports into gpg with its passphrase, and gpg decrypts what we encrypt.
    gpg.ok(&["--import"], key.secret_key.as_bytes());
    let ours = zarkey_core::crypto::encrypt(b"from us\n", &[&ring.public_keys()[0]])?;
    assert_eq!(gpg.ok(&["--decrypt"], &ours), b"from us\n");
    Ok(())
}

#[test]
fn imported_key_checks_the_passphrase() -> TestResult {
    let key = new_key("imp")?;
    let ok = keys::import_secret_key(key.secret_key.as_bytes(), PASS)?;
    assert_eq!(ok.fingerprint, key.fingerprint);

    // Also a gpg-made key, exported with gpg.
    let gpg = Gpg::new()?;
    gpg.ok(
        &[
            "--quick-generate-key",
            "gpgmade <g@zarkey.test>",
            "ed25519",
            "default",
            "never",
        ],
        b"",
    );
    let exported = gpg.ok(&["--armor", "--export-secret-keys"], b"");
    assert!(keys::import_secret_key(&exported, PASS).is_ok());
    let err = keys::import_secret_key(&exported, "wrong")
        .err()
        .ok_or("accepted")?;
    assert_eq!(err.kind(), "wrong-passphrase");
    let err = keys::import_secret_key(key.secret_key.as_bytes(), "")
        .err()
        .ok_or("accepted")?;
    assert_eq!(err.kind(), "wrong-passphrase");
    Ok(())
}

#[test]
fn create_store_writes_gpg_id_public_keys_and_initial_commit() -> TestResult {
    let key = new_key("owner")?;
    let tmp = tempfile::tempdir()?;
    let root = tmp.path().join("store");
    let store = Store::create(&root, &[recipient(&key)], Some(&author()))?;

    assert_eq!(
        fs::read_to_string(root.join(".gpg-id"))?,
        format!("{}\n", key.fingerprint)
    );
    assert!(
        root.join(format!(".public-keys/{}.asc", key.fingerprint))
            .is_file()
    );
    assert_eq!(
        store.read_gpg_id("")?,
        std::slice::from_ref(&key.fingerprint)
    );

    let repo = Repo::open(&root)?;
    let head = repo.head_commit()?.ok_or("no initial commit")?;
    assert_eq!(head.summary, "Initialize password store");
    let git = git2::Repository::open(&root)?;
    let tree = git.head()?.peel_to_commit()?.tree()?;
    assert!(tree.get_path(Path::new(".gpg-id")).is_ok());
    assert!(
        tree.get_path(Path::new(&format!(".public-keys/{}.asc", key.fingerprint)))
            .is_ok()
    );
    assert_eq!(git.head()?.shorthand()?, "main");

    // The keyring loads the stored key, and a new entry works end to end with gpg.
    let ring = keyring(&store, &key)?;
    let mut entry = Entry::new("s3cret");
    entry.push_field("login", "me");
    store.add("site/example", &entry, &ring, None)?;
    assert_eq!(store.read("site/example", &ring, PASS)?, entry);
    let gpg = Gpg::new()?;
    gpg.ok(&["--import"], key.secret_key.as_bytes());
    assert_eq!(
        gpg_decrypt(&gpg, &store, "site/example"),
        entry.serialize().as_bytes()
    );
    Ok(())
}

#[test]
fn create_store_without_git_and_with_guards() -> TestResult {
    let key = new_key("plain")?;
    let other = new_key("other")?;
    let tmp = tempfile::tempdir()?;

    let root = tmp.path().join("nogit");
    Store::create(&root, &[recipient(&key)], None)?;
    assert!(!root.join(".git").exists());

    // Existing non-empty directory, mismatching fingerprint, no recipients.
    let err = Store::create(&root, &[recipient(&key)], None)
        .err()
        .ok_or("overwrote")?;
    assert_eq!(err.kind(), "already-exists");
    let wrong = Recipient {
        fingerprint: other.fingerprint.clone(),
        public_key: key.public_key.clone(),
    };
    let err = Store::create(tmp.path().join("b"), &[wrong], None)
        .err()
        .ok_or("accepted")?;
    assert_eq!(err.kind(), "invalid-input");
    assert!(!tmp.path().join("b").exists());
    let err = Store::create(tmp.path().join("c"), &[], None)
        .err()
        .ok_or("accepted")?;
    assert_eq!(err.kind(), "invalid-input");

    // An existing empty directory is fine, and so are spaced, lower-case fingerprints.
    let empty = tmp.path().join("empty");
    fs::create_dir(&empty)?;
    let spaced = Recipient {
        fingerprint: format!("0x{}", key.fingerprint.to_lowercase()),
        public_key: key.public_key.clone(),
    };
    Store::create(&empty, &[spaced], None)?;
    Ok(())
}

#[test]
fn gpg_id_read_write_and_public_key_loading() -> TestResult {
    let a = new_key("a")?;
    let b = new_key("b")?;
    let tmp = tempfile::tempdir()?;
    let store = Store::create(tmp.path().join("s"), &[recipient(&a)], None)?;

    store.write_gpg_id("team/sub", &[a.fingerprint.clone(), b.fingerprint.clone()])?;
    assert_eq!(
        store.read_gpg_id("team/sub")?,
        [a.fingerprint.clone(), b.fingerprint.clone()]
    );
    assert_eq!(store.recipients("team/sub/x")?.len(), 2);
    assert_eq!(
        store.read_gpg_id("team").err().ok_or("inherited")?.kind(),
        "no-recipients"
    );
    assert_eq!(
        store.write_gpg_id("", &[]).err().ok_or("accepted")?.kind(),
        "invalid-input"
    );
    assert_eq!(
        store
            .write_gpg_id("../x", std::slice::from_ref(&a.fingerprint))
            .err()
            .ok_or("accepted")?
            .kind(),
        "invalid-path"
    );

    assert_eq!(
        store.save_public_key(b.public_key.as_bytes())?,
        b.fingerprint
    );
    fs::write(store.root().join(".public-keys/broken.asc"), "garbage")?;
    let mut ring = Keyring::new();
    let load = store.load_public_keys(&mut ring)?;
    assert_eq!(load.loaded, 2);
    assert_eq!(load.failed.len(), 1);
    assert_eq!(load.failed[0].0, "broken.asc");
    assert!(ring.find_recipient(&b.fingerprint).is_ok());
    Ok(())
}

#[test]
fn reencrypt_adds_a_recipient_with_fresh_ciphertext_and_reports_progress() -> TestResult {
    let a = new_key("a")?;
    let b = new_key("b")?;
    let tmp = tempfile::tempdir()?;
    let store = Store::create(tmp.path().join("s"), &[recipient(&a)], None)?;
    let ring = keyring(&store, &a)?;
    for (name, pw) in [("one", "1"), ("dir/two", "2"), ("dir/deep/three", "3")] {
        store.add(name, &Entry::new(pw), &ring, None)?;
    }
    // A nested .gpg-id keeps one folder on a different recipient set.
    store.write_gpg_id("only-a", std::slice::from_ref(&a.fingerprint))?;
    store.add("only-a/four", &Entry::new("4"), &ring, None)?;
    let before: Vec<Vec<u8>> = store
        .list()?
        .iter()
        .map(|e| store.read_ciphertext(e))
        .collect::<Result<_, _>>()?;

    // Now b joins at the root.
    store.save_public_key(b.public_key.as_bytes())?;
    store.write_gpg_id("", &[a.fingerprint.clone(), b.fingerprint.clone()])?;
    let ring = keyring(&store, &a)?;

    let wrong = store
        .reencrypt_all(&ring, "wrong", None, &mut |_, _| {})
        .err()
        .ok_or("accepted")?;
    assert_eq!(wrong.kind(), "wrong-passphrase");

    let mut calls = Vec::new();
    let report = store.reencrypt_all(&ring, PASS, None, &mut |done, total| {
        calls.push((done, total))
    })?;
    assert_eq!((report.total, report.succeeded), (4, 4));
    assert!(report.failed.is_empty(), "{:?}", report.failed);
    assert_eq!(calls, [(0, 4), (1, 4), (2, 4), (3, 4), (4, 4)]);

    let after: Vec<Vec<u8>> = store
        .list()?
        .iter()
        .map(|e| store.read_ciphertext(e))
        .collect::<Result<_, _>>()?;
    assert!(
        before.iter().zip(&after).all(|(x, y)| x != y),
        "fresh ciphertext"
    );

    // b alone can now read the shared entries but not the a-only one.
    let gpg_b = Gpg::new()?;
    gpg_b.ok(&["--import"], b.secret_key.as_bytes());
    for (name, pw) in [("one", "1"), ("dir/two", "2"), ("dir/deep/three", "3")] {
        assert_eq!(
            gpg_decrypt(&gpg_b, &store, name),
            format!("{pw}\n").as_bytes()
        );
    }
    let path = store.root().join("only-a/four.gpg");
    let out = gpg_b.run(&["--decrypt", path.to_str().ok_or("path")?], b"");
    assert!(!out.status.success());

    // a still reads everything.
    let ring_a = keyring(&store, &a)?;
    assert_eq!(store.read("only-a/four", &ring_a, PASS)?.password(), "4");
    assert_eq!(store.read("dir/deep/three", &ring_a, PASS)?.password(), "3");
    Ok(())
}

#[test]
fn reencrypt_collects_per_entry_errors_without_stopping() -> TestResult {
    let a = new_key("a")?;
    let other = new_key("other")?;
    let tmp = tempfile::tempdir()?;
    let store = Store::create(tmp.path().join("s"), &[recipient(&a)], None)?;
    let ring = keyring(&store, &a)?;
    store.add("good", &Entry::new("g"), &ring, None)?;
    store.add("also-good", &Entry::new("g2"), &ring, None)?;
    store.write_ciphertext("broken", b"not openpgp data")?;

    // An entry encrypted to someone else only.
    let mut other_ring = Keyring::new();
    other_ring.set_secret_key(other.secret_key.as_bytes())?;
    let foreign = zarkey_core::crypto::encrypt(b"x\n", &[&other_ring.public_keys()[0]])?;
    store.write_ciphertext("foreign", &foreign)?;
    let foreign_before = store.read_ciphertext("foreign")?;
    let broken_before = store.read_ciphertext("broken")?;

    let mut last = (0, 0);
    let report = store.reencrypt_all(&ring, PASS, None, &mut |d, t| last = (d, t))?;
    assert_eq!(last, (4, 4));
    assert_eq!((report.total, report.succeeded), (4, 2));
    let mut failed: Vec<&str> = report.failed.iter().map(|f| f.entry.as_str()).collect();
    failed.sort();
    assert_eq!(failed, ["broken", "foreign"]);
    assert!(
        report
            .failed
            .iter()
            .all(|f| !f.kind.is_empty() && !f.message.is_empty())
    );
    // Failed entries are left exactly as they were.
    assert_eq!(store.read_ciphertext("foreign")?, foreign_before);
    assert_eq!(store.read_ciphertext("broken")?, broken_before);
    Ok(())
}

#[test]
fn add_rename_and_delete_entries() -> TestResult {
    let a = new_key("a")?;
    let tmp = tempfile::tempdir()?;
    let store = Store::create(tmp.path().join("s"), &[recipient(&a)], None)?;
    let ring = keyring(&store, &a)?;

    store.add("old/name", &Entry::new("pw"), &ring, None)?;
    assert_eq!(
        store
            .add("old/name", &Entry::new("other"), &ring, None)
            .err()
            .ok_or("overwrote")?
            .kind(),
        "already-exists"
    );
    assert_eq!(store.read("old/name", &ring, PASS)?.password(), "pw");

    // Move into new folders; the emptied source folder goes away.
    store.rename("old/name", "new/deeper/place")?;
    assert!(!store.root().join("old").exists());
    assert_eq!(store.list()?, ["new/deeper/place"]);
    assert_eq!(
        store.read("new/deeper/place", &ring, PASS)?.password(),
        "pw"
    );

    // Plain rename in the same folder, and renaming onto itself.
    store.rename("new/deeper/place", "new/deeper/renamed")?;
    store.rename("new/deeper/renamed", "new/deeper/renamed")?;
    assert_eq!(store.list()?, ["new/deeper/renamed"]);

    store.add("top", &Entry::new("t"), &ring, None)?;
    assert_eq!(
        store
            .rename("top", "new/deeper/renamed")
            .err()
            .ok_or("overwrote")?
            .kind(),
        "already-exists"
    );
    assert_eq!(
        store.rename("missing", "x").err().ok_or("moved")?.kind(),
        "not-found"
    );
    assert_eq!(
        store
            .rename("top", "../escape")
            .err()
            .ok_or("moved")?
            .kind(),
        "invalid-path"
    );
    assert_eq!(
        store.rename("top", ".git/x").err().ok_or("moved")?.kind(),
        "invalid-path"
    );
    assert!(store.root().join("top.gpg").is_file());

    store.delete("new/deeper/renamed")?;
    assert!(!store.root().join("new").exists());
    assert_eq!(store.list()?, ["top"]);
    assert!(store.root().join(".gpg-id").is_file());
    Ok(())
}

#[test]
fn is_root_recipient_needs_a_real_match() -> TestResult {
    let owner = new_key("owner")?;
    // Same email in the user id, different key.
    let twin = new_key("owner")?;
    let owner_pub = owner.public_key.as_bytes();
    let twin_pub = twin.public_key.as_bytes();
    let tmp = tempfile::tempdir()?;
    let store = Store::create(tmp.path().join("store"), &[recipient(&owner)], None)?;

    // Empty store: an email match alone is not enough.
    store.write_gpg_id("", &["owner@zarkey.test".to_owned()])?;
    assert!(!store.is_root_recipient(owner_pub)?);
    assert!(!store.is_root_recipient(twin_pub)?);

    // Entries encrypted to the owner key only.
    store.write_gpg_id("", std::slice::from_ref(&owner.fingerprint))?;
    let ring = keyring(&store, &owner)?;
    store.add("site/a", &Entry::new("pw"), &ring, None)?;
    store.write_gpg_id("", &["owner@zarkey.test".to_owned()])?;
    assert!(store.is_root_recipient(owner_pub)?);
    assert!(!store.is_root_recipient(twin_pub)?);

    // A folder with its own .gpg-id is ignored; only the root scope is checked.
    store.write_gpg_id("sub", std::slice::from_ref(&owner.fingerprint))?;
    store.delete("site/a")?;
    store.add("sub/b", &Entry::new("pw"), &ring, None)?;
    assert!(!store.is_root_recipient(owner_pub)?);

    // A line naming the fingerprint (or a key id) counts, with no entries needed.
    store.write_gpg_id("", std::slice::from_ref(&twin.fingerprint))?;
    assert!(store.is_root_recipient(twin_pub)?);
    assert!(!store.is_root_recipient(owner_pub)?);
    store.write_gpg_id("", &[format!("0x{}", &twin.fingerprint[24..])])?;
    assert!(store.is_root_recipient(twin_pub)?);
    Ok(())
}

#[test]
fn store_recipient_helpers_resolve_any_gpg_id_line() -> TestResult {
    let owner = new_key("owner")?;
    let other = new_key("other")?;
    let tmp = tempfile::tempdir()?;
    let store = Store::create(tmp.path().join("store"), &[recipient(&owner)], None)?;

    let owner_pub = owner.public_key.as_bytes();
    let other_pub = other.public_key.as_bytes();
    assert_eq!(
        store.matching_root_recipient(owner_pub)?.as_deref(),
        Some(owner.fingerprint.as_str())
    );
    assert_eq!(store.matching_root_recipient(other_pub)?, None);

    let email = "owner@zarkey.test";
    for line in [
        email.to_owned(),
        owner.fingerprint[24..].to_lowercase(),
        format!("0x{}!", &owner.fingerprint[32..]),
    ] {
        store.write_gpg_id("", std::slice::from_ref(&line))?;
        assert_eq!(
            store.matching_root_recipient(owner_pub)?.as_deref(),
            Some(line.as_str())
        );
        assert_eq!(store.matching_root_recipient(other_pub)?, None);
    }

    store.write_gpg_id(
        "",
        &["gone@nowhere.test".to_owned(), owner.fingerprint.clone()],
    )?;
    let described = store.describe_root_recipients(Some(other_pub))?;
    assert_eq!(described.len(), 2);
    assert_eq!(described[0].spec, "gone@nowhere.test");
    assert_eq!(described[0].fingerprint, None);
    assert_eq!(
        described[1].fingerprint.as_deref(),
        Some(owner.fingerprint.as_str())
    );
    assert!(described[1].user_id.is_some());

    store.write_gpg_id("", &["other".to_owned()])?;
    assert_eq!(store.describe_root_recipients(None)?[0].fingerprint, None);
    assert_eq!(
        store.describe_root_recipients(Some(other_pub))?[0]
            .fingerprint
            .as_deref(),
        Some(other.fingerprint.as_str())
    );
    Ok(())
}
