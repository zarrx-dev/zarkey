//! Plan an import against a store: which items are new, which exist already, and how an
//! imported entry combines with the one in the store.

use std::collections::HashSet;

use crate::entry::{Entry, Line};

/// Whether an imported name is free in the store.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    New,
    /// An entry with this name exists.
    Duplicate,
}

/// Sort names into new ones and duplicates of `existing` entry names.
pub fn classify(names: &[String], existing: &[String]) -> Vec<Status> {
    let existing: HashSet<&str> = existing.iter().map(String::as_str).collect();
    names
        .iter()
        .map(|n| {
            if existing.contains(n.as_str()) {
                Status::Duplicate
            } else {
                Status::New
            }
        })
        .collect()
}

/// How an imported entry combines with the existing one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Resolution {
    /// Both have the same value in every field: nothing to write.
    Identical,
    /// Only one side has some fields: the existing entry plus those fields.
    MergeOnly { merged: Entry },
    /// A field is in both with different values. `password` and `otp` (the one-time code)
    /// are named like fields. Both merged entries include the fields only one side has.
    Conflict {
        differing_field_keys: Vec<String>,
        merged_keep_current: Entry,
        merged_use_imported: Entry,
    },
}

/// A value to compare: line endings and trailing blank lines do not count as a difference.
fn norm(value: &str) -> String {
    value.replace("\r\n", "\n").trim_end().to_owned()
}

/// The names under which an entry may spell a field.
fn aliases(key: &str) -> &'static [&'static str] {
    if key.eq_ignore_ascii_case("login") {
        &["login", "username", "user"]
    } else {
        &[]
    }
}

/// The key of the field in `entry` that stands for `key`, with its value.
fn find_field<'e>(entry: &'e Entry, key: &str) -> Option<(String, &'e str)> {
    let names: Vec<&str> = if aliases(key).is_empty() {
        vec![key]
    } else {
        aliases(key).to_vec()
    };
    names.iter().find_map(|name| {
        entry.lines().iter().find_map(|line| match line {
            Line::Field {
                key: k, value: v, ..
            } if k.eq_ignore_ascii_case(name) => Some((k.to_string(), v.as_str())),
            _ => None,
        })
    })
}

#[derive(Clone)]
struct Piece {
    key: String,
    value: String,
    /// The key as the existing entry spells it, for a field that is there.
    current_key: Option<String>,
    /// The existing value, for a field both sides have with different values.
    current_value: Option<String>,
}

/// The fields of an imported entry that the existing entry lacks (`adds`) and the ones both
/// have with different values (`conflicts`).
fn split(current: &Entry, imported: &Entry) -> (Vec<Piece>, Vec<Piece>) {
    let mut adds: Vec<Piece> = Vec::new();
    let mut conflicts: Vec<Piece> = Vec::new();
    let mut pieces: Vec<(String, String)> = Vec::new();
    if !imported.password().is_empty() {
        pieces.push(("password".to_owned(), imported.password().to_owned()));
    }
    for line in imported.lines() {
        match line {
            Line::Field { key, value, .. } if !value.trim().is_empty() => {
                pieces.push((key.to_string(), value.to_string()));
            }
            Line::Otp(uri) => pieces.push(("otp".to_owned(), uri.to_string())),
            _ => {}
        }
    }
    for (key, value) in pieces {
        let (existing, current_key): (Option<String>, Option<String>) = match key.as_str() {
            "password" => (
                Some(current.password().to_owned()).filter(|p| !p.is_empty()),
                None,
            ),
            "otp" => (current.otp_uri().map(str::to_owned), None),
            _ => match find_field(current, &key) {
                Some((actual, v)) => (Some(v.to_owned()), Some(actual)),
                None => (None, None),
            },
        };
        let mut piece = Piece {
            key,
            value,
            current_key,
            current_value: None,
        };
        match existing {
            None => adds.push(piece),
            Some(existing) if norm(&existing) == norm(&piece.value) => {}
            Some(existing) => {
                piece.current_value = Some(existing);
                conflicts.push(piece);
            }
        }
    }
    (adds, conflicts)
}

/// What differs between a stored entry and the imported one, for the compare screen.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Comparison {
    /// (key, current value, imported value); the password is `password`, the code `otp`.
    pub differing: Vec<(String, String, String)>,
    /// (key, value) of fields only the import has; they are added either way.
    pub added: Vec<(String, String)>,
}

/// The fields that differ and the ones the import adds.
pub fn compare(current: &Entry, imported: &Entry) -> Comparison {
    let (adds, conflicts) = split(current, imported);
    Comparison {
        differing: conflicts
            .into_iter()
            .map(|p| (p.key, p.current_value.unwrap_or_default(), p.value))
            .collect(),
        added: adds.into_iter().map(|p| (p.key, p.value)).collect(),
    }
}

