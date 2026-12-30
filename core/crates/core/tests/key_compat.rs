//! Which keys are accepted and which are refused, where the OpenPGP library has changed its
//! mind between versions.

use std::{
    io::Write,
    path::Path,
    process::{Command, Stdio},
    sync::OnceLock,
};

use pgp::{
    composed::{
        ArmorOptions, EncryptionCaps, KeyType, SecretKeyParamsBuilder, SignedKeyDetails,
        SignedPublicKey, SignedSecretKey, SubkeyParamsBuilder,
    },
    crypto::{ecc_curve::ECCCurve, hash::HashAlgorithm, sym::SymmetricKeyAlgorithm},
    packet::{
        KeyFlags, SecretKey, Signature, SignatureConfig, SignatureType, Subpacket, SubpacketData,
    },
    ser::Serialize,
    types::{
        EncryptedSecretParams, KeyDetails, KeyVersion, Password, S2kParams, SecretParams,
        StringToKey, Tag, Timestamp,
    },
};
use zarkey_core::{
    crypto::{self, Keyring},
    keys,
};

const PASS: &str = "pw";

fn unprotected_key(sub: KeyType, signing_subkey: bool) -> SignedSecretKey {
    let mut subkey = SubkeyParamsBuilder::default();
    subkey.key_type(sub);
    if signing_subkey {
        subkey.can_sign(true);
    } else {
        subkey.can_encrypt(EncryptionCaps::All);
    }
    SecretKeyParamsBuilder::default()
        .key_type(KeyType::Ed25519Legacy)
        .can_certify(true)
        .can_sign(true)
        .primary_user_id("C <c@zarkey.test>".to_owned())
        .subkeys(vec![subkey.build().unwrap()])
        .build()
        .unwrap()
        .generate(&mut rand::rng())
        .unwrap()
}

fn armor(key: &SignedSecretKey) -> String {
    key.to_armored_string(ArmorOptions::default()).unwrap()
}

fn set_secret(key: &SignedSecretKey) -> zarkey_core::Result<()> {
    Keyring::new().set_secret_key(armor(key).as_bytes())
}

/// Protect the primary key the way old software did, with a two-byte checksum.
fn protect_primary_old_style(key: &mut SignedSecretKey, legacy: bool) {
    let SecretParams::Plain(plain) = key.primary_key.secret_params() else {
        panic!("expected an unprotected key");
    };
    let mut bytes = Vec::new();
    SecretParams::Plain(plain.clone())
        .to_writer(&mut bytes, KeyVersion::V4)
        .unwrap();
    // The first byte says "unprotected"; the rest is the secret and its checksum.
    let mut data = bytes[1..].to_vec();
    let sym_alg = SymmetricKeyAlgorithm::AES256;
    let iv = vec![9u8; 16];
    let s2k = if legacy {
        StringToKey::Simple {
            hash_alg: HashAlgorithm::Md5,
        }
    } else {
        StringToKey::IteratedAndSalted {
            hash_alg: HashAlgorithm::Sha256,
            salt: [3; 8],
            count: 96,
        }
    };
    let cipher_key = s2k.derive_key(PASS.as_bytes(), sym_alg.key_size()).unwrap();
    sym_alg
        .encrypt_with_iv_regular(cipher_key.as_ref(), &iv, &mut data)
        .unwrap();
    let params = if legacy {
        S2kParams::LegacyCfb {
            sym_alg,
            iv: iv.into(),
        }
    } else {
        S2kParams::MalleableCfb {
            sym_alg,
            s2k,
            iv: iv.into(),
        }
    };
    let public = key.primary_key.public_key().clone();
    key.primary_key = SecretKey::new(
        public,
        SecretParams::Encrypted(EncryptedSecretParams::new(data.into(), params)),
    )
    .unwrap();
}

#[test]
fn key_protection_in_older_forms_opens() {
    for legacy in [false, true] {
        let mut key = unprotected_key(KeyType::ECDH(ECCCurve::Curve25519Legacy), false);
        protect_primary_old_style(&mut key, legacy);
        let armored = armor(&key);
        keys::import_secret_key(armored.as_bytes(), PASS).unwrap();
        assert_eq!(
            keys::import_secret_key(armored.as_bytes(), "wrong")
                .unwrap_err()
                .kind(),
            "wrong-passphrase",
            "legacy={legacy}"
        );
        let moved = keys::reprotect_key(armored.as_bytes(), PASS, "phone").unwrap();
        keys::import_secret_key(moved.secret_key.as_bytes(), "phone").unwrap();
    }
}

#[test]
fn a_signing_subkey_without_its_back_signature_is_refused() {
    let mut key = unprotected_key(KeyType::Ed25519Legacy, true);
    set_secret(&key).unwrap();

    let mut flags = KeyFlags::default();
    flags.set_sign(true);
    let binding = key.secret_subkeys[0]
        .key
        .sign(
            &mut rand::rng(),
            &key.primary_key,
            key.primary_key.public_key(),
            &Password::empty(),
            flags,
            None,
        )
        .unwrap();
    key.secret_subkeys[0].signatures = vec![binding];
    assert_eq!(set_secret(&key).unwrap_err().kind(), "pgp");
}

