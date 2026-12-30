//! Expired keys are not encrypted to; they still decrypt.

use std::{
    fs,
    io::Write,
    path::Path,
    process::{Command, Stdio},
    sync::OnceLock,
    time::Duration,
};

use pgp::{
    composed::{
        ArmorOptions, EncryptionCaps, KeyType, SecretKeyParamsBuilder, SignedPublicKey,
        SignedSecretKey, SubkeyParamsBuilder,
    },
    crypto::{ecc_curve::ECCCurve, hash::HashAlgorithm},
    packet::{
        KeyFlags, SecretKey, Signature, SignatureConfig, SignatureType, Subpacket, SubpacketData,
    },
    types::{ExpirationDuration, KeyDetails, Password, Tag, Timestamp},
};
use zarkey_core::{
    Entry, Keyring, Store,
    crypto::{self, fingerprint_hex},
    store::Recipient,
};

const USER: &str = "E <e@zarkey.test>";
/// When the test keys were made (2017).
const PAST: u32 = 1_500_000_000;
const DAY: u32 = 86_400;
/// A lifetime from `PAST` that ended long ago.
const YEAR: u32 = 365 * DAY;
/// A lifetime from `PAST` that has decades left.
const FAR: u32 = 1_000_000_000;

/// An unprotected key with one encryption subkey per creation time, none of which expires.
fn build(primary: KeyType, subkeys_created: &[u32]) -> SignedSecretKey {
    let subkeys = subkeys_created
        .iter()
        .map(|&at| {
            SubkeyParamsBuilder::default()
                .key_type(KeyType::ECDH(ECCCurve::Curve25519Legacy))
                .can_encrypt(EncryptionCaps::All)
                .created_at(Timestamp::from_secs(at))
                .build()
                .unwrap()
        })
        .collect();
    SecretKeyParamsBuilder::default()
        .key_type(primary)
        .can_certify(true)
        .can_sign(true)
        .created_at(Timestamp::from_secs(PAST))
        .primary_user_id(USER.to_owned())
        .subkeys(subkeys)
        .build()
        .unwrap()
        .generate(&mut rand::rng())
        .unwrap()
}

fn ed_key(subkeys_created: &[u32]) -> SignedSecretKey {
    build(KeyType::Ed25519Legacy, subkeys_created)
}

/// One RSA key for the whole file; generating one per case would be slow.
fn rsa_key() -> SignedSecretKey {
    static KEY: OnceLock<SignedSecretKey> = OnceLock::new();
    KEY.get_or_init(|| build(KeyType::Rsa(2048), &[PAST]))
        .clone()
}

/// A signature by `signer` made at `signed`, stating a key lifetime of `life` seconds.
fn config(
    typ: SignatureType,
    signer: &SecretKey,
    signed: u32,
    flags: Option<KeyFlags>,
    life: Option<u32>,
) -> SignatureConfig {
    let mut config = SignatureConfig::v4(typ, signer.algorithm(), HashAlgorithm::Sha256);
    let mut subpackets = vec![
        SubpacketData::SignatureCreationTime(Timestamp::from_secs(signed)),
        SubpacketData::IssuerFingerprint(signer.fingerprint()),
    ];
    subpackets.extend(flags.map(SubpacketData::KeyFlags));
    subpackets.extend(life.map(|secs| {
        let life = Duration::from_secs(u64::from(secs));
        SubpacketData::KeyExpirationTime(ExpirationDuration::try_from(life).unwrap())
    }));
    config.hashed_subpackets = subpackets
        .into_iter()
        .map(|data| Subpacket::regular(data).unwrap())
        .collect();
    config
}

fn certify_and_sign() -> KeyFlags {
    let mut flags = KeyFlags::default();
    flags.set_certify(true);
    flags.set_sign(true);
    flags
}

/// A binding of subkey `index` for encryption, signed at `signed`. Its lifetime counts from
/// the subkey's creation.
fn binding(key: &SignedSecretKey, index: usize, signed: u32, life: Option<u32>) -> Signature {
    let primary = &key.primary_key;
    let mut flags = KeyFlags::default();
    flags.set_encrypt_comms(true);
    flags.set_encrypt_storage(true);
    config(
        SignatureType::SubkeyBinding,
        primary,
        signed,
        Some(flags),
        life,
    )
    .sign_subkey_binding(
        primary,
        primary.public_key(),
        &Password::empty(),
        key.secret_subkeys[index].key.public_key(),
    )
    .unwrap()
}

