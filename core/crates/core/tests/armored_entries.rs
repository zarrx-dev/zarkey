//! `pass` with some gpg configs writes entries ASCII-armored. They open, are told apart and
//! are re-written binary, exactly like binary ones.

use pgp::{
    composed::{Deserializable, MessageBuilder, SignedSecretKey},
    crypto::sym::SymmetricKeyAlgorithm,
    types::{Password, StringToKey},
};
use zarkey_core::{
    Entry, Error, Keyring, Store,
    crypto::{self, recipient_key_ids},
    keys::{GeneratedKey, generate_key},
    store::Recipient,
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

const PASS: &str = "test-passphrase";

fn recipient(key: &GeneratedKey) -> Recipient {
    Recipient {
        fingerprint: key.fingerprint.clone(),
        public_key: key.public_key.clone(),
    }
}

fn keyring_of(key: &GeneratedKey) -> Result<Keyring, Box<dyn std::error::Error>> {
    let mut ring = Keyring::new();
    ring.set_secret_key(key.secret_key.as_bytes())?;
    Ok(ring)
}

fn store_for(key: &GeneratedKey) -> Result<(tempfile::TempDir, Store), Box<dyn std::error::Error>> {
    let tmp = tempfile::tempdir()?;
    let store = Store::create(tmp.path().join("store"), &[recipient(key)], None)?;
    Ok((tmp, store))
}

fn secret(key: &GeneratedKey) -> Result<SignedSecretKey, Box<dyn std::error::Error>> {
    Ok(SignedSecretKey::from_armor_single(key.secret_key.as_bytes())?.0)
}

fn encrypt_to(plain: &[u8], key: &GeneratedKey) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let mut ring = Keyring::new();
    ring.add_public_keys(key.public_key.as_bytes())?;
    Ok(crypto::encrypt_binary(plain, &[&ring.public_keys()[0]])?)
}

fn armor(binary: &[u8]) -> Result<String, Box<dyn std::error::Error>> {
    struct Raw<'a>(&'a [u8]);
    impl pgp::ser::Serialize for Raw<'_> {
        fn to_writer<W: std::io::Write>(&self, w: &mut W) -> pgp::errors::Result<()> {
            w.write_all(self.0)?;
            Ok(())
        }
        fn write_len(&self) -> usize {
            self.0.len()
        }
    }
    let mut out = Vec::new();
    pgp::armor::write(
        &Raw(binary),
        pgp::armor::BlockType::Message,
        &mut out,
        None,
        true,
    )?;
    Ok(String::from_utf8(out)?)
}

fn password_only(plain: &[u8], password: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let mut builder = MessageBuilder::from_bytes("", plain.to_vec())
        .seipd_v1(rand::thread_rng(), SymmetricKeyAlgorithm::AES256);
    builder.encrypt_with_password(
        StringToKey::new_default(rand::thread_rng()),
        &Password::from(password),
    )?;
    Ok(builder.to_vec(rand::thread_rng())?)
}

fn crlf(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\n', "\r\n")
}

#[test]
fn armored_entry_opens_through_both_read_paths() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;
    let armored = armor(&encrypt_to(b"s3cret\nlogin: ann\n", &mine)?)?;
    assert!(armored.starts_with("-----BEGIN PGP MESSAGE-----"));
    store.write_ciphertext("site/armored", armored.as_bytes())?;

    let ring = keyring_of(&mine)?;
    let entry = store.read("site/armored", &ring, PASS)?;
    assert_eq!(entry.password(), "s3cret");
    assert_eq!(entry.login(), Some("ann"));

    let held = [secret(&mine)?];
    let entry = store.read_any("site/armored", &held, PASS)?;
    assert_eq!(entry.password(), "s3cret");

    assert_eq!(store.entry_key_ids("site/armored")?.len(), 1);
    Ok(())
}

#[test]
fn armored_entry_with_crlf_and_leading_whitespace_opens() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;
    let armored = armor(&encrypt_to(b"crlf-pw\n", &mine)?)?;
    let windows = format!("\r\n  \r\n{}", crlf(&armored));
    store.write_ciphertext("site/crlf", windows.as_bytes())?;

    let ring = keyring_of(&mine)?;
    assert_eq!(store.read("site/crlf", &ring, PASS)?.password(), "crlf-pw");
    let held = [secret(&mine)?];
    assert_eq!(
        store.read_any("site/crlf", &held, PASS)?.password(),
        "crlf-pw"
    );
    Ok(())
}

