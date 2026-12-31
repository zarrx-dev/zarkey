//! Revoked keys are not encrypted to; they still decrypt.

use std::{path::Path, time::Duration};

use pgp::{
    composed::{
        ArmorOptions, EncryptionCaps, KeyType, SecretKeyParamsBuilder, SignedSecretKey,
        SubkeyParamsBuilder,
    },
    crypto::{ecc_curve::ECCCurve, hash::HashAlgorithm},
    packet::{SecretKey, Signature, SignatureConfig, SignatureType, Subpacket, SubpacketData},
    types::{ExpirationDuration, KeyDetails, Password, Tag, Timestamp},
};
use zarkey_core::{
    Entry, Keyring, Store,
    crypto::{self, fingerprint_hex},
    store::Recipient,
};

const USER: &str = "R <r@zarkey.test>";
/// When the test keys were made (2017).
const PAST: u32 = 1_500_000_000;
/// A lifetime from `PAST` that ended long ago.
const YEAR: u32 = 365 * 86_400;

/// An unprotected key with one encryption subkey.
fn ed_key() -> SignedSecretKey {
    let subkey = SubkeyParamsBuilder::default()
        .key_type(KeyType::ECDH(ECCCurve::Curve25519Legacy))
        .can_encrypt(EncryptionCaps::All)
        .created_at(Timestamp::from_secs(PAST))
        .build()
        .unwrap();
    SecretKeyParamsBuilder::default()
        .key_type(KeyType::Ed25519Legacy)
        .can_certify(true)
        .can_sign(true)
        .created_at(Timestamp::from_secs(PAST))
        .primary_user_id(USER.to_owned())
        .subkeys(vec![subkey])
        .build()
        .unwrap()
        .generate(&mut rand::rng())
        .unwrap()
}

