//! Creating and importing the user's own OpenPGP key.

use pgp::{
    composed::{
        ArmorOptions, DecryptionOptions, EncryptionCaps, Esk, KeyType, Message, MessageBuilder,
        SecretKeyParamsBuilder, SignedKeyDetails, SignedPublicKey, SignedPublicSubKey,
        SignedSecretKey, SubkeyParamsBuilder, TheRing,
    },
    crypto::{ecc_curve::ECCCurve, hash::HashAlgorithm, sym::SymmetricKeyAlgorithm},
    packet::SignatureType,
    types::{
        CompressionAlgorithm, KeyDetails, Password, S2kParams, SecretParams, SignedUser,
        StringToKey, Tag, Timestamp,
    },
};
use rand::{rand_core::UnwrapErr, rngs::SysRng};
use zeroize::Zeroizing;

use crate::{
    crypto::{
        fingerprint_hex, has_encryption_subkey, newest_direct_signature, parse_keys,
        parse_message_opt, parse_secret_keys, read_secret_key,
    },
    error::{Error, Result},
};

/// A freshly generated key. The secret part is protected by the passphrase given at creation.
#[derive(Debug)]
pub struct GeneratedKey {
    pub public_key: String,
    pub secret_key: Zeroizing<String>,
    /// Upper-case hex, 40 characters.
    pub fingerprint: String,
}

/// A secret key accepted by `import_secret_key`.
#[derive(Debug)]
pub struct ImportedKey {
    pub public_key: String,
    /// The key re-armored, still protected by its original passphrase.
    pub secret_key: Zeroizing<String>,
    pub fingerprint: String,
    pub user_ids: Vec<String>,
}

fn armor_error(e: pgp::errors::Error) -> Error {
    Error::Pgp(e)
}

pub(crate) fn armor_public(key: &SignedPublicKey) -> Result<String> {
    key.to_armored_string(ArmorOptions::default())
        .map_err(armor_error)
}

fn armor_secret(key: &SignedSecretKey) -> Result<Zeroizing<String>> {
    key.to_armored_string(ArmorOptions::default())
        .map(Zeroizing::new)
        .map_err(armor_error)
}

fn build_error(e: impl std::fmt::Display) -> Error {
    Error::InvalidInput(format!("key parameters: {e}"))
}

/// Generate an OpenPGP v4 key: an Ed25519 primary key (certify and sign) with a Curve25519
/// ECDH encryption subkey. Both secret keys are protected by `passphrase`.
pub fn generate_key(user_id: &str, passphrase: &str) -> Result<GeneratedKey> {
    if user_id.trim().is_empty() {
        return Err(Error::InvalidInput("user id is empty".to_owned()));
    }
    if passphrase.is_empty() {
        return Err(Error::InvalidInput("passphrase is empty".to_owned()));
    }
    generate_key_with(user_id, Some(passphrase))
}

fn generate_key_with(user_id: &str, passphrase: Option<&str>) -> Result<GeneratedKey> {
    let passphrase = passphrase.map(str::to_owned);
    let subkey = SubkeyParamsBuilder::default()
        .key_type(KeyType::ECDH(ECCCurve::Curve25519Legacy))
        .can_encrypt(EncryptionCaps::All)
        .passphrase(passphrase.clone())
        .build()
        .map_err(build_error)?;

    let params = SecretKeyParamsBuilder::default()
        .key_type(KeyType::Ed25519Legacy)
        .can_certify(true)
        .can_sign(true)
        .primary_user_id(user_id.trim().to_owned())
        .passphrase(passphrase)
        .preferred_symmetric_algorithms(
            [
                SymmetricKeyAlgorithm::AES256,
                SymmetricKeyAlgorithm::AES192,
                SymmetricKeyAlgorithm::AES128,
            ]
            .into_iter()
            .collect(),
        )
        .preferred_hash_algorithms(
            [HashAlgorithm::Sha512, HashAlgorithm::Sha256]
                .into_iter()
                .collect(),
        )
        .preferred_compression_algorithms(
            [CompressionAlgorithm::Uncompressed].into_iter().collect(),
        )
        .subkeys(vec![subkey])
        .build()
        .map_err(build_error)?;

    let secret = params.generate(&mut UnwrapErr(SysRng))?;
    secret.verify_bindings()?;
    let public = secret.to_public_key();
    Ok(GeneratedKey {
        public_key: armor_public(&public)?,
        secret_key: armor_secret(&secret)?,
        fingerprint: fingerprint_hex(&secret.primary_key),
    })
}

/// Why a part of a key did not open.
#[derive(Debug, Clone)]
enum Fail {
    /// A genuine decryption or checksum failure of the protected material.
    Wrong,
    /// A protection this build cannot do; the text names it.
    Unsupported(String),
}

impl Fail {
    fn into_error(self) -> Error {
        match self {
            Fail::Wrong => Error::WrongPassphrase,
            Fail::Unsupported(what) => Error::UnsupportedKeyProtection(what),
        }
    }
}

/// How one secret part (the primary key or a subkey) stands for a passphrase.
#[derive(Debug, Clone)]
enum Part {
    /// A GnuPG stub: gnu-dummy (the secret part is not in this file) or gnu-divert-to-card.
    /// There is nothing to unlock and nothing to protect.
    Stub,
    /// Opens: it has no protection, or the passphrase unlocked it. `locked` is true in the
    /// second case.
    Open {
        locked: bool,
    },
    Closed(Fail),
}

