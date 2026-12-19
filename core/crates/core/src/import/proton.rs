//! Proton Pass's own export (not the CSV): the JSON that holds every site, custom field and
//! note of each login.
//!
//! Proton writes a zip with `Proton Pass/data.json`, or, for an export with a password,
//! `Proton Pass/data.pgp`: the same JSON as an OpenPGP message encrypted with the password.
//! Older versions encrypted the whole zip into one `.pgp` file. All of these are read here,
//! as is a bare `data.json` or `data.pgp`.
//!
//! Layout checked against Proton's open-source client (`packages/pass/lib/export`,
//! `packages/pass/lib/import/providers/protonpass`): `{ version, vaults: { <id>: { name,
//! items: [{ state, data: { type, metadata: { name, note }, extraFields, content } }] } } }`.

use std::{
    collections::BTreeMap,
    io::{Cursor, Read},
};

use serde::Deserialize;
use zeroize::{Zeroize, Zeroizing};

use super::{
    ImportItem,
    csv::{attach_totp, is_empty},
};
use crate::{
    crypto,
    error::{Error, Result},
};

const ZIP_MAGIC: &[u8] = b"PK\x03\x04";

/// The most one file of the archive may unpack to.
const MAX_UNPACKED: u64 = 256 << 20;

/// `state` of a login in the trash.
const STATE_TRASHED: i64 = 2;

/// A parsed Proton Pass export.
#[derive(Debug)]
pub struct ProtonImport {
    pub items: Vec<ImportItem>,
    /// Items that are not logins (notes, aliases, cards, identities, and so on), logins in
    /// the trash, and empty logins.
    pub skipped: usize,
}

/// What the file holds once the zip is opened.
pub(super) enum Container {
    Json(Zeroizing<Vec<u8>>),
    /// An OpenPGP message that a password opens.
    Encrypted(Zeroizing<Vec<u8>>),
}

/// Look inside the file without decrypting anything.
pub(super) fn unpack(data: &[u8]) -> Result<Container> {
    let data = data.strip_prefix(&[0xEF, 0xBB, 0xBF][..]).unwrap_or(data);
    if data.trim_ascii_start().first() == Some(&b'{') {
        return Ok(Container::Json(Zeroizing::new(data.to_vec())));
    }
    if data.starts_with(ZIP_MAGIC) {
        return unpack_zip(data);
    }
    if crypto::is_password_encrypted(data) {
        return Ok(Container::Encrypted(Zeroizing::new(data.to_vec())));
    }
    Err(Error::UnrecognisedFormat)
}

fn unpack_zip(data: &[u8]) -> Result<Container> {
    let bad = |_| Error::UnrecognisedFormat;
    let mut archive = zip::ZipArchive::new(Cursor::new(data)).map_err(bad)?;
    let (mut pgp, mut json) = (None, None);
    for index in 0..archive.len() {
        let Ok(file) = archive.by_index_raw(index) else {
            continue;
        };
        let Ok(name) = file.name() else {
            continue;
        };
        let name = name.replace('\\', "/");
        if name.contains("/files/") || name.ends_with('/') {
            continue;
        }
        match name.rsplit('/').next() {
            Some("data.pgp") if pgp.is_none() => pgp = Some(index),
            Some("data.json") if json.is_none() => json = Some(index),
            _ => {}
        }
    }
    let (index, encrypted) = match (pgp, json) {
        (Some(index), _) => (index, true),
        (None, Some(index)) => (index, false),
        (None, None) => return Err(Error::UnrecognisedFormat),
    };
    let mut file = archive.by_index(index).map_err(bad)?;
    let capacity = usize::try_from(file.size().min(MAX_UNPACKED)).unwrap_or(0);
    let mut bytes = Zeroizing::new(Vec::with_capacity(capacity));
    file.by_ref()
        .take(MAX_UNPACKED + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Error::UnrecognisedFormat)?;
    if bytes.len() as u64 > MAX_UNPACKED {
        return Err(Error::UnrecognisedFormat);
    }
    Ok(if encrypted {
        Container::Encrypted(bytes)
    } else {
        Container::Json(bytes)
    })
}

/// Whether the file is a Proton Pass export that needs a password.
pub(super) fn is_protected(data: &[u8]) -> bool {
    matches!(unpack(data), Ok(Container::Encrypted(_)))
}

/// Read an export without a password: the zip, or its `data.json`. A protected export fails
/// with `EncryptedExport`.
pub fn parse(data: &[u8]) -> Result<ProtonImport> {
    match unpack(data)? {
        Container::Json(json) => from_json(&json),
        Container::Encrypted(_) => Err(Error::EncryptedExport),
    }
}

/// Read a protected export with its password. A wrong password fails with
/// `WrongFilePassword`. A file that is not protected is read as it is.
pub(super) fn open(data: &[u8], password: &str) -> Result<ProtonImport> {
    let encrypted = match unpack(data)? {
        Container::Json(json) => return from_json(&json),
        Container::Encrypted(encrypted) => encrypted,
    };
    let plain = crypto::decrypt_with_password(&encrypted, password).map_err(|e| match e {
        Error::WrongPassphrase => Error::WrongFilePassword,
        Error::InvalidInput(_) | Error::NotOpenPgp => Error::UnrecognisedFormat,
        other => other,
    })?;
    // The message holds the JSON, or (older exports) the whole zip.
    match unpack(&plain)? {
        Container::Json(json) => from_json(&json),
        Container::Encrypted(_) => Err(Error::UnrecognisedFormat),
    }
}

// --- the JSON -----------------------------------------------------------------------------

/// A value read from JSON; wiped when dropped.
#[derive(Deserialize, Default)]
#[serde(transparent)]
struct Text(String);

