//! Interop tests against the gpg CLI. Every gpg call uses a throwaway GNUPGHOME.

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use tempfile::TempDir;
use zarkey_core::{Entry, Error, Keyring, Store};

const PASS: &str = "test-passphrase-123";

struct TestKey {
    email: String,
    fingerprint: String,
    public_armor: Vec<u8>,
    secret_armor: Vec<u8>,
}

impl TestKey {
    fn long_id(&self) -> &str {
        &self.fingerprint[self.fingerprint.len() - 16..]
    }
}

struct Fixture {
    home: TempDir,
    store_dir: TempDir,
    rsa: TestKey,
    ed: TestKey,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = Command::new("gpgconf")
            .env("GNUPGHOME", self.home.path())
            .args(["--kill", "gpg-agent"])
            .output();
    }
}

fn gpg_raw(home: &Path, args: &[&str], stdin: Option<&[u8]>) -> std::process::Output {
    let mut cmd = Command::new("gpg");
    cmd.env("GNUPGHOME", home)
        .args(["--batch", "--yes", "--pinentry-mode", "loopback"])
        .args(["--passphrase", PASS])
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().expect("spawn gpg");
    let mut pipe = child.stdin.take().expect("stdin");
    if let Some(data) = stdin {
        pipe.write_all(data).expect("write stdin");
    }
    drop(pipe);
    child.wait_with_output().expect("gpg output")
}