/// GnuPG's S2K type 101 ("GNU" extensions): mode 1001 (gnu-dummy) and 1002 (divert to card).
/// These parts carry no secret material.
fn is_stub(params: &SecretParams) -> bool {
    match params {
        SecretParams::Encrypted(enc) => match enc.string_to_key_params() {
            S2kParams::Cfb { s2k, .. } | S2kParams::MalleableCfb { s2k, .. } => {
                matches!(s2k, StringToKey::Private { typ: 101, .. })
            }
            _ => false,
        },
        SecretParams::Plain(_) => false,
    }
}

/// Whether a part holds secret material locked by a passphrase.
fn is_locked(params: &SecretParams) -> bool {
    params.is_encrypted() && !is_stub(params)
}

fn s2k_name(s2k: &StringToKey) -> String {
    match s2k {
        StringToKey::Argon2 { .. } => "Argon2 key derivation with CFB".to_owned(),
        other => format!("S2K type {}", other.id()),
    }
}

fn cipher_problem(alg: SymmetricKeyAlgorithm) -> Option<String> {
    matches!(
        alg,
        SymmetricKeyAlgorithm::Plaintext
            | SymmetricKeyAlgorithm::Private10
            | SymmetricKeyAlgorithm::Other(_)
    )
    .then(|| format!("cipher {alg:?}"))
}

fn hash_problem(s2k: &StringToKey) -> Option<String> {
    match s2k {
        StringToKey::Simple { hash_alg }
        | StringToKey::Salted { hash_alg, .. }
        | StringToKey::IteratedAndSalted { hash_alg, .. }
            if hash_alg.digest_size().is_none() =>
        {
            Some(format!("hash {hash_alg:?}"))
        }
        _ => None,
    }
}

/// What in the protection of a locked part this build cannot do, if anything.
fn unsupported_protection(params: &S2kParams) -> Option<String> {
    match params {
        S2kParams::Unprotected => None,
        S2kParams::LegacyCfb { sym_alg, .. } => cipher_problem(*sym_alg),
        S2kParams::Aead {
            sym_alg,
            aead_mode,
            s2k,
            ..
        } => cipher_problem(*sym_alg)
            .or_else(|| {
                aead_mode
                    .tag_size()
                    .is_none()
                    .then(|| format!("AEAD mode {aead_mode:?}"))
            })
            .or_else(|| match s2k {
                StringToKey::Argon2 { .. } | StringToKey::IteratedAndSalted { .. } => {
                    hash_problem(s2k)
                }
                other => Some(s2k_name(other)),
            }),
        S2kParams::Cfb { sym_alg, s2k, .. } | S2kParams::MalleableCfb { sym_alg, s2k, .. } => {
            cipher_problem(*sym_alg).or_else(|| match s2k {
                StringToKey::Simple { .. }
                | StringToKey::Salted { .. }
                | StringToKey::IteratedAndSalted { .. } => hash_problem(s2k),
                other => Some(s2k_name(other)),
            })
        }
    }
}

/// Only an "unsupported" report from the crate is not a wrong passphrase.
fn classify(e: pgp::errors::Error) -> Fail {
    match e {
        pgp::errors::Error::Unsupported { message, .. }
        | pgp::errors::Error::Unimplemented { message, .. } => Fail::Unsupported(message),
        _ => Fail::Wrong,
    }
}

fn part_of(
    params: &SecretParams,
    unlock: impl FnOnce() -> pgp::errors::Result<pgp::errors::Result<()>>,
) -> Part {
    let SecretParams::Encrypted(enc) = params else {
        return Part::Open { locked: false };
    };
    if is_stub(params) {
        return Part::Stub;
    }
    if let Some(what) = unsupported_protection(enc.string_to_key_params()) {
        return Part::Closed(Fail::Unsupported(what));
    }
    match unlock() {
        Ok(Ok(())) => Part::Open { locked: true },
        Ok(Err(e)) | Err(e) => Part::Closed(classify(e)),
    }
}

/// How each part of a key stands for one passphrase.
struct Access {
    primary: Part,
    subs: Vec<Part>,
}

fn encryption_subkey_open(key: &SignedSecretKey, subs: &[Part]) -> bool {
    key.secret_subkeys.iter().zip(subs).any(|(sub, part)| {
        matches!(part, Part::Open { .. })
            && sub.key.algorithm().can_encrypt()
            && !sub
                .signatures
                .iter()
                .any(|g| g.typ() == Some(SignatureType::SubkeyRevocation))
    })
}

