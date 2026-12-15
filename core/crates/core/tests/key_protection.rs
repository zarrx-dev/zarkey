//! Importing keys whose backup is not a single, fully protected key: several keys under
//! different passphrases, GnuPG stubs (gnu-dummy and divert-to-card), unprotected or
//! differently protected subkeys and protections this build cannot do.
//!
//! Fixtures are built with the pgp crate. A GnuPG stub is made by replacing the secret part of
//! a generated key with what GnuPG writes for one: S2K usage 255, cipher 0, S2K type 101 then
//! hash, "GNU" and the mode (1 = gnu-dummy, 2 = divert to card, followed by the serial number),
//! no IV and no data. The key is serialized and parsed again, so the bytes are what a file
//! holds.

use pgp::{
    bytes::Bytes,
    composed::{ArmorOptions, Deserializable, SignedSecretKey},
    crypto::sym::SymmetricKeyAlgorithm,
    packet::{SecretKey, SecretSubkey},
    ser::Serialize,
    types::{EncryptedSecretParams, Password, S2kParams, SecretParams, StringToKey},
};
use zarkey_core::{
    Error,
    crypto::{self, Keyring},
    keys::{self, GeneratedKey, KeyFileKind},
};

fn parse(armored: &str) -> SignedSecretKey {
    SignedSecretKey::from_armor_single(armored.as_bytes())
        .unwrap()
        .0
}

fn armor(key: &SignedSecretKey) -> String {
    key.to_armored_string(ArmorOptions::default()).unwrap()
}

fn encrypted(params: S2kParams, data: &[u8]) -> SecretParams {
    SecretParams::Encrypted(EncryptedSecretParams::new(
        Bytes::copy_from_slice(data),
        params,
    ))
}

/// What GnuPG writes for a part whose secret material is elsewhere. `mode` 1 is gnu-dummy,
/// 2 is divert to card (`serial` is the card serial number).
fn stub(mode: u8, serial: &[u8]) -> SecretParams {
    let mut unknown = vec![2, b'G', b'N', b'U', mode];
    if mode == 2 {
        unknown.push(serial.len() as u8);
        unknown.extend_from_slice(serial);
    }
    encrypted(
        S2kParams::MalleableCfb {
            sym_alg: SymmetricKeyAlgorithm::Plaintext,
            s2k: StringToKey::Private {
                typ: 101,
                unknown: Bytes::from(unknown),
            },
            iv: Bytes::new(),
        },
        &[],
    )
}

fn stub_primary(key: &mut SignedSecretKey, params: SecretParams) {
    let details = key.primary_key.public_key().clone();
    key.primary_key = SecretKey::new(details, params).unwrap();
}

fn stub_subkey(key: &mut SignedSecretKey, index: usize, params: SecretParams) {
    let details = key.secret_subkeys[index].key.public_key().clone();
    key.secret_subkeys[index].key = SecretSubkey::new(details, params).unwrap();
}

fn is_stub(params: &SecretParams) -> bool {
    matches!(
        params,
        SecretParams::Encrypted(e)
            // The crate reads usage 255 back as plain CFB.
            if matches!(
                e.string_to_key_params(),
                S2kParams::Cfb { s2k: StringToKey::Private { typ: 101, .. }, .. }
                    | S2kParams::MalleableCfb { s2k: StringToKey::Private { typ: 101, .. }, .. }
            )
    )
}

fn public_ring(key: &GeneratedKey) -> Keyring {
    let mut ring = Keyring::new();
    ring.add_public_keys(key.public_key.as_bytes()).unwrap();
    ring
}

/// An entry encrypted to `key` opens with the imported key under `passphrase`.
fn assert_opens(key: &GeneratedKey, imported: &str, passphrase: &str) {
    let ct = crypto::encrypt(b"entry", &[&public_ring(key).public_keys()[0]]).unwrap();
    let mut ring = Keyring::new();
    ring.set_secret_key(imported.as_bytes()).unwrap();
    let secret = ring.secret_key().unwrap();
    assert_eq!(
        &**crypto::decrypt(&ct, secret, passphrase).unwrap(),
        b"entry"
    );
}

