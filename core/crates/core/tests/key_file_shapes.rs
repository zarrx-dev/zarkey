//! Key files in the shapes real backups come in: wrapped (password-encrypted), with public
//! blocks, several keys, CRLF, extra armor headers, binary and leading text.

use pgp::{
    composed::{
        ArmorOptions, Deserializable, KeyType, MessageBuilder, SecretKeyParamsBuilder,
        SignedPublicKey, SignedSecretKey,
    },
    crypto::sym::SymmetricKeyAlgorithm,
    ser::Serialize,
    types::{Password, StringToKey},
};
use zarkey_core::keys::{self, GeneratedKey, KeyFileKind};

const CODE: &str = "1234-5678-9012-3456-7890-1234-5678-9012-3456";

fn wrap(plain: &[u8], code: &str, armored: bool) -> Vec<u8> {
    let mut builder = MessageBuilder::from_bytes("", plain.to_vec())
        .seipd_v1(rand::thread_rng(), SymmetricKeyAlgorithm::AES256);
    builder
        .encrypt_with_password(
            StringToKey::new_default(rand::thread_rng()),
            &Password::from(code),
        )
        .unwrap();
    if armored {
        builder
            .to_armored_string(rand::thread_rng(), ArmorOptions::default())
            .unwrap()
            .into_bytes()
    } else {
        builder.to_vec(rand::thread_rng()).unwrap()
    }
}

fn crlf(s: &str) -> String {
    s.replace("\r\n", "\n").replace('\n', "\r\n")
}

fn with_comment(armored: &str) -> String {
    let (first, rest) = armored.split_once('\n').unwrap();
    format!("{first}\nVersion: OpenKeychain v5.9\nComment: https://www.openkeychain.org\n{rest}")
}

fn is_secret(kind: &KeyFileKind, fingerprint: &str) -> bool {
    matches!(kind, KeyFileKind::SecretKey { fingerprint: f, .. } if f == fingerprint)
}

fn backup_inner(key: &GeneratedKey) -> String {
    let public = with_comment(&key.public_key);
    let secret = with_comment(&key.secret_key);
    crlf(&format!("{public}\n{secret}\n"))
}

#[test]
fn backup_with_public_and_private_blocks_imports() {
    let key = keys::generate_key("Own <own@zarkey.test>", "inner-pw").unwrap();
    let inner = backup_inner(&key);

    for armored in [true, false] {
        let mut file = wrap(inner.as_bytes(), CODE, armored);
        if armored {
            let text = String::from_utf8(file).unwrap();
            let (first, rest) = text.split_once('\n').unwrap();
            file = format!("{first}\nPassphrase-Format: numeric9x4\nPassphrase-Begin: 12\n{rest}")
                .into_bytes();
        }
        assert_eq!(keys::inspect_key_file(&file).unwrap(), KeyFileKind::Wrapped);
        let plain = keys::unwrap_key_file(&file, CODE).unwrap();
        let kind = keys::inspect_key_file(&plain).unwrap();
        assert!(is_secret(&kind, &key.fingerprint), "{kind:?}");
        let imported = keys::import_secret_key(&plain, "inner-pw").unwrap();
        assert_eq!(imported.fingerprint, key.fingerprint);
        assert_eq!(
            keys::import_secret_key(&plain, "nope").unwrap_err().kind(),
            "wrong-passphrase"
        );
    }
}

#[test]
fn private_block_first_then_public_and_lf() {
    let key = keys::generate_key("Own <own@zarkey.test>", "pw").unwrap();
    let inner = format!("{}\n\n{}", *key.secret_key, key.public_key);
    let kind = keys::inspect_key_file(inner.as_bytes()).unwrap();
    assert!(is_secret(&kind, &key.fingerprint));
}

#[test]
fn leading_text_is_ignored() {
    let key = keys::generate_key("Own <own@zarkey.test>", "pw").unwrap();
    let inner = format!(
        "Backup made today\r\nkeep it safe\r\n\r\n{}",
        backup_inner(&key)
    );
    let kind = keys::inspect_key_file(inner.as_bytes()).unwrap();
    assert!(is_secret(&kind, &key.fingerprint));
    assert!(keys::import_secret_key(inner.as_bytes(), "pw").is_ok());
}

