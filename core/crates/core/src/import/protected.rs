//! Export files that a password protects: Proton Pass (an OpenPGP message), Aegis (a vault
//! key in a password slot) and 2FAS (a key from the password).
//!
//! `detect` tells, without any password, that a file is one of these, so the app can ask for
//! the password first. `open_passwords` and `open_codes` then decrypt it and return what the
//! unprotected file would have given. A wrong password fails with `WrongFilePassword`.
//!
//! Formats, checked against the apps' sources:
//! - Aegis (`docs/vault.md`, `docs/decrypt.py`): a password slot (`type` 1) holds the master
//!   key encrypted with AES-256-GCM under `scrypt(password, salt, n, r, p)`; the master key
//!   decrypts the Base64 `db` with `header.params`. Nonce, tag, key and salt are hex.
//! - 2FAS (`BackupCipherImpl`, `BackupKeyGeneratorPbkdf`): `servicesEncrypted` is
//!   `base64(ciphertext+tag):base64(salt):base64(iv)`; the key is PBKDF2-HMAC-SHA256 of the
//!   password, 10 000 rounds, 256 bits; AES-256-GCM with a 128-bit tag.

use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Payload},
};
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, STANDARD_NO_PAD},
};
use serde::Deserialize;
use zeroize::Zeroizing;

use super::{
    otp_sources::{self, AuthImport},
    proton::{self, ProtonImport},
};
use crate::error::{Error, Result};

/// Which app a protected file is from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProtectedKind {
    ProtonPass,
    Aegis,
    TwoFas,
}

/// What the file gives once opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProtectedFlow {
    /// Logins: continue like a CSV import.
    Passwords,
    /// One-time codes: continue like an authenticator import.
    Codes,
}

impl ProtectedKind {
    /// The name shown to people.
    pub fn name(self) -> &'static str {
        match self {
            ProtectedKind::ProtonPass => "Proton Pass",
            ProtectedKind::Aegis => "Aegis",
            ProtectedKind::TwoFas => "2FAS",
        }
    }

    pub fn flow(self) -> ProtectedFlow {
        match self {
            ProtectedKind::ProtonPass => ProtectedFlow::Passwords,
            ProtectedKind::Aegis | ProtectedKind::TwoFas => ProtectedFlow::Codes,
        }
    }
}

// Scrypt settings come from the file, so they are bounded: Aegis writes N=2^15, r=8, p=1.
const SCRYPT_MAX_MEMORY: u64 = 256 << 20;
const SCRYPT_MAX_P: u32 = 16;
/// How many password slots of an Aegis file are tried.
const MAX_PASSWORD_SLOTS: usize = 8;
const PBKDF2_ROUNDS: u32 = 10_000;
const TAG_LEN: usize = 16;
const NONCE_LEN: usize = 12;

// --- reading the outer JSON ---------------------------------------------------------------

#[derive(Deserialize, Default)]
#[serde(default)]
struct Outer {
    header: Option<AegisHeader>,
    db: Option<DbField>,
    #[serde(rename = "servicesEncrypted")]
    services_encrypted: Option<String>,
}