#[test]
fn several_keys_each_passphrase_imports_its_own() {
    let one = keys::generate_key("One <one@zarkey.test>", "pw-one").unwrap();
    let two = keys::generate_key("Two <two@zarkey.test>", "pw-two").unwrap();
    let armored = format!("{}\n{}", *one.secret_key, *two.secret_key);

    let got = keys::import_secret_key(armored.as_bytes(), "pw-one").unwrap();
    assert_eq!(got.fingerprint, one.fingerprint);
    let got = keys::import_secret_key(armored.as_bytes(), "pw-two").unwrap();
    assert_eq!(got.fingerprint, two.fingerprint);
    assert_eq!(got.user_ids, ["Two <two@zarkey.test>"]);
    let err = keys::import_secret_key(armored.as_bytes(), "pw-three").unwrap_err();
    assert_eq!(err.kind(), "wrong-passphrase");

    // The same in one binary file.
    let mut binary = parse(&one.secret_key).to_bytes().unwrap();
    binary.extend(parse(&two.secret_key).to_bytes().unwrap());
    let got = keys::import_secret_key(&binary, "pw-two").unwrap();
    assert_eq!(got.fingerprint, two.fingerprint);

    // Moving a key under the phone passphrase picks the key the old passphrase opens.
    let moved = keys::reprotect_key(armored.as_bytes(), "pw-two", "phone").unwrap();
    assert_eq!(moved.fingerprint, two.fingerprint);
    assert_opens(&two, &moved.secret_key, "phone");
    let moved = keys::reprotect_key(armored.as_bytes(), "pw-one", "phone").unwrap();
    assert_eq!(moved.fingerprint, one.fingerprint);
    let err = keys::reprotect_key(armored.as_bytes(), "nope", "phone").unwrap_err();
    assert_eq!(err.kind(), "wrong-passphrase");
}

#[test]
fn stubbed_primary_key_opens_through_its_encryption_subkey() {
    let key = keys::generate_key("Stub <stub@zarkey.test>", "pw").unwrap();
    let mut parsed = parse(&key.secret_key);
    stub_primary(&mut parsed, stub(1, &[]));
    let armored = armor(&parsed);

    // What a file holds: the stub survives a round trip.
    let reread = parse(&armored);
    assert!(is_stub(reread.primary_key.secret_params()));
    assert_eq!(
        keys::inspect_key_file(armored.as_bytes()).unwrap(),
        KeyFileKind::SecretKey {
            protected: true,
            fingerprint: key.fingerprint.clone(),
            user_ids: vec!["Stub <stub@zarkey.test>".to_owned()],
        }
    );

    let got = keys::import_secret_key(armored.as_bytes(), "pw").unwrap();
    assert_eq!(got.fingerprint, key.fingerprint);
    let err = keys::import_secret_key(armored.as_bytes(), "wrong").unwrap_err();
    assert_eq!(err.kind(), "wrong-passphrase");

    let moved = keys::reprotect_key(armored.as_bytes(), "pw", "phone").unwrap();
    assert_eq!(moved.fingerprint, key.fingerprint);
    assert!(is_stub(
        parse(&moved.secret_key).primary_key.secret_params()
    ));
    assert_opens(&key, &moved.secret_key, "phone");
    assert!(keys::import_secret_key(moved.secret_key.as_bytes(), "phone").is_ok());
    let err = keys::import_secret_key(moved.secret_key.as_bytes(), "pw").unwrap_err();
    assert_eq!(err.kind(), "wrong-passphrase");
    let err = keys::reprotect_key(armored.as_bytes(), "wrong", "phone").unwrap_err();
    assert_eq!(err.kind(), "wrong-passphrase");

    // With no passphrase wanted on the phone the subkey is opened up and the stub stays.
    let open = keys::reprotect_key(armored.as_bytes(), "pw", "").unwrap();
    assert_opens(&key, &open.secret_key, "");
}