/// Try `passphrase` on every part of the key. The key is accepted when the passphrase opens the
/// primary key, or when the primary key is a stub and at least one encryption-capable subkey
/// opens. Stubs are skipped, unprotected parts are fine, and a subkey that does not open is
/// left out as long as the key is accepted.
///
/// Otherwise the error is `WrongPassphrase` for a genuine decryption failure, or
/// `UnsupportedKeyProtection` when a part uses a protection this build cannot do.
fn access(key: &SignedSecretKey, passphrase: &str) -> Result<Access> {
    let password = Password::from(passphrase);
    let primary = part_of(key.primary_key.secret_params(), || {
        key.primary_key.unlock(&password, |_, _| Ok(()))
    });
    let subs: Vec<Part> = key
        .secret_subkeys
        .iter()
        .map(|sub| {
            part_of(sub.key.secret_params(), || {
                sub.key.unlock(&password, |_, _| Ok(()))
            })
        })
        .collect();
    match &primary {
        Part::Open { .. } => {}
        Part::Closed(fail) => return Err(fail.clone().into_error()),
        Part::Stub => {
            if !encryption_subkey_open(key, &subs) {
                let fails = subs.iter().filter_map(|p| match p {
                    Part::Closed(f) => Some(f),
                    _ => None,
                });
                let mut error = None;
                for fail in fails {
                    match fail {
                        Fail::Unsupported(_) => return Err(fail.clone().into_error()),
                        Fail::Wrong => error = Some(Error::WrongPassphrase),
                    }
                }
                return Err(error.unwrap_or_else(|| {
                    Error::InvalidInput("the key holds no secret key material".to_owned())
                }));
            }
        }
    }
    Ok(Access { primary, subs })
}

/// Check that `passphrase` opens the key (see `access`).
pub fn check_passphrase(key: &SignedSecretKey, passphrase: &str) -> Result<()> {
    access(key, passphrase).map(|_| ())
}

/// The key in `keys` that `passphrase` opens, with how its parts stand. Several keys may open
/// (an unprotected one opens with any passphrase): the one with an encryption-capable subkey
/// wins, then the one the passphrase really unlocked, then the first. When none opens, an
/// unsupported protection is reported in preference to a wrong passphrase, because the typed
/// passphrase may well be right for that key.
fn choose_key(keys: Vec<SignedSecretKey>, passphrase: &str) -> Result<(SignedSecretKey, Access)> {
    let mut best: Option<(SignedSecretKey, Access)> = None;
    let mut error = Error::NoKeyData;
    let mut unsupported = false;
    let rank = |key: &SignedSecretKey, access: &Access| {
        let unlocked = matches!(access.primary, Part::Open { locked: true })
            || access
                .subs
                .iter()
                .any(|p| matches!(p, Part::Open { locked: true }));
        (has_encryption_subkey(key), unlocked)
    };
    for key in keys {
        match access(&key, passphrase) {
            Ok(acc) => {
                let better = match &best {
                    None => true,
                    Some((current, current_acc)) => rank(&key, &acc) > rank(current, current_acc),
                };
                if better {
                    best = Some((key, acc));
                }
            }
            Err(e) => {
                let is_unsupported = matches!(e, Error::UnsupportedKeyProtection(_));
                if !unsupported {
                    error = e;
                    unsupported = is_unsupported;
                }
            }
        }
    }
    best.ok_or(error)
}

/// Parse an armored (or binary) secret key file and check its passphrase. A file with several
/// keys gives the key that the passphrase opens.
///
/// A wrong passphrase gives `Error::WrongPassphrase` (kind `wrong-passphrase`); a protection
/// this build cannot do gives `Error::UnsupportedKeyProtection`.
pub fn import_secret_key(data: &[u8], passphrase: &str) -> Result<ImportedKey> {
    let (key, _) = choose_key(parse_secret_keys(data)?, passphrase)?;
    key.verify_bindings()?;
    Ok(ImportedKey {
        public_key: armor_public(&key.to_public_key())?,
        secret_key: armor_secret(&key)?,
        fingerprint: fingerprint_hex(&key.primary_key),
        user_ids: secret_key_user_ids(&key),
    })
}

/// The fingerprint (upper-case hex) and armored public key of a secret key, armored or
/// binary. No passphrase is needed.
pub fn public_key_of_secret(secret_key: &[u8]) -> Result<(String, String)> {
    let key = read_secret_key(secret_key)?;
    key.verify_bindings()?;
    Ok((
        fingerprint_hex(&key.primary_key),
        armor_public(&key.to_public_key())?,
    ))
}

/// What a key file holds, found without any password.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeyFileKind {
    /// A password-encrypted message (an OpenKeychain backup, or `gpg -c`). It needs a backup
    /// code; `unwrap_key_file` gives the inner file.
    Wrapped,
    /// A secret key. `protected` is true when the primary key or any secret subkey is
    /// locked by a passphrase.
    SecretKey {
        protected: bool,
        fingerprint: String,
        user_ids: Vec<String>,
    },
    /// Anything else: a public key only, or data that is not a key.
    NotAKey,
}

fn secret_key_protected(key: &SignedSecretKey) -> bool {
    is_locked(key.primary_key.secret_params())
        || key
            .secret_subkeys
            .iter()
            .any(|s| is_locked(s.key.secret_params()))
}

fn secret_key_user_ids(key: &SignedSecretKey) -> Vec<String> {
    key.details
        .users
        .iter()
        .map(|u| String::from_utf8_lossy(u.id.id()).into_owned())
        .collect()
}

/// Parse a password-encrypted message: `None` if the data is not a message that carries a
/// password-encrypted session key (SKESK).
fn parse_wrapped(data: &[u8]) -> Option<Message<'_>> {
    let message = parse_message_opt(data)?;
    match &message {
        Message::Encrypted { esk, .. }
            if esk
                .iter()
                .any(|e| matches!(e, Esk::SymKeyEncryptedSessionKey(_))) =>
        {
            Some(message)
        }
        _ => None,
    }
}