impl Drop for Text {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

fn text(value: &Option<Text>) -> &str {
    value.as_ref().map_or("", |t| t.0.trim())
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Export {
    version: Option<String>,
    vaults: Option<BTreeMap<String, Vault>>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Vault {
    items: Vec<RawItem>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct RawItem {
    state: Option<i64>,
    data: ItemData,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct ItemData {
    #[serde(rename = "type")]
    kind: Option<String>,
    metadata: Metadata,
    #[serde(rename = "extraFields")]
    extra_fields: Vec<ExtraField>,
    content: Content,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Metadata {
    name: Option<Text>,
    note: Option<Text>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Content {
    #[serde(rename = "itemEmail")]
    email: Option<Text>,
    #[serde(rename = "itemUsername")]
    username: Option<Text>,
    /// Before 1.18 this held what is now the email.
    #[serde(rename = "username")]
    legacy_username: Option<Text>,
    password: Option<Text>,
    urls: Vec<Text>,
    #[serde(rename = "autofillUrls")]
    autofill_urls: Vec<AutofillUrl>,
    #[serde(rename = "totpUri")]
    totp_uri: Option<Text>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct AutofillUrl {
    url: Option<Text>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct ExtraField {
    #[serde(rename = "fieldName")]
    name: Option<Text>,
    #[serde(rename = "type")]
    kind: Option<String>,
    data: ExtraData,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct ExtraData {
    /// `text` and `hidden` fields.
    content: Option<Text>,
    /// `totp` fields.
    #[serde(rename = "totpUri")]
    totp_uri: Option<Text>,
    /// `timestamp` fields.
    timestamp: Option<serde_json::Value>,
}

/// Whether the export's version is older than 1.18, when the login name was renamed.
fn before_email_split(version: Option<&str>) -> bool {
    let mut parts = version
        .unwrap_or("")
        .split(|c: char| !c.is_ascii_digit())
        .filter(|p| !p.is_empty())
        .map(|p| p.parse::<u32>().unwrap_or(0));
    match (parts.next(), parts.next()) {
        (Some(major), Some(minor)) => (major, minor) < (1, 18),
        (Some(major), None) => major < 1,
        _ => false,
    }
}

fn from_json(json: &[u8]) -> Result<ProtonImport> {
    let export: Export = serde_json::from_slice(json).map_err(|_| Error::UnrecognisedFormat)?;
    let vaults = export.vaults.ok_or(Error::UnrecognisedFormat)?;
    let legacy = before_email_split(export.version.as_deref());
    let mut items = Vec::new();
    let mut skipped = 0;
    for vault in vaults.values() {
        for raw in &vault.items {
            let item = (raw.state != Some(STATE_TRASHED))
                .then(|| login(&raw.data, legacy))
                .flatten();
            match item {
                Some(item) if !is_empty(&item) => items.push(item),
                _ => skipped += 1,
            }
        }
    }
    Ok(ProtonImport { items, skipped })
}

/// A login: the name, the first site as the url and the others as fields, the login name
/// (username, else email; a different email stays a field), password, note, one-time code and
/// every custom field. `None` for other item types.
fn login(data: &ItemData, legacy: bool) -> Option<ImportItem> {
    if !data.kind.as_deref().is_some_and(|k| k == "login") {
        return None;
    }
    let content = &data.content;
    let username = text(&content.username);
    let mut email = text(&content.email);
    if legacy && email.is_empty() && username.is_empty() {
        email = text(&content.legacy_username);
    }
    let login_name = if username.is_empty() { email } else { username };

    let mut urls: Vec<&str> = content
        .autofill_urls
        .iter()
        .map(|u| text(&u.url))
        .filter(|u| !u.is_empty())
        .collect();
    if urls.is_empty() {
        urls = content
            .urls
            .iter()
            .map(|u| u.0.trim())
            .filter(|u| !u.is_empty())
            .collect();
    }
    let mut seen: Vec<&str> = Vec::new();
    urls.retain(|u| {
        let new = !seen.contains(u);
        seen.push(u);
        new
    });

    let mut item = ImportItem::new(
        text(&data.metadata.name),
        urls.first().copied().unwrap_or(""),
        login_name,
        text(&content.password),
    );
    item.notes = Zeroizing::new(text(&data.metadata.note).to_owned());
    attach_totp(&mut item, text(&content.totp_uri));
    if !username.is_empty() && !email.is_empty() && username != email {
        item.fields
            .push(("email".to_owned(), Zeroizing::new(email.to_owned())));
    }
    // The other sites are fields named `url`; the item turns them into `url-2`, `url-3`.
    for extra_url in urls.iter().skip(1) {
        item.fields
            .push(("url".to_owned(), Zeroizing::new((*extra_url).to_owned())));
    }
    for field in &data.extra_fields {
        let name = text(&field.name);
        let kind = field.kind.as_deref().unwrap_or("text");
        let value = match kind {
            "totp" => text(&field.data.totp_uri).to_owned(),
            "timestamp" => match &field.data.timestamp {
                Some(serde_json::Value::String(s)) => s.clone(),
                Some(serde_json::Value::Null) | None => String::new(),
                Some(other) => other.to_string(),
            },
            _ => text(&field.data.content).to_owned(),
        };
        let value = Zeroizing::new(value);
        if value.is_empty() {
            continue;
        }
        // A second code the item has no place for stays a field, under its own name.
        if kind == "totp" && item.otp_uri.is_none() {
            attach_totp(&mut item, &value);
        } else {
            item.fields.push((name.to_owned(), value));
        }
    }
    Some(item)
}
