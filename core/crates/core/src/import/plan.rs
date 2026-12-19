//! Plan an import against a store: which items are new, which exist already, and how an
//! imported entry combines with the one in the store.

use std::collections::{HashMap, HashSet};

use crate::entry::{Entry, Line};

/// Whether an imported name is free in the store.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    New,
    /// An entry with this name exists.
    Duplicate,
}

/// Sort names into new ones and duplicates of `existing` entry names. Names are compared in
/// lower case, so `Example.com/me` and `example.com/me` are the same entry on a disk that
/// ignores case.
pub fn classify(names: &[String], existing: &[String]) -> Vec<Status> {
    let existing: HashSet<String> = existing.iter().map(|n| n.to_lowercase()).collect();
    names
        .iter()
        .map(|n| {
            if existing.contains(&n.to_lowercase()) {
                Status::Duplicate
            } else {
                Status::New
            }
        })
        .collect()
}

/// For each name, the spelling of the stored entry it matches (compared in lower case), or
/// `None` when it is new. Reads and writes of a duplicate must use this spelling.
pub fn stored_names(names: &[String], existing: &[String]) -> Vec<Option<String>> {
    let by_lower: HashMap<String, &String> =
        existing.iter().map(|n| (n.to_lowercase(), n)).collect();
    names
        .iter()
        .map(|n| by_lower.get(&n.to_lowercase()).map(|s| (*s).clone()))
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

/// What a piece of an entry is. A field's key can be any text, so the password and the code
/// are told apart by kind, not by name.
#[derive(Clone, Copy, PartialEq, Eq)]
enum PieceKind {
    Password,
    Otp,
    Field,
}

/// A field named like the password or the code gets a different key, so it cannot be
/// mistaken for them in the compare screen.
fn field_key(key: &str) -> String {
    if key.eq_ignore_ascii_case("password") || key.eq_ignore_ascii_case("otp") {
        format!("{key}-2")
    } else {
        key.to_owned()
    }
}

#[derive(Clone)]
struct Piece {
    kind: PieceKind,
    /// For the password and the code, `password` and `otp`; for a field, its key.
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
    let mut pieces: Vec<(PieceKind, String, String)> = Vec::new();
    if !imported.password().is_empty() {
        pieces.push((
            PieceKind::Password,
            "password".to_owned(),
            imported.password().to_owned(),
        ));
    }
    for line in imported.lines() {
        match line {
            Line::Field { key, value, .. } if !value.trim().is_empty() => {
                pieces.push((PieceKind::Field, field_key(key), value.to_string()));
            }
            Line::Otp(uri) => pieces.push((PieceKind::Otp, "otp".to_owned(), uri.to_string())),
            _ => {}
        }
    }
    for (kind, key, value) in pieces {
        let (existing, current_key): (Option<String>, Option<String>) = match kind {
            PieceKind::Password => (
                Some(current.password().to_owned()).filter(|p| !p.is_empty()),
                None,
            ),
            PieceKind::Otp => (current.otp_uri().map(str::to_owned), None),
            PieceKind::Field => match find_field(current, &key) {
                Some((actual, v)) => (Some(v.to_owned()), Some(actual)),
                None => (None, None),
            },
        };
        let mut piece = Piece {
            kind,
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
    match piece.kind {
        PieceKind::Password => entry.set_password(&piece.value),
        PieceKind::Otp => {
            // A value with a control character is refused; the entry keeps what it had.
            entry.set_otp(&piece.value);
        }
        PieceKind::Field => {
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
    fn classify_ignores_case() {
        let names = ["Example.com/Me".to_owned(), "other/x".to_owned()];
        let existing = ["example.com/me".to_owned()];
        assert_eq!(
            classify(&names, &existing),
            [Status::Duplicate, Status::New]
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
    fn fields_named_password_or_otp_stay_fields() {
        let cur = entry("keep\nlogin: me\n");
        let imp = entry("keep\nlogin: me\nPassword: old-pin\notp: two\nlines\n");
        match resolve_duplicate(&cur, &imp) {
            Resolution::MergeOnly { merged } => {
                assert_eq!(merged.password(), "keep");
                assert!(merged.otp_uri().is_none());
                assert_eq!(merged.field("Password-2"), Some("old-pin"));
                assert_eq!(merged.field("otp-2"), Some("two"));
            }
            other => panic!("{other:?}"),
        }
        let cmp = compare(&cur, &imp);
        assert!(cmp.added.iter().any(|(k, _)| k == "Password-2"));
        // A real password conflict still reports `password`.
        let imp = entry("new\nPassword: x\n");
        let cmp = compare(&cur, &imp);
        assert_eq!(cmp.differing[0].0, "password");
        assert_eq!(cmp.added[0].0, "Password-2");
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
