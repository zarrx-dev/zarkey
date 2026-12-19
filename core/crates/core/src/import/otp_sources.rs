//! One-time codes from authenticator apps: Google Authenticator transfer codes, a plain
//! `otpauth://` URI, and Aegis and 2FAS export files. Every code comes out as an
//! `otpauth://` URI.

use serde::Deserialize;
use zeroize::{Zeroize, Zeroizing};

use super::otp_uri::{self, UriParts};
use crate::error::{Error, Result};

const MIGRATION_PREFIX: &str = "otpauth-migration://";
const OTPAUTH_PREFIX: &str = "otpauth://";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodeKind {
    Totp,
    Hotp,
}

/// Where the codes came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthSource {
    GoogleAuthenticator,
    Aegis,
    TwoFas,
    /// A single `otpauth://` URI, for example from a QR code.
    OtpauthUri,
}

impl AuthSource {
    /// The name shown to people, for example in the commit message.
    pub fn name(self) -> &'static str {
        match self {
            AuthSource::GoogleAuthenticator => "Google Authenticator",
            AuthSource::Aegis => "Aegis",
            AuthSource::TwoFas => "2FAS",
            AuthSource::OtpauthUri => "a QR code",
        }
    }
}

/// One code.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthCode {
    pub issuer: String,
    pub account: String,
    /// The `otpauth://` URI, with the secret.
    pub uri: Zeroizing<String>,
    pub kind: CodeKind,
}

/// Which part of a Google Authenticator transfer this QR code is. The app shows "QR 2 of 3"
/// and drops a QR code it has already scanned (same `id` and `index`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MigrationBatch {
    /// Position of this code, from 0.
    pub index: i32,
    /// How many QR codes the transfer has.
    pub size: i32,
    pub id: i32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthImport {
    pub source: AuthSource,
    pub codes: Vec<AuthCode>,
    /// Only for a Google Authenticator transfer.
    pub batch: Option<MigrationBatch>,
    /// Entries left out: types this app cannot use (Steam, mOTP) and unreadable secrets.
    pub skipped: usize,
}

/// Decode what a QR scan or a chosen file gave: a transfer URI, an `otpauth://` URI, or an
/// Aegis or 2FAS JSON file.
pub fn parse(data: &[u8]) -> Result<AuthImport> {
    let data = data.strip_prefix(&[0xEF, 0xBB, 0xBF][..]).unwrap_or(data);
    let text = std::str::from_utf8(data).map_err(|_| Error::UnrecognisedFormat)?;
    let text = text.trim();
    if starts_with_ignore_case(text, MIGRATION_PREFIX) {
        return parse_migration(text);
    }
    if starts_with_ignore_case(text, OTPAUTH_PREFIX) {
        let code = parse_otpauth(text)?;
        return Ok(AuthImport {
            source: AuthSource::OtpauthUri,
            codes: vec![code],
            batch: None,
            skipped: 0,
        });
    }
    if text.starts_with('{') {
        return parse_json(text.as_bytes());
    }
    Err(Error::UnrecognisedFormat)
}

fn starts_with_ignore_case(text: &str, prefix: &str) -> bool {
    text.len() >= prefix.len()
        && text.is_char_boundary(prefix.len())
        && text[..prefix.len()].eq_ignore_ascii_case(prefix)
}

// --- plain otpauth:// URI ---------------------------------------------------------------

