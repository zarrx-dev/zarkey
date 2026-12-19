//! Read a password manager's CSV export: find out which manager wrote it from the header
//! row, and turn each row into an `ImportItem`.

use std::collections::HashMap;

use zeroize::Zeroizing;

use super::{ImportItem, Source, naming, otp_uri};
use crate::error::{Error, Result};

/// A parsed export.
#[derive(Debug)]
pub struct CsvImport {
    pub source: Source,
    pub items: Vec<ImportItem>,
    /// Rows that are not logins (Bitwarden cards, notes and identities) or are empty.
    pub skipped: usize,
}

/// The columns Apple Passwords writes; a file with more columns is a 1Password export.
const APPLE_COLUMNS: [&str; 6] = ["title", "url", "username", "password", "notes", "otpauth"];

/// 1Password columns that are not kept as fields.
const ONE_PASSWORD_DROPPED: [&str; 3] = ["favorite", "archived", "tags"];

/// Find the source from the lower-case header names.
pub fn detect(headers: &[String]) -> Option<Source> {
    let has = |name: &str| headers.iter().any(|h| h == name);
    let all = |names: &[&str]| names.iter().all(|n| has(n));
    if all(&["login_uri", "login_username", "login_password"]) {
        return Some(Source::Bitwarden);
    }
    if !all(&["url", "username", "password"]) {
        return None;
    }
    if has("extra") && has("grouping") {
        return Some(Source::LastPass);
    }
    if has("httprealm") || has("formactionorigin") || has("guid") {
        return Some(Source::Firefox);
    }
    if has("title") {
        let only_apple = headers.iter().all(|h| APPLE_COLUMNS.contains(&h.as_str()));
        return Some(if only_apple {
            Source::Apple
        } else {
            Source::OnePassword
        });
    }
    if has("type") && has("vault") && has("totp") && has("name") {
        return Some(Source::ProtonPass);
    }
    if has("name") {
        return Some(Source::Chrome);
    }
    None
}

/// Parse a CSV export. Fails with `UnrecognisedFormat` when the header row matches no known
/// manager.
pub fn parse(data: &[u8]) -> Result<CsvImport> {
    let data = data.strip_prefix(&[0xEF, 0xBB, 0xBF][..]).unwrap_or(data);
    let mut reader = ::csv::ReaderBuilder::new()
        .flexible(true)
        .has_headers(true)
        .from_reader(data);
    let raw_headers: Vec<String> = reader
        .headers()
        .map_err(|_| Error::UnrecognisedFormat)?
        .iter()
        .map(|h| h.trim().trim_start_matches('\u{feff}').to_owned())
        .collect();
    let headers: Vec<String> = raw_headers.iter().map(|h| h.to_lowercase()).collect();
    let source = detect(&headers).ok_or(Error::UnrecognisedFormat)?;

    let mut columns: HashMap<&str, usize> = HashMap::new();
    for (index, name) in headers.iter().enumerate() {
        columns.entry(name.as_str()).or_insert(index);
    }

    let mut items = Vec::new();
    let mut skipped = 0;
    for record in reader.records() {
        let record =
            record.map_err(|_| Error::InvalidInput("the CSV file cannot be read".to_owned()))?;
        let cell = |name: &str| -> &str {
            columns
                .get(name)
                .and_then(|i| record.get(*i))
                .map_or("", str::trim)
        };
        let item = match source {
            Source::Chrome => Some(simple(
                cell("name"),
                cell("url"),
                cell("username"),
                cell("password"),
                cell("note"),
                "",
            )),
            Source::Apple => Some(simple(
                cell("title"),
                cell("url"),
                cell("username"),
                cell("password"),
                cell("notes"),
                cell("otpauth"),
            )),
            Source::Firefox => Some(simple(
                "",
                cell("url"),
                cell("username"),
                cell("password"),
                "",
                "",
            )),
            Source::LastPass => {
                let url = cell("url");
                // Secure notes have no site; LastPass writes this marker.
                let url = if url == "http://sn" { "" } else { url };
                Some(simple(
                    cell("name"),
                    url,
                    cell("username"),
                    cell("password"),
                    cell("extra"),
                    cell("totp"),
                ))
            }
            Source::Bitwarden => bitwarden(&cell),
            Source::ProtonPass => proton_pass(&cell),
            Source::OnePassword => Some(one_password(&record, &raw_headers, &headers, &cell)),
        };
        match item {
            Some(item) if !is_empty(&item) => items.push(item),
            _ => skipped += 1,
        }
    }
    Ok(CsvImport {
        source,
        items,
        skipped,
    })
}

pub(super) fn is_empty(item: &ImportItem) -> bool {
    item.title.is_empty()
        && item.url.is_empty()
        && item.username.is_empty()
        && item.password.is_empty()
        && item.notes.is_empty()
        && item.otp_uri.is_none()
        && item.fields.is_empty()
}

/// An item from the common columns. `totp` may be a URI or a bare secret.
fn simple(
    title: &str,
    url: &str,
    username: &str,
    password: &str,
    notes: &str,
    totp: &str,
) -> ImportItem {
    let mut item = ImportItem::new(title, url, username, password);
    item.notes = Zeroizing::new(notes.to_owned());
    attach_totp(&mut item, totp);
    item
}