#[test]
fn armored_entry_for_another_key_is_not_for_this_key() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let other = generate_key("Other <other@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;
    let binary = encrypt_to(b"x\n", &other)?;
    let expected = recipient_key_ids(&binary)?;
    assert_eq!(expected.len(), 1);
    store.write_ciphertext("site/other", armor(&binary)?.as_bytes())?;

    let ring = keyring_of(&mine)?;
    match store.read("site/other", &ring, PASS) {
        Err(Error::NotForThisKey { key_ids }) => assert_eq!(key_ids, expected),
        other => panic!("expected NotForThisKey, got {other:?}"),
    }
    let held = [secret(&mine)?];
    match store.read_any("site/other", &held, PASS) {
        Err(Error::NotForThisKey { key_ids }) => assert_eq!(key_ids, expected),
        other => panic!("expected NotForThisKey, got {other:?}"),
    }
    assert_eq!(store.entry_key_ids("site/other")?, expected);
    Ok(())
}

#[test]
fn armored_password_only_entry_is_password_protected_and_opens() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;
    let armored = armor(&password_only(b"hunter2\nlogin: bob\n", "open-sesame")?)?;
    store.write_ciphertext("old-notes", armored.as_bytes())?;

    let ring = keyring_of(&mine)?;
    assert!(matches!(
        store.read("old-notes", &ring, PASS),
        Err(Error::PasswordProtected)
    ));
    let entry = store.read_with_password("old-notes", "open-sesame")?;
    assert_eq!(entry.password(), "hunter2");
    assert_eq!(entry.login(), Some("bob"));
    assert!(matches!(
        store.read_with_password("old-notes", "wrong"),
        Err(Error::WrongPassphrase)
    ));
    assert!(store.entry_key_ids("old-notes")?.is_empty());
    Ok(())
}

#[test]
fn garbage_inside_armor_lines_is_not_openpgp() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;
    let garbage = "-----BEGIN PGP MESSAGE-----\n\nbm90IGEgcGdwIG1lc3NhZ2UgYXQgYWxsLCBqdXN0IHRleHQ=\n=AAAA\n-----END PGP MESSAGE-----\n";
    store.write_ciphertext("junk", garbage.as_bytes())?;

    let ring = keyring_of(&mine)?;
    assert!(matches!(
        store.read("junk", &ring, PASS),
        Err(Error::NotOpenPgp)
    ));
    let held = [secret(&mine)?];
    assert!(matches!(
        store.read_any("junk", &held, PASS),
        Err(Error::NotOpenPgp)
    ));
    assert!(matches!(
        store.read_with_password("junk", "x"),
        Err(Error::NotOpenPgp)
    ));
    assert!(matches!(
        store.entry_key_ids("junk"),
        Err(Error::NotOpenPgp)
    ));
    Ok(())
}

#[test]
fn binary_entries_still_work_on_every_read_path() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let other = generate_key("Other <other@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;
    let binary = encrypt_to(b"binary-pw\n", &mine)?;
    assert!(!binary.starts_with(b"-----BEGIN"));
    store.write_ciphertext("bin", &binary)?;
    let ring = keyring_of(&mine)?;
    assert_eq!(store.read("bin", &ring, PASS)?.password(), "binary-pw");
    let held = [secret(&mine)?];
    assert_eq!(store.read_any("bin", &held, PASS)?.password(), "binary-pw");
    assert_eq!(store.entry_key_ids("bin")?.len(), 1);

    // password-only binary
    store.write_ciphertext("bin-pw", &password_only(b"hunter2\n", "open-sesame")?)?;
    assert!(matches!(
        store.read("bin-pw", &ring, PASS),
        Err(Error::PasswordProtected)
    ));
    assert_eq!(
        store
            .read_with_password("bin-pw", "open-sesame")?
            .password(),
        "hunter2"
    );
    assert!(matches!(
        store.read_with_password("bin-pw", "wrong"),
        Err(Error::WrongPassphrase)
    ));
    assert!(store.entry_key_ids("bin-pw")?.is_empty());

    // binary for another key: classified as not for this key
    let foreign = encrypt_to(b"x\n", &other)?;
    let expected = recipient_key_ids(&foreign)?;
    store.write_ciphertext("bin-other", &foreign)?;
    match store.read("bin-other", &ring, PASS) {
        Err(Error::NotForThisKey { key_ids }) => assert_eq!(key_ids, expected),
        e => panic!("expected NotForThisKey, got {e:?}"),
    }
    match store.read_any("bin-other", &held, PASS) {
        Err(Error::NotForThisKey { key_ids }) => assert_eq!(key_ids, expected),
        e => panic!("expected NotForThisKey, got {e:?}"),
    }
    assert_eq!(store.entry_key_ids("bin-other")?, expected);

    // binary garbage
    store.write_ciphertext("bin-junk", b"\x00\x01 not openpgp")?;
    assert!(matches!(
        store.read("bin-junk", &ring, PASS),
        Err(Error::NotOpenPgp)
    ));
    assert!(matches!(
        store.entry_key_ids("bin-junk"),
        Err(Error::NotOpenPgp)
    ));
    Ok(())
}