/// A plain `otpauth://totp/...` or `otpauth://hotp/...` URI as one code.
pub fn parse_otpauth(uri: &str) -> Result<AuthCode> {
    let uri = uri.trim();
    let bad = || Error::Otp("not a usable otpauth URI".to_owned());
    if !starts_with_ignore_case(uri, OTPAUTH_PREFIX) {
        return Err(bad());
    }
    let rest = &uri[OTPAUTH_PREFIX.len()..];
    let (path, query) = rest.split_once('?').ok_or_else(bad)?;
    let (kind_text, label) = path.split_once('/').ok_or_else(bad)?;
    let kind = if kind_text.eq_ignore_ascii_case("totp") {
        CodeKind::Totp
    } else if kind_text.eq_ignore_ascii_case("hotp") {
        CodeKind::Hotp
    } else {
        return Err(bad());
    };
    let label = otp_uri::percent_decode(label, false);
    let mut secret = None;
    let mut issuer_param = String::new();
    let (mut algorithm, mut digits, mut period, mut counter) = (String::from("SHA1"), 6, 30, 0i64);
    for pair in query.split('&') {
        if let Some((key, value)) = pair.split_once('=') {
            let value = otp_uri::percent_decode(value, true);
            if key.eq_ignore_ascii_case("secret") {
                secret = Some(Zeroizing::new(value));
            } else if key.eq_ignore_ascii_case("issuer") {
                issuer_param = value;
            } else if key.eq_ignore_ascii_case("algorithm") {
                algorithm = value;
            } else if key.eq_ignore_ascii_case("digits") {
                digits = value.trim().parse().map_err(|_| bad())?;
            } else if key.eq_ignore_ascii_case("period") {
                period = value.trim().parse().map_err(|_| bad())?;
            } else if key.eq_ignore_ascii_case("counter") {
                counter = value.trim().parse().map_err(|_| bad())?;
            }
        }
    }
    let secret = secret.ok_or_else(bad)?;
    let (label_issuer, account) = match label.split_once(':') {
        Some((i, a)) => (i.trim().to_owned(), a.trim().to_owned()),
        None => (String::new(), label.trim().to_owned()),
    };
    let issuer = if issuer_param.is_empty() {
        label_issuer
    } else {
        issuer_param
    };
    // Rebuilt from the parts, so nothing else in the text reaches the entry.
    let uri = otp_uri::build_uri(&UriParts {
        hotp: kind == CodeKind::Hotp,
        issuer: &issuer,
        account: &account,
        secret: &secret,
        algorithm: &algorithm,
        digits,
        period,
        counter,
    })
    .ok_or_else(bad)?;
    Ok(AuthCode {
        issuer,
        account,
        uri,
        kind,
    })
}

// --- Google Authenticator transfer ------------------------------------------------------

/// A field of a protobuf message.
enum Value<'a> {
    Varint(u64),
    Bytes(&'a [u8]),
    /// A fixed-size field this decoder does not use.
    Other,
}

fn varint(data: &[u8], at: &mut usize) -> Option<u64> {
    let mut value: u64 = 0;
    for shift in (0..64).step_by(7) {
        let byte = *data.get(*at)?;
        *at += 1;
        value |= u64::from(byte & 0x7F) << shift;
        if byte & 0x80 == 0 {
            return Some(value);
        }
    }
    None
}

/// All fields of one message, in order.
fn fields(data: &[u8]) -> Option<Vec<(u64, Value<'_>)>> {
    let mut out = Vec::new();
    let mut at = 0;
    while at < data.len() {
        let tag = varint(data, &mut at)?;
        let number = tag >> 3;
        let value = match tag & 7 {
            0 => Value::Varint(varint(data, &mut at)?),
            2 => {
                let len = usize::try_from(varint(data, &mut at)?).ok()?;
                let end = at.checked_add(len)?;
                let bytes = data.get(at..end)?;
                at = end;
                Value::Bytes(bytes)
            }
            1 => {
                at = at.checked_add(8).filter(|e| *e <= data.len())?;
                Value::Other
            }
            5 => {
                at = at.checked_add(4).filter(|e| *e <= data.len())?;
                Value::Other
            }
            _ => return None,
        };
        out.push((number, value));
    }
    Some(out)
}

fn text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).trim().to_owned()
}

/// `int32` fields are sent as sign-extended 64-bit varints.
fn int32(value: u64) -> i32 {
    value as i64 as i32
}

/// A Google Authenticator export QR: `otpauth-migration://offline?data=<base64>`.
pub fn parse_migration(uri: &str) -> Result<AuthImport> {
    let bad = || Error::UnrecognisedFormat;
    let query = uri.split_once('?').ok_or_else(bad)?.1;
    let data_param = query
        .split('&')
        .find_map(|pair| {
            let (key, value) = pair.split_once('=')?;
            key.eq_ignore_ascii_case("data").then_some(value)
        })
        .ok_or_else(bad)?;
    // A QR reader may have turned `+` into a space; both mean `+` in base64.
    let encoded = Zeroizing::new(
        otp_uri::percent_decode(data_param, false)
            .replace(' ', "+")
            .trim_end_matches('=')
            .to_owned(),
    );
    let bytes = Zeroizing::new(decode_base64(&encoded).ok_or_else(bad)?);
    let payload = fields(&bytes).ok_or_else(bad)?;

    let mut codes = Vec::new();
    let mut skipped = 0;
    let (mut size, mut index, mut id) = (None, None, None);
    for (number, value) in &payload {
        match (number, value) {
            (1, Value::Bytes(message)) => match migration_code(message) {
                Some(code) => codes.push(code),
                None => skipped += 1,
            },
            (3, Value::Varint(v)) => size = Some(int32(*v)),
            (4, Value::Varint(v)) => index = Some(int32(*v)),
            (5, Value::Varint(v)) => id = Some(int32(*v)),
            _ => {}
        }
    }
    let batch = match (size, index, id) {
        (None, None, None) => None,
        (size, index, id) => Some(MigrationBatch {
            index: index.unwrap_or(0),
            size: size.unwrap_or(1),
            id: id.unwrap_or(0),
        }),
    };
    Ok(AuthImport {
        source: AuthSource::GoogleAuthenticator,
        codes,
        batch,
        skipped,
    })
}