fn bare_key() -> SignedSecretKey {
    let params = SecretKeyParamsBuilder::default()
        .key_type(KeyType::Ed25519Legacy)
        .can_certify(true)
        .can_sign(true)
        .primary_user_id("Bare <bare@zarkey.test>".to_owned())
        .build()
        .unwrap();
    params.generate(rand::rngs::OsRng).unwrap()
}

#[test]
fn several_secret_keys_prefer_one_that_can_decrypt() {
    let bare = bare_key();
    let bare_fpr = {
        use pgp::types::KeyDetails;
        bare.primary_key
            .fingerprint()
            .as_bytes()
            .iter()
            .map(|b| format!("{b:02X}"))
            .collect::<String>()
    };
    let full = keys::generate_key("Full <full@zarkey.test>", "pw").unwrap();
    let bare_armor = bare.to_armored_string(ArmorOptions::default()).unwrap();

    let inner = crlf(&format!(
        "{bare_armor}\n{}\n",
        with_comment(&full.secret_key)
    ));
    let kind = keys::inspect_key_file(inner.as_bytes()).unwrap();
    assert!(is_secret(&kind, &full.fingerprint), "{kind:?}");
    assert_eq!(
        keys::import_secret_key(inner.as_bytes(), "pw")
            .unwrap()
            .fingerprint,
        full.fingerprint
    );

    // Two keys that can both decrypt: the first wins.
    let second = keys::generate_key("Second <second@zarkey.test>", "pw").unwrap();
    let inner = format!("{}\n{}", *second.secret_key, *full.secret_key);
    let kind = keys::inspect_key_file(inner.as_bytes()).unwrap();
    assert!(is_secret(&kind, &second.fingerprint));

    // Only a key without an encryption subkey: still taken.
    let inner = bare_armor.clone();
    let kind = keys::inspect_key_file(inner.as_bytes()).unwrap();
    assert!(is_secret(&kind, &bare_fpr), "{kind:?}");
}

#[test]
fn a_broken_block_does_not_hide_a_good_one() {
    let key = keys::generate_key("Own <own@zarkey.test>", "pw").unwrap();
    let broken = "-----BEGIN PGP PRIVATE KEY BLOCK-----\n\nAAAAAAAA\n=AAAA\n-----END PGP PRIVATE KEY BLOCK-----\n";
    let inner = format!("{broken}\n{}", *key.secret_key);
    let kind = keys::inspect_key_file(inner.as_bytes()).unwrap();
    assert!(is_secret(&kind, &key.fingerprint), "{kind:?}");
}

#[test]
fn binary_public_then_secret() {
    let key = keys::generate_key("Own <own@zarkey.test>", "pw").unwrap();
    let public = SignedPublicKey::from_armor_single(key.public_key.as_bytes())
        .unwrap()
        .0;
    let secret = SignedSecretKey::from_armor_single(key.secret_key.as_bytes())
        .unwrap()
        .0;
    let mut data = public.to_bytes().unwrap();
    data.extend(secret.to_bytes().unwrap());
    let kind = keys::inspect_key_file(&data).unwrap();
    assert!(is_secret(&kind, &key.fingerprint), "{kind:?}");

    let wrapped = wrap(&data, CODE, false);
    let plain = keys::unwrap_key_file(&wrapped, CODE).unwrap();
    assert!(is_secret(
        &keys::inspect_key_file(&plain).unwrap(),
        &key.fingerprint
    ));
    assert!(keys::import_secret_key(&plain, "pw").is_ok());

    // Public key last and a second secret key behind it.
    let other = keys::generate_key("Other <other@zarkey.test>", "pw").unwrap();
    let mut data = secret.to_bytes().unwrap();
    data.extend(public.to_bytes().unwrap());
    data.extend(
        SignedSecretKey::from_armor_single(other.secret_key.as_bytes())
            .unwrap()
            .0
            .to_bytes()
            .unwrap(),
    );
    let kind = keys::inspect_key_file(&data).unwrap();
    assert!(is_secret(&kind, &key.fingerprint), "{kind:?}");
}