/// `key` with these bindings on subkey `index`.
fn bound(key: &SignedSecretKey, index: usize, bindings: &[(u32, Option<u32>)]) -> SignedSecretKey {
    let mut out = key.clone();
    out.secret_subkeys[index].signatures = bindings
        .iter()
        .map(|&(signed, life)| binding(key, index, signed, life))
        .collect();
    out
}

/// Sign the user id again, with these key flags and this lifetime of the primary key.
fn certify(key: &mut SignedSecretKey, flags: Option<KeyFlags>, life: Option<u32>) {
    let primary = &key.primary_key;
    let user = &mut key.details.users[0];
    let signature = config(SignatureType::CertPositive, primary, PAST, flags, life)
        .sign_certification(
            primary,
            primary.public_key(),
            &Password::empty(),
            Tag::UserId,
            &user.id,
        )
        .unwrap();
    user.signatures = vec![signature];
}

fn direct_signature(key: &SignedSecretKey, life: u32) -> Signature {
    let primary = &key.primary_key;
    let flags = Some(certify_and_sign());
    config(SignatureType::Key, primary, PAST, flags, Some(life))
        .sign_key(primary, &Password::empty(), primary.public_key())
        .unwrap()
}

fn armored_public(key: &SignedPublicKey) -> String {
    key.to_armored_string(ArmorOptions::default()).unwrap()
}

fn armored_secret(key: &SignedSecretKey) -> String {
    key.to_armored_string(ArmorOptions::default()).unwrap()
}

/// The key ID of subkey `index`, as a message names it.
fn subkey_id(key: &SignedSecretKey, index: usize) -> String {
    let public = key.to_public_key();
    fingerprint_hex(&public.public_subkeys[index])[24..].to_owned()
}

fn encrypt_to(key: &SignedSecretKey) -> zarkey_core::Result<Vec<u8>> {
    crypto::encrypt(b"entry", &[&key.to_public_key()])
}

/// The key IDs a message to `key` is addressed to, checking that `key` opens it.
fn addressed_to(key: &SignedSecretKey) -> Vec<String> {
    let message = encrypt_to(key).unwrap();
    assert_eq!(
        &**crypto::decrypt(&message, key, "").unwrap(),
        b"entry".as_slice()
    );
    crypto::recipient_key_ids(&message).unwrap()
}

fn assert_expired(key: &SignedSecretKey) {
    let err = encrypt_to(key).unwrap_err();
    assert_eq!(err.kind(), "key-expired", "{err}");
    assert_eq!(err.to_string(), format!("the key has expired: {USER}"));
}

#[test]
fn an_expired_subkey_is_not_encrypted_to_but_still_decrypts() {
    let fresh = ed_key(&[PAST]);
    let message = encrypt_to(&fresh).unwrap();
    let expired = bound(&fresh, 0, &[(PAST, Some(YEAR))]);
    assert_expired(&expired);

    let mut ring = Keyring::new();
    ring.set_secret_key(armored_secret(&expired).as_bytes())
        .unwrap();
    let plain = crypto::decrypt(&message, ring.secret_key().unwrap(), "").unwrap();
    assert_eq!(&**plain, b"entry".as_slice());
}

#[test]
fn an_older_valid_subkey_is_used_when_the_newest_has_expired() {
    let key = ed_key(&[PAST, PAST + DAY]);
    assert_eq!(addressed_to(&key), [subkey_id(&key, 1)]);
    let key = bound(&key, 1, &[(PAST + DAY, Some(YEAR))]);
    assert_eq!(addressed_to(&key), [subkey_id(&key, 0)]);
}