fn decode_base64(text: &str) -> Option<Vec<u8>> {
    use base64::{
        Engine,
        engine::general_purpose::{STANDARD_NO_PAD, URL_SAFE_NO_PAD},
    };
    STANDARD_NO_PAD
        .decode(text)
        .or_else(|_| URL_SAFE_NO_PAD.decode(text))
        .ok()
}

/// One `OtpParameters` message. `None` when it has no secret.
fn migration_code(message: &[u8]) -> Option<AuthCode> {
    let mut secret: Zeroizing<Vec<u8>> = Zeroizing::new(Vec::new());
    let (mut name, mut issuer) = (String::new(), String::new());
    let (mut algorithm, mut digits, mut kind, mut counter) = (0, 0, 0, 0i64);
    for (number, value) in fields(message)? {
        match (number, value) {
            (1, Value::Bytes(bytes)) => secret = Zeroizing::new(bytes.to_vec()),
            (2, Value::Bytes(bytes)) => name = text(bytes),
            (3, Value::Bytes(bytes)) => issuer = text(bytes),
            (4, Value::Varint(v)) => algorithm = v,
            (5, Value::Varint(v)) => digits = v,
            (6, Value::Varint(v)) => kind = v,
            (7, Value::Varint(v)) => counter = v as i64,
            _ => {}
        }
    }
    if secret.is_empty() {
        return None;
    }
    let (issuer, account) = split_name(&name, &issuer);
    let hotp = kind == 1;
    let encoded = otp_uri::base32_encode(&secret);
    let uri = otp_uri::build_uri(&UriParts {
        hotp,
        issuer: &issuer,
        account: &account,
        secret: &encoded,
        algorithm: match algorithm {
            2 => "SHA256",
            3 => "SHA512",
            4 => "MD5",
            _ => "SHA1",
        },
        digits: if digits == 2 { 8 } else { 6 },
        period: 30,
        counter,
    })?;
    Some(AuthCode {
        issuer,
        account,
        uri,
        kind: if hotp { CodeKind::Hotp } else { CodeKind::Totp },
    })
}

/// Google writes the name as `issuer:account` when the issuer is also set separately, or
/// only in the name for older codes.
fn split_name(name: &str, issuer: &str) -> (String, String) {
    if !issuer.is_empty() {
        let account = name
            .strip_prefix(issuer)
            .and_then(|rest| rest.strip_prefix(':'))
            .map_or(name, str::trim);
        return (issuer.to_owned(), account.to_owned());
    }
    match name.split_once(':') {
        Some((issuer, account)) => (issuer.trim().to_owned(), account.trim().to_owned()),
        None => (String::new(), name.to_owned()),
    }
}

// --- Aegis and 2FAS JSON ----------------------------------------------------------------

#[derive(Deserialize, Default)]
#[serde(default)]
struct JsonExport {
    db: Option<AegisDb>,
    services: Option<Vec<TwoFasService>>,
    #[serde(rename = "servicesEncrypted")]
    services_encrypted: Option<String>,
}