/// Look at a key file without any password. Garbage gives `NotAKey`, not an error.
pub fn inspect_key_file(data: &[u8]) -> Result<KeyFileKind> {
    if let Ok(key) = read_secret_key(data) {
        return Ok(KeyFileKind::SecretKey {
            protected: secret_key_protected(&key),
            fingerprint: fingerprint_hex(&key.primary_key),
            user_ids: secret_key_user_ids(&key),
        });
    }
    if parse_wrapped(data).is_some() {
        return Ok(KeyFileKind::Wrapped);
    }
    Ok(KeyFileKind::NotAKey)
}

/// The backup codes to try for what the user typed, in order: as typed, then without
/// whitespace and upper-cased, then (when the typed code has no dashes) in groups of 4
/// separated by dashes, the way OpenKeychain shows it.
fn backup_code_candidates(code: &str) -> Vec<Zeroizing<String>> {
    let mut out = vec![Zeroizing::new(code.to_owned())];
    let compact: Zeroizing<String> = Zeroizing::new(
        code.chars()
            .filter(|c| !c.is_whitespace())
            .flat_map(char::to_uppercase)
            .collect(),
    );
    if !out.contains(&compact) {
        out.push(compact.clone());
    }
    if !code.contains('-') {
        let chars: Vec<char> = compact.chars().collect();
        let dashed: Zeroizing<String> = Zeroizing::new(
            chars
                .chunks(4)
                .map(|c| c.iter().collect::<String>())
                .collect::<Vec<_>>()
                .join("-"),
        );
        if !out.contains(&dashed) {
            out.push(dashed);
        }
    }
    out
}

fn decrypt_wrapped(data: &[u8], code: &str) -> Result<Vec<u8>> {
    let message = parse_wrapped(data)
        .ok_or_else(|| Error::InvalidInput("not a password-encrypted file".to_owned()))?;
    let password = Password::from(code);
    let ring = TheRing {
        message_password: vec![&password],
        decrypt_options: DecryptionOptions::new().enable_gnupg_aead(),
        ..Default::default()
    };
    let wrong = |_| Error::WrongPassphrase;
    let (mut message, _) = message.decrypt_the_ring(ring, true).map_err(wrong)?;
    if message.is_compressed() {
        message = message.decompress().map_err(wrong)?;
    }
    message.as_data_vec().map_err(|_| Error::WrongPassphrase)
}

/// Decrypt a password-encrypted file (armored or binary) and return the inner file.
///
/// A wrong code gives `Error::WrongPassphrase`. See `backup_code_candidates` for the forms of
/// the code that are accepted.
pub fn unwrap_key_file(data: &[u8], backup_code: &str) -> Result<Vec<u8>> {
    let mut last = Error::WrongPassphrase;
    for candidate in backup_code_candidates(backup_code) {
        match decrypt_wrapped(data, &candidate) {
            Ok(plain) => return Ok(plain),
            Err(Error::WrongPassphrase) => {}
            Err(e) => last = e,
        }
    }
    Err(last)
}

/// Armor header that tells OpenKeychain how the backup code is written.
const BACKUP_FORMAT_HEADER: (&str, &str) = ("Passphrase-Format", "numeric9x4");
/// The first two digits of every code made by `generate_backup_code`, which OpenKeychain shows
/// as a hint when asking for the code.
const BACKUP_CODE_BEGIN: &str = "77";

/// A new backup code: 36 digits in nine groups of four joined by "-" (the numeric9x4 form of
/// OpenKeychain). It always starts with "77"; the other 34 digits are uniform from the
/// operating system's random source.
pub fn generate_backup_code() -> Zeroizing<String> {
    use rand::RngExt;

    let mut rng = UnwrapErr(SysRng);
    let mut digits = Zeroizing::new(String::from(BACKUP_CODE_BEGIN));
    while digits.len() < 36 {
        let d: u8 = rng.random_range(0..10);
        digits.push(char::from(b'0' + d));
    }
    let code = digits
        .as_bytes()
        .chunks(4)
        .map(|c| std::str::from_utf8(c).unwrap_or_default())
        .collect::<Vec<_>>()
        .join("-");
    Zeroizing::new(code)
}

/// Wrap an armored secret key (exactly as stored, still protected by its own passphrase) in a
/// password-encrypted OpenPGP message that OpenKeychain and GnuPG can open: one SKESK (iterated
/// and salted S2K, SHA-256, count 224) and one SEIPD v1 packet with AES-256, armored with the
/// headers `Passphrase-Format: numeric9x4` and `Passphrase-Begin: 77`.
///
/// `backup_code` is used as given, so pass it with the dashes of `generate_backup_code`: that
/// is the passphrase OpenKeychain asks for (it types the groups with dashes).
pub fn wrap_key_file(secret_key_armored: &str, backup_code: &str) -> Result<String> {
    if backup_code.is_empty() {
        return Err(Error::InvalidInput("backup code is empty".to_owned()));
    }
    if !matches!(
        inspect_key_file(secret_key_armored.as_bytes())?,
        KeyFileKind::SecretKey { .. }
    ) {
        return Err(Error::InvalidInput("not a secret key".to_owned()));
    }
    let mut builder = MessageBuilder::from_bytes("", secret_key_armored.as_bytes().to_vec())
        .seipd_v1(&mut UnwrapErr(SysRng), SymmetricKeyAlgorithm::AES256);
    builder.encrypt_with_password(
        StringToKey::new_iterated(&mut UnwrapErr(SysRng), HashAlgorithm::Sha256, 224),
        &Password::from(backup_code),
    )?;
    let mut headers = pgp::armor::Headers::new();
    headers.insert(
        BACKUP_FORMAT_HEADER.0.to_owned(),
        vec![BACKUP_FORMAT_HEADER.1.to_owned()],
    );
    headers.insert(
        "Passphrase-Begin".to_owned(),
        vec![BACKUP_CODE_BEGIN.to_owned()],
    );
    Ok(builder.to_armored_string(
        &mut UnwrapErr(SysRng),
        ArmorOptions {
            headers: Some(&headers),
            include_checksum: true,
        },
    )?)
}

