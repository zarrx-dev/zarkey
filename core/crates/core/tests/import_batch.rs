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

fn item(title: &str, url: &str, user: &str, password: &str) -> ImportItem {
    ImportItem::new(title, url, user, password)
}

fn private_batch(fx: &Fixture, items: Vec<ImportItem>) -> Result<Batch, zarkey_core::Error> {
    let mut batch = Batch::new("Chrome", items, 0, &fx.store.list()?);
    batch.set_encrypt_names(true);
    Ok(batch)
}

#[test]
fn private_names_come_from_the_title_or_are_suggested() -> TestResult {
    let fx = fixture(&[])?;
    let github = "https://www.github.com/login";
    let items = vec![
        item("GitHub work", github, "alex", "fake-1"),
        item("github.com", github, "sam", "fake-2"),
        item("WWW.GitHub.com", github, "kim", "fake-3"),
        item("https://github.com/", github, "lee", "fake-4"),
        item("", github, "", "fake-5"),
        item("alex", github, "Alex", "fake-6"),
        item(
            "GitHub (dev@example.com)",
            github,
            "dev@example.com",
            "fake-7",
        ),
        item("a/b: c", github, "amy", "fake-8"),
        item("github WORK", github, "bob", "fake-9"),
        item("My Bank", "", "joe", "fake-10"),
        item("", "", "joe", "fake-11"),
        item("joe", "", "joe", "fake-12"),
    ];
    let batch = private_batch(&fx, items)?;
    assert_eq!(
        batch.names(),
        [
            "github.com/GitHub work",
            "github.com/login",
            "github.com/login-2",
            "github.com/login-3",
            "github.com/login-4",
            "github.com/login-5",
            "github.com/login-6",
            "github.com/a_b_ c",
            "github.com/github WORK-2",
            "My Bank/login",
            "unnamed/login",
            "unnamed/login-2",
        ]
    );
    assert!(!batch.needs_compare());
    assert_eq!(batch.counts().new, 12);
    Ok(())
}

#[test]
fn private_names_avoid_the_store_and_write_the_username_inside() -> TestResult {
    let fx = fixture(&[])?;
    let mut batch = private_batch(
        &fx,
        vec![
            item("", "https://example.com", "alex@example.com", "fake-1"),
            item("", "https://example.com", "", "fake-2"),
        ],
    )?;
    // Taken between the preview and the write: nothing is overwritten.
    fx.store
        .add("other/thing", &Entry::parse("x\n"), &fx.public, None)?;
    let report = batch.apply(&fx.store, &fx.public, None);
    assert_eq!(report.added, 2);
    assert_eq!(
        read(&fx, "example.com/login"),
        "fake-1\nusername: alex@example.com\nurl: https://example.com\n"
    );
    assert_eq!(
        read(&fx, "example.com/login-2"),
        "fake-2\nurl: https://example.com\n"
    );
    assert!(fx.store.list()?.iter().all(|n| !n.contains("alex")));
    assert_eq!(
        batch.commit_message(report.written()),
        "Import 2 entries from Chrome"
    );
    Ok(())
}

#[test]
fn switching_encrypted_names_off_and_on_gives_the_same() -> TestResult {
    let fx = fixture(&existing_entries())?;
    let plain = Batch::new("Chrome", chrome_items(), 0, &fx.store.list()?);
    let once = private_batch(&fx, chrome_items())?;

    let mut batch = private_batch(&fx, chrome_items())?;
    batch.set_encrypt_names(false);
    assert_eq!(batch.names(), plain.names());
    assert_eq!(batch.counts(), plain.counts());
    assert!(!batch.needs_compare());
    batch.set_encrypt_names(true);
    assert_eq!(batch.names(), once.names());
    assert_eq!(batch.counts(), once.counts());
    assert_eq!(batch.needs_compare(), once.needs_compare());

    // Off again, after reading: the usual comparison, with the usual lines.
    batch.resolve(&mut |name| fx.store.read(name, &fx.secret, PASS));
    batch.set_encrypt_names(false);
    assert_eq!(batch.summary(), Default::default());
    batch.resolve(&mut |name| fx.store.read(name, &fx.secret, PASS));
    batch.apply(&fx.store, &fx.public, None);
    assert_eq!(
        read(&fx, "example.com/alice@example.com-2"),
        "fake-pass-4\nlogin: alice@example.com\nurl: https://example.com\n"
    );
    Ok(())
}