/// An Aegis export holds its database as an object, or as a string when it is encrypted.
#[derive(Deserialize)]
#[serde(untagged)]
enum AegisDb {
    Plain {
        #[serde(default)]
        entries: Vec<AegisEntry>,
    },
    Encrypted(#[allow(dead_code)] String),
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct AegisEntry {
    #[serde(rename = "type")]
    kind: String,
    name: String,
    issuer: String,
    info: AegisInfo,
}

/// A secret read from JSON; wiped when dropped.
#[derive(Deserialize, Default)]
#[serde(transparent)]
struct Secret(String);

impl Drop for Secret {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct AegisInfo {
    secret: Secret,
    algo: Option<String>,
    digits: Option<u32>,
    period: Option<u32>,
    counter: Option<i64>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct TwoFasService {
    name: Option<String>,
    secret: Option<Secret>,
    otp: Option<TwoFasOtp>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct TwoFasOtp {
    account: Option<String>,
    issuer: Option<String>,
    digits: Option<u32>,
    period: Option<u32>,
    algorithm: Option<String>,
    #[serde(rename = "tokenType")]
    token_type: Option<String>,
    counter: Option<i64>,
}

fn parse_json(data: &[u8]) -> Result<AuthImport> {
    let export: JsonExport = serde_json::from_slice(data).map_err(|_| Error::UnrecognisedFormat)?;
    match (&export.db, &export.services, &export.services_encrypted) {
        (Some(AegisDb::Encrypted(_)), _, _) => Err(Error::EncryptedExport),
        (Some(AegisDb::Plain { entries }), _, _) => Ok(aegis(entries)),
        (None, services, encrypted) if services.is_some() || encrypted.is_some() => {
            let list = services.as_deref().unwrap_or_default();
            let encrypted = encrypted.as_deref().is_some_and(|e| !e.is_empty());
            if list.is_empty() && encrypted {
                return Err(Error::EncryptedExport);
            }
            Ok(two_fas(list))
        }
        _ => Err(Error::UnrecognisedFormat),
    }
}

/// The codes of a decrypted Aegis database (the JSON that `db` holds when unencrypted).
pub(super) fn aegis_from_db(db: &[u8]) -> Result<AuthImport> {
    #[derive(Deserialize, Default)]
    #[serde(default)]
    struct Db {
        entries: Vec<AegisEntry>,
    }
    let db: Db = serde_json::from_slice(db).map_err(|_| Error::UnrecognisedFormat)?;
    Ok(aegis(&db.entries))
}

/// The codes of a decrypted 2FAS `servicesEncrypted` (a JSON array of services).
pub(super) fn two_fas_from_services(services: &[u8]) -> Result<AuthImport> {
    let list: Vec<TwoFasService> =
        serde_json::from_slice(services).map_err(|_| Error::UnrecognisedFormat)?;
    Ok(two_fas(&list))
}

fn aegis(entries: &[AegisEntry]) -> AuthImport {
    let mut codes = Vec::new();
    let mut skipped = 0;
    for entry in entries {
        let hotp = entry.kind.eq_ignore_ascii_case("hotp");
        if !hotp && !entry.kind.eq_ignore_ascii_case("totp") {
            skipped += 1;
            continue;
        }
        let Some(secret) = otp_uri::clean_base32(&entry.info.secret.0) else {
            skipped += 1;
            continue;
        };
        let code = json_code(
            hotp,
            &entry.issuer,
            &entry.name,
            &secret,
            entry.info.algo.as_deref(),
            entry.info.digits,
            entry.info.period,
            entry.info.counter,
        );
        match code {
            Some(code) => codes.push(code),
            None => skipped += 1,
        }
    }
    AuthImport {
        source: AuthSource::Aegis,
        codes,
        batch: None,
        skipped,
    }
}

fn two_fas(services: &[TwoFasService]) -> AuthImport {
    let mut codes = Vec::new();
    let mut skipped = 0;
    for service in services {
        let otp = service.otp.as_ref();
        let token = otp.and_then(|o| o.token_type.as_deref()).unwrap_or("TOTP");
        let hotp = token.eq_ignore_ascii_case("hotp");
        let secret = service
            .secret
            .as_ref()
            .and_then(|s| otp_uri::clean_base32(&s.0));
        let (true, Some(secret)) = (hotp || token.eq_ignore_ascii_case("totp"), secret) else {
            skipped += 1;
            continue;
        };
        let name = service.name.as_deref().unwrap_or("").trim();
        let issuer = otp
            .and_then(|o| o.issuer.as_deref())
            .map(str::trim)
            .filter(|i| !i.is_empty())
            .unwrap_or(name);
        let account = otp.and_then(|o| o.account.as_deref()).unwrap_or("").trim();
        let code = json_code(
            hotp,
            issuer,
            account,
            &secret,
            otp.and_then(|o| o.algorithm.as_deref()),
            otp.and_then(|o| o.digits),
            otp.and_then(|o| o.period),
            otp.and_then(|o| o.counter),
        );
        match code {
            Some(code) => codes.push(code),
            None => skipped += 1,
        }
    }
    AuthImport {
        source: AuthSource::TwoFas,
        codes,
        batch: None,
        skipped,
    }
}

#[allow(clippy::too_many_arguments)]
fn json_code(
    hotp: bool,
    issuer: &str,
    account: &str,
    secret: &str,
    algorithm: Option<&str>,
    digits: Option<u32>,
    period: Option<u32>,
    counter: Option<i64>,
) -> Option<AuthCode> {
    let (issuer, account) = (issuer.trim(), account.trim());
    let uri = otp_uri::build_uri(&UriParts {
        hotp,
        issuer,
        account,
        secret,
        algorithm: algorithm.unwrap_or("SHA1"),
        digits: digits.unwrap_or(6),
        period: period.unwrap_or(30),
        counter: counter.unwrap_or(0),
    })?;
    Some(AuthCode {
        issuer: issuer.to_owned(),
        account: account.to_owned(),
        uri,
        kind: if hotp { CodeKind::Hotp } else { CodeKind::Totp },
    })
}
