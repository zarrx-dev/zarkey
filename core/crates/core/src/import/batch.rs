//! One import in progress: named items, what is new and what exists already, how the
//! duplicates were resolved, and the write into the store.

use std::collections::HashSet;

use super::{
    ImportItem, naming,
    plan::{self, Comparison, Resolution, Status},
};
use crate::{
    crypto::Keyring,
    entry::Entry,
    error::{Error, Result},
    store::Store,
};

enum State {
    New,
    /// Exists in the store; not read yet.
    Unresolved,
    /// Could not be read; left alone.
    Failed(String),
    Identical,
    Merge {
        merged: Entry,
    },
    Conflict {
        existing: Entry,
        keys: Vec<String>,
        keep: Entry,
        imported: Entry,
        use_imported: bool,
    },
}

struct Row {
    name: String,
    item: ImportItem,
    entry: Entry,
    state: State,
}

pub struct Batch {
    source: String,
    skipped: usize,
    rows: Vec<Row>,
}

/// What the preview shows.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct BatchCounts {
    pub total: usize,
    pub new: usize,
    pub duplicates: usize,
    pub with_otp: usize,
    pub with_extra_fields: usize,
    pub skipped: usize,
}

/// A duplicate whose fields differ from the stored entry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConflictInfo {
    pub name: String,
    /// The fields that differ; the password is `password`, the code is `otp`.
    pub keys: Vec<String>,
}

/// How the duplicates came out after reading them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ResolveSummary {
    /// Same as the stored entry: skipped.
    pub identical: Vec<String>,
    /// The stored entry plus fields only the import had.
    pub merged: Vec<String>,
    pub conflicts: Vec<ConflictInfo>,
    /// (name, message) for entries that could not be read.
    pub failed: Vec<(String, String)>,
}

/// What `Batch::apply` did.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ApplyReport {
    pub added: usize,
    /// Existing entries that got extra fields (or kept their values in a conflict but got
    /// the missing fields).
    pub merged: usize,
    /// Existing entries replaced by the imported values after a conflict.
    pub replaced: usize,
    /// Left as they were: identical, or a conflict kept as it is.
    pub unchanged: usize,
    /// Duplicates that were never read, so nothing was written.
    pub unresolved: usize,
    /// (name, message) for entries that could not be written.
    pub failed: Vec<(String, String)>,
}

impl ApplyReport {
    /// Entries written to the store.
    pub fn written(&self) -> usize {
        self.added + self.merged + self.replaced
    }
}

impl Batch {
    /// Name the items (`host/username`, repeats numbered) and sort them against the store's
    /// existing entry names. `skipped` is the count of rows the parser left out.
    pub fn new(
        source: &str,
        items: Vec<ImportItem>,
        skipped: usize,
        existing_names: &[String],
    ) -> Batch {
        let names = naming::unique_names(&items);
        Batch::build(
            source,
            names.into_iter().zip(items).collect(),
            skipped,
            existing_names,
        )
    }

    /// Like `new`, with names chosen by the caller (for codes matched to entries). A name
    /// used twice is written once; the later one counts as skipped.
    pub fn with_names(
        source: &str,
        named: Vec<(String, ImportItem)>,
        existing_names: &[String],
    ) -> Batch {
        let mut seen = HashSet::new();
        let mut skipped = 0;
        let named = named
            .into_iter()
            .filter(|(name, _)| {
                let fresh = seen.insert(name.clone());
                if !fresh {
                    skipped += 1;
                }
                fresh
            })
            .collect();
        Batch::build(source, named, skipped, existing_names)
    }

    fn build(
        source: &str,
        named: Vec<(String, ImportItem)>,
        skipped: usize,
        existing_names: &[String],
    ) -> Batch {
        let names: Vec<String> = named.iter().map(|(n, _)| n.clone()).collect();
        let statuses = plan::classify(&names, existing_names);
        let stored = plan::stored_names(&names, existing_names);
        let rows = named
            .into_iter()
            .zip(statuses)
            .zip(stored)
            .map(|(((name, item), status), stored)| Row {
                entry: item.to_entry(),
                state: match status {
                    Status::New => State::New,
                    Status::Duplicate => State::Unresolved,
                },
                // A duplicate goes by the stored spelling, so reads and writes hit that entry.
                name: stored.unwrap_or(name),
                item,
            })
            .collect();
        Batch {
            source: source.to_owned(),
            skipped,
            rows,
        }
    }

    /// The source name, for the commit message.
    pub fn source(&self) -> &str {
        &self.source
    }

    pub fn counts(&self) -> BatchCounts {
        let duplicates = self
            .rows
            .iter()
            .filter(|r| !matches!(r.state, State::New))
            .count();
        BatchCounts {
            total: self.rows.len(),
            new: self.rows.len() - duplicates,
            duplicates,
            with_otp: self.rows.iter().filter(|r| r.item.has_otp()).count(),
            with_extra_fields: self
                .rows
                .iter()
                .filter(|r| !r.item.fields.is_empty())
                .count(),
            skipped: self.skipped,
        }
    }

    /// Every name in the batch, in file order.
    pub fn names(&self) -> Vec<String> {
        self.rows.iter().map(|r| r.name.clone()).collect()
    }