/// `db` is a string when the vault is encrypted; a plain vault's object is not kept.
#[derive(Deserialize)]
#[serde(untagged)]
enum DbField {
    Text(String),
    Other(#[allow(dead_code)] serde::de::IgnoredAny),
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct AegisHeader {
    slots: Option<Vec<Slot>>,
    params: Option<AeadParams>,
}

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct AeadParams {
    nonce: String,
    tag: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Slot {
    #[serde(rename = "type")]
    kind: i64,
    key: String,
    key_params: AeadParams,
    n: u64,
    r: u32,
    p: u32,
    salt: String,
}

fn outer(data: &[u8]) -> Option<Outer> {
    let data = data.strip_prefix(&[0xEF, 0xBB, 0xBF][..]).unwrap_or(data);
    if data.trim_ascii_start().first() != Some(&b'{') {
        return None;
    }
    serde_json::from_slice(data).ok()
}

fn is_aegis_protected(outer: &Outer) -> bool {
    let has_slots = outer
        .header
        .as_ref()
        .and_then(|h| h.slots.as_ref())
        .is_some_and(|s| !s.is_empty());
    has_slots && matches!(outer.db, Some(DbField::Text(_)))
}

fn two_fas_parts(outer: &Outer) -> Option<(Vec<u8>, Vec<u8>, Vec<u8>)> {
    let mut parts = outer.services_encrypted.as_deref()?.split(':');
    let (data, salt, iv) = (parts.next()?, parts.next()?, parts.next()?);
    let decode = |text: &str| {
        let text = text.trim();
        STANDARD
            .decode(text)
            .or_else(|_| STANDARD_NO_PAD.decode(text.trim_end_matches('=')))
            .ok()
    };
    Some((decode(data)?, decode(salt)?, decode(iv)?))
}

/// Tell whether the file is protected by a password and from which app. `None` for plain
/// files, unsupported ones, and files that a different key would open.
pub fn detect(data: &[u8]) -> Option<ProtectedKind> {
    if let Some(outer) = outer(data) {
        if is_aegis_protected(&outer) {
            return Some(ProtectedKind::Aegis);
        }
        if outer
            .services_encrypted
            .as_deref()
            .is_some_and(|s| !s.is_empty())
        {
            return Some(ProtectedKind::TwoFas);
        }
        return None;
    }
    proton::is_protected(data).then_some(ProtectedKind::ProtonPass)
}

/// Open a protected Proton Pass export.
pub fn open_passwords(data: &[u8], password: &str) -> Result<ProtonImport> {
    let password = Zeroizing::new(password.to_owned());
    match detect(data) {
        Some(ProtectedKind::ProtonPass) => proton::open(data, &password),
        _ => Err(Error::UnrecognisedFormat),
    }
}

/// Open a protected Aegis or 2FAS export.
pub fn open_codes(data: &[u8], password: &str) -> Result<AuthImport> {
    let password = Zeroizing::new(password.to_owned());
    let outer = outer(data).ok_or(Error::UnrecognisedFormat)?;
    match detect(data) {
        Some(ProtectedKind::Aegis) => {
            let db = decrypt_aegis(&outer, password.as_bytes())?;
            otp_sources::aegis_from_db(&db)
        }
        Some(ProtectedKind::TwoFas) => {
            let services = decrypt_two_fas(&outer, password.as_bytes())?;
            otp_sources::two_fas_from_services(&services)
        }
        _ => Err(Error::UnrecognisedFormat),
    }
}

// --- the ciphers --------------------------------------------------------------------------

fn hex(text: &str) -> Option<Vec<u8>> {
    let text = text.trim();
    if !text.len().is_multiple_of(2) || !text.is_ascii() {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok())
        .collect()
}

/// AES-256-GCM with the tag after the ciphertext, which is how both apps store it. `None`
/// when the key does not open it (a wrong password) or the sizes are wrong.
fn gcm_open(key: &[u8], nonce: &[u8], sealed: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    if nonce.len() != NONCE_LEN || sealed.len() < TAG_LEN {
        return None;
    }
    let cipher = Aes256Gcm::new_from_slice(key).ok()?;
    cipher
        .decrypt(
            Nonce::from_slice(nonce),
            Payload {
                msg: sealed,
                aad: &[],
            },
        )
        .ok()
        .map(Zeroizing::new)
}

fn scrypt_key(password: &[u8], slot: &Slot) -> Result<Zeroizing<[u8; 32]>> {
    let bad = || Error::UnrecognisedFormat;
    if !slot.n.is_power_of_two() || slot.n < 2 || slot.p > SCRYPT_MAX_P {
        return Err(bad());
    }
    let memory = slot.n.saturating_mul(u64::from(slot.r)).saturating_mul(128);
    if memory > SCRYPT_MAX_MEMORY {
        return Err(bad());
    }
    let log_n = u8::try_from(slot.n.trailing_zeros()).map_err(|_| bad())?;
    let params = scrypt::Params::new(log_n, slot.r, slot.p).map_err(|_| bad())?;
    let salt = hex(&slot.salt).ok_or_else(bad)?;
    let mut key = Zeroizing::new([0u8; 32]);
    scrypt::scrypt(password, &salt, &params, &mut *key).map_err(|_| bad())?;
    Ok(key)
}

fn decrypt_aegis(outer: &Outer, password: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let bad = || Error::UnrecognisedFormat;
    let header = outer.header.as_ref().ok_or_else(bad)?;
    let slots = header.slots.as_deref().ok_or_else(bad)?;
    let params = header.params.as_ref().ok_or_else(bad)?;
    let Some(DbField::Text(db)) = &outer.db else {
        return Err(bad());
    };

    // Each password slot costs a key derivation, so only the first few are tried. A slot with
    // settings that make no sense is skipped, not fatal.
    let mut master = None;
    let mut tried = 0;
    for slot in slots
        .iter()
        .filter(|s| s.kind == 1)
        .take(MAX_PASSWORD_SLOTS)
    {
        let Ok(key) = scrypt_key(password, slot) else {
            continue;
        };
        let (Some(nonce), Some(mut sealed), Some(tag)) = (
            hex(&slot.key_params.nonce),
            hex(&slot.key),
            hex(&slot.key_params.tag),
        ) else {
            continue;
        };
        tried += 1;
        sealed.extend_from_slice(&tag);
        let sealed = Zeroizing::new(sealed);
        if let Some(opened) = gcm_open(&*key, &nonce, &sealed) {
            master = Some(opened);
            break;
        }
    }
    // No usable password slot is a damaged file; usable ones that did not open are a wrong
    // password.
    if tried == 0 {
        return Err(bad());
    }
    let master = master.ok_or(Error::WrongFilePassword)?;

    let mut sealed = STANDARD.decode(db.trim()).map_err(|_| bad())?;
    sealed.extend_from_slice(&hex(&params.tag).ok_or_else(bad)?);
    let sealed = Zeroizing::new(sealed);
    let nonce = hex(&params.nonce).ok_or_else(bad)?;
    gcm_open(&master, &nonce, &sealed).ok_or_else(bad)
}

fn decrypt_two_fas(outer: &Outer, password: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let (sealed, salt, iv) = two_fas_parts(outer).ok_or(Error::UnrecognisedFormat)?;
    let mut key = Zeroizing::new([0u8; 32]);
    pbkdf2::pbkdf2_hmac::<sha2::Sha256>(password, &salt, PBKDF2_ROUNDS, &mut *key);
    gcm_open(&*key, &iv, &sealed).ok_or(Error::WrongFilePassword)
}