#[test]
fn an_account_under_an_encrypted_name_is_found_after_reading() -> TestResult {
    let fx = fixture(&[
        (
            "example.com/login",
            "fake-1\nusername: alex\nurl: https://example.com\n",
        ),
        ("example.com/login-2", "old\nuser: Sam\n"),
        ("example.com/kim", "fake-3\nurl: https://example.com\n"),
        ("example.com/login-3", "fake-4\n"),
        ("unrelated.com/login", "fake-5\nusername: alex\n"),
    ])?;
    let url = "https://example.com";
    let mut batch = private_batch(
        &fx,
        vec![
            item("", url, "alex", "fake-1"),
            item("", url, "sam", "new"),
            item("", url, "kim", "fake-3"),
            item("", url, "lee", "fake-6"),
            // A second password for an account the store has once.
            item("", url, "alex", "other"),
        ],
    )?;
    // Before reading, nothing counts as a duplicate and nothing would be written.
    assert!(batch.needs_compare());
    assert_eq!((batch.counts().new, batch.counts().duplicates), (5, 0));
    assert!(batch.duplicate_names().is_empty());

    let mut read_names = Vec::new();
    let summary = batch.resolve(&mut |name| {
        read_names.push(name.to_owned());
        fx.store.read(name, &fx.secret, PASS)
    });
    assert!(read_names.iter().all(|n| n.starts_with("example.com/")));
    assert_eq!(read_names.len(), 4);
    assert_eq!(summary.identical, ["example.com/login"]);
    // Its file name is the username; the line is added, as without encrypted usernames.
    assert_eq!(summary.merged, ["example.com/kim"]);
    assert_eq!(summary.conflicts.len(), 1);
    assert_eq!(summary.conflicts[0].name, "example.com/login-2");
    assert_eq!(summary.conflicts[0].keys, ["password", "login"]);
    assert!(!batch.needs_compare());
    assert_eq!((batch.counts().new, batch.counts().duplicates), (2, 3));

    assert!(batch.choose("example.com/login-2", true));
    let report = batch.apply(&fx.store, &fx.public, None);
    assert_eq!(
        (
            report.added,
            report.merged,
            report.replaced,
            report.unchanged
        ),
        (2, 1, 1, 1)
    );
    assert!(read(&fx, "example.com/login-2").starts_with("new\nuser: sam\n"));
    // The new rows take the free numbers.
    assert_eq!(
        read(&fx, "example.com/login-4"),
        "fake-6\nusername: lee\nurl: https://example.com\n"
    );
    assert_eq!(
        read(&fx, "example.com/login-5"),
        "other\nusername: alex\nurl: https://example.com\n"
    );
    Ok(())
}

#[test]
fn importing_the_same_file_again_with_encrypted_names_adds_nothing() -> TestResult {
    let fx = fixture(&[])?;
    let items = || {
        vec![
            item("GitHub work", "https://github.com", "alex", "fake-1"),
            item("", "https://github.com", "sam", "fake-2"),
            item("", "https://github.com", "", "fake-3"),
            item("My Bank", "", "joe", "fake-4"),
        ]
    };
    private_batch(&fx, items())?.apply(&fx.store, &fx.public, None);
    let before = fx.store.list()?;

    let mut batch = private_batch(&fx, items())?;
    let summary = batch.resolve(&mut |name| fx.store.read(name, &fx.secret, PASS));
    assert_eq!(summary.identical.len(), 4);
    let report = batch.apply(&fx.store, &fx.public, None);
    assert_eq!((report.written(), report.unchanged), (0, 4));
    assert_eq!(fx.store.list()?, before);
    Ok(())
}

/// Logins without a username whose title is an email address, with and without a URL.
fn address_titles() -> Vec<ImportItem> {
    vec![
        item("alex@mail.test", "https://github.com", "", "fake-1"),
        item("kim@mail.test", "", "", "fake-2"),
    ]
}

