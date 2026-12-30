//! Import logins from another password manager's CSV export and one-time codes from an
//! authenticator app.
//!
//! The flow: `csv::parse` turns a file into `ImportItem`s, `Batch` names them, sorts them
//! into new entries and duplicates of existing ones, merges what it can, and writes the
//! result. Codes from `otp_sources` are matched to logins with `match_codes`.

pub mod batch;
pub mod csv;
pub mod match_codes;
pub mod naming;
pub mod otp_sources;
pub mod otp_uri;
pub mod plan;
pub mod protected;
pub mod proton;

use zeroize::Zeroizing;

use crate::entry::Entry;

pub use batch::{ApplyReport, Batch, BatchCounts, ResolveSummary};
pub use match_codes::{CodeMatch, match_codes};
pub use otp_sources::{AuthCode, AuthImport, AuthSource, CodeKind, MigrationBatch};
pub use plan::{Comparison, Resolution, compare, resolve_duplicate};
pub use protected::{ProtectedFlow, ProtectedKind};
pub use proton::ProtonImport;

/// The password manager a CSV file came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// Chrome, Google Password Manager, Brave and Edge share one format.
    Chrome,
    Bitwarden,
    OnePassword,
    LastPass,
    Apple,
    Firefox,
    ProtonPass,
}

impl Source {
    /// The name shown to people, for example in the commit message.
    pub fn name(self) -> &'static str {
        match self {
            Source::Chrome => "Chrome",
            Source::Bitwarden => "Bitwarden",
            Source::OnePassword => "1Password",
            Source::LastPass => "LastPass",
            Source::Apple => "Apple Passwords",
            Source::Firefox => "Firefox",
            Source::ProtonPass => "Proton Pass",
        }
    }
}

/// One login read from an export. Empty strings mean the export had no value.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportItem {
    pub title: String,
    pub url: String,
    pub username: String,
    pub password: Zeroizing<String>,
    pub notes: Zeroizing<String>,
    /// An `otpauth://` URI, already normalised.
    pub otp_uri: Option<Zeroizing<String>>,
    /// Any other column, as (name, value). Values are never empty.
    pub fields: Vec<(String, Zeroizing<String>)>,
}

impl ImportItem {
    /// A login with only the given parts; the rest is empty.
    pub fn new(title: &str, url: &str, username: &str, password: &str) -> ImportItem {
        ImportItem {
            title: title.to_owned(),
            url: url.to_owned(),
            username: username.to_owned(),
            password: Zeroizing::new(password.to_owned()),
            notes: Zeroizing::new(String::new()),
            otp_uri: None,
            fields: Vec::new(),
        }
    }

    /// The entry in `pass` layout: password on line 1, then `login`, `url`, the code, the
    /// other fields and the notes.
    pub fn to_entry(&self) -> Entry {
        self.entry_with("login", &self.username)
    }

    /// The same entry with the username as a `username:` line, as the app's form writes it
    /// when the username is not part of the path. An address that is the whole title goes there
    /// too, as that title is not kept as a name.
    pub(crate) fn to_named_entry(&self) -> Entry {
        self.entry_with("username", self.title_account().unwrap_or(&self.username))
    }

    /// The email address that is the whole title of a login without a username.
    pub(crate) fn title_account(&self) -> Option<&str> {
        if self.username.trim().is_empty() {
            naming::email_in(&self.title)
        } else {
            None
        }
    }

    /// Who the login is for when the username is kept inside the entry, `""` when nothing
    /// tells.
    pub(crate) fn account(&self) -> &str {
        self.title_account().unwrap_or(self.username.trim())
    }

    fn entry_with(&self, user_key: &str, user: &str) -> Entry {
        let mut entry = Entry::new(&one_line(&self.password));
        let mut used: Vec<String> = Vec::new();
        let push = |entry: &mut Entry, key: &str, value: &str| {
            let value = value.replace("\r\n", "\n").replace('\r', "\n");
            let value = value.trim_end_matches('\n');
            if value.is_empty() {
                return;
            }
            entry.push_field(key, value);
        };
        if !user.is_empty() {
            push(&mut entry, user_key, user);
            // Another column of that name must not look like a second username.
            used.push(user_key.to_owned());
        }
        if !self.url.is_empty() {
            push(&mut entry, "url", &self.url);
        }
        used.extend(["login", "url", "notes", "password", "otp"].map(str::to_owned));
        if let Some(uri) = &self.otp_uri {
            // Codes are rebuilt on import, so this only refuses text that was never checked.
            entry.set_otp(uri);
        }
        for (key, value) in &self.fields {
            let key = unique_key(key, &used);
            push(&mut entry, &key, value);
            used.push(key.to_lowercase());
        }
        push(&mut entry, "notes", &self.notes);
        entry
    }

    /// Whether the item has a one-time code.
    pub fn has_otp(&self) -> bool {
        self.otp_uri.is_some()
    }
}

/// A password is one line; a line break would turn the rest into fields.
fn one_line(text: &str) -> String {
    text.replace(['\r', '\n'], " ")
}

/// A field name that is safe in `key: value` and not yet used (case-insensitive).
fn unique_key(key: &str, used: &[String]) -> String {
    let cleaned: String = key
        .chars()
        .map(|c| if c == ':' || c.is_control() { ' ' } else { c })
        .collect();
    let mut base = cleaned.trim().to_owned();
    if base.is_empty() || base.starts_with("otpauth") {
        base = "field".to_owned();
    }
    let mut candidate = base.clone();
    let mut n = 2;
    while used.contains(&candidate.to_lowercase()) {
        candidate = format!("{base}-{n}");
        n += 1;
    }
    candidate
}