#[test]
fn only_the_newest_binding_of_a_subkey_counts() {
    let key = ed_key(&[PAST]);

    let short = (PAST, Some(YEAR));
    let extended = (PAST + DAY, Some(FAR));
    for bindings in [[short, extended], [extended, short]] {
        let key = bound(&key, 0, &bindings);
        assert_eq!(addressed_to(&key), [subkey_id(&key, 0)]);
    }

    let open = (PAST, None);
    let shortened = (PAST + DAY, Some(YEAR));
    for bindings in [[open, shortened], [shortened, open]] {
        assert_expired(&bound(&key, 0, &bindings));
    }
}

#[test]
fn a_future_expiry_and_no_expiry_work() {
    let key = ed_key(&[PAST]);
    for life in [Some(FAR), None] {
        let key = bound(&key, 0, &[(PAST, life)]);
        assert_eq!(addressed_to(&key), [subkey_id(&key, 0)]);
    }
}

#[test]
fn an_expired_primary_key_expires_the_whole_key() {
    let mut key = ed_key(&[PAST]);
    certify(&mut key, Some(certify_and_sign()), Some(YEAR));
    assert_expired(&key);
}

#[test]
fn a_direct_signature_sets_the_primary_expiry_before_the_user_id() {
    let mut key = ed_key(&[PAST]);
    key.details.direct_signatures = vec![direct_signature(&key, YEAR)];
    assert_expired(&key);

    certify(&mut key, Some(certify_and_sign()), Some(YEAR));
    key.details.direct_signatures = vec![direct_signature(&key, FAR)];
    assert_eq!(addressed_to(&key), [subkey_id(&key, 0)]);
}

#[test]
fn an_rsa_primary_is_used_when_its_subkey_has_expired_only_if_allowed() {
    let mut key = bound(&rsa_key(), 0, &[(PAST, Some(YEAR))]);
    certify(&mut key, None, None);
    let primary_id = fingerprint_hex(&key.to_public_key())[24..].to_owned();
    assert_eq!(addressed_to(&key), [primary_id]);

    certify(&mut key, Some(certify_and_sign()), None);
    assert_expired(&key);
}

/// A new store whose `.gpg-id` lists these keys, with their public keys published.
fn store_with(dir: &Path, keys: &[&SignedSecretKey]) -> Store {
    let recipients: Vec<Recipient> = keys
        .iter()
        .map(|key| {
            let public = key.to_public_key();
            Recipient {
                fingerprint: fingerprint_hex(&public),
                public_key: armored_public(&public),
            }
        })
        .collect();
    Store::create(dir.join("s"), &recipients, None).unwrap()
}

#[test]
fn a_write_to_an_expired_recipient_changes_nothing() {
    let fresh = ed_key(&[PAST]);
    let expired = bound(&fresh, 0, &[(PAST, Some(YEAR))]);
    let dir = tempfile::tempdir().unwrap();
    let store = store_with(dir.path(), &[&expired]);
    let before = encrypt_to(&fresh).unwrap();
    store.write_ciphertext("site", &before).unwrap();

    let mut ring = Keyring::new();
    store.load_public_keys(&mut ring).unwrap();
    for entry in ["site", "folder/new"] {
        let err = store
            .write(entry, &Entry::new("changed"), &ring, None)
            .unwrap_err();
        assert_eq!(err.kind(), "key-expired", "{err}");
    }
    assert_eq!(store.read_ciphertext("site").unwrap(), before);
    assert_eq!(store.list().unwrap(), ["site"]);
    assert!(!store.root().join("folder").exists());
}

#[test]
fn reencrypting_with_an_expired_recipient_writes_nothing() {
    let own = ed_key(&[PAST]);
    let other = bound(&ed_key(&[PAST]), 0, &[(PAST, Some(YEAR))]);
    let dir = tempfile::tempdir().unwrap();
    let store = store_with(dir.path(), &[&own, &other]);
    // Sorts first and has no expired recipient: it must not be rewritten either.
    store
        .write_gpg_id("a", &[fingerprint_hex(&own.to_public_key())])
        .unwrap();
    let entries = ["a/own", "b", "c"];
    for entry in entries {
        store
            .write_ciphertext(entry, &encrypt_to(&own).unwrap())
            .unwrap();
    }
    let read_all = || entries.map(|e| store.read_ciphertext(e).unwrap());
    let before = read_all();

    let mut ring = Keyring::new();
    store.load_public_keys(&mut ring).unwrap();
    ring.set_secret_key(armored_secret(&own).as_bytes())
        .unwrap();
    let mut calls = 0;
    let err = store
        .reencrypt_all(&ring, "", None, &mut |_, _| calls += 1)
        .unwrap_err();
    assert_eq!(err.kind(), "key-expired", "{err}");
    assert_eq!(calls, 0);
    assert_eq!(read_all(), before);
}