    /// Names that exist in the store already.
    pub fn duplicate_names(&self) -> Vec<String> {
        self.rows
            .iter()
            .filter(|r| !matches!(r.state, State::New))
            .map(|r| r.name.clone())
            .collect()
    }

    /// Read each duplicate with `read` (which decrypts the stored entry) and work out how it
    /// combines with the import. A duplicate that cannot be read is listed and left alone;
    /// calling again tries those again.
    pub fn resolve(&mut self, read: &mut dyn FnMut(&str) -> Result<Entry>) -> ResolveSummary {
        for row in &mut self.rows {
            if !matches!(row.state, State::Unresolved | State::Failed(_)) {
                continue;
            }
            row.state = match read(&row.name) {
                Err(e) => State::Failed(e.to_string()),
                Ok(existing) => match plan::resolve_duplicate(&existing, &row.entry) {
                    Resolution::Identical => State::Identical,
                    Resolution::MergeOnly { merged } => State::Merge { merged },
                    Resolution::Conflict {
                        differing_field_keys,
                        merged_keep_current,
                        merged_use_imported,
                    } => State::Conflict {
                        existing,
                        keys: differing_field_keys,
                        keep: merged_keep_current,
                        imported: merged_use_imported,
                        use_imported: false,
                    },
                },
            };
        }
        self.summary()
    }

    /// The current state of the duplicates (after `resolve`).
    pub fn summary(&self) -> ResolveSummary {
        let mut out = ResolveSummary::default();
        for row in &self.rows {
            match &row.state {
                State::Identical => out.identical.push(row.name.clone()),
                State::Merge { .. } => out.merged.push(row.name.clone()),
                State::Conflict { keys, .. } => out.conflicts.push(ConflictInfo {
                    name: row.name.clone(),
                    keys: keys.clone(),
                }),
                State::Failed(message) => out.failed.push((row.name.clone(), message.clone())),
                State::New | State::Unresolved => {}
            }
        }
        out
    }

    /// For one conflict: the fields that differ (current and imported value) and the fields
    /// the import adds either way. `None` when the name is not a conflict.
    pub fn conflict_detail(&self, name: &str) -> Option<Comparison> {
        self.rows.iter().find_map(|row| match &row.state {
            State::Conflict { existing, .. } if row.name == name => {
                Some(plan::compare(existing, &row.entry))
            }
            _ => None,
        })
    }

    /// Choose, for one conflict, the imported values (`true`) or the current ones (`false`,
    /// the default). Returns false when the name is not a conflict.
    pub fn choose(&mut self, name: &str, use_imported: bool) -> bool {
        for row in &mut self.rows {
            if row.name == name
                && let State::Conflict {
                    use_imported: u, ..
                } = &mut row.state
            {
                *u = use_imported;
                return true;
            }
        }
        false
    }

    /// Choose for every conflict at once.
    pub fn choose_all(&mut self, use_imported: bool) {
        for row in &mut self.rows {
            if let State::Conflict {
                use_imported: u, ..
            } = &mut row.state
            {
                *u = use_imported;
            }
        }
    }

    /// Write everything: new entries (`Store::add`), merged entries and resolved conflicts
    /// (`Store::write`). `keyring` needs public keys only. A row that fails is reported and
    /// the rest go on. Afterwards the parsed rows are wiped from memory.
    pub fn apply(
        &mut self,
        store: &Store,
        keyring: &Keyring,
        trusted: Option<&[String]>,
    ) -> ApplyReport {
        let mut report = ApplyReport::default();
        for row in &self.rows {
            let outcome: Result<()> = match &row.state {
                State::New => store
                    .add(&row.name, &row.entry, keyring, trusted)
                    .map(|()| {
                        report.added += 1;
                    }),
                State::Unresolved => {
                    report.unresolved += 1;
                    Ok(())
                }
                State::Failed(message) => Err(Error::InvalidInput(message.clone())),
                State::Identical => {
                    report.unchanged += 1;
                    Ok(())
                }
                State::Merge { merged, .. } => {
                    store.write(&row.name, merged, keyring, trusted).map(|()| {
                        report.merged += 1;
                    })
                }
                State::Conflict {
                    imported,
                    use_imported: true,
                    ..
                } => store
                    .write(&row.name, imported, keyring, trusted)
                    .map(|()| {
                        report.replaced += 1;
                    }),
                State::Conflict {
                    existing,
                    keep,
                    use_imported: false,
                    ..
                } => {
                    if keep == existing {
                        report.unchanged += 1;
                        Ok(())
                    } else {
                        store.write(&row.name, keep, keyring, trusted).map(|()| {
                            report.merged += 1;
                        })
                    }
                }
            };
            if let Err(e) = outcome {
                report.failed.push((row.name.clone(), e.to_string()));
            }
        }
        self.wipe();
        report
    }

    /// Drop every parsed row (the secrets are zeroized as they drop).
    pub fn wipe(&mut self) {
        self.rows.clear();
    }

    /// The commit message for an import that wrote `count` entries.
    pub fn commit_message(&self, count: usize) -> String {
        let noun = if count == 1 { "entry" } else { "entries" };
        format!("Import {count} {noun} from {}", self.source)
    }
}
