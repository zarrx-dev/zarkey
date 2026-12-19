//! Parse and serialize the decrypted text of a pass entry.

use zeroize::Zeroizing;

use crate::error::{Error, Result};

const OTP_PREFIX: &str = "otpauth://";

/// One line after the password line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Line {
    /// `key: value`, split on the first `": "`.
    ///
    /// A `key: |` line followed by indented lines is one field whose value is those lines
    /// with the common indentation removed, joined with `\n`. `raw` keeps the original text
    /// of such a block (header included) so an unchanged entry serializes identically.
    Field {
        key: Zeroizing<String>,
        value: Zeroizing<String>,
        raw: Option<Zeroizing<String>>,
    },
    /// An `otpauth://` URI.
    Otp(Zeroizing<String>),
    /// Any other line, kept verbatim.
    Note(Zeroizing<String>),
}

impl Line {
    fn parse(raw: &str) -> Line {
        if raw.starts_with(OTP_PREFIX) {
            return Line::Otp(Zeroizing::new(raw.to_owned()));
        }
        if let Some((key, value)) = raw.split_once(": ")
            && !key.is_empty()
        {
            return Line::Field {
                key: Zeroizing::new(key.to_owned()),
                value: Zeroizing::new(value.to_owned()),
                raw: None,
            };
        }
        Line::Note(Zeroizing::new(raw.to_owned()))
    }

    /// The block header `key: |` or `key: |-`, if this line is one.
    fn block_key(raw: &str) -> Option<&str> {
        if raw.starts_with(OTP_PREFIX) {
            return None;
        }
        let (key, value) = raw.split_once(": ")?;
        (!key.is_empty() && (value == "|" || value == "|-")).then_some(key)
    }

    /// Parse the line at `at`, which may start a block, and return it with the number of
    /// source lines it used.
    fn parse_at(all: &[&str], at: usize) -> (Line, usize) {
        let Some(key) = Line::block_key(all[at]) else {
            return (Line::parse(all[at]), 1);
        };
        let is_blank = |l: &str| l.trim().is_empty();
        let mut end = at + 1;
        let mut last_content = None;
        while end < all.len() {
            let l = all[end];
            if is_blank(l) {
                end += 1;
                continue;
            }
            if l.starts_with(' ') || l.starts_with('\t') {
                last_content = Some(end);
                end += 1;
            } else {
                break;
            }
        }
        let Some(last) = last_content else {
            return (Line::parse(all[at]), 1);
        };
        let body = &all[at + 1..=last];
        let indent_of = |l: &str| l.len() - l.trim_start_matches([' ', '\t']).len();
        let mut common: Option<&str> = None;
        for l in body.iter().filter(|l| !is_blank(l)) {
            let lead = &l[..indent_of(l)];
            common = Some(match common {
                None => lead,
                Some(c) => {
                    let n = c
                        .bytes()
                        .zip(lead.bytes())
                        .take_while(|(a, b)| a == b)
                        .count();
                    &c[..n]
                }
            });
        }
        let common = common.unwrap_or("");
        let value = body
            .iter()
            .map(|l| if is_blank(l) { "" } else { &l[common.len()..] })
            .collect::<Vec<_>>()
            .join("\n");
        let raw = all[at..=last].join("\n");
        (
            Line::Field {
                key: Zeroizing::new(key.to_owned()),
                value: Zeroizing::new(value),
                raw: Some(Zeroizing::new(raw)),
            },
            last + 1 - at,
        )
    }

    fn write_to(&self, out: &mut String) {
        match self {
            Line::Field { raw: Some(raw), .. } => out.push_str(raw),
            Line::Field { key, value, .. } if value.contains('\n') => {
                out.push_str(key);
                out.push_str(": |");
                for line in value.split('\n') {
                    out.push('\n');
                    if !line.is_empty() {
                        out.push_str("  ");
                        out.push_str(line);
                    }
                }
            }
            Line::Field { key, value, .. } => {
                out.push_str(key);
                out.push_str(": ");
                out.push_str(value);
            }
            Line::Otp(s) | Line::Note(s) => out.push_str(s),
        }
    }
}