#[test]
fn a_key_without_any_self_signature_is_refused() {
    let mut key = unprotected_key(KeyType::ECDH(ECCCurve::Curve25519Legacy), false);
    key.details = SignedKeyDetails::new(Vec::new(), Vec::new(), Vec::new(), Vec::new());
    assert_eq!(set_secret(&key).unwrap_err().kind(), "pgp");
}

/// One RSA key without subkeys; generating one per case would be slow.
fn rsa_primary() -> &'static SignedSecretKey {
    static KEY: OnceLock<SignedSecretKey> = OnceLock::new();
    KEY.get_or_init(|| {
        SecretKeyParamsBuilder::default()
            .key_type(KeyType::Rsa(2048))
            .can_certify(true)
            .can_sign(true)
            .primary_user_id("R <r@zarkey.test>".to_owned())
            .build()
            .unwrap()
            .generate(&mut rand::rng())
            .unwrap()
    })
}

/// The public key of `rsa_primary`, its user id signed again with these key flags, or with no
/// key flags at all.
fn rsa_public(flags: Option<KeyFlags>) -> Vec<u8> {
    rsa_certified(flags).to_bytes().unwrap()
}

fn rsa_certified(flags: Option<KeyFlags>) -> SignedPublicKey {
    let mut key = rsa_primary().clone();
    let primary = &key.primary_key;
    let mut config = SignatureConfig::v4(
        SignatureType::CertPositive,
        primary.algorithm(),
        HashAlgorithm::Sha256,
    );
    let mut subpackets = vec![
        SubpacketData::SignatureCreationTime(Timestamp::now()),
        SubpacketData::IssuerFingerprint(primary.fingerprint()),
    ];
    subpackets.extend(flags.map(SubpacketData::KeyFlags));
    config.hashed_subpackets = subpackets
        .into_iter()
        .map(|data| Subpacket::regular(data).unwrap())
        .collect();
    let user = &mut key.details.users[0];
    let signature = config
        .sign_certification(
            primary,
            primary.public_key(),
            &Password::empty(),
            Tag::UserId,
            &user.id,
        )
        .unwrap();
    user.signatures = vec![signature];
    key.to_public_key()
}

/// A direct key signature by `signer` over the public key of `rsa_primary`.
fn direct_signature(signer: &SecretKey, flags: KeyFlags, created: u32) -> Signature {
    let mut config = SignatureConfig::v4(
        SignatureType::Key,
        signer.algorithm(),
        HashAlgorithm::Sha256,
    );
    config.hashed_subpackets = [
        SubpacketData::SignatureCreationTime(Timestamp::from_secs(created)),
        SubpacketData::IssuerFingerprint(signer.fingerprint()),
        SubpacketData::KeyFlags(flags),
    ]
    .into_iter()
    .map(|data| Subpacket::regular(data).unwrap())
    .collect();
    config
        .sign_key(
            signer,
            &Password::empty(),
            rsa_primary().primary_key.public_key(),
        )
        .unwrap()
}

/// `rsa_certified` with these direct key signatures.
fn rsa_with_direct(flags: Option<KeyFlags>, direct: Vec<Signature>) -> SignedPublicKey {
    let mut key = rsa_certified(flags);
    key.details.direct_signatures = direct;
    key
}

fn trimmed_copy(key: &SignedPublicKey) -> String {
    let armored = key.to_armored_string(ArmorOptions::default()).unwrap();
    keys::minimal_public_key_armored(&armored).unwrap()
}

fn direct_signature_count(public: &[u8]) -> usize {
    let mut ring = Keyring::new();
    ring.add_public_keys(public).unwrap();
    ring.public_keys()[0].details.direct_signatures.len()
}

fn certify_and_sign() -> KeyFlags {
    let mut flags = KeyFlags::default();
    flags.set_certify(true);
    flags.set_sign(true);
    flags
}

fn encrypt_to(public: &[u8]) -> zarkey_core::Result<Vec<u8>> {
    let mut ring = Keyring::new();
    ring.add_public_keys(public)?;
    crypto::encrypt(b"entry", &[&ring.public_keys()[0]])
}

fn assert_opens_with_rsa_primary(message: &[u8]) {
    let secret = rsa_primary();
    let plain = crypto::decrypt(message, secret, "").unwrap();
    assert_eq!(&**plain, b"entry");
}

#[test]
fn an_rsa_primary_not_meant_for_encryption_is_not_encrypted_to() {
    let err = encrypt_to(&rsa_public(Some(certify_and_sign()))).unwrap_err();
    assert_eq!(err.kind(), "no-encryption-key");
}