#[test]
fn stubbed_primary_with_an_open_subkey_needs_no_passphrase() {
    let key = keys::generate_key("Open <open@zarkey.test>", "pw").unwrap();
    let mut parsed = parse(&key.secret_key);
    parsed.secret_subkeys[0]
        .key
        .remove_password(&Password::from("pw"))
        .unwrap();
    stub_primary(&mut parsed, stub(1, &[]));
    let armored = armor(&parsed);

    assert_eq!(
        keys::inspect_key_file(armored.as_bytes()).unwrap(),
        KeyFileKind::SecretKey {
            protected: false,
            fingerprint: key.fingerprint.clone(),
            user_ids: vec!["Open <open@zarkey.test>".to_owned()],
        }
    );
    let moved = keys::import_unprotected_key(armored.as_bytes(), Some("phone")).unwrap();
    assert_eq!(moved.fingerprint, key.fingerprint);
    assert!(is_stub(
        parse(&moved.secret_key).primary_key.secret_params()
    ));
    assert_opens(&key, &moved.secret_key, "phone");
}

#[test]
fn stub_without_any_usable_subkey_is_not_a_wrong_passphrase() {
    let key = keys::generate_key("Empty <empty@zarkey.test>", "pw").unwrap();
    let mut parsed = parse(&key.secret_key);
    stub_primary(&mut parsed, stub(1, &[]));
    stub_subkey(&mut parsed, 0, stub(1, &[]));
    let err = keys::import_secret_key(armor(&parsed).as_bytes(), "pw").unwrap_err();
    assert_eq!(err.kind(), "invalid-input");
}

#[test]
fn subkey_on_a_card_is_skipped() {
    let key = keys::generate_key("Card <card@zarkey.test>", "pw").unwrap();
    let mut parsed = parse(&key.secret_key);
    stub_subkey(&mut parsed, 0, stub(2, &[0xD2; 16]));
    let armored = armor(&parsed);
    assert!(is_stub(
        parse(&armored).secret_subkeys[0].key.secret_params()
    ));

    let got = keys::import_secret_key(armored.as_bytes(), "pw").unwrap();
    assert_eq!(got.fingerprint, key.fingerprint);
    let err = keys::import_secret_key(armored.as_bytes(), "wrong").unwrap_err();
    assert_eq!(err.kind(), "wrong-passphrase");
    let moved = keys::reprotect_key(armored.as_bytes(), "pw", "phone").unwrap();
    assert!(is_stub(
        parse(&moved.secret_key).secret_subkeys[0]
            .key
            .secret_params()
    ));
    assert!(keys::import_secret_key(moved.secret_key.as_bytes(), "phone").is_ok());
}

#[test]
fn unprotected_subkey_next_to_a_protected_primary() {
    let key = keys::generate_key("Mixed <mixed@zarkey.test>", "pw").unwrap();
    let mut parsed = parse(&key.secret_key);
    parsed.secret_subkeys[0]
        .key
        .remove_password(&Password::from("pw"))
        .unwrap();
    let armored = armor(&parsed);

    assert!(matches!(
        keys::inspect_key_file(armored.as_bytes()).unwrap(),
        KeyFileKind::SecretKey {
            protected: true,
            ..
        }
    ));
    assert!(keys::import_secret_key(armored.as_bytes(), "pw").is_ok());
    let err = keys::import_secret_key(armored.as_bytes(), "wrong").unwrap_err();
    assert_eq!(err.kind(), "wrong-passphrase");
    let moved = keys::reprotect_key(armored.as_bytes(), "pw", "phone").unwrap();
    assert_opens(&key, &moved.secret_key, "phone");
    let err = keys::import_secret_key(moved.secret_key.as_bytes(), "pw").unwrap_err();
    assert_eq!(err.kind(), "wrong-passphrase");
}

