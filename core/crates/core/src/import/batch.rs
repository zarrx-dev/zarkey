//! One import in progress: named items, what is new and what exists already, how the
//! duplicates were resolved, and the write into the store.

use std::collections::{HashMap, HashSet};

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
    /// Encrypt usernames: the site has entries, and only reading them tells whether this account
    /// is one of them.
    Unchecked,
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
    /// The store's entry names when the import started.
    existing: Vec<String>,
    /// The caller chose the names, so they stay as they are.
    caller_named: bool,
    encrypt_names: bool,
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
            false,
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
        Batch::build(source, named, skipped, existing_names, true)
    }

    fn build(
        source: &str,
        named: Vec<(String, ImportItem)>,
        skipped: usize,
        existing_names: &[String],
        caller_named: bool,
    ) -> Batch {
        let (names, items): (Vec<String>, Vec<ImportItem>) = named.into_iter().unzip();
        let rows = items
            .into_iter()
            .map(|item| Row {
                name: String::new(),
                entry: item.to_entry(),
                state: State::New,
                item,
            })
            .collect();
        let mut batch = Batch {
            source: source.to_owned(),
            skipped,
            rows,
            existing: existing_names.to_vec(),
            caller_named,
            encrypt_names: false,
        };
        batch.sort_by_name(names);
        batch
    }

    /// Give each row its name and sort it against the store's names.
    fn sort_by_name(&mut self, names: Vec<String>) {
        let statuses = plan::classify(&names, &self.existing);
        let stored = plan::stored_names(&names, &self.existing);
        for (((row, name), status), stored) in
            self.rows.iter_mut().zip(names).zip(statuses).zip(stored)
        {
            row.state = match status {
                Status::New => State::New,
                Status::Duplicate => State::Unresolved,
            };
            // A duplicate goes by the stored spelling, so reads and writes hit that entry.
            row.name = stored.unwrap_or(name);
        }
    }

    /// Keep usernames inside the entries and out of their names: new rows are named for the
    /// site and written with a `username:` line. Changing it starts the comparison over, so
    /// `resolve` and the conflict choices have to be done again. Names chosen by the caller
    /// (`with_names`) stay; only the line written differs.
    pub fn set_encrypt_names(&mut self, on: bool) {
        if on == self.encrypt_names {
            return;
        }
        self.encrypt_names = on;
        if self.caller_named {
            return;
        }
        if on {
            self.name_privately();
        } else {
            for row in &mut self.rows {
                row.entry = row.item.to_entry();
            }
            let items: Vec<ImportItem> = self.rows.iter().map(|r| r.item.clone()).collect();
            self.sort_by_name(naming::unique_names(&items));
        }
    }

    fn name_privately(&mut self) {
        for row in &mut self.rows {
            // An address taken from the title is compared as the username, so a merge adds it.
            if row.item.title_account().is_some() {
                row.entry = row.item.to_named_entry();
            }
            row.state = if candidates(&self.existing, &row.item).is_empty() {
                State::New
            } else {
                State::Unchecked
            };
        }
        self.number_new_rows();
    }

    /// Names for the rows that will be added: free in the store and in this import, ignoring
    /// case.
    fn number_new_rows(&mut self) {
        let mut taken: HashSet<String> = self.existing.iter().map(|n| n.to_lowercase()).collect();
        for row in &mut self.rows {
            if matches!(row.state, State::New | State::Unchecked) {
                let (folder, leaf) = naming::private_name(&row.item);
                row.name = naming::make_unique(format!("{folder}/{leaf}"), &mut taken);
            }
        }
    }

    /// Whether `resolve` has entries to read before it is known which rows are new. Only with
    /// encrypted usernames; otherwise `duplicate_names` tells.
    pub fn needs_compare(&self) -> bool {
        self.rows
            .iter()
            .any(|r| matches!(r.state, State::Unchecked))
    }

    /// The source name, for the commit message.
    pub fn source(&self) -> &str {
        &self.source
    }

    /// Rows that need `resolve` first count as new until then.
    pub fn counts(&self) -> BatchCounts {
        let duplicates = self
            .rows
            .iter()
            .filter(|r| !matches!(r.state, State::New | State::Unchecked))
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
            .filter(|r| !matches!(r.state, State::New | State::Unchecked))
            .map(|r| r.name.clone())
            .collect()
    }

    /// Read each duplicate with `read` (which decrypts the stored entry) and work out how it
    /// combines with the import. A duplicate that cannot be read is listed and left alone;
    /// calling again tries those again.
    ///
    /// With encrypted usernames the stored entry is found by its username instead of its name:
    /// the entries of the row's site folder are read (no others).
    pub fn resolve(&mut self, read: &mut dyn FnMut(&str) -> Result<Entry>) -> ResolveSummary {
        if self.encrypt_names && !self.caller_named {
            self.resolve_by_account(read);
        } else {
            for row in &mut self.rows {
                if !matches!(row.state, State::Unresolved | State::Failed(_)) {
                    continue;
                }
                row.state = match read(&row.name) {
                    Err(e) => State::Failed(e.to_string()),
                    Ok(existing) => combine(existing, &row.entry),
                };
            }
        }
        self.summary()
    }

    fn resolve_by_account(&mut self, read: &mut dyn FnMut(&str) -> Result<Entry>) {
        for row in &mut self.rows {
            if matches!(row.state, State::Failed(_)) {
                row.state = State::Unchecked;
            }
        }
        // A stored entry stands for one row only.
        let mut claimed: HashSet<String> = self
            .rows
            .iter()
            .filter(|r| {
                matches!(
                    r.state,
                    State::Identical | State::Merge { .. } | State::Conflict { .. }
                )
            })
            .map(|r| r.name.clone())
            .collect();
        let mut stored: HashMap<String, std::result::Result<Entry, String>> = HashMap::new();
        // Rows that are the same as an entry take it first, so a second password for the same
        // account is the one that gets compared or added.
        for only_identical in [true, false] {
            for row in &mut self.rows {
                if !matches!(row.state, State::Unchecked) {
                    continue;
                }
                let (_, leaf) = naming::private_name(&row.item);
                for path in candidates(&self.existing, &row.item) {
                    if claimed.contains(path) {
                        continue;
                    }
                    let entry = stored
                        .entry(path.clone())
                        .or_insert_with(|| read(path).map_err(|e| e.to_string()));
                    let user = row.item.account();
                    let inside = entry.as_ref().ok().and_then(username_inside);
                    let file = path.rsplit_once('/').map(|(_, file)| file);
                    let same = if user.is_empty() {
                        // Nothing names the account: the entry must be the same, or be named
                        // as this row would be.
                        inside.is_none()
                            && (only_identical
                                || file.is_none_or(|f| !is_suggested(f) && same_text(f, &leaf)))
                    } else {
                        match inside {
                            Some(inside) => same_text(inside, user),
                            None => {
                                file.is_some_and(|f| {
                                    !is_suggested(f) && same_text(f, &naming::safe_part(user))
                                })
                                // The same login saved without the address the title has.
                                || row.item.title_account().is_some()
                                    && entry.as_ref().is_ok_and(|e| {
                                        matches!(
                                            combine(e.clone(), &row.item.to_entry()),
                                            State::Identical
                                        )
                                    })
                            }
                        }
                    };
                    if !same {
                        continue;
                    }
                    let state = match entry {
                        Ok(existing) => combine(existing.clone(), &row.entry),
                        Err(message) => State::Failed(message.clone()),
                    };
                    if only_identical && !matches!(state, State::Identical) {
                        continue;
                    }
                    claimed.insert(path.clone());
                    row.name = path.clone();
                    row.state = state;
                    break;
                }
            }
        }
        for row in &mut self.rows {
            if matches!(row.state, State::Unchecked) {
                row.state = State::New;
            }
        }
        self.number_new_rows();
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
                State::New | State::Unresolved | State::Unchecked => {}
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
                State::New => {
                    let named = self.encrypt_names.then(|| row.item.to_named_entry());
                    let entry = named.as_ref().unwrap_or(&row.entry);
                    store.add(&row.name, entry, keyring, trusted).map(|()| {
                        report.added += 1;
                    })
                }
                State::Unresolved | State::Unchecked => {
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

/// How the stored entry and the imported one combine.
fn combine(existing: Entry, imported: &Entry) -> State {
    match plan::resolve_duplicate(&existing, imported) {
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
    }
}

/// The stored entries that may hold this login, with encrypted usernames.
fn candidates<'a>(existing: &'a [String], item: &ImportItem) -> Vec<&'a String> {
    let (folder, _) = naming::private_name(item);
    let mut found: Vec<&'a String> = in_site(existing, &folder).collect();
    // Without a URL, a login titled with its address may be stored under that address.
    if item.title_account().is_some() && naming::host_of(&item.url).is_none() {
        found.extend(in_site(existing, &naming::safe_part(&item.title)));
    }
    found
}

/// The entries directly in a site's folder, and the site's own entry (`folder.gpg`).
fn in_site<'a>(existing: &'a [String], folder: &str) -> impl Iterator<Item = &'a String> {
    let folder = folder.to_lowercase();
    existing.iter().filter(move |name| {
        let name = name.to_lowercase();
        name == folder
            || name
                .rsplit_once('/')
                .is_some_and(|(parent, _)| parent == folder)
    })
}

/// The username an entry holds, under any of the keys it may be spelled with.
fn username_inside(entry: &Entry) -> Option<&str> {
    ["login", "username", "user"]
        .iter()
        .filter_map(|key| entry.field(key))
        .map(str::trim)
        .find(|value| !value.is_empty())
}

/// `login`, `login-2`, ...: a file name that says nothing about the account.
fn is_suggested(file: &str) -> bool {
    let file = file.to_lowercase();
    file.strip_prefix("login").is_some_and(|rest| {
        rest.is_empty()
            || rest
                .strip_prefix('-')
                .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
    })
}

fn same_text(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}