/// Import a secret key that has no passphrase.
///
/// With `new_passphrase`, the key is returned protected by it (primary key and all subkeys).
/// With `None` it is returned as it is. A key that is protected already gives
/// `Error::KeyIsProtected`.
pub fn import_unprotected_key(data: &[u8], new_passphrase: Option<&str>) -> Result<ImportedKey> {
    let mut key = read_secret_key(data)?;
    key.verify_bindings()?;
    if secret_key_protected(&key) {
        return Err(Error::KeyIsProtected);
    }
    if let Some(passphrase) = new_passphrase {
        if passphrase.is_empty() {
            return Err(Error::InvalidInput("passphrase is empty".to_owned()));
        }
        let password = Password::from(passphrase);
        if !is_stub(key.primary_key.secret_params()) {
            key.primary_key
                .set_password(&mut UnwrapErr(SysRng), &password)?;
        }
        for sub in &mut key.secret_subkeys {
            if !is_stub(sub.key.secret_params()) {
                sub.key.set_password(&mut UnwrapErr(SysRng), &password)?;
            }
        }
        check_passphrase(&key, passphrase)?;
    }
    Ok(ImportedKey {
        public_key: armor_public(&key.to_public_key())?,
        secret_key: armor_secret(&key)?,
        fingerprint: fingerprint_hex(&key.primary_key),
        user_ids: secret_key_user_ids(&key),
    })
}

/// Protect a secret key with `new_passphrase` instead of `current_passphrase` (primary key and
/// all subkeys). A wrong current passphrase gives `Error::WrongPassphrase`. An unprotected key
/// is accepted too and ends up protected by the new passphrase. An empty new passphrase leaves
/// the key unprotected (for a phone whose own key has no passphrase).
pub fn reprotect_key(
    data: &[u8],
    current_passphrase: &str,
    new_passphrase: &str,
) -> Result<ImportedKey> {
    let (mut key, access) = choose_key(parse_secret_keys(data)?, current_passphrase)?;
    key.verify_bindings()?;
    let current = Password::from(current_passphrase);
    let new = Password::from(new_passphrase);
    // Only parts that opened are touched: stubs stay as they are, and a subkey that did not
    // open (the key was accepted without it) is left as it was.
    let opened = |part: &Part| matches!(part, Part::Open { .. });
    let wrap = |e| classify(e).into_error();
    if opened(&access.primary) {
        key.primary_key.remove_password(&current).map_err(wrap)?;
    }
    for (sub, part) in key.secret_subkeys.iter_mut().zip(&access.subs) {
        if opened(part) {
            sub.key.remove_password(&current).map_err(wrap)?;
        }
    }
    if !new_passphrase.is_empty() {
        if opened(&access.primary) {
            key.primary_key.set_password(&mut UnwrapErr(SysRng), &new)?;
        }
        for (sub, part) in key.secret_subkeys.iter_mut().zip(&access.subs) {
            if opened(part) {
                sub.key.set_password(&mut UnwrapErr(SysRng), &new)?;
            }
        }
        check_passphrase(&key, new_passphrase)?;
    }
    Ok(ImportedKey {
        public_key: armor_public(&key.to_public_key())?,
        secret_key: armor_secret(&key)?,
        fingerprint: fingerprint_hex(&key.primary_key),
        user_ids: secret_key_user_ids(&key),
    })
}

/// Parse the first key in armored or binary public key data. Returns its fingerprint
/// (upper-case hex) and the key as armored text.
pub fn normalize_public_key(data: &[u8]) -> Result<(String, String)> {
    let key = parse_keys::<SignedPublicKey>(data)?
        .into_iter()
        .next()
        .ok_or(Error::NoKeyData)?;
    key.verify_bindings()?;
    Ok((fingerprint_hex(&key), armor_public(&key)?))
}

/// The fingerprint (upper-case hex) of the first key in armored or binary public key data.
pub fn public_key_fingerprint(data: &[u8]) -> Result<String> {
    normalize_public_key(data).map(|(fingerprint, _)| fingerprint)
}