#[test]
fn subkey_under_another_passphrase_does_not_block_the_primary_key() {
    let key = keys::generate_key("Split <split@zarkey.test>", "pw").unwrap();
    let mut parsed = parse(&key.secret_key);
    let sub = &mut parsed.secret_subkeys[0].key;
    sub.remove_password(&Password::from("pw")).unwrap();
    sub.set_password(rand::rngs::OsRng, &Password::from("other"))
        .unwrap();
    let armored = armor(&parsed);

    let got = keys::import_secret_key(armored.as_bytes(), "pw").unwrap();
    assert_eq!(got.fingerprint, key.fingerprint);
    let err = keys::import_secret_key(armored.as_bytes(), "wrong").unwrap_err();
    assert_eq!(err.kind(), "wrong-passphrase");
    let moved = keys::reprotect_key(armored.as_bytes(), "pw", "phone").unwrap();
    assert_eq!(moved.fingerprint, key.fingerprint);
    assert!(keys::import_secret_key(moved.secret_key.as_bytes(), "phone").is_ok());
}

fn with_primary_protection(params: S2kParams) -> (GeneratedKey, String) {
    let key = keys::generate_key("Odd <odd@zarkey.test>", "pw").unwrap();
    let mut parsed = parse(&key.secret_key);
    let details = parsed.primary_key.public_key().clone();
    parsed.primary_key = SecretKey::new(details, encrypted(params, &[0x5A; 48])).unwrap();
    let armored = armor(&parsed);
    (key, armored)
}

fn assert_unsupported(armored: &str, needle: &str) {
    for err in [
        keys::import_secret_key(armored.as_bytes(), "pw").unwrap_err(),
        keys::reprotect_key(armored.as_bytes(), "pw", "phone").unwrap_err(),
    ] {
        assert_eq!(err.kind(), "unsupported-key-protection", "{err}");
        assert!(matches!(&err, Error::UnsupportedKeyProtection(m) if m.contains(needle)));
        assert!(err.to_string().contains(needle));
    }
}

#[test]
fn unsupported_protection_is_not_a_wrong_passphrase() {
    // A cipher this build does not know.
    let (_, armored) = with_primary_protection(S2kParams::Cfb {
        sym_alg: SymmetricKeyAlgorithm::Other(99),
        s2k: StringToKey::Salted {
            hash_alg: pgp::crypto::hash::HashAlgorithm::Sha256,
            salt: [7; 8],
        },
        iv: Bytes::new(),
    });
    assert_unsupported(&armored, "cipher");

    // Argon2 with CFB, which the format does not allow.
    let (_, armored) = with_primary_protection(S2kParams::Cfb {
        sym_alg: SymmetricKeyAlgorithm::AES256,
        s2k: StringToKey::Argon2 {
            salt: [3; 16],
            t: 1,
            p: 1,
            m_enc: 10,
        },
        iv: Bytes::from(vec![1u8; 16]),
    });
    assert_unsupported(&armored, "Argon2");

    // Genuinely wrong passphrase on a protection that is supported stays a wrong passphrase.
    let (_, armored) = with_primary_protection(S2kParams::Cfb {
        sym_alg: SymmetricKeyAlgorithm::AES256,
        s2k: StringToKey::Salted {
            hash_alg: pgp::crypto::hash::HashAlgorithm::Sha256,
            salt: [7; 8],
        },
        iv: Bytes::from(vec![1u8; 16]),
    });
    let err = keys::import_secret_key(armored.as_bytes(), "pw").unwrap_err();
    assert_eq!(err.kind(), "wrong-passphrase");
}

#[test]
fn another_key_in_the_file_still_imports_next_to_an_unsupported_one() {
    let (_, odd) = with_primary_protection(S2kParams::Cfb {
        sym_alg: SymmetricKeyAlgorithm::Other(99),
        s2k: StringToKey::Salted {
            hash_alg: pgp::crypto::hash::HashAlgorithm::Sha256,
            salt: [7; 8],
        },
        iv: Bytes::new(),
    });
    let good = keys::generate_key("Good <good@zarkey.test>", "good-pw").unwrap();
    let armored = format!("{odd}\n{}", *good.secret_key);
    let got = keys::import_secret_key(armored.as_bytes(), "good-pw").unwrap();
    assert_eq!(got.fingerprint, good.fingerprint);
    // A passphrase that fits neither reports the key it could not check.
    let err = keys::import_secret_key(armored.as_bytes(), "neither").unwrap_err();
    assert_eq!(err.kind(), "unsupported-key-protection");
}