/// Combine an imported entry with the existing one in the store. Empty imported values are
/// ignored; the existing entry's own extra lines are kept.
pub fn resolve_duplicate(current: &Entry, imported: &Entry) -> Resolution {
    let (adds, conflicts) = split(current, imported);
    let mut keep = current.clone();
    for piece in &adds {
        apply(&mut keep, piece);
    }
    if conflicts.is_empty() {
        return if adds.is_empty() {
            Resolution::Identical
        } else {
            Resolution::MergeOnly { merged: keep }
        };
    }
    let mut use_imported = keep.clone();
    for piece in &conflicts {
        apply(&mut use_imported, piece);
    }
    Resolution::Conflict {
        differing_field_keys: conflicts.into_iter().map(|p| p.key).collect(),
        merged_keep_current: keep,
        merged_use_imported: use_imported,
    }
}

/// Set a piece on an entry: replace the field if it is there, add it if not.
fn apply(entry: &mut Entry, piece: &Piece) {
    match piece.key.as_str() {
        "password" => entry.set_password(&piece.value),
        "otp" => entry.set_otp(&piece.value),
        _ => {
            let name = piece.current_key.as_deref().unwrap_or(&piece.key);
            if !entry.set_field(name, &piece.value) {
                entry.push_field(&piece.key, &piece.value);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(text: &str) -> Entry {
        Entry::parse(text)
    }

    #[test]
    fn classify_by_name() {
        let names = ["a/x".to_owned(), "b/y".to_owned()];
        let existing = ["b/y".to_owned(), "c/z".to_owned()];
        assert_eq!(
            classify(&names, &existing),
            [Status::New, Status::Duplicate]
        );
    }

    #[test]
    fn same_entry_is_identical() {
        let a = entry("pw\nlogin: me\nurl: https://example.com\n");
        assert_eq!(resolve_duplicate(&a, &a.clone()), Resolution::Identical);
        // Spelled `username`, line endings and blank tail do not matter.
        let cur = entry("pw\nusername: me\nnotes: |\n  a\n  b\n");
        let imp = entry("pw\nlogin: me\nnotes: |\n  a\r\n  b\n\n");
        assert_eq!(resolve_duplicate(&cur, &imp), Resolution::Identical);
    }

    #[test]
    fn fields_only_one_side_has_are_merged() {
        let cur = entry("pw\nlogin: me\nextra: mine\n");
        let imp = entry("pw\nlogin: me\nurl: https://example.com\n");
        match resolve_duplicate(&cur, &imp) {
            Resolution::MergeOnly { merged } => {
                assert_eq!(
                    &*merged.serialize(),
                    "pw\nlogin: me\nextra: mine\nurl: https://example.com\n"
                );
            }
            other => panic!("{other:?}"),
        }
        // A missing password and code come from the import.
        let cur = entry("\nlogin: me\n");
        let imp = entry("pw\nlogin: me\notpauth://totp/x?secret=JBSWY3DPEHPK3PXP\n");
        match resolve_duplicate(&cur, &imp) {
            Resolution::MergeOnly { merged } => {
                assert_eq!(merged.password(), "pw");
                assert!(merged.otp_uri().is_some());
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn different_values_are_a_conflict_with_both_outcomes() {
        let cur = entry("old\nlogin: me\nurl: https://a.example.com\n");
        let imp = entry("new\nlogin: me\nurl: https://a.example.com\nnotes: hello\n");
        match resolve_duplicate(&cur, &imp) {
            Resolution::Conflict {
                differing_field_keys,
                merged_keep_current,
                merged_use_imported,
            } => {
                assert_eq!(differing_field_keys, ["password"]);
                assert_eq!(
                    &*merged_keep_current.serialize(),
                    "old\nlogin: me\nurl: https://a.example.com\nnotes: hello\n"
                );
                assert_eq!(
                    &*merged_use_imported.serialize(),
                    "new\nlogin: me\nurl: https://a.example.com\nnotes: hello\n"
                );
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_different_code_and_field_are_conflicts() {
        let cur = entry("pw\nlogin: me\notpauth://totp/x?secret=JBSWY3DPEHPK3PXP\nnotes: one\n");
        let imp = entry("pw\nlogin: me\notpauth://totp/x?secret=KRSXG5CTMVRXEZLU\nnotes: two\n");
        match resolve_duplicate(&cur, &imp) {
            Resolution::Conflict {
                differing_field_keys,
                merged_keep_current,
                merged_use_imported,
            } => {
                assert_eq!(differing_field_keys, ["otp", "notes"]);
                assert_eq!(merged_keep_current, cur);
                assert_eq!(merged_use_imported.field("notes"), Some("two"));
                assert!(merged_use_imported.otp_uri().unwrap().contains("KRSXG5"));
            }
            other => panic!("{other:?}"),
        }
    }
}
