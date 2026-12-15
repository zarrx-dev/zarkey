//! Recipients named by email resolve against `.public-keys/`, and a device that approves a
//! new device publishes every recipient key it holds.

use std::fs;

use zarkey_core::{
    Entry, Keyring, Store,
    keys::{self, GeneratedKey},
    store::Recipient,
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

const PASS: &str = "pw";

fn recipient(key: &GeneratedKey) -> Recipient {
    Recipient {
        fingerprint: key.fingerprint.clone(),
        public_key: key.public_key.clone(),
    }
}

fn ring_for(store: &Store, own: &GeneratedKey) -> Result<Keyring, Box<dyn std::error::Error>> {
    let mut ring = Keyring::new();
    store.load_public_keys(&mut ring)?;
    ring.set_secret_key(own.secret_key.as_bytes())?;
    Ok(ring)
}

fn public_key_files(store: &Store) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(store.root().join(".public-keys"))
        .map(|items| {
            items
                .filter_map(|i| i.ok())
                .map(|i| i.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

#[test]
fn email_recipient_found_only_in_public_keys_encrypts() -> TestResult {
    let original = keys::generate_key("Orig <orig@zarkey.test>", PASS)?;
    let phone = keys::generate_key("Phone <phone@zarkey.test>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = Store::create(dir.path().join("s"), &[recipient(&original)], None)?;
    store.write_gpg_id("", &["orig@zarkey.test".to_owned()])?;

    // The phone's keyring has its own key plus .public-keys/ (which has the original only).
    let ring = ring_for(&store, &phone)?;
    let mut entry = Entry::new("hunter2");
    entry.push_field("login", "me");
    store.write("site", &entry, &ring, None)?;

    let mut owner = Keyring::new();
    owner.set_secret_key(original.secret_key.as_bytes())?;
    assert_eq!(store.read("site", &owner, PASS)?.password(), "hunter2");

    // Without the published key the same recipient fails with the not-found error.
    fs::remove_file(
        store
            .root()
            .join(format!(".public-keys/{}.asc", original.fingerprint)),
    )?;
    let ring = ring_for(&store, &phone)?;
    let err = store.write("site2", &entry, &ring, None).unwrap_err();
    assert_eq!(err.kind(), "recipient-not-found", "{err}");
    Ok(())
}

#[test]
fn approving_a_device_publishes_every_held_recipient() -> TestResult {
    let original = keys::generate_key("Orig <orig@zarkey.test>", PASS)?;
    let phone = keys::generate_key("Phone <phone@zarkey.test>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = Store::create(dir.path().join("s"), &[recipient(&original)], None)?;
    // The old state: recipient named by email, nothing in .public-keys/.
    store.write_gpg_id("", &["orig@zarkey.test".to_owned()])?;
    fs::remove_file(
        store
            .root()
            .join(format!(".public-keys/{}.asc", original.fingerprint)),
    )?;
    assert!(public_key_files(&store).is_empty());

    let ring = ring_for(&store, &original)?;
    store.write("site", &Entry::new("secret"), &ring, None)?;

    // Approve: save the new key, add it to .gpg-id, publish, re-encrypt.
    let new_fpr = store.save_public_key(phone.public_key.as_bytes())?;
    store.write_gpg_id("", &["orig@zarkey.test".to_owned(), new_fpr.clone()])?;
    let ring = ring_for(&store, &original)?;
    let written = store.publish_recipient_keys(&ring)?;
    assert_eq!(written, std::slice::from_ref(&original.fingerprint));
    let report = store.reencrypt_all(&ring, PASS, None, &mut |_, _| {})?;
    assert!(report.failed.is_empty(), "{:?}", report.failed);

    let mut expected = vec![
        format!("{}.asc", original.fingerprint),
        format!("{new_fpr}.asc"),
    ];
    expected.sort();
    assert_eq!(public_key_files(&store), expected);

    // Nothing missing, nothing written.
    assert!(store.publish_recipient_keys(&ring)?.is_empty());

    // The new device can now save and both devices read the result.
    let phone_ring = ring_for(&store, &phone)?;
    store.write("from-phone", &Entry::new("pw2"), &phone_ring, None)?;
    assert_eq!(store.read("from-phone", &ring, PASS)?.password(), "pw2");
    assert_eq!(
        store.read("from-phone", &phone_ring, PASS)?.password(),
        "pw2"
    );
    Ok(())
}