/// Set the item's code from an export value. A value that is neither a URI nor a base32
/// secret is kept as a field named `totp` rather than lost.
pub(super) fn attach_totp(item: &mut ImportItem, totp: &str) {
    let totp = totp.trim();
    if totp.is_empty() {
        return;
    }
    let issuer = if item.title.is_empty() {
        naming::host_of(&item.url).unwrap_or_default()
    } else {
        item.title.clone()
    };
    match otp_uri::normalize_totp(totp, &issuer, &item.username) {
        Some(uri) => item.otp_uri = Some(uri),
        None => item
            .fields
            .push(("totp".to_owned(), Zeroizing::new(totp.to_owned()))),
    }
}

/// Only `type=login` rows are logins. The first line of `login_uri` is the URL.
fn bitwarden<'a>(cell: &impl Fn(&str) -> &'a str) -> Option<ImportItem> {
    if !cell("type").eq_ignore_ascii_case("login") {
        return None;
    }
    let url = cell("login_uri").lines().next().unwrap_or("").trim();
    let mut item = simple(
        cell("name"),
        url,
        cell("login_username"),
        cell("login_password"),
        cell("notes"),
        cell("login_totp"),
    );
    for line in cell("fields").lines() {
        let line = line.trim();
        let Some((name, value)) = line.split_once(": ").or_else(|| line.split_once(':')) else {
            continue;
        };
        let (name, value) = (name.trim(), value.trim());
        if !name.is_empty() && !value.is_empty() {
            item.fields
                .push((name.to_owned(), Zeroizing::new(value.to_owned())));
        }
    }
    Some(item)
}

/// Only `type=login` rows are logins (Proton also writes note, alias, creditCard and
/// identity rows). `url` joins every site with ", "; the first is kept. The login name is
/// `username`, or `email` when there is no username; a different `email` is kept as a field.
fn proton_pass<'a>(cell: &impl Fn(&str) -> &'a str) -> Option<ImportItem> {
    if !cell("type").eq_ignore_ascii_case("login") {
        return None;
    }
    let url = cell("url").split(", ").next().unwrap_or("").trim();
    let (username, email) = (cell("username"), cell("email"));
    let login = if username.is_empty() { email } else { username };
    let mut item = simple(
        cell("name"),
        url,
        login,
        cell("password"),
        cell("note"),
        cell("totp"),
    );
    if !username.is_empty() && !email.is_empty() && username != email {
        item.fields
            .push(("email".to_owned(), Zeroizing::new(email.to_owned())));
    }
    Some(item)
}

/// Known columns map to the item; any other column with a value becomes a field.
fn one_password<'a>(
    record: &::csv::StringRecord,
    raw_headers: &[String],
    headers: &[String],
    cell: &impl Fn(&str) -> &'a str,
) -> ImportItem {
    let mut item = simple(
        cell("title"),
        cell("url"),
        cell("username"),
        cell("password"),
        cell("notes"),
        cell("otpauth"),
    );
    for (index, name) in headers.iter().enumerate() {
        if APPLE_COLUMNS.contains(&name.as_str()) || ONE_PASSWORD_DROPPED.contains(&name.as_str()) {
            continue;
        }
        let value = record.get(index).map_or("", str::trim);
        if !value.is_empty() && !raw_headers[index].is_empty() {
            item.fields
                .push((raw_headers[index].clone(), Zeroizing::new(value.to_owned())));
        }
    }
    item
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(list: &str) -> Vec<String> {
        list.split(',').map(str::to_lowercase).collect()
    }

    #[test]
    fn headers_pick_the_source() {
        let cases = [
            ("name,url,username,password,note", Source::Chrome),
            ("name,url,username,password", Source::Chrome),
            (
                "folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp",
                Source::Bitwarden,
            ),
            (
                "Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes",
                Source::OnePassword,
            ),
            (
                "url,username,password,totp,extra,name,grouping,fav",
                Source::LastPass,
            ),
            ("Title,URL,Username,Password,Notes,OTPAuth", Source::Apple),
            (
                "type,name,url,autofillUrls,email,username,password,note,totp,createTime,modifyTime,vault",
                Source::ProtonPass,
            ),
            (
                "url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged",
                Source::Firefox,
            ),
        ];
        for (header, source) in cases {
            assert_eq!(detect(&headers(header)), Some(source), "{header}");
        }
        assert_eq!(detect(&headers("a,b,c")), None);
        assert_eq!(detect(&headers("url,username")), None);
    }

    #[test]
    fn unknown_header_is_a_typed_error() {
        let err = parse(b"first,second\n1,2\n").unwrap_err();
        assert_eq!(err.kind(), "unrecognised-format");
        assert_eq!(parse(b"").unwrap_err().kind(), "unrecognised-format");
    }

    #[test]
    fn bom_and_column_order_are_tolerated() {
        let data =
            "\u{feff}Password,USERNAME,URL,Name\nhunter2,me,https://www.example.com/,Example\n";
        let parsed = parse(data.as_bytes()).unwrap();
        assert_eq!(parsed.source, Source::Chrome);
        let item = &parsed.items[0];
        assert_eq!(item.title, "Example");
        assert_eq!(item.url, "https://www.example.com/");
        assert_eq!(item.username, "me");
        assert_eq!(&*item.password, "hunter2");
    }
}