fn gpg_ok(home: &Path, args: &[&str], stdin: Option<&[u8]>) -> Vec<u8> {
    let out = gpg_raw(home, args, stdin);
    assert!(
        out.status.success(),
        "gpg {args:?} failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    out.stdout
}

fn make_key(home: &Path, name: &str, algo: &str) -> TestKey {
    let email = format!("{name}@zarkey.test");
    let uid = format!("{name} Tester <{email}>");
    gpg_ok(
        home,
        &["--quick-generate-key", &uid, algo, "default", "never"],
        None,
    );
    let colons = gpg_ok(
        home,
        &["--with-colons", "--fingerprint", "--list-keys", &email],
        None,
    );
    let colons = String::from_utf8(colons).expect("utf8");
    let fingerprint = colons
        .lines()
        .find(|l| l.starts_with("fpr:"))
        .and_then(|l| l.split(':').nth(9))
        .expect("fingerprint")
        .to_owned();
    // The primary key only certifies and signs; add a separate encryption subkey.
    let sub_algo = if algo == "ed25519" { "cv25519" } else { algo };
    gpg_ok(
        home,
        &["--quick-add-key", &fingerprint, sub_algo, "encr", "never"],
        None,
    );
    TestKey {
        public_armor: gpg_ok(home, &["--armor", "--export", &fingerprint], None),
        secret_armor: gpg_ok(
            home,
            &["--armor", "--export-secret-keys", &fingerprint],
            None,
        ),
        email,
        fingerprint,
    }
}

fn gpg_encrypt(home: &Path, recipients: &[&str], plaintext: &[u8]) -> Vec<u8> {
    let mut args = vec!["--trust-model", "always", "--encrypt"];
    for r in recipients {
        args.extend(["--recipient", r]);
    }
    gpg_ok(home, &args, Some(plaintext))
}

impl Fixture {
    fn new() -> Fixture {
        let home = tempfile::tempdir().expect("gnupg home");
        // gpg warns about a GNUPGHOME that is not 0700.
        fs::set_permissions(
            home.path(),
            std::os::unix::fs::PermissionsExt::from_mode(0o700),
        )
        .expect("chmod");

        let rsa = make_key(home.path(), "rsa", "rsa3072");
        let ed = make_key(home.path(), "ed", "ed25519");
        let store_dir = tempfile::tempdir().expect("store dir");
        let fx = Fixture {
            home,
            store_dir,
            rsa,
            ed,
        };
        fx.build_store();
        fx
    }

    fn root(&self) -> &Path {
        self.store_dir.path()
    }

    fn write_file(&self, rel: &str, data: &[u8]) {
        let path: PathBuf = self.root().join(rel);
        fs::create_dir_all(path.parent().expect("parent")).expect("mkdir");
        fs::write(path, data).expect("write");
    }

    fn build_store(&self) {
        self.write_file(".gpg-id", format!("{}\n", self.rsa.email).as_bytes());
        self.write_file(
            "work/.gpg-id",
            format!("# work key\n\n{}\n", self.ed.fingerprint).as_bytes(),
        );
        self.write_file(".git/config", b"[core]\n");
        self.write_file(".extensions/x.gpg", b"ignored");
        self.write_file("notes.txt", b"not an entry");

        let entries: [(&str, &[&str], &str); 4] = [
            (
                "email/gmail",
                &[&self.rsa.fingerprint],
                "pw-gmail\nlogin: alice@example.com\nurl: https://mail.example.com\n",
            ),
            ("web/github", &[&self.rsa.fingerprint], "pw-github\n"),
            (
                "work/aws",
                &[&self.ed.fingerprint],
                "pw-aws\nusername: root\notpauth://totp/AWS?secret=JBSWY3DPEHPK3PXP\nfree text\n",
            ),
            ("work/deep/vpn", &[&self.ed.fingerprint], "pw-vpn"),
        ];
        for (path, recipients, text) in entries {
            let ct = gpg_encrypt(self.home.path(), recipients, text.as_bytes());
            self.write_file(&format!("{path}.gpg"), &ct);
        }
    }

    fn keyring_both(&self) -> Keyring {
        let mut ring = Keyring::new();
        ring.add_public_keys(&self.rsa.public_armor)
            .expect("rsa pub");
        ring.add_public_keys(&self.ed.public_armor).expect("ed pub");
        ring
    }

    fn keyring_with_secret(&self, key: &TestKey) -> Keyring {
        let mut ring = self.keyring_both();
        ring.set_secret_key(&key.secret_armor).expect("secret");
        ring
    }

    fn gpg_decrypt_file(&self, entry: &str) -> Vec<u8> {
        let path = self.root().join(format!("{entry}.gpg"));
        gpg_ok(
            self.home.path(),
            &["--decrypt", path.to_str().expect("utf8 path")],
            None,
        )
    }

    fn store(&self) -> Store {
        Store::open(self.root()).expect("open store")
    }
}

#[test]
fn lists_entries_sorted_skipping_dot_dirs_and_non_gpg() {
    let fx = Fixture::new();
    assert_eq!(
        fx.store().list().expect("list"),
        ["email/gmail", "web/github", "work/aws", "work/deep/vpn"]
    );
}

#[test]
fn decrypts_gpg_files_with_rsa_and_ed25519() {
    let fx = Fixture::new();
    let store = fx.store();

    let rsa = fx.keyring_with_secret(&fx.rsa);
    let gmail = store.read("email/gmail", &rsa, PASS).expect("rsa read");
    assert_eq!(gmail.password(), "pw-gmail");
    assert_eq!(gmail.login(), Some("alice@example.com"));
    assert_eq!(gmail.url(), Some("https://mail.example.com"));

    let ed = fx.keyring_with_secret(&fx.ed);
    let aws = store.read("work/aws", &ed, PASS).expect("ed read");
    assert_eq!(aws.password(), "pw-aws");
    assert_eq!(aws.login(), Some("root"));
    assert_eq!(
        aws.otp_uri(),
        Some("otpauth://totp/AWS?secret=JBSWY3DPEHPK3PXP")
    );
    assert_eq!(
        store
            .read("work/deep/vpn", &ed, PASS)
            .expect("vpn")
            .password(),
        "pw-vpn"
    );
}

#[test]
fn decrypts_classic_seipd_v1_from_gpg() {
    // --rfc4880 stops gpg from using OCB, giving the packets an older store would hold.
    let fx = Fixture::new();
    for key in [&fx.rsa, &fx.ed] {
        let ct = gpg_ok(
            fx.home.path(),
            &[
                "--rfc4880",
                "--trust-model",
                "always",
                "--encrypt",
                "--recipient",
                &key.fingerprint,
            ],
            Some(b"classic\nlogin: x\n"),
        );
        let ring = fx.keyring_with_secret(key);
        let plain = zarkey_core::crypto::decrypt(&ct, ring.secret_key().expect("secret"), PASS)
            .expect("decrypt");
        assert_eq!(plain.as_slice(), b"classic\nlogin: x\n");
    }
}

#[test]
fn encrypted_by_us_decrypts_with_gpg_for_both_key_types() {
    let fx = Fixture::new();
    let store = fx.store();
    let ring = fx.keyring_both();

    let mut entry = Entry::new("our-secret");
    entry.push_field("login", "carol");
    entry.push_note("a note");
    let expected = entry.serialize();

    // email/ uses the root .gpg-id (rsa email), work/ uses the nested one (ed fingerprint).
    for path in ["email/new", "work/new"] {
        store.write(path, &entry, &ring, None).expect("write");
        let raw = store.read_ciphertext(path).expect("raw");
        assert!(raw.starts_with(b"-----BEGIN PGP MESSAGE-----\n"), "{path}");
        assert_eq!(fx.gpg_decrypt_file(path), expected.as_bytes(), "{path}");
    }
}

#[test]
fn round_trip_through_store_write_and_read() {
    let fx = Fixture::new();
    let store = fx.store();
    let ring = fx.keyring_with_secret(&fx.rsa);

    let text = "rt-pass\nlogin: dave\n\nfree line\notpauth://totp/x?secret=ABC\n";
    store
        .write("rt/entry", &Entry::parse(text), &ring, None)
        .expect("write");
    let back = store.read("rt/entry", &ring, PASS).expect("read");
    assert_eq!(back.serialize().as_str(), text);

    let raw = store.read_ciphertext("rt/entry").expect("raw");
    assert!(
        raw.starts_with(b"-----BEGIN PGP MESSAGE-----\n"),
        "output must be armored"
    );
}

#[test]
fn multi_recipient_gpg_id() {
    let fx = Fixture::new();
    fx.write_file(
        "shared/.gpg-id",
        format!("{}\n{}\n", fx.rsa.email, fx.ed.fingerprint).as_bytes(),
    );
    let store = fx.store();
    let ring = fx.keyring_both();
    store
        .write("shared/both", &Entry::parse("multi\n"), &ring, None)
        .expect("write");

    assert_eq!(fx.gpg_decrypt_file("shared/both"), b"multi\n");
    for key in [&fx.rsa, &fx.ed] {
        let with_secret = fx.keyring_with_secret(key);
        let got = store.read("shared/both", &with_secret, PASS).expect("read");
        assert_eq!(got.password(), "multi");
    }
}

#[test]
fn recipient_forms_email_substring_long_id_and_fingerprint() {
    let fx = Fixture::new();
    let store = fx.store();
    let ring = fx.keyring_both();

    let forms = [
        fx.ed.email.clone(),
        "ed Tester".to_owned(),
        fx.ed.long_id().to_owned(),
        format!("0x{}", fx.ed.long_id()),
        fx.ed.long_id().to_lowercase(),
        fx.ed.fingerprint.clone(),
        fx.ed.fingerprint.to_lowercase(),
    ];
    for (i, form) in forms.iter().enumerate() {
        fx.write_file("forms/.gpg-id", format!("{form}\n").as_bytes());
        let path = format!("forms/e{i}");
        store
            .write(&path, &Entry::parse("form-pass\n"), &ring, None)
            .unwrap_or_else(|e| panic!("form {form:?}: {e}"));
        assert_eq!(fx.gpg_decrypt_file(&path), b"form-pass\n", "form {form:?}");
    }
}

#[test]
fn recipient_errors_are_clear() {
    let fx = Fixture::new();
    let store = fx.store();
    let ring = fx.keyring_both();

    fx.write_file("bad/.gpg-id", b"nobody@nowhere.test\n");
    let err = store
        .write("bad/x", &Entry::new("p"), &ring, None)
        .expect_err("unknown recipient");
    assert!(matches!(err, Error::RecipientNotFound(_)), "{err}");
    assert!(err.to_string().contains("nobody@nowhere.test"));
    assert!(!fx.root().join("bad/x.gpg").exists());

    // Both test emails contain "zarkey.test".
    fx.write_file("bad/.gpg-id", b"zarkey.test\n");
    let err = store
        .write("bad/x", &Entry::new("p"), &ring, None)
        .expect_err("ambiguous");
    assert!(matches!(err, Error::AmbiguousRecipient(_)), "{err}");

    let empty = fx.store_dir.path().join("empty-store");
    fs::create_dir(&empty).expect("mkdir");
    let err = Store::open(&empty)
        .expect("open")
        .write("x", &Entry::new("p"), &ring, None)
        .expect_err("no gpg-id");
    assert!(matches!(err, Error::NoRecipients(_)), "{err}");
}

#[test]
fn recipients_use_nearest_gpg_id_and_skip_comments() {
    let fx = Fixture::new();
    let store = fx.store();
    assert_eq!(
        store.recipients("web/github").expect("root"),
        vec![fx.rsa.email.clone()]
    );
    assert_eq!(
        store.recipients("work/deep/vpn").expect("nested"),
        vec![fx.ed.fingerprint.clone()]
    );
}

#[test]
fn wrong_passphrase_is_an_error() {
    let fx = Fixture::new();
    let store = fx.store();
    for (key, entry) in [(&fx.rsa, "web/github"), (&fx.ed, "work/aws")] {
        let ring = fx.keyring_with_secret(key);
        assert!(store.read(entry, &ring, "wrong-passphrase").is_err());
        assert!(store.read(entry, &ring, "").is_err());
        assert!(store.read(entry, &ring, PASS).is_ok());
    }
}

#[test]
fn missing_secret_key_and_missing_entry_are_errors() {
    let fx = Fixture::new();
    let store = fx.store();
    let err = store
        .read("web/github", &fx.keyring_both(), PASS)
        .expect_err("no secret");
    assert!(matches!(err, Error::NoSecretKey));
    let ring = fx.keyring_with_secret(&fx.rsa);
    let err = store.read("web/nope", &ring, PASS).expect_err("missing");
    assert!(matches!(err, Error::NotFound(_)));
}

#[test]
fn path_traversal_is_rejected() {
    let fx = Fixture::new();
    let store = fx.store();
    let ring = fx.keyring_with_secret(&fx.rsa);
    let outside = fx.home.path().join("escape.gpg");

    let bad = [
        "../escape",
        "../../etc/passwd",
        "a/../../escape",
        "a/../b",
        "/etc/passwd",
        "/abs/path",
        "./x",
        "a//b",
        "a/",
        "",
        ".git/config",
        ".gpg-id",
        "web/.hidden",
        "a\\b",
        "nul\0byte",
    ];
    for path in bad {
        assert!(
            matches!(store.read_ciphertext(path), Err(Error::InvalidPath(_))),
            "read {path:?}"
        );
        assert!(
            matches!(
                store.write_ciphertext(path, b"x"),
                Err(Error::InvalidPath(_))
            ),
            "write {path:?}"
        );
        assert!(
            matches!(store.delete(path), Err(Error::InvalidPath(_))),
            "delete {path:?}"
        );
        assert!(
            matches!(store.recipients(path), Err(Error::InvalidPath(_))),
            "recipients {path:?}"
        );
        assert!(
            matches!(store.read(path, &ring, PASS), Err(Error::InvalidPath(_))),
            "read {path:?}"
        );
        assert!(
            matches!(
                store.write(path, &Entry::new("p"), &ring, None),
                Err(Error::InvalidPath(_))
            ),
            "write {path:?}"
        );
    }
    assert!(!outside.exists());
}

#[test]
fn atomic_write_replaces_and_leaves_no_temp_files() {
    let fx = Fixture::new();
    let store = fx.store();
    store.write_ciphertext("a/b/c", b"one").expect("first");
    store.write_ciphertext("a/b/c", b"two").expect("second");
    assert_eq!(store.read_ciphertext("a/b/c").expect("read"), b"two");

    let names: Vec<String> = fs::read_dir(fx.root().join("a/b"))
        .expect("readdir")
        .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(names, ["c.gpg"]);
}

#[test]
fn delete_removes_entry_and_empty_parents_but_keeps_root_and_gpg_id_dirs() {
    let fx = Fixture::new();
    let store = fx.store();
    store.write_ciphertext("tmp/deep/x", b"1").expect("write");
    store.delete("tmp/deep/x").expect("delete");
    assert!(!fx.root().join("tmp").exists());
    assert!(matches!(
        store.delete("tmp/deep/x"),
        Err(Error::NotFound(_))
    ));

    store.delete("work/deep/vpn").expect("delete vpn");
    assert!(!fx.root().join("work/deep").exists());
    assert!(
        fx.root().join("work/.gpg-id").exists(),
        "folder with .gpg-id stays"
    );
    assert!(fx.root().exists());
}

#[test]
fn keyring_loads_binary_keys_too() {
    let fx = Fixture::new();
    let bin = gpg_ok(fx.home.path(), &["--export", &fx.rsa.fingerprint], None);
    assert!(!bin.starts_with(b"-----BEGIN"));
    let mut ring = Keyring::new();
    assert_eq!(ring.add_public_keys(&bin).expect("binary pub"), 1);
    assert!(ring.find_recipient(&fx.rsa.email).is_ok());

    let sec = gpg_ok(
        fx.home.path(),
        &["--export-secret-keys", &fx.rsa.fingerprint],
        None,
    );
    ring.set_secret_key(&sec).expect("binary secret");
    assert!(ring.secret_key().is_some());

    assert!(ring.add_public_keys(b"garbage").is_err());
}