/// A copy of the first public key in the data holding only what another device needs to
/// encrypt to it and verify it: the primary key with its newest valid direct key signature,
/// one user id with its newest valid self-signature, and each valid, unexpired, unrevoked
/// encryption subkey with its newest binding. Third-party certifications, user attributes and
/// older signature copies are dropped. The fingerprint is unchanged.
pub fn minimal_public_key_armored(armored_public: &str) -> Result<String> {
    let key = parse_keys::<SignedPublicKey>(armored_public.as_bytes())?
        .into_iter()
        .next()
        .ok_or(Error::NoKeyData)?;
    // Not `verify_bindings` here: it rejects third-party certifications, which are dropped
    // below. What is kept is verified at the end.
    let now = Timestamp::now().as_secs();

    // Self-certifications only: third-party ones fail to verify against the primary key.
    let mut best_user: Option<(bool, u32, SignedUser)> = None;
    for user in &key.details.users {
        let newest = user
            .signatures
            .iter()
            .filter(|s| {
                matches!(
                    s.typ(),
                    Some(
                        SignatureType::CertGeneric
                            | SignatureType::CertPersona
                            | SignatureType::CertCasual
                            | SignatureType::CertPositive
                    )
                ) && s
                    .verify_certification(&key.primary_key, Tag::UserId, &user.id)
                    .is_ok()
            })
            .max_by_key(|s| s.created().map_or(0, |t| t.as_secs()));
        let Some(sig) = newest else { continue };
        let rank = (sig.is_primary(), sig.created().map_or(0, |t| t.as_secs()));
        if best_user.as_ref().is_none_or(|(p, c, _)| rank > (*p, *c)) {
            best_user = Some((
                rank.0,
                rank.1,
                SignedUser::new(user.id.clone(), vec![sig.clone()]),
            ));
        }
    }
    let (_, _, user) =
        best_user.ok_or_else(|| Error::InvalidInput("key has no valid user id".to_owned()))?;

    let mut subkeys = Vec::new();
    for sub in &key.public_subkeys {
        if !sub.key.algorithm().can_encrypt()
            || sub
                .signatures
                .iter()
                .any(|s| s.typ() == Some(SignatureType::SubkeyRevocation))
        {
            continue;
        }
        let newest = sub
            .signatures
            .iter()
            .filter(|s| {
                s.typ() == Some(SignatureType::SubkeyBinding)
                    && s.verify_subkey_binding(&key.primary_key, &sub.key).is_ok()
            })
            .max_by_key(|s| s.created().map_or(0, |t| t.as_secs()));
        let Some(sig) = newest else { continue };
        let flags = sig.key_flags();
        if !(flags.encrypt_comms() || flags.encrypt_storage()) {
            continue;
        }
        // No seconds means the subkey never expires.
        if let Some(secs) = sig.key_expiration_time().and_then(|life| life.as_secs())
            && sub.key.created_at().as_secs().saturating_add(secs) <= now
        {
            continue;
        }
        subkeys.push(SignedPublicSubKey::new(sub.key.clone(), vec![sig.clone()]));
    }

    let details = SignedKeyDetails::new(
        key.details.revocation_signatures.clone(),
        newest_direct_signature(&key).cloned().into_iter().collect(),
        vec![user],
        Vec::new(),
    );
    let trimmed = SignedPublicKey::new(key.primary_key.clone(), details, subkeys);
    trimmed.verify_bindings()?;
    armor_public(&trimmed)
}

/// The primary user ID of the first key in armored or binary public key data, if it has one.
pub fn public_key_user_id(data: &[u8]) -> Result<Option<String>> {
    let keys = parse_keys::<SignedPublicKey>(data)?;
    Ok(keys.first().and_then(crate::crypto::primary_user_id))
}

