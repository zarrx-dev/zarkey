//! An import against a real (temporary) store: new, identical, merged and conflicting
//! entries, and codes attached to existing logins.

use zarkey_core::{
    Entry, Keyring, Store,
    import::{Batch, ImportItem, csv},
    keys::{self, GeneratedKey},
    store::Recipient,
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

const PASS: &str = "pw";

struct Fixture {
    _dir: tempfile::TempDir,
    store: Store,
    public: Keyring,
    secret: Keyring,
}

fn fixture(existing: &[(&str, &str)]) -> Result<Fixture, Box<dyn std::error::Error>> {
    let key: GeneratedKey = keys::generate_key("Own <own@zarkey.test>", PASS)?;
    let dir = tempfile::tempdir()?;
    let store = Store::create(
        dir.path().join("s"),
        &[Recipient {
            fingerprint: key.fingerprint.clone(),
            public_key: key.public_key.clone(),
        }],
        None,
    )?;
    let mut public = Keyring::new();
    store.load_public_keys(&mut public)?;
    let mut secret = Keyring::new();
    store.load_public_keys(&mut secret)?;
    secret.set_secret_key(key.secret_key.as_bytes())?;
    for (name, text) in existing {
        store.add(name, &Entry::parse(text), &public, None)?;
    }
    Ok(Fixture {
        _dir: dir,
        store,
        public,
        secret,
    })
}

fn read(fx: &Fixture, name: &str) -> String {
    fx.store
        .read(name, &fx.secret, PASS)
        .unwrap()
        .serialize()
        .to_string()
}

fn chrome_items() -> Vec<ImportItem> {
    let data = std::fs::read(format!(
        "{}/tests/fixtures/import/chrome.csv",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap();
    csv::parse(&data).unwrap().items
}

fn existing_entries() -> [(&'static str, &'static str); 3] {
    [
        // Same as the import.
        (
            "example.com/alice@example.com",
            "fake-pass-1\nlogin: alice@example.com\nurl: https://www.example.com/login\nnotes: |\n  Line one\n  Line two\n",
        ),
        // A different password, no url.
        (
            "mail.example.com/alice@example.com",
            "other-pw\nlogin: alice@example.com\n",
        ),
        // No login.
        ("My Bank/alice", "fake-pass-3\n"),
    ]
}

#[test]
fn new_identical_merged_and_conflicting() -> TestResult {
    let fx = fixture(&existing_entries())?;
    let mut batch = Batch::new("Chrome", chrome_items(), 0, &fx.store.list()?);

    let counts = batch.counts();
    assert_eq!((counts.total, counts.new, counts.duplicates), (4, 1, 3));
    assert_eq!(batch.duplicate_names().len(), 3);

    let summary = batch.resolve(&mut |name| fx.store.read(name, &fx.secret, PASS));
    assert_eq!(summary.identical, ["example.com/alice@example.com"]);
    assert_eq!(summary.merged, ["My Bank/alice"]);
    assert_eq!(summary.conflicts.len(), 1);
    assert_eq!(
        summary.conflicts[0].name,
        "mail.example.com/alice@example.com"
    );
    assert_eq!(summary.conflicts[0].keys, ["password"]);
    assert!(summary.failed.is_empty());
    // Merges and conflicts are existing names: `new` stays the names not in the store.
    let after = batch.counts();
    assert_eq!((after.new, after.duplicates), (1, 3));

    let detail = batch
        .conflict_detail("mail.example.com/alice@example.com")
        .expect("a conflict");
    assert_eq!(detail.differing.len(), 1);
    assert_eq!(detail.differing[0].0, "password");
    assert_eq!(detail.differing[0].1, "other-pw");
    assert_eq!(
        detail.added,
        [("url".to_owned(), "https://mail.example.com".to_owned())]
    );
    assert!(batch.conflict_detail("My Bank/alice").is_none());

    // Default: keep the current password, still take the url the store lacked.
    let report = batch.apply(&fx.store, &fx.public, None);
    assert_eq!(
        (
            report.added,
            report.merged,
            report.replaced,
            report.unchanged
        ),
        (1, 2, 0, 1)
    );
    assert!(report.failed.is_empty(), "{:?}", report.failed);
    assert_eq!(
        batch.commit_message(report.written()),
        "Import 3 entries from Chrome"
    );

    assert_eq!(
        read(&fx, "example.com/alice@example.com-2"),
        "fake-pass-4\nlogin: alice@example.com\nurl: https://example.com\n"
    );
    assert_eq!(
        read(&fx, "mail.example.com/alice@example.com"),
        "other-pw\nlogin: alice@example.com\nurl: https://mail.example.com\n"
    );
    assert_eq!(read(&fx, "My Bank/alice"), "fake-pass-3\nlogin: alice\n");
    // The rows are gone after the write.
    assert_eq!(batch.counts().total, 0);
    Ok(())
}

#[test]
fn a_conflict_can_use_the_imported_values() -> TestResult {
    let fx = fixture(&existing_entries())?;
    let mut batch = Batch::new("Chrome", chrome_items(), 0, &fx.store.list()?);
    batch.resolve(&mut |name| fx.store.read(name, &fx.secret, PASS));
    assert!(batch.choose("mail.example.com/alice@example.com", true));
    assert!(!batch.choose("My Bank/alice", true));

    let report = batch.apply(&fx.store, &fx.public, None);
    assert_eq!((report.added, report.merged, report.replaced), (1, 1, 1));
    assert_eq!(
        read(&fx, "mail.example.com/alice@example.com"),
        "fake-pass-2\nlogin: alice@example.com\nurl: https://mail.example.com\n"
    );
    Ok(())
}

#[test]
fn choose_all_and_unresolved_duplicates() -> TestResult {
    let fx = fixture(&existing_entries())?;
    let mut batch = Batch::new("Chrome", chrome_items(), 0, &fx.store.list()?);
    // Never resolved: duplicates are left alone, new entries still go in.
    let report = batch.apply(&fx.store, &fx.public, None);
    assert_eq!(
        (report.added, report.unresolved, report.written()),
        (1, 3, 1)
    );
    assert_eq!(read(&fx, "My Bank/alice"), "fake-pass-3\n");

    let fx = fixture(&existing_entries())?;
    let mut batch = Batch::new("Chrome", chrome_items(), 0, &fx.store.list()?);
    batch.resolve(&mut |name| fx.store.read(name, &fx.secret, PASS));
    batch.choose_all(true);
    let report = batch.apply(&fx.store, &fx.public, None);
    assert_eq!(report.replaced, 1);
    Ok(())
}

#[test]
fn an_unreadable_duplicate_is_listed_and_left_alone() -> TestResult {
    let fx = fixture(&existing_entries())?;
    let mut batch = Batch::new("Chrome", chrome_items(), 0, &fx.store.list()?);
    let summary = batch.resolve(&mut |name| {
        if name == "My Bank/alice" {
            Err(zarkey_core::Error::NotForThisKey { key_ids: vec![] })
        } else {
            fx.store.read(name, &fx.secret, PASS)
        }
    });
    assert_eq!(summary.failed.len(), 1);
    assert_eq!(summary.failed[0].0, "My Bank/alice");
    let report = batch.apply(&fx.store, &fx.public, None);
    assert_eq!(report.failed.len(), 1);
    assert_eq!(read(&fx, "My Bank/alice"), "fake-pass-3\n");
    Ok(())
}

#[test]
fn a_code_is_attached_to_an_existing_login() -> TestResult {
    let fx = fixture(&[
        ("github.com/me", "pw\nlogin: me\n"),
        (
            "example.com/me",
            "pw\nlogin: me\notpauth://totp/x?secret=JBSWY3DPEHPK3PXP\n",
        ),
    ])?;
    let with_code = |uri: &str| {
        let mut item = ImportItem::new("", "", "", "");
        item.otp_uri = Some(uri.to_owned().into());
        item
    };
    let named = vec![
        (
            "github.com/me".to_owned(),
            with_code("otpauth://totp/GitHub:me?secret=KRSXG5CTMVRXEZLU&issuer=GitHub"),
        ),
        (
            "example.com/me".to_owned(),
            with_code("otpauth://totp/x?secret=KRSXG5CTMVRXEZLU"),
        ),
        (
            "example.com/me".to_owned(),
            with_code("otpauth://totp/y?secret=KRSXG5CTMVRXEZLU"),
        ),
        (
            "dropbox/me@example.com".to_owned(),
            with_code("otpauth://totp/Dropbox:me?secret=KRSXG5CTMVRXEZLU"),
        ),
    ];
    let mut batch = Batch::with_names("Google Authenticator", named, &fx.store.list()?);
    assert_eq!(batch.counts().skipped, 1);
    let summary = batch.resolve(&mut |name| fx.store.read(name, &fx.secret, PASS));
    assert_eq!(summary.merged, ["github.com/me"]);
    assert_eq!(summary.conflicts[0].keys, ["otp"]);

    batch.choose("example.com/me", true);
    let report = batch.apply(&fx.store, &fx.public, None);
    assert_eq!((report.added, report.merged, report.replaced), (1, 1, 1));
    assert_eq!(
        read(&fx, "github.com/me"),
        "pw\nlogin: me\notpauth://totp/GitHub:me?secret=KRSXG5CTMVRXEZLU&issuer=GitHub\n"
    );
    assert!(read(&fx, "example.com/me").contains("KRSXG5CTMVRXEZLU"));
    // A codes-only entry has an empty password line.
    assert_eq!(
        read(&fx, "dropbox/me@example.com"),
        "\notpauth://totp/Dropbox:me?secret=KRSXG5CTMVRXEZLU\n"
    );
    Ok(())
}

#[test]
fn name_differing_only_in_case_goes_to_the_stored_entry() -> TestResult {
    let fx = fixture(&[("example.com/me", "pw\nlogin: me\n")])?;
    let mut item = ImportItem::new("", "", "", "");
    item.otp_uri = Some("otpauth://totp/x?secret=KRSXG5CTMVRXEZLU".to_owned().into());
    let named = vec![("Example.com/Me".to_owned(), item)];
    let mut batch = Batch::with_names("Google Authenticator", named, &fx.store.list()?);
    assert_eq!(batch.duplicate_names(), ["example.com/me"]);

    // The read is for the stored spelling, not the imported one.
    let mut asked = Vec::new();
    let summary = batch.resolve(&mut |name| {
        asked.push(name.to_owned());
        fx.store.read(name, &fx.secret, PASS)
    });
    assert_eq!(asked, ["example.com/me"]);
    assert_eq!(summary.merged, ["example.com/me"]);

    let report = batch.apply(&fx.store, &fx.public, None);
    assert_eq!(report.merged, 1);
    assert!(report.failed.is_empty(), "{:?}", report.failed);
    assert!(read(&fx, "example.com/me").contains("KRSXG5CTMVRXEZLU"));
    Ok(())
}
