//! Opening entries with whichever held key they are encrypted for, and moving an imported key
//! under the phone's passphrase.

use pgp::composed::{Deserializable, SignedPublicKey, SignedSecretKey};
use zarkey_core::{
    Error,
    crypto::{self, Keyring},
    keys::{self, GeneratedKey},
};

fn secret(key: &GeneratedKey) -> SignedSecretKey {
    SignedSecretKey::from_armor_single(key.secret_key.as_bytes())
        .unwrap()
        .0
}

fn public(key: &GeneratedKey) -> SignedPublicKey {
    let mut ring = Keyring::new();
    ring.add_public_keys(key.public_key.as_bytes()).unwrap();
    ring.public_keys()[0].clone()
}

fn refs(keys: &[SignedSecretKey]) -> Vec<&SignedSecretKey> {
    keys.iter().collect()
}

#[test]
fn entries_open_with_whichever_key_they_are_for() {
    let phone = keys::generate_key("Phone <phone@zarkey.test>", "pw").unwrap();
    let other = keys::generate_key("Other <other@zarkey.test>", "pw").unwrap();
    let stranger = keys::generate_key("Stranger <s@zarkey.test>", "pw").unwrap();
    let held = [secret(&phone), secret(&other)];

    let for_phone = crypto::encrypt(b"phone", &[&public(&phone)]).unwrap();
    let for_other = crypto::encrypt(b"other", &[&public(&other)]).unwrap();
    let for_both = crypto::encrypt(b"both", &[&public(&phone), &public(&other)]).unwrap();
    let for_stranger = crypto::encrypt(b"stranger", &[&public(&stranger)]).unwrap();

    let open = |ct: &[u8]| crypto::decrypt_any(ct, &refs(&held), "pw");
    assert_eq!(&**open(&for_phone).unwrap(), b"phone");
    assert_eq!(&**open(&for_other).unwrap(), b"other");
    assert_eq!(&**open(&for_both).unwrap(), b"both");

    // The other key alone does not open an entry for the phone key, and the reverse.
    assert!(matches!(
        crypto::decrypt_any(&for_phone, &refs(&held[1..]), "pw"),
        Err(Error::NotForThisKey { .. })
    ));
    assert_eq!(
        &**crypto::decrypt_any(&for_other, &refs(&held[1..]), "pw").unwrap(),
        b"other"
    );

    // An entry for neither key reports the entry's own key IDs.
    let expected = crypto::recipient_key_ids(&for_stranger).unwrap();
    assert_eq!(expected.len(), 1);
    match open(&for_stranger) {
        Err(Error::NotForThisKey { key_ids }) => assert_eq!(key_ids, expected),
        other => panic!("expected NotForThisKey, got {other:?}"),
    }

    assert!(matches!(
        crypto::decrypt_any(&for_phone, &[], "pw"),
        Err(Error::NoSecretKey)
    ));
}

#[test]
fn imported_key_moves_to_the_new_passphrase() {
    let original = keys::generate_key("Imp <imp@zarkey.test>", "their-own").unwrap();
    let moved =
        keys::reprotect_key(original.secret_key.as_bytes(), "their-own", "phone-pw").unwrap();
    assert_eq!(moved.fingerprint, original.fingerprint);
    assert_eq!(moved.user_ids, ["Imp <imp@zarkey.test>"]);

    let ct = crypto::encrypt(b"hello", &[&public(&original)]).unwrap();
    let key = SignedSecretKey::from_armor_single(moved.secret_key.as_bytes())
        .unwrap()
        .0;
    assert_eq!(&**crypto::decrypt(&ct, &key, "phone-pw").unwrap(), b"hello");
    assert!(crypto::decrypt(&ct, &key, "their-own").is_err());

    // A key kept without a passphrase takes the phone passphrase too, and an empty new
    // passphrase leaves the key open.
    let open = keys::reprotect_key(original.secret_key.as_bytes(), "their-own", "").unwrap();
    assert!(matches!(
        keys::inspect_key_file(open.secret_key.as_bytes()).unwrap(),
        keys::KeyFileKind::SecretKey {
            protected: false,
            ..
        }
    ));
    let again = keys::reprotect_key(open.secret_key.as_bytes(), "", "phone-pw").unwrap();
    assert!(keys::import_secret_key(again.secret_key.as_bytes(), "phone-pw").is_ok());

    // Only the right current passphrase is accepted.
    let err = keys::reprotect_key(original.secret_key.as_bytes(), "nope", "phone-pw").unwrap_err();
    assert_eq!(err.kind(), "wrong-passphrase");
    assert!(keys::import_secret_key(moved.secret_key.as_bytes(), "phone-pw").is_ok());
    assert_eq!(
        keys::import_secret_key(moved.secret_key.as_bytes(), "their-own")
            .unwrap_err()
            .kind(),
        "wrong-passphrase"
    );
}