/// Whether a `.gpg-id` recipient line refers to the first key in armored or binary public
/// key data (see `crypto::key_matches_spec` for the accepted forms).
pub fn public_key_matches_recipient(data: &[u8], spec: &str) -> Result<bool> {
    let keys = parse_keys::<SignedPublicKey>(data)?;
    Ok(keys
        .iter()
        .any(|k| crate::crypto::key_matches_spec(k, spec)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::{self, Keyring};

    #[test]
    fn generated_key_round_trips() {
        let key = generate_key("Test <t@zarkey.test>", "pw-1").unwrap();
        assert_eq!(key.fingerprint.len(), 40);
        assert!(
            key.public_key
                .starts_with("-----BEGIN PGP PUBLIC KEY BLOCK")
        );
        assert!(
            key.secret_key
                .starts_with("-----BEGIN PGP PRIVATE KEY BLOCK")
        );
        assert_eq!(
            public_key_fingerprint(key.public_key.as_bytes()).unwrap(),
            key.fingerprint
        );

        let mut ring = Keyring::new();
        ring.set_secret_key(key.secret_key.as_bytes()).unwrap();
        let ct = crypto::encrypt(b"hello", &[&ring.public_keys()[0]]).unwrap();
        let secret = ring.secret_key().unwrap();
        assert_eq!(&**crypto::decrypt(&ct, secret, "pw-1").unwrap(), b"hello");
        assert!(crypto::decrypt(&ct, secret, "nope").is_err());
    }

    #[test]
    fn generation_rejects_empty_inputs() {
        assert_eq!(generate_key("", "pw").unwrap_err().kind(), "invalid-input");
        assert_eq!(generate_key("a", "").unwrap_err().kind(), "invalid-input");
    }

    #[test]
    fn import_checks_the_passphrase() {
        let key = generate_key("Imp <i@zarkey.test>", "right").unwrap();
        let ok = import_secret_key(key.secret_key.as_bytes(), "right").unwrap();
        assert_eq!(ok.fingerprint, key.fingerprint);
        assert_eq!(ok.user_ids, ["Imp <i@zarkey.test>"]);
        let err = import_secret_key(key.secret_key.as_bytes(), "wrong").unwrap_err();
        assert_eq!(err.kind(), "wrong-passphrase");
        let err = import_secret_key(b"not a key", "right").unwrap_err();
        assert_ne!(err.kind(), "wrong-passphrase");
    }

    #[test]
    fn import_accepts_a_binary_key_file() {
        use pgp::{composed::Deserializable, ser::Serialize};

        let key = generate_key("Bin <b@zarkey.test>", "right").unwrap();
        let (signed, _) = SignedSecretKey::from_armor_single(key.secret_key.as_bytes()).unwrap();
        let binary = signed.to_bytes().unwrap();
        assert!(!binary.starts_with(b"-----"));

        let ok = import_secret_key(&binary, "right").unwrap();
        assert_eq!(ok.fingerprint, key.fingerprint);
        assert_eq!(ok.user_ids, ["Bin <b@zarkey.test>"]);
        let err = import_secret_key(&binary, "wrong").unwrap_err();
        assert_eq!(err.kind(), "wrong-passphrase");
    }

    fn unprotected_key(user_id: &str) -> GeneratedKey {
        generate_key_with(user_id, None).unwrap()
    }

    fn to_binary(armored: &str) -> Vec<u8> {
        use pgp::{composed::Deserializable, ser::Serialize};
        SignedSecretKey::from_armor_single(armored.as_bytes())
            .unwrap()
            .0
            .to_bytes()
            .unwrap()
    }

    /// Wrap `plain` with a password the way `gpg -c` does: SKESK followed by SEIPD (v1).
    fn wrap(plain: &[u8], code: &str, armored: bool) -> Vec<u8> {
        use pgp::{composed::MessageBuilder, types::StringToKey};
        let mut builder = MessageBuilder::from_bytes("", plain.to_vec())
            .seipd_v1(&mut rand::rng(), SymmetricKeyAlgorithm::AES256);
        builder
            .encrypt_with_password(
                StringToKey::new_default(&mut rand::rng()),
                &Password::from(code),
            )
            .unwrap();
        if armored {
            builder
                .to_armored_string(&mut rand::rng(), ArmorOptions::default())
                .unwrap()
                .into_bytes()
        } else {
            builder.to_vec(&mut rand::rng()).unwrap()
        }
    }

    #[test]
    fn inspect_tells_the_kinds_apart() {
        let protected = generate_key("P <p@zarkey.test>", "pw").unwrap();
        let open = unprotected_key("O <o@zarkey.test>");

        let kind = inspect_key_file(protected.secret_key.as_bytes()).unwrap();
        assert_eq!(
            kind,
            KeyFileKind::SecretKey {
                protected: true,
                fingerprint: protected.fingerprint.clone(),
                user_ids: vec!["P <p@zarkey.test>".to_owned()],
            }
        );
        let binary = to_binary(&protected.secret_key);
        assert_eq!(inspect_key_file(&binary).unwrap(), kind);
        let mut spaced = b"\n  \r\n".to_vec();
        spaced.extend_from_slice(protected.secret_key.as_bytes());
        assert_eq!(inspect_key_file(&spaced).unwrap(), kind);

        assert_eq!(
            inspect_key_file(open.secret_key.as_bytes()).unwrap(),
            KeyFileKind::SecretKey {
                protected: false,
                fingerprint: open.fingerprint.clone(),
                user_ids: vec!["O <o@zarkey.test>".to_owned()],
            }
        );

        for armored in [true, false] {
            let wrapped = wrap(protected.secret_key.as_bytes(), "code", armored);
            assert_eq!(inspect_key_file(&wrapped).unwrap(), KeyFileKind::Wrapped);
        }

        assert_eq!(
            inspect_key_file(protected.public_key.as_bytes()).unwrap(),
            KeyFileKind::NotAKey
        );
        assert_eq!(
            inspect_key_file(b"just some text").unwrap(),
            KeyFileKind::NotAKey
        );
        assert_eq!(
            inspect_key_file(&[0, 1, 2, 3, 200, 201, 255, 7, 7, 7]).unwrap(),
            KeyFileKind::NotAKey
        );
        assert_eq!(inspect_key_file(b"").unwrap(), KeyFileKind::NotAKey);
    }

    #[test]
    fn unwrap_checks_the_code() {
        let plain = b"inner file";
        for armored in [true, false] {
            let wrapped = wrap(plain, "ABCD-EFGH-IJKL", armored);
            assert_eq!(unwrap_key_file(&wrapped, "ABCD-EFGH-IJKL").unwrap(), plain);
            assert_eq!(
                unwrap_key_file(&wrapped, "WXYZ-EFGH-IJKL")
                    .unwrap_err()
                    .kind(),
                "wrong-passphrase"
            );
            // Dashless, lower-case and padded forms of a dashed code.
            for typed in [
                "ABCDEFGHIJKL",
                "abcdefghijkl",
                "  abcd efgh ijkl ",
                "abcd-efgh-ijkl",
            ] {
                assert_eq!(unwrap_key_file(&wrapped, typed).unwrap(), plain, "{typed}");
            }
        }
        // A code typed exactly as set wins even if it needs no normalising.
        let wrapped = wrap(plain, "plain code", true);
        assert_eq!(unwrap_key_file(&wrapped, "plain code").unwrap(), plain);
        // Not a wrapped file at all.
        assert_ne!(
            unwrap_key_file(b"junk", "x").unwrap_err().kind(),
            "wrong-passphrase"
        );
    }

    #[test]
    fn wrapped_keys_import_after_unwrapping() {
        let protected = generate_key("W <w@zarkey.test>", "inner-pw").unwrap();
        let wrapped = wrap(protected.secret_key.as_bytes(), "AAAA-BBBB", false);
        let inner = unwrap_key_file(&wrapped, "AAAA-BBBB").unwrap();
        assert!(matches!(
            inspect_key_file(&inner).unwrap(),
            KeyFileKind::SecretKey {
                protected: true,
                ..
            }
        ));
        let ok = import_secret_key(&inner, "inner-pw").unwrap();
        assert_eq!(ok.fingerprint, protected.fingerprint);

        let open = unprotected_key("U <u@zarkey.test>");
        let wrapped = wrap(&to_binary(&open.secret_key), "AAAA-BBBB", true);
        let inner = unwrap_key_file(&wrapped, "aaaabbbb").unwrap();
        assert!(matches!(
            inspect_key_file(&inner).unwrap(),
            KeyFileKind::SecretKey {
                protected: false,
                ..
            }
        ));
        let ok = import_unprotected_key(&inner, None).unwrap();
        assert_eq!(ok.fingerprint, open.fingerprint);
    }

    #[test]
    fn unprotected_key_gets_a_new_passphrase() {
        let open = unprotected_key("N <n@zarkey.test>");
        let imported = import_unprotected_key(open.secret_key.as_bytes(), Some("fresh")).unwrap();
        assert_eq!(imported.fingerprint, open.fingerprint);
        assert_eq!(imported.user_ids, ["N <n@zarkey.test>"]);
        assert_ne!(*imported.secret_key, *open.secret_key);

        assert!(matches!(
            inspect_key_file(imported.secret_key.as_bytes()).unwrap(),
            KeyFileKind::SecretKey {
                protected: true,
                ..
            }
        ));
        let again = import_secret_key(imported.secret_key.as_bytes(), "fresh").unwrap();
        assert_eq!(again.fingerprint, open.fingerprint);
        let err = import_secret_key(imported.secret_key.as_bytes(), "wrong").unwrap_err();
        assert_eq!(err.kind(), "wrong-passphrase");

        // It decrypts entries with the new passphrase.
        let mut ring = Keyring::new();
        ring.set_secret_key(imported.secret_key.as_bytes()).unwrap();
        let ct = crypto::encrypt(b"hello", &[&ring.public_keys()[0]]).unwrap();
        let secret = ring.secret_key().unwrap();
        assert_eq!(&**crypto::decrypt(&ct, secret, "fresh").unwrap(), b"hello");

        let binary = import_unprotected_key(&to_binary(&open.secret_key), Some("x")).unwrap();
        assert_eq!(binary.fingerprint, open.fingerprint);
        assert_eq!(
            import_unprotected_key(open.secret_key.as_bytes(), Some(""))
                .unwrap_err()
                .kind(),
            "invalid-input"
        );
    }

    #[test]
    fn unprotected_key_can_stay_unprotected() {
        let open = unprotected_key("S <s@zarkey.test>");
        let imported = import_unprotected_key(open.secret_key.as_bytes(), None).unwrap();
        assert_eq!(imported.fingerprint, open.fingerprint);
        assert!(matches!(
            inspect_key_file(imported.secret_key.as_bytes()).unwrap(),
            KeyFileKind::SecretKey {
                protected: false,
                ..
            }
        ));
    }

    #[test]
    fn public_key_comes_from_the_secret_key_without_its_passphrase() {
        let protected = generate_key("Pub <pub@zarkey.test>", "pw").unwrap();
        let open = unprotected_key("Open <open@zarkey.test>");
        for key in [&protected, &open] {
            let expected = (key.fingerprint.clone(), key.public_key.clone());
            let armored = key.secret_key.as_bytes();
            assert_eq!(public_key_of_secret(armored).unwrap(), expected);
            let binary = to_binary(&key.secret_key);
            assert_eq!(public_key_of_secret(&binary).unwrap(), expected);
        }
        // The same as the import functions give.
        let imported = import_secret_key(protected.secret_key.as_bytes(), "pw").unwrap();
        assert_eq!(imported.public_key, protected.public_key);
        let imported = import_unprotected_key(open.secret_key.as_bytes(), Some("new")).unwrap();
        assert_eq!(
            public_key_of_secret(imported.secret_key.as_bytes())
                .unwrap()
                .1,
            imported.public_key
        );
        assert!(public_key_of_secret(protected.public_key.as_bytes()).is_err());
    }

    #[test]
    fn protected_key_is_not_an_unprotected_import() {
        let protected = generate_key("K <k@zarkey.test>", "pw").unwrap();
        for new_passphrase in [None, Some("new")] {
            let err = import_unprotected_key(protected.secret_key.as_bytes(), new_passphrase)
                .unwrap_err();
            assert_eq!(err.kind(), "key-is-protected");
        }
    }
}