#[test]
fn an_address_as_the_title_is_written_inside_as_the_username() -> TestResult {
    let fx = fixture(&[])?;
    private_batch(&fx, address_titles())?.apply(&fx.store, &fx.public, None);
    assert_eq!(
        read(&fx, "github.com/login"),
        "fake-1\nusername: alex@mail.test\nurl: https://github.com\n"
    );
    assert_eq!(
        read(&fx, "unnamed/login"),
        "fake-2\nusername: kim@mail.test\n"
    );

    // The same file again adds nothing.
    let before = fx.store.list()?;
    let mut batch = private_batch(&fx, address_titles())?;
    let summary = batch.resolve(&mut |name| fx.store.read(name, &fx.secret, PASS));
    assert_eq!(summary.identical.len(), 2);
    let report = batch.apply(&fx.store, &fx.public, None);
    assert_eq!((report.written(), report.unchanged), (0, 2));
    assert_eq!(fx.store.list()?, before);
    Ok(())
}

#[test]
fn a_login_stored_without_the_address_gets_it_and_no_second_entry() -> TestResult {
    let fx = fixture(&[])?;
    Batch::new("Chrome", address_titles(), 0, &fx.store.list()?).apply(&fx.store, &fx.public, None);
    let before = fx.store.list()?;

    let mut batch = private_batch(&fx, address_titles())?;
    let summary = batch.resolve(&mut |name| fx.store.read(name, &fx.secret, PASS));
    assert_eq!(summary.merged, ["github.com", "kim@mail.test"]);
    let report = batch.apply(&fx.store, &fx.public, None);
    assert_eq!((report.added, report.merged), (0, 2));
    assert!(read(&fx, "github.com").contains("username: alex@mail.test\n"));
    assert!(read(&fx, "kim@mail.test").contains("username: kim@mail.test\n"));
    assert_eq!(fx.store.list()?, before);
    Ok(())
}

#[test]
fn switching_encrypted_names_off_drops_the_address_line() -> TestResult {
    let fx = fixture(&[("github.com", "fake-1\nurl: https://github.com\n")])?;
    let mut batch = private_batch(&fx, address_titles())?;
    batch.set_encrypt_names(false);
    let summary = batch.resolve(&mut |name| fx.store.read(name, &fx.secret, PASS));
    assert_eq!(summary.identical, ["github.com"]);
    assert!(summary.merged.is_empty());
    batch.apply(&fx.store, &fx.public, None);
    assert_eq!(read(&fx, "kim@mail.test"), "fake-2\n");
    Ok(())
}

#[test]
fn unreadable_entries_match_by_file_name_only() -> TestResult {
    let fx = fixture(&[("example.com/alex", "a\n"), ("example.com/login", "b\n")])?;
    let url = "https://example.com";
    let mut batch = private_batch(
        &fx,
        vec![item("", url, "alex", "x"), item("", url, "sam", "y")],
    )?;
    let summary = batch.resolve(&mut |_| Err(zarkey_core::Error::NoSecretKey));
    assert_eq!(summary.failed.len(), 1);
    assert_eq!(summary.failed[0].0, "example.com/alex");
    assert_eq!(batch.names()[1], "example.com/login-2");
    // Reading again tries it again.
    let summary = batch.resolve(&mut |name| fx.store.read(name, &fx.secret, PASS));
    assert!(summary.failed.is_empty());
    assert_eq!(summary.conflicts.len(), 1);
    Ok(())
}

#[test]
fn codes_keep_their_names_and_write_a_username_line() -> TestResult {
    let fx = fixture(&[])?;
    let mut code = item("GitHub", "", "alex", "");
    code.otp_uri = Some("otpauth://totp/x?secret=KRSXG5CTMVRXEZLU".to_owned().into());
    let mut batch = Batch::with_names(
        "Aegis",
        vec![("github/login".to_owned(), code)],
        &fx.store.list()?,
    );
    batch.set_encrypt_names(true);
    assert_eq!(batch.names(), ["github/login"]);
    batch.apply(&fx.store, &fx.public, None);
    assert_eq!(
        read(&fx, "github/login"),
        "\nusername: alex\notpauth://totp/x?secret=KRSXG5CTMVRXEZLU\n"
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
