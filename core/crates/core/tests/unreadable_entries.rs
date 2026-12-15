//! Entries the phone's key cannot open are told apart: encrypted for other keys, protected
//! with a password only, or not OpenPGP at all.

use pgp::{
    composed::MessageBuilder,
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

/// Encrypt with a password only, the way `gpg -c` does.
fn password_only(plain: &[u8], password: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let mut builder = MessageBuilder::from_bytes("", plain.to_vec())
        .seipd_v1(rand::thread_rng(), SymmetricKeyAlgorithm::AES256);
    builder.encrypt_with_password(
        StringToKey::new_default(rand::thread_rng()),
        &Password::from(password),
    )?;
    Ok(builder.to_vec(rand::thread_rng())?)
}

fn store_for(key: &GeneratedKey) -> Result<(tempfile::TempDir, Store), Box<dyn std::error::Error>> {
    let tmp = tempfile::tempdir()?;
    let store = Store::create(tmp.path().join("store"), &[recipient(key)], None)?;
    Ok((tmp, store))
}

#[test]
fn entry_for_another_key_is_not_for_this_key() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let other = generate_key("Other <other@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;

    // Encrypt to the other key only.
    let mut other_ring = Keyring::new();
    other_ring.add_public_keys(other.public_key.as_bytes())?;
    let ciphertext = crypto::encrypt(b"secret\n", &[&other_ring.public_keys()[0]])?;
    store.write_ciphertext("site/other", &ciphertext)?;

    let ring = keyring_of(&mine)?;
    let err = store.read("site/other", &ring, PASS).unwrap_err();
    assert_eq!(err.kind(), "not-for-this-key");
    let Error::NotForThisKey { key_ids } = err else {
        panic!("wrong variant");
    };
    assert_eq!(key_ids.len(), 1);
    assert_eq!(key_ids[0].len(), 16);
    assert!(key_ids[0].bytes().all(|b| b.is_ascii_hexdigit()));

    // The ID is the encryption subkey of the other key.
    let sub = other_ring.public_keys()[0].public_subkeys[0].clone();
    let fp = pgp::types::KeyDetails::fingerprint(&sub);
    let fp_hex: String = fp.as_bytes().iter().map(|b| format!("{b:02X}")).collect();
    assert_eq!(key_ids[0], fp_hex[fp_hex.len() - 16..]);

    assert_eq!(store.entry_key_ids("site/other")?, key_ids);
    Ok(())
}

#[test]
fn entry_for_this_key_and_another_opens() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let other = generate_key("Other <other@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;

    let mut ring = keyring_of(&mine)?;
    ring.add_public_keys(other.public_key.as_bytes())?;
    let keys: Vec<_> = ring.public_keys().iter().collect();
    let ciphertext = crypto::encrypt(b"both\n", &keys)?;
    store.write_ciphertext("site/both", &ciphertext)?;

    assert_eq!(recipient_key_ids(&ciphertext)?.len(), 2);
    assert_eq!(store.read("site/both", &ring, PASS)?.password(), "both");
    Ok(())
}

#[test]
fn password_entry_is_password_protected_and_opens_with_the_password() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;
    let ciphertext = password_only(b"hunter2\nlogin: bob\nnote\n", "open-sesame")?;
    store.write_ciphertext("old-notes", &ciphertext)?;

    let ring = keyring_of(&mine)?;
    let err = store.read("old-notes", &ring, PASS).unwrap_err();
    assert_eq!(err.kind(), "password-protected");
    assert!(matches!(err, Error::PasswordProtected));

    let entry = store.read_with_password("old-notes", "open-sesame")?;
    assert_eq!(entry.password(), "hunter2");
    assert_eq!(entry.login(), Some("bob"));

    let err = store.read_with_password("old-notes", "wrong").unwrap_err();
    assert_eq!(err.kind(), "wrong-passphrase");
    assert!(matches!(err, Error::WrongPassphrase));
    Ok(())
}

#[test]
fn saving_a_password_entry_encrypts_it_for_the_store() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;
    store.write_ciphertext("old-notes", &password_only(b"hunter2\n", "open-sesame")?)?;

    let mut ring = Keyring::new();
    store.load_public_keys(&mut ring)?;
    ring.set_secret_key(mine.secret_key.as_bytes())?;
    let entry = store.read_with_password("old-notes", "open-sesame")?;
    store.write("old-notes", &entry, &ring, None)?;

    assert_eq!(store.read("old-notes", &ring, PASS)?.password(), "hunter2");
    Ok(())
}

#[test]
fn a_public_key_entry_is_not_a_password_entry() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;
    let mut ring = keyring_of(&mine)?;
    store.load_public_keys(&mut ring)?;
    store.write("site/normal", &Entry::new("pw"), &ring, None)?;

    let err = store
        .read_with_password("site/normal", "anything")
        .unwrap_err();
    assert_eq!(err.kind(), "invalid-input");
    Ok(())
}

#[test]
fn garbage_is_not_openpgp() -> TestResult {
    let mine = generate_key("Mine <mine@zarkey.invalid>", PASS)?;
    let (_tmp, store) = store_for(&mine)?;
    store.write_ciphertext("broken", b"this is just some text, not a message")?;
    store.write_ciphertext("empty", b"")?;

    let ring = keyring_of(&mine)?;
    for name in ["broken", "empty"] {
        let err = store.read(name, &ring, PASS).unwrap_err();
        assert_eq!(err.kind(), "not-openpgp", "{name}");
    }
    assert_eq!(
        store.read_with_password("broken", "x").unwrap_err().kind(),
        "not-openpgp"
    );
    Ok(())
}