/// The keyring a device uses: `.public-keys/`, then its own key, which is loaded last.
fn ring_with_own(store: &Store, own: &SignedSecretKey) -> Keyring {
    let mut ring = Keyring::new();
    store.load_public_keys(&mut ring).unwrap();
    ring.set_secret_key(armored_secret(own).as_bytes()).unwrap();
    ring
}

#[test]
fn an_extended_copy_in_the_store_renews_the_own_key() {
    let key = ed_key(&[PAST]);
    let old = bound(&key, 0, &[(PAST, Some(YEAR))]);
    let extended = bound(&key, 0, &[(PAST + DAY, Some(FAR))]);
    let dir = tempfile::tempdir().unwrap();
    let store = store_with(dir.path(), &[&extended]);

    let ring = ring_with_own(&store, &old);
    store
        .write("site", &Entry::new("secret"), &ring, None)
        .unwrap();
    assert_eq!(store.read("site", &ring, "").unwrap().password(), "secret");
}

#[test]
fn a_subkey_only_the_store_copy_has_is_not_encrypted_to() {
    let full = ed_key(&[PAST, PAST + DAY]);
    let mut phone = full.clone();
    phone.secret_subkeys.truncate(1);
    let dir = tempfile::tempdir().unwrap();
    let store = store_with(dir.path(), &[&full]);

    let ring = ring_with_own(&store, &phone);
    store
        .write("site", &Entry::new("secret"), &ring, None)
        .unwrap();
    assert_eq!(store.entry_key_ids("site").unwrap(), [subkey_id(&full, 0)]);
}

const PASS: &str = "pw";

fn gpg(home: &Path, args: &[&str], stdin: &[u8]) -> Vec<u8> {
    let mut child = Command::new("gpg")
        .env("GNUPGHOME", home)
        .args(["--batch", "--yes", "--pinentry-mode", "loopback"])
        .args(["--passphrase", PASS])
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn gpg");
    child
        .stdin
        .take()
        .expect("stdin")
        .write_all(stdin)
        .expect("write stdin");
    let out = child.wait_with_output().expect("gpg output");
    assert!(
        out.status.success(),
        "gpg {args:?} failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    out.stdout
}

#[test]
fn a_gpg_key_with_a_future_expiry_is_accepted() {
    let home = tempfile::tempdir().expect("gnupg home");
    let h = home.path();
    fs::set_permissions(h, std::os::unix::fs::PermissionsExt::from_mode(0o700)).expect("chmod");
    gpg(
        h,
        &[
            "--quick-generate-key",
            "G <g@zarkey.test>",
            "ed25519",
            "cert,sign",
            "2y",
        ],
        b"",
    );
    let colons = gpg(h, &["--with-colons", "--fingerprint", "--list-keys"], b"");
    let colons = String::from_utf8(colons).expect("utf8");
    let fpr = colons
        .lines()
        .find(|l| l.starts_with("fpr:"))
        .and_then(|l| l.split(':').nth(9))
        .expect("fingerprint");
    gpg(h, &["--quick-add-key", fpr, "cv25519", "encr", "1y"], b"");

    let mut ring = Keyring::new();
    ring.set_secret_key(&gpg(h, &["--export-secret-keys", fpr], b""))
        .expect("import");
    let key = &ring.public_keys()[0];
    assert!(
        key.public_subkeys[0].signatures[0]
            .key_expiration_time()
            .is_some()
    );
    let ours = crypto::encrypt(b"from us", &[key]).expect("encrypt");
    assert_eq!(gpg(h, &["--decrypt"], &ours), b"from us");

    let _ = Command::new("gpgconf")
        .env("GNUPGHOME", h)
        .args(["--kill", "gpg-agent"])
        .output();
}