/// A decrypted pass entry. Parsing then serializing gives back the original text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    password: Zeroizing<String>,
    lines: Vec<Line>,
    trailing_newline: bool,
}

impl Entry {
    /// A new entry with only a password.
    pub fn new(password: &str) -> Entry {
        Entry {
            password: Zeroizing::new(password.to_owned()),
            lines: Vec::new(),
            trailing_newline: true,
        }
    }

    pub fn parse(text: &str) -> Entry {
        let (body, trailing_newline) = match text.strip_suffix('\n') {
            Some(body) => (body, true),
            None => (text, false),
        };
        let mut parts = body.split('\n');
        let password = Zeroizing::new(parts.next().unwrap_or("").to_owned());
        let rest: Vec<&str> = parts.collect();
        let mut lines = Vec::new();
        let mut at = 0;
        while at < rest.len() {
            let (line, used) = Line::parse_at(&rest, at);
            lines.push(line);
            at += used;
        }
        Entry {
            password,
            lines,
            trailing_newline,
        }
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Entry> {
        let text = std::str::from_utf8(bytes).map_err(|_| Error::InvalidUtf8)?;
        Ok(Entry::parse(text))
    }

    pub fn serialize(&self) -> Zeroizing<String> {
        let mut out = Zeroizing::new(String::new());
        out.push_str(&self.password);
        for line in &self.lines {
            out.push('\n');
            line.write_to(&mut out);
        }
        if self.trailing_newline {
            out.push('\n');
        }
        out
    }

    pub fn password(&self) -> &str {
        &self.password
    }

    pub fn lines(&self) -> &[Line] {
        &self.lines
    }

    pub fn push_field(&mut self, key: &str, value: &str) {
        self.lines.push(Line::Field {
            key: Zeroizing::new(key.to_owned()),
            value: Zeroizing::new(value.to_owned()),
            raw: None,
        });
    }

    /// Replace the value of the first field with this name (case-insensitive). A value with
    /// a newline is written in block form. Returns false when there is no such field.
    pub fn set_field(&mut self, name: &str, new_value: &str) -> bool {
        for line in &mut self.lines {
            if let Line::Field { key, value, raw } = line
                && key.eq_ignore_ascii_case(name)
            {
                *value = Zeroizing::new(new_value.to_owned());
                *raw = None;
                return true;
            }
        }
        false
    }

    /// Replace the password (the first line).
    pub fn set_password(&mut self, password: &str) {
        self.password = Zeroizing::new(password.to_owned());
    }

    /// Replace the first `otpauth://` line, or add one when there is none. A value with a
    /// control character (a line break would add lines to the entry) is refused: returns
    /// `false` and changes nothing.
    pub fn set_otp(&mut self, uri: &str) -> bool {
        if uri.chars().any(char::is_control) {
            return false;
        }
        for line in &mut self.lines {
            if let Line::Otp(current) = line {
                *current = Zeroizing::new(uri.to_owned());
                return true;
            }
        }
        self.lines.push(Line::Otp(Zeroizing::new(uri.to_owned())));
        true
    }

    pub fn push_note(&mut self, text: &str) {
        self.lines.push(Line::parse(text));
    }

    /// Case-insensitive lookup of the first field with this name.
    pub fn field(&self, name: &str) -> Option<&str> {
        self.lines.iter().find_map(|line| match line {
            Line::Field { key, value, .. } if key.eq_ignore_ascii_case(name) => {
                Some(value.as_str())
            }
            _ => None,
        })
    }

    /// `login`, `username` or `user`, in that order.
    pub fn login(&self) -> Option<&str> {
        ["login", "username", "user"]
            .iter()
            .find_map(|name| self.field(name))
    }

    pub fn url(&self) -> Option<&str> {
        self.field("url")
    }

    pub fn otp_uri(&self) -> Option<&str> {
        self.lines.iter().find_map(|line| match line {
            Line::Otp(uri) => Some(uri.as_str()),
            _ => None,
        })
    }
}