/// A signature of `typ` by `signer`, naming `issuer` as who made it.
fn config(
    typ: SignatureType,
    signer: &SecretKey,
    issuer: &SecretKey,
    life: Option<u32>,
) -> SignatureConfig {
    let mut config = SignatureConfig::v4(typ, signer.algorithm(), HashAlgorithm::Sha256);
    let mut subpackets = vec![
        SubpacketData::SignatureCreationTime(Timestamp::from_secs(PAST)),
        SubpacketData::IssuerFingerprint(issuer.fingerprint()),
    ];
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

/// A revocation of `key`'s primary key, signed by `signer` and naming `issuer`.
fn revocation(key: &SignedSecretKey, signer: &SecretKey, issuer: &SecretKey) -> Signature {
    config(SignatureType::KeyRevocation, signer, issuer, None)
        .sign_key(signer, &Password::empty(), key.primary_key.public_key())
        .unwrap()
}

/// `key`, revoked by itself.
fn revoked(key: &SignedSecretKey) -> SignedSecretKey {
    let mut out = key.clone();
    out.details.revocation_signatures = vec![revocation(key, &key.primary_key, &key.primary_key)];
    out
}

/// Sign the user id again, so that the primary key expired long ago.
fn expire(key: &mut SignedSecretKey) {
    let primary = &key.primary_key;
    let user = &mut key.details.users[0];
    let signature = config(SignatureType::CertPositive, primary, primary, Some(YEAR))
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

fn armored_secret(key: &SignedSecretKey) -> String {
    key.to_armored_string(ArmorOptions::default()).unwrap()
}

fn encrypt_to(key: &SignedSecretKey) -> zarkey_core::Result<Vec<u8>> {
    crypto::encrypt(b"entry", &[&key.to_public_key()])
}

fn assert_revoked(err: zarkey_core::Error) {
    assert_eq!(err.kind(), "key-revoked", "{err}");
    assert_eq!(err.to_string(), format!("the key has been revoked: {USER}"));
}

#[test]
fn a_revoked_primary_key_is_refused_although_its_subkey_is_valid() {
    let key = ed_key();
    assert!(encrypt_to(&key).is_ok());
    assert_revoked(encrypt_to(&revoked(&key)).unwrap_err());
}

#[test]
fn a_revocation_that_does_not_verify_is_ignored() {
    let key = ed_key();
    let other = ed_key();
    // Signed by another key, under its own name and under the name of the revoked key.
    for issuer in [&other.primary_key, &key.primary_key] {
        let forged = revocation(&key, &other.primary_key, issuer);
        assert!(forged.verify_key(key.primary_key.public_key()).is_err());
        let mut target = key.clone();
        target.details.revocation_signatures = vec![forged];
        assert!(encrypt_to(&target).is_ok());
    }
}

#[test]
fn a_revoked_and_expired_key_is_reported_as_revoked() {
    let mut key = ed_key();
    expire(&mut key);
    assert_eq!(encrypt_to(&key).unwrap_err().kind(), "key-expired");
    assert_revoked(encrypt_to(&revoked(&key)).unwrap_err());
}

#[test]
fn a_revoked_key_still_decrypts() {
    let key = ed_key();
    let message = encrypt_to(&key).unwrap();

    let mut ring = Keyring::new();
    ring.set_secret_key(armored_secret(&revoked(&key)).as_bytes())
        .unwrap();
    let plain = crypto::decrypt(&message, ring.secret_key().unwrap(), "").unwrap();
    assert_eq!(&**plain, b"entry".as_slice());
    // The revocation is still there after the armored round trip.
    let loaded = &ring.public_keys()[0];
    assert_revoked(crypto::encrypt(b"entry", &[loaded]).unwrap_err());
}

/// A new store whose `.gpg-id` lists these keys, with their public keys published.
fn store_with(dir: &Path, keys: &[&SignedSecretKey]) -> Store {
    let recipients: Vec<Recipient> = keys
        .iter()
        .map(|key| {
            let public = key.to_public_key();
            Recipient {
                fingerprint: fingerprint_hex(&public),
                public_key: public.to_armored_string(ArmorOptions::default()).unwrap(),
            }
        })
        .collect();
    Store::create(dir.join("s"), &recipients, None).unwrap()
}

#[test]
fn a_write_to_a_revoked_recipient_changes_nothing() {
    let fresh = ed_key();
    let dir = tempfile::tempdir().unwrap();
    let store = store_with(dir.path(), &[&revoked(&fresh)]);
    let before = encrypt_to(&fresh).unwrap();
    store.write_ciphertext("site", &before).unwrap();

    let mut ring = Keyring::new();
    store.load_public_keys(&mut ring).unwrap();
    for entry in ["site", "folder/new"] {
        let err = store
            .write(entry, &Entry::new("changed"), &ring, None)
            .unwrap_err();
        assert_revoked(err);
    }
    assert_eq!(store.read_ciphertext("site").unwrap(), before);
    assert_eq!(store.list().unwrap(), ["site"]);
    assert!(!store.root().join("folder").exists());
}

/// A store holding these keys whose `.gpg-id` is the single line `line`, and its keyring.
fn store_naming(dir: &Path, keys: &[&SignedSecretKey], line: &str) -> (Store, Keyring) {
    let store = store_with(dir, keys);
    store.write_gpg_id("", &[line.to_owned()]).unwrap();
    let mut ring = Keyring::new();
    store.load_public_keys(&mut ring).unwrap();
    (store, ring)
}

/// The email of `USER`, which every test key has.
const EMAIL: &str = "r@zarkey.test";

#[test]
fn an_email_line_leaves_out_a_revoked_key_when_another_is_valid() {
    let old = revoked(&ed_key());
    let new = ed_key();
    let dir = tempfile::tempdir().unwrap();
    let (store, ring) = store_naming(dir.path(), &[&old, &new], EMAIL);
    store
        .write("site", &Entry::new("secret"), &ring, None)
        .unwrap();
    let subkey = fingerprint_hex(&new.to_public_key().public_subkeys[0]);
    assert_eq!(store.entry_key_ids("site").unwrap(), [&subkey[24..]]);
}

#[test]
fn an_email_line_with_only_revoked_keys_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let keys = [revoked(&ed_key()), revoked(&ed_key())];
    let (store, ring) = store_naming(dir.path(), &[&keys[0], &keys[1]], EMAIL);
    let err = store
        .write("site", &Entry::new("secret"), &ring, None)
        .unwrap_err();
    assert_revoked(err);
    assert!(store.list().unwrap().is_empty());
}

#[test]
fn a_fingerprint_line_still_names_the_revoked_key() {
    let old = revoked(&ed_key());
    let new = ed_key();
    let dir = tempfile::tempdir().unwrap();
    let line = fingerprint_hex(&old.to_public_key());
    let (store, ring) = store_naming(dir.path(), &[&old, &new], &line);
    let err = store
        .write("site", &Entry::new("secret"), &ring, None)
        .unwrap_err();
    assert_revoked(err);
}

#[test]
fn reencrypting_with_a_revoked_recipient_writes_nothing() {
    let own = ed_key();
    let other = revoked(&ed_key());
    let dir = tempfile::tempdir().unwrap();
    let store = store_with(dir.path(), &[&own, &other]);
    // Sorts first and has no revoked recipient: it must not be rewritten either.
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
    assert_revoked(err);
    assert_eq!(calls, 0);
    assert_eq!(read_all(), before);
}
