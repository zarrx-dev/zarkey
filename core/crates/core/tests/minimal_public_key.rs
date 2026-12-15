//! Trimming a public key to what a QR code can carry, without changing what it is.

use std::sync::OnceLock;

use pgp::{
    composed::{
        ArmorOptions, Deserializable, EncryptionCaps, KeyType, SecretKeyParamsBuilder,
        SignedPublicKey, SubkeyParamsBuilder,
    },
    crypto::ecc_curve::ECCCurve,
    packet::SignatureType,
    types::{KeyDetails, Password},
};
use zarkey_core::{
    crypto::{self, Keyring},
    keys,
};

struct RsaFixture {
    public: String,
    secret: String,
    fingerprint: String,
}

/// An RSA-4096 key with a second user id and a third-party certification. Generated once
/// for the whole file because RSA-4096 generation is slow.
fn rsa_fixture() -> &'static RsaFixture {
    static FIXTURE: OnceLock<RsaFixture> = OnceLock::new();
    FIXTURE.get_or_init(|| {
        let subkey = SubkeyParamsBuilder::default()
            .key_type(KeyType::ECDH(ECCCurve::Curve25519Legacy))
            .can_encrypt(EncryptionCaps::All)
            .build()
            .unwrap();
        let params = SecretKeyParamsBuilder::default()
            .key_type(KeyType::Rsa(4096))
            .can_certify(true)
            .can_sign(true)
            .primary_user_id("Owner <owner@zarkey.test>".to_owned())
            .user_id("Owner Work <work@zarkey.test>")
            .subkeys(vec![subkey])
            .build()
            .unwrap();
        let secret = params.generate(rand::rngs::OsRng).unwrap();
        let mut public = secret.to_public_key();

        // A certification of the first user id by an unrelated key.
        let other = keys::generate_key("Friend <friend@zarkey.test>", "pw").unwrap();
        let (other_secret, _) =
            pgp::composed::SignedSecretKey::from_string(&other.secret_key).unwrap();
        let third = public.details.users[0]
            .id
            .sign_third_party(
                rand::rngs::OsRng,
                &other_secret.primary_key,
                &Password::from("pw"),
                &public.primary_key,
                SignatureType::CertGeneric,
            )
            .unwrap();
        public.details.users[0]
            .signatures
            .extend(third.signatures.clone());

        let armored = public.to_armored_string(ArmorOptions::default()).unwrap();
        RsaFixture {
            fingerprint: crypto::fingerprint_hex(&public.primary_key),
            public: armored,
            secret: secret.to_armored_string(ArmorOptions::default()).unwrap(),
        }
    })
}

#[test]
fn ed25519_key_round_trips_with_same_fingerprint() {
    let key = keys::generate_key("Test <t@zarkey.test>", "pw-1").unwrap();
    let trimmed = keys::minimal_public_key_armored(&key.public_key).unwrap();
    assert_eq!(
        keys::public_key_fingerprint(trimmed.as_bytes()).unwrap(),
        key.fingerprint
    );
    let (parsed, _) = SignedPublicKey::from_string(&trimmed).unwrap();
    parsed.verify_bindings().unwrap();
    assert_eq!(parsed.details.users.len(), 1);
    assert_eq!(parsed.public_subkeys.len(), 1);
}

#[test]
fn rsa_4096_key_trims_small_and_still_encrypts() {
    let fixture = rsa_fixture();
    let trimmed = keys::minimal_public_key_armored(&fixture.public).unwrap();
    assert!(
        trimmed.len() < 2900,
        "trimmed key is {} bytes",
        trimmed.len()
    );
    assert!(trimmed.len() < fixture.public.len());
    assert_eq!(
        keys::public_key_fingerprint(trimmed.as_bytes()).unwrap(),
        fixture.fingerprint
    );

    let (parsed, _) = SignedPublicKey::from_string(&trimmed).unwrap();
    assert_eq!(parsed.details.users.len(), 1);
    assert_eq!(parsed.details.users[0].signatures.len(), 1);
    assert_eq!(
        String::from_utf8_lossy(parsed.details.users[0].id.id()),
        "Owner <owner@zarkey.test>"
    );
    assert_eq!(parsed.primary_key.fingerprint(), {
        let (full, _) = SignedPublicKey::from_string(&fixture.public).unwrap();
        full.primary_key.fingerprint()
    });

    let mut ring = Keyring::new();
    ring.add_public_keys(trimmed.as_bytes()).unwrap();
    let ciphertext = crypto::encrypt(b"hello", &[&ring.public_keys()[0]]).unwrap();
    let mut owner = Keyring::new();
    owner.set_secret_key(fixture.secret.as_bytes()).unwrap();
    let plain = crypto::decrypt(&ciphertext, owner.secret_key().unwrap(), "").unwrap();
    assert_eq!(&**plain, b"hello");
}

#[test]
fn garbage_input_is_an_error() {
    assert!(keys::minimal_public_key_armored("not a key").is_err());
    assert!(keys::minimal_public_key_armored("").is_err());
}