#[test]
fn an_rsa_primary_meant_for_encryption_still_works() {
    assert_opens_with_rsa_primary(&encrypt_to(&rsa_public(Some(allows_encryption()))).unwrap());
}

#[test]
fn an_rsa_primary_without_key_flags_still_works() {
    assert_opens_with_rsa_primary(&encrypt_to(&rsa_public(None)).unwrap());
}

#[test]
fn an_unreadable_encryption_subkey_does_not_fall_back_to_a_signing_primary() {
    let mut public = rsa_public(Some(certify_and_sign()));
    // A public subkey packet of version 5, which the library skips.
    public.extend_from_slice(&[0xCE, 12, 5, 0, 0, 0, 1, 22, 0, 0, 0, 0, 0, 0]);
    let err = encrypt_to(&public).unwrap_err();
    assert_eq!(err.kind(), "no-encryption-key");
}

const OLDER: u32 = 1_600_000_000;
const NEWER: u32 = 1_700_000_000;

fn allows_encryption() -> KeyFlags {
    let mut flags = certify_and_sign();
    flags.set_encrypt_storage(true);
    flags
}

#[test]
fn a_trimmed_copy_keeps_the_flags_of_a_direct_signature() {
    let signer = &rsa_primary().primary_key;
    let direct = direct_signature(signer, certify_and_sign(), OLDER);
    let key = rsa_with_direct(None, vec![direct]);

    let full = encrypt_to(&key.to_bytes().unwrap()).unwrap_err();
    assert_eq!(full.kind(), "no-encryption-key");
    let trimmed = encrypt_to(trimmed_copy(&key).as_bytes()).unwrap_err();
    assert_eq!(trimmed.kind(), "no-encryption-key");
}

#[test]
fn a_trimmed_copy_keeps_only_the_newest_direct_signature() {
    let signer = &rsa_primary().primary_key;
    let newer = direct_signature(signer, certify_and_sign(), NEWER);
    let older = direct_signature(signer, allows_encryption(), OLDER);
    let trimmed = trimmed_copy(&rsa_with_direct(None, vec![newer, older]));

    assert_eq!(direct_signature_count(trimmed.as_bytes()), 1);
    let err = encrypt_to(trimmed.as_bytes()).unwrap_err();
    assert_eq!(err.kind(), "no-encryption-key");
}

#[test]
fn a_trimmed_copy_with_a_direct_signature_allowing_encryption_still_works() {
    let signer = &rsa_primary().primary_key;
    let direct = direct_signature(signer, allows_encryption(), OLDER);
    let key = rsa_with_direct(Some(certify_and_sign()), vec![direct]);
    let trimmed = trimmed_copy(&key);

    assert_eq!(direct_signature_count(trimmed.as_bytes()), 1);
    assert_opens_with_rsa_primary(&encrypt_to(trimmed.as_bytes()).unwrap());
}

#[test]
fn a_trimmed_copy_drops_a_direct_signature_of_another_key() {
    let other = unprotected_key(KeyType::ECDH(ECCCurve::Curve25519Legacy), false);
    let foreign = direct_signature(&other.primary_key, certify_and_sign(), OLDER);
    let trimmed = trimmed_copy(&rsa_with_direct(None, vec![foreign]));

    assert_eq!(direct_signature_count(trimmed.as_bytes()), 0);
    assert_opens_with_rsa_primary(&encrypt_to(trimmed.as_bytes()).unwrap());
}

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
fn brainpool_keys_from_gpg_read_and_write() {
    for curve in ["brainpoolP256r1", "brainpoolP384r1"] {
        let home = tempfile::tempdir().expect("gnupg home");
        let h = home.path();
        std::fs::set_permissions(h, std::os::unix::fs::PermissionsExt::from_mode(0o700))
            .expect("chmod");
        gpg(
            h,
            &[
                "--quick-generate-key",
                "B <b@zarkey.test>",
                curve,
                "cert,sign",
                "never",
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
        gpg(h, &["--quick-add-key", fpr, curve, "encr", "never"], b"");

        let mut ring = Keyring::new();
        ring.set_secret_key(&gpg(h, &["--export-secret-keys", fpr], b""))
            .expect(curve);
        let theirs = gpg(
            h,
            &["--trust-model", "always", "--encrypt", "--recipient", fpr],
            b"from gpg",
        );
        let secret = ring.secret_key().expect("secret");
        assert_eq!(
            &**crypto::decrypt(&theirs, secret, PASS).expect(curve),
            b"from gpg"
        );
        let ours = crypto::encrypt(b"from us", &[&ring.public_keys()[0]]).expect(curve);
        assert_eq!(gpg(h, &["--decrypt"], &ours), b"from us");

        let _ = Command::new("gpgconf")
            .env("GNUPGHOME", h)
            .args(["--kill", "gpg-agent"])
            .output();
    }
}
