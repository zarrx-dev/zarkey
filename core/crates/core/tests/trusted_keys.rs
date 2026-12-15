//! Saves encrypt only to trusted keys, and the entries missing a key are found from their
//! headers and fixed by a targeted re-encrypt.

use zarkey_core::{
    Entry, Keyring, Store, crypto,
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

fn trust(keys: &[&GeneratedKey]) -> Vec<String> {
    keys.iter().map(|k| k.fingerprint.clone()).collect()
}

/// A store whose `.gpg-id` lists `all`; every key's public part is in `.public-keys/`.
fn store_with(
    dir: &std::path::Path,
    all: &[&GeneratedKey],
) -> Result<Store, Box<dyn std::error::Error>> {
    let first: Vec<Recipient> = all.iter().map(|k| recipient(k)).collect();
    let store = Store::create(dir.join("s"), &first, None)?;
    Ok(store)
}

/// The fingerprint-form key IDs the file is encrypted to, as a membership test for a key.
fn encrypted_to(store: &Store, entry: &str, key: &GeneratedKey) -> bool {
    let mut ring = Keyring::new();
    ring.add_public_keys(key.public_key.as_bytes()).unwrap();
    let ids = crypto::encryption_key_ids(&ring.public_keys()[0]);
    store
        .entry_key_ids(entry)
        .unwrap()
        .iter()
        .any(|id| ids.contains(id))
}

#[test]
fn untrusted_recipient_is_skipped_on_write() -> TestResult {
    let own = keys::generate_key("Own <own@zarkey.test>", PASS)?;
    let evil = keys::generate_key("Evil <evil@zarkey.test>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = store_with(dir.path(), &[&own, &evil])?;
    let ring = ring_for(&store, &own)?;

    store.write("site", &Entry::new("pw"), &ring, Some(&trust(&[&own])))?;
    assert!(encrypted_to(&store, "site", &own));
    assert!(!encrypted_to(&store, "site", &evil));
    assert_eq!(store.read("site", &ring, PASS)?.password(), "pw");

    // add takes the same path; no filtering still reaches everyone.
    store.add("site2", &Entry::new("pw"), &ring, Some(&trust(&[&own])))?;
    assert!(!encrypted_to(&store, "site2", &evil));
    store.write("site3", &Entry::new("pw"), &ring, None)?;
    assert!(encrypted_to(&store, "site3", &evil));
    Ok(())
}

#[test]
fn untrusted_recipient_is_skipped_on_reencrypt() -> TestResult {
    let own = keys::generate_key("Own <own@zarkey.test>", PASS)?;
    let evil = keys::generate_key("Evil <evil@zarkey.test>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = store_with(dir.path(), &[&own, &evil])?;
    let ring = ring_for(&store, &own)?;
    store.write("a", &Entry::new("1"), &ring, None)?;
    store.write("b", &Entry::new("2"), &ring, None)?;
    assert!(encrypted_to(&store, "a", &evil));

    let report = store.reencrypt_all(&ring, PASS, Some(&trust(&[&own])), &mut |_, _| {})?;
    assert_eq!((report.total, report.succeeded), (2, 2));
    for entry in ["a", "b"] {
        assert!(encrypted_to(&store, entry, &own), "{entry}");
        assert!(!encrypted_to(&store, entry, &evil), "{entry}");
    }
    Ok(())
}

#[test]
fn own_key_is_always_included() -> TestResult {
    let own = keys::generate_key("Own <own@zarkey.test>", PASS)?;
    let friend = keys::generate_key("Friend <friend@zarkey.test>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = store_with(dir.path(), &[&own, &friend])?;
    let ring = ring_for(&store, &own)?;

    // Only the friend is listed as trusted, yet the device's own key still gets the entry.
    store.write("site", &Entry::new("pw"), &ring, Some(&trust(&[&friend])))?;
    assert!(encrypted_to(&store, "site", &own));
    assert!(encrypted_to(&store, "site", &friend));
    // An empty trusted set leaves just the own key.
    store.write("alone", &Entry::new("pw"), &ring, Some(&[]))?;
    assert!(encrypted_to(&store, "alone", &own));
    assert!(!encrypted_to(&store, "alone", &friend));
    Ok(())
}

#[test]
fn nothing_trusted_left_is_an_error_and_writes_nothing() -> TestResult {
    let own = keys::generate_key("Own <own@zarkey.test>", PASS)?;
    let evil = keys::generate_key("Evil <evil@zarkey.test>", PASS)?;
    let dir = tempfile::tempdir()?;
    // The .gpg-id lists only the untrusted key, so nothing trusted remains.
    let store = store_with(dir.path(), &[&evil])?;
    let ring = ring_for(&store, &own)?;

    let err = store
        .write("site", &Entry::new("pw"), &ring, Some(&trust(&[&own])))
        .unwrap_err();
    assert_eq!(err.kind(), "no-trusted-recipients", "{err}");
    assert!(!store.exists("site")?);

    // The same through a targeted re-encrypt: the entry fails and is left alone.
    store.write("old", &Entry::new("pw"), &ring, None)?;
    let before = store.read_ciphertext("old")?;
    let report = store.reencrypt_entries(
        &ring,
        PASS,
        Some(&trust(&[&own])),
        &["old".to_owned()],
        &mut |_, _| {},
    );
    // The own key cannot decrypt an entry written to the evil key only, so it fails either way.
    let report = report?;
    assert_eq!(report.failed.len(), 1);
    assert_eq!(store.read_ciphertext("old")?, before);
    Ok(())
}

#[test]
fn untrusted_key_with_the_same_email_does_not_break_the_trusted_one() -> TestResult {
    let own = keys::generate_key("Own <shared@zarkey.test>", PASS)?;
    let twin = keys::generate_key("Twin <shared@zarkey.test>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = store_with(dir.path(), &[&own, &twin])?;
    store.write_gpg_id("", &["shared@zarkey.test".to_owned()])?;
    let ring = ring_for(&store, &own)?;

    // Unfiltered, the email names both keys; filtered, the trusted key only.
    store.write("y", &Entry::new("pw"), &ring, None)?;
    assert!(encrypted_to(&store, "y", &own));
    assert!(encrypted_to(&store, "y", &twin));
    store.write("x", &Entry::new("pw"), &ring, Some(&trust(&[&own])))?;
    assert!(encrypted_to(&store, "x", &own));
    assert!(!encrypted_to(&store, "x", &twin));
    Ok(())
}

#[test]
fn entries_missing_key_finds_only_the_right_files() -> TestResult {
    let key1 = keys::generate_key("One <one@zarkey.test>", PASS)?;
    let key2 = keys::generate_key("Two <two@zarkey.test>", PASS)?;
    let dir = tempfile::tempdir()?;
    // Key2 is not a recipient yet: the first batch goes to key1 only.
    let store = store_with(dir.path(), &[&key1])?;
    let ring1 = ring_for(&store, &key1)?;
    for name in ["old1", "old2", "folder/old3"] {
        store.write(name, &Entry::new("pw"), &ring1, None)?;
    }
    // Then key2 is trusted: published and added to .gpg-id.
    let fpr2 = store.save_public_key(key2.public_key.as_bytes())?;
    store.write_gpg_id("", &[key1.fingerprint.clone(), fpr2])?;
    let ring1 = ring_for(&store, &key1)?;
    for name in ["new1", "new2", "new3", "new4", "new5"] {
        store.write(name, &Entry::new("pw"), &ring1, None)?;
    }

    let found = store.entries_missing_key(&key2.fingerprint, None)?;
    assert_eq!(found.missing, ["folder/old3", "old1", "old2"]);
    assert!(found.unreadable.is_empty());
    // Lower case with spaces is accepted too.
    let spaced = key2.fingerprint.to_lowercase();
    assert_eq!(store.entries_missing_key(&spaced, None)?.missing.len(), 3);
    // Key1 has every entry.
    assert!(
        store
            .entries_missing_key(&key1.fingerprint, None)?
            .missing
            .is_empty()
    );

    // Re-encrypting just those entries empties the list and leaves the others alone.
    let untouched = store.read_ciphertext("new1")?;
    let report = store.reencrypt_entries(
        &ring1,
        PASS,
        Some(&trust(&[&key1, &key2])),
        &found.missing,
        &mut |_, _| {},
    )?;
    assert_eq!((report.total, report.succeeded), (3, 3));
    assert!(
        store
            .entries_missing_key(&key2.fingerprint, None)?
            .missing
            .is_empty()
    );
    assert_eq!(store.read_ciphertext("new1")?, untouched);

    // Key2 opens an entry that was missing it.
    let ring2 = ring_for(&store, &key2)?;
    assert_eq!(store.read("old1", &ring2, PASS)?.password(), "pw");
    Ok(())
}

#[test]
fn entries_missing_key_separates_unreadable_headers_and_other_folders() -> TestResult {
    let key1 = keys::generate_key("One <one@zarkey.test>", PASS)?;
    let key2 = keys::generate_key("Two <two@zarkey.test>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = store_with(dir.path(), &[&key1, &key2])?;
    let ring = ring_for(&store, &key1)?;
    store.write("ok", &Entry::new("pw"), &ring, Some(&trust(&[&key1])))?;
    store.write_ciphertext("broken", b"not openpgp data")?;
    // A folder with its own .gpg-id that does not list key2 never needs it.
    store.write_gpg_id("private", std::slice::from_ref(&key1.fingerprint))?;
    store.write("private/x", &Entry::new("pw"), &ring, None)?;

    let found = store.entries_missing_key(&key2.fingerprint, None)?;
    assert_eq!(found.missing, ["ok"]);
    assert_eq!(found.unreadable, ["broken"]);

    // A key that is not in .public-keys/ fails, and the extra key input fills the gap.
    let stranger = keys::generate_key("Stranger <s@zarkey.test>", PASS)?;
    let err = store
        .entries_missing_key(&stranger.fingerprint, None)
        .unwrap_err();
    assert_eq!(err.kind(), "recipient-not-found");
    assert!(
        store
            .entries_missing_key(&stranger.fingerprint, Some(stranger.public_key.as_bytes()))?
            .missing
            .is_empty()
    );
    Ok(())
}

#[test]
fn entries_missing_key_matches_the_encryption_subkey_id() -> TestResult {
    let key1 = keys::generate_key("One <one@zarkey.test>", PASS)?;
    let key2 = keys::generate_key("Two <two@zarkey.test>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = store_with(dir.path(), &[&key1, &key2])?;
    let ring = ring_for(&store, &key1)?;
    store.write("both", &Entry::new("pw"), &ring, None)?;
    store.write("one", &Entry::new("pw"), &ring, Some(&trust(&[&key1])))?;

    // The file header names the encryption subkey, not the primary key.
    let mut pubs = Keyring::new();
    pubs.add_public_keys(key2.public_key.as_bytes())?;
    let key = &pubs.public_keys()[0];
    let primary = &key.primary_key;
    let primary_id = crypto::fingerprint_hex(primary)[24..].to_owned();
    let header = store.entry_key_ids("both")?;
    assert!(
        !header.contains(&primary_id),
        "the PKESK should name the subkey: {header:?}"
    );
    assert!(
        header
            .iter()
            .any(|id| crypto::encryption_key_ids(key).contains(id))
    );

    let found = store.entries_missing_key(&key2.fingerprint, None)?;
    assert_eq!(found.missing, ["one"]);
    Ok(())
}

fn gpg_id(store: &Store, lines: &[&str]) -> TestResult {
    let lines: Vec<String> = lines.iter().map(|l| (*l).to_owned()).collect();
    store.write_gpg_id("", &lines)?;
    Ok(())
}

#[test]
fn an_exact_email_line_does_not_pick_up_a_longer_address() -> TestResult {
    let exact = keys::generate_key("Test <test@zarkey.invalid>", PASS)?;
    let longer = keys::generate_key("Trust Test <trust-test@zarkey.invalid>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = store_with(dir.path(), &[&exact, &longer])?;
    gpg_id(&store, &["test@zarkey.invalid"])?;
    let ring = ring_for(&store, &exact)?;

    let both = trust(&[&exact, &longer]);
    store.write("x", &Entry::new("pw"), &ring, Some(&both))?;
    assert!(encrypted_to(&store, "x", &exact));
    assert!(!encrypted_to(&store, "x", &longer));
    // Same with no filter, and with the address in angle brackets or other case.
    for line in ["<test@zarkey.invalid>", "TEST@Zarkey.Invalid"] {
        gpg_id(&store, &[line])?;
        store.write("y", &Entry::new("pw"), &ring, None)?;
        assert!(encrypted_to(&store, "y", &exact));
        assert!(!encrypted_to(&store, "y", &longer));
    }
    Ok(())
}

#[test]
fn keys_with_the_identical_email_are_all_recipients() -> TestResult {
    let a = keys::generate_key("Phone <me@zarkey.invalid>", PASS)?;
    let b = keys::generate_key("Laptop <me@zarkey.invalid>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = store_with(dir.path(), &[&a, &b])?;
    gpg_id(&store, &["me@zarkey.invalid"])?;
    let ring = ring_for(&store, &a)?;
    store.write("x", &Entry::new("pw"), &ring, Some(&trust(&[&a, &b])))?;
    assert!(encrypted_to(&store, "x", &a));
    assert!(encrypted_to(&store, "x", &b));
    Ok(())
}

#[test]
fn same_email_trusted_and_untrusted_goes_to_the_trusted_only() -> TestResult {
    let a = keys::generate_key("Phone <me@zarkey.invalid>", PASS)?;
    let b = keys::generate_key("Laptop <me@zarkey.invalid>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = store_with(dir.path(), &[&a, &b])?;
    gpg_id(&store, &["me@zarkey.invalid"])?;
    let ring = ring_for(&store, &a)?;
    store.write("x", &Entry::new("pw"), &ring, Some(&trust(&[&a])))?;
    assert!(encrypted_to(&store, "x", &a));
    assert!(!encrypted_to(&store, "x", &b));
    Ok(())
}

#[test]
fn a_name_line_must_match_exactly_one_key() -> TestResult {
    let a = keys::generate_key("Alice Smith <alice@zarkey.invalid>", PASS)?;
    let b = keys::generate_key("Alice Jones <alice.j@zarkey.invalid>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = store_with(dir.path(), &[&a, &b])?;
    let ring = ring_for(&store, &a)?;
    let both = trust(&[&a, &b]);

    gpg_id(&store, &["Alice"])?;
    assert_eq!(
        store
            .write("x", &Entry::new("pw"), &ring, Some(&both))
            .unwrap_err()
            .kind(),
        "ambiguous-recipient"
    );
    gpg_id(&store, &["Smith"])?;
    store.write("x", &Entry::new("pw"), &ring, Some(&both))?;
    assert!(encrypted_to(&store, "x", &a));
    assert!(!encrypted_to(&store, "x", &b));
    // An email with no exact match falls back to the substring rule.
    gpg_id(&store, &["alice@zarkey"])?;
    store.write("z", &Entry::new("pw"), &ring, Some(&both))?;
    assert!(encrypted_to(&store, "z", &a));
    gpg_id(&store, &["nobody@zarkey.invalid"])?;
    assert_eq!(
        store
            .write("w", &Entry::new("pw"), &ring, Some(&both))
            .unwrap_err()
            .kind(),
        "recipient-not-found"
    );
    Ok(())
}

#[test]
fn entries_missing_key_follows_the_exact_email_rule() -> TestResult {
    let exact = keys::generate_key("Test <test@zarkey.invalid>", PASS)?;
    let longer = keys::generate_key("Trust Test <trust-test@zarkey.invalid>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = store_with(dir.path(), &[&exact, &longer])?;
    gpg_id(&store, &["test@zarkey.invalid"])?;
    let ring = ring_for(&store, &exact)?;
    store.write("a", &Entry::new("pw"), &ring, None)?;

    // The email line does not list the longer address's key.
    assert!(
        store
            .entries_missing_key(&longer.fingerprint, None)?
            .missing
            .is_empty()
    );
    // A line that resolves to it does.
    gpg_id(&store, &["test@zarkey.invalid", &longer.fingerprint])?;
    assert_eq!(
        store
            .entries_missing_key(&longer.fingerprint, None)?
            .missing,
        ["a"]
    );
    Ok(())
}

#[test]
fn phone_scenario_reencrypts_every_entry_after_trusting_the_new_key() -> TestResult {
    let owner = keys::generate_key("Test <test@zarkey.invalid>", PASS)?;
    let phone = keys::generate_key("Phone <phone@zarkey.invalid>", PASS)?;
    let new = keys::generate_key("Trust Test <trust-test@zarkey.invalid>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = store_with(dir.path(), &[&owner, &phone, &new])?;
    gpg_id(&store, &["test@zarkey.invalid", &phone.fingerprint])?;
    let ring = ring_for(&store, &owner)?;
    let names: Vec<String> = (0..26).map(|i| format!("site/e{i:02}")).collect();
    for name in &names {
        store.write(name, &Entry::new("pw"), &ring, None)?;
    }

    gpg_id(
        &store,
        &["test@zarkey.invalid", &phone.fingerprint, &new.fingerprint],
    )?;
    let found = store.entries_missing_key(&new.fingerprint, None)?;
    assert_eq!(found.missing.len(), 26);
    let all = trust(&[&owner, &phone, &new]);
    let report =
        store.reencrypt_entries(&ring, PASS, Some(&all), &found.missing, &mut |_, _| {})?;
    assert_eq!((report.total, report.succeeded), (26, 26));
    assert!(report.failed.is_empty());
    assert!(
        store
            .entries_missing_key(&new.fingerprint, None)?
            .missing
            .is_empty()
    );
    assert!(encrypted_to(&store, "site/e00", &new));
    assert!(encrypted_to(&store, "site/e00", &owner));
    Ok(())
}