#[test]
fn new_entries_are_written_armored_and_read_back() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;
    let mut ring = keyring_of(&mine)?;
    ring.add_public_keys(mine.public_key.as_bytes())?;
    store.add(
        "site/new",
        &Entry::from_bytes(b"fresh\nlogin: ann\n")?,
        &ring,
        None,
    )?;

    let on_disk = store.read_ciphertext("site/new")?;
    assert!(on_disk.starts_with(b"-----BEGIN PGP MESSAGE-----\n"));
    assert!(!on_disk.contains(&b'\r'));
    assert!(
        on_disk
            .trim_ascii_end()
            .ends_with(b"-----END PGP MESSAGE-----")
    );
    assert!(
        std::str::from_utf8(&on_disk)?
            .lines()
            .all(|l| l.len() <= 76 || l.starts_with("-----"))
    );
    assert_eq!(store.read("site/new", &ring, PASS)?.password(), "fresh");
    let held = [secret(&mine)?];
    assert_eq!(store.read_any("site/new", &held, PASS)?.password(), "fresh");
    assert_eq!(store.entry_key_ids("site/new")?.len(), 1);
    Ok(())
}

#[test]
fn editing_a_binary_entry_resaves_it_armored() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;
    store.write_ciphertext("site/bin", &encrypt_to(b"old\n", &mine)?)?;
    let mut ring = keyring_of(&mine)?;
    ring.add_public_keys(mine.public_key.as_bytes())?;
    store.write("site/bin", &Entry::from_bytes(b"newer\n")?, &ring, None)?;
    let on_disk = store.read_ciphertext("site/bin")?;
    assert!(on_disk.starts_with(b"-----BEGIN PGP MESSAGE-----"));
    assert_eq!(store.read("site/bin", &ring, PASS)?.password(), "newer");
    Ok(())
}

#[test]
fn reencrypt_all_output_is_armored_and_opens_for_each_recipient() -> TestResult {
    let a = generate_key("A <a@zarkey.invalid>", PASS)?;
    let b = generate_key("B <b@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&a)?;
    store.write_ciphertext("one", &encrypt_to(b"pw-one\n", &a)?)?;
    store.write_ciphertext("two", &encrypt_to(b"pw-two\n", &a)?)?;

    let mut ring = keyring_of(&a)?;
    ring.add_public_keys(b.public_key.as_bytes())?;
    store.write_gpg_id("", &[a.fingerprint.clone(), b.fingerprint.clone()])?;
    let report = store.reencrypt_all(&ring, PASS, None, &mut |_, _| {})?;
    assert_eq!(report.succeeded, 2);
    assert!(report.failed.is_empty());

    for entry in ["one", "two"] {
        let on_disk = store.read_ciphertext(entry)?;
        assert!(on_disk.starts_with(b"-----BEGIN PGP MESSAGE-----"));
        assert_eq!(store.entry_key_ids(entry)?.len(), 2);
        for key in [&a, &b] {
            let held = [secret(key)?];
            let plain = store.read_any(entry, &held, PASS)?;
            assert_eq!(plain.password(), format!("pw-{entry}"));
        }
    }
    Ok(())
}

#[test]
fn editing_an_armored_entry_keeps_it_armored() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;
    store.write_ciphertext(
        "site/edit",
        armor(&encrypt_to(b"old-pw\n", &mine)?)?.as_bytes(),
    )?;

    let mut ring = keyring_of(&mine)?;
    ring.add_public_keys(mine.public_key.as_bytes())?;
    let mut entry = store.read("site/edit", &ring, PASS)?;
    assert_eq!(entry.password(), "old-pw");
    entry = Entry::from_bytes(b"new-pw\nlogin: ann\n")?;
    store.write("site/edit", &entry, &ring, None)?;

    let on_disk = store.read_ciphertext("site/edit")?;
    assert!(on_disk.starts_with(b"-----BEGIN PGP MESSAGE-----"));
    let again = store.read("site/edit", &ring, PASS)?;
    assert_eq!(again.password(), "new-pw");
    assert_eq!(again.login(), Some("ann"));
    Ok(())
}