#[test]
fn backup_code_has_the_numeric9x4_form() {
    let mut seen = std::collections::HashSet::new();
    for _ in 0..50 {
        let code = keys::generate_backup_code();
        let groups: Vec<&str> = code.split('-').collect();
        assert_eq!(groups.len(), 9, "{}", code.len());
        assert!(
            groups
                .iter()
                .all(|g| g.len() == 4 && g.bytes().all(|b| b.is_ascii_digit()))
        );
        assert!(code.starts_with("77"));
        seen.insert(code.to_string());
    }
    assert_eq!(seen.len(), 50);
}

#[test]
fn wrapped_key_file_round_trips() {
    let key = keys::generate_key("Own <own@zarkey.test>", "inner-pw").unwrap();
    let code = keys::generate_backup_code();
    let wrapped = keys::wrap_key_file(&key.secret_key, &code).unwrap();

    let mut head: Vec<&str> = wrapped.lines().take(3).collect();
    assert_eq!(head.remove(0), "-----BEGIN PGP MESSAGE-----");
    head.sort_unstable();
    assert_eq!(
        head,
        ["Passphrase-Begin: 77", "Passphrase-Format: numeric9x4"]
    );

    assert_eq!(
        keys::inspect_key_file(wrapped.as_bytes()).unwrap(),
        KeyFileKind::Wrapped
    );
    let plain = keys::unwrap_key_file(wrapped.as_bytes(), &code).unwrap();
    assert_eq!(plain, key.secret_key.as_bytes());
    let imported = keys::import_secret_key(&plain, "inner-pw").unwrap();
    assert_eq!(imported.fingerprint, key.fingerprint);

    let other = keys::generate_backup_code();
    assert_eq!(
        keys::unwrap_key_file(wrapped.as_bytes(), &other)
            .unwrap_err()
            .kind(),
        "wrong-passphrase"
    );
    assert_eq!(
        keys::wrap_key_file("not a key", &code).unwrap_err().kind(),
        "invalid-input"
    );
}

/// Only runs when `gpg` is installed. Uses a throwaway GNUPGHOME inside the repo scratchpad.
#[test]
fn gpg_opens_the_wrapped_key_file() {
    use std::{fs, process::Command};

    if Command::new("gpg").arg("--version").output().is_err() {
        eprintln!("gpg not installed, skipping");
        return;
    }
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../scratchpad")
        .join(format!("gpg-wrap-test-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let home = dir.join("home");
    fs::create_dir_all(&home).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&home, fs::Permissions::from_mode(0o700)).unwrap();
    }

    let key = keys::generate_key("Own <own@zarkey.test>", "inner-pw").unwrap();
    let code = keys::generate_backup_code();
    let wrapped = keys::wrap_key_file(&key.secret_key, &code).unwrap();
    let file = dir.join("key.sec.pgp");
    fs::write(&file, &wrapped).unwrap();

    let out = Command::new("gpg")
        .env("GNUPGHOME", &home)
        .args(["--batch", "--pinentry-mode", "loopback", "--passphrase"])
        .arg(&*code)
        .arg("--decrypt")
        .arg(&file)
        .output()
        .unwrap();
    let _ = fs::remove_dir_all(&dir);
    assert!(
        out.status.success(),
        "gpg failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(out.stdout, key.secret_key.as_bytes());
}

#[test]
fn public_only_and_garbage_are_not_keys() {
    let key = keys::generate_key("Own <own@zarkey.test>", "pw").unwrap();
    for data in [
        key.public_key.clone().into_bytes(),
        crlf(&with_comment(&key.public_key)).into_bytes(),
        SignedPublicKey::from_armor_single(key.public_key.as_bytes())
            .unwrap()
            .0
            .to_bytes()
            .unwrap(),
        b"just text".to_vec(),
        b"-----BEGIN PGP PRIVATE KEY BLOCK-----\nnot a key".to_vec(),
        vec![0, 1, 2, 3, 200, 201, 255, 7],
        Vec::new(),
    ] {
        assert_eq!(keys::inspect_key_file(&data).unwrap(), KeyFileKind::NotAKey);
    }
}
