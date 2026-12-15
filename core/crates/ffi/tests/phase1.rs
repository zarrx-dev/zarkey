//! The Phase 1 FFI functions called the way the app calls them (plain Rust, no bindings).

use std::{
    future::Future,
    sync::{Arc, Mutex},
};

use zarkey_ffi::{
    CharsGeneratorOptions, ClearClipboard, EntryView, FfiError, GeneratorMode, ProgressListener,
    RecipientInput, Theme, WordSeparator, WordsGeneratorOptions,
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn block_on<F: Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread()
        .build()
        .expect("runtime")
        .block_on(future)
}

fn kind(e: &FfiError) -> &str {
    match e {
        FfiError::Core { kind, .. } => kind,
    }
}

struct Recorder(Mutex<Vec<(u32, u32)>>);

impl ProgressListener for Recorder {
    fn on_progress(&self, done: u32, total: u32) {
        self.0.lock().expect("lock").push((done, total));
    }
}

fn entry(password: &str) -> EntryView {
    EntryView {
        password: password.to_owned(),
        login: Some("me".to_owned()),
        url: None,
        otp_uri: None,
        fields: vec![],
        notes: vec![],
        raw: String::new(),
    }
}

#[test]
fn key_store_entries_and_reencrypt_through_the_ffi() -> TestResult {
    block_on(async {
        let tmp = tempfile::tempdir()?;
        let dir = tmp.path().join("store").display().to_string();

        let key = zarkey_ffi::generate_key("Ffi <ffi@zarkey.test>".into(), "pw".into()).await?;
        let second = zarkey_ffi::generate_key("Two <two@zarkey.test>".into(), "pw2".into()).await?;
        assert_eq!(key.fingerprint.len(), 40);
        assert_eq!(
            zarkey_ffi::public_key_fingerprint(key.public_key.clone())?,
            key.fingerprint
        );

        let err = zarkey_ffi::import_secret_key(key.secret_key.clone(), "nope".into())
            .await
            .err()
            .ok_or("accepted")?;
        assert_eq!(kind(&err), "wrong-passphrase");
        let imported = zarkey_ffi::import_secret_key(key.secret_key.clone(), "pw".into()).await?;
        assert_eq!(imported.fingerprint, key.fingerprint);

        zarkey_ffi::create_store(
            dir.clone(),
            vec![RecipientInput {
                fingerprint: key.fingerprint.clone(),
                public_key: key.public_key.clone(),
            }],
            true,
        )
        .await?;
        assert_eq!(
            zarkey_ffi::read_gpg_id(dir.clone(), "".into())?,
            std::slice::from_ref(&key.fingerprint)
        );
        let status = zarkey_ffi::sync_status(dir.clone())?;
        assert_eq!(
            (status.ahead, status.behind, status.has_upstream),
            (1, 0, false)
        );

        zarkey_ffi::add_entry(
            dir.clone(),
            "a/one".into(),
            entry("1"),
            key.secret_key.clone(),
            vec![key.fingerprint.clone()],
        )
        .await?;
        let err = zarkey_ffi::add_entry(
            dir.clone(),
            "a/one".into(),
            entry("x"),
            key.secret_key.clone(),
            vec![key.fingerprint.clone()],
        )
        .await
        .err()
        .ok_or("overwrote")?;
        assert_eq!(kind(&err), "already-exists");
        zarkey_ffi::rename_entry(dir.clone(), "a/one".into(), "b/c/two".into())?;
        assert_eq!(zarkey_ffi::list_entries(dir.clone())?, ["b/c/two"]);

        // Add a second recipient, then write_entry reaches both through .public-keys.
        let both = vec![key.fingerprint.clone(), second.fingerprint.clone()];
        zarkey_ffi::save_public_key(dir.clone(), second.public_key.clone())?;
        zarkey_ffi::write_gpg_id(
            dir.clone(),
            "".into(),
            vec![key.fingerprint.clone(), second.fingerprint.clone()],
        )?;
        zarkey_ffi::write_entry(
            dir.clone(),
            "b/new".into(),
            entry("2"),
            key.secret_key.clone(),
            both.clone(),
        )
        .await?;

        let recorder = Arc::new(Recorder(Mutex::new(Vec::new())));
        let report = zarkey_ffi::reencrypt_all(
            dir.clone(),
            key.secret_key.clone(),
            "pw".into(),
            both.clone(),
            recorder.clone(),
        )
        .await?;
        assert_eq!((report.total, report.succeeded), (2, 2));
        assert!(report.failed.is_empty());
        assert_eq!(*recorder.0.lock().expect("lock"), [(0, 2), (1, 2), (2, 2)]);
        let err = zarkey_ffi::reencrypt_all(
            dir.clone(),
            key.secret_key.clone(),
            "bad".into(),
            both,
            recorder,
        )
        .await
        .err()
        .ok_or("accepted")?;
        assert_eq!(kind(&err), "wrong-passphrase");

        // The second key reads what the first one wrote.
        let read = zarkey_ffi::read_entry(
            dir.clone(),
            "b/c/two".into(),
            vec![second.secret_key.clone()],
            "pw2".into(),
        )
        .await?;
        assert_eq!(read.password, "1");

        zarkey_ffi::delete_entry(dir.clone(), "b/new".into())?;
        assert_eq!(zarkey_ffi::list_entries(dir)?, ["b/c/two"]);
        Ok(())
    })
}

#[test]
fn new_entry_is_written_from_public_keys_only() -> TestResult {
    block_on(async {
        let tmp = tempfile::tempdir()?;
        let dir = tmp.path().join("store").display().to_string();
        let key = zarkey_ffi::generate_key("Own <own@zarkey.test>".into(), "pw".into()).await?;
        let second = zarkey_ffi::generate_key("Two <two@zarkey.test>".into(), "pw2".into()).await?;
        zarkey_ffi::create_store(
            dir.clone(),
            vec![RecipientInput {
                fingerprint: key.fingerprint.clone(),
                public_key: key.public_key.clone(),
            }],
            true,
        )
        .await?;
        zarkey_ffi::save_public_key(dir.clone(), second.public_key.clone())?;
        zarkey_ffi::write_gpg_id(
            dir.clone(),
            "".into(),
            vec![key.fingerprint.clone(), second.fingerprint.clone()],
        )?;

        // Only the public key of this device is given: no secret key, no passphrase.
        zarkey_ffi::add_entry_public(
            dir.clone(),
            "site/new".into(),
            entry("secret-1"),
            key.public_key.clone(),
            vec![second.fingerprint.clone()],
        )
        .await?;
        let err = zarkey_ffi::add_entry_public(
            dir.clone(),
            "site/new".into(),
            entry("other"),
            key.public_key.clone(),
            vec![second.fingerprint.clone()],
        )
        .await
        .err()
        .ok_or("overwrote")?;
        assert_eq!(kind(&err), "already-exists");

        // The owner and the other recipient both read it.
        let own = zarkey_ffi::read_entry(
            dir.clone(),
            "site/new".into(),
            vec![key.secret_key.clone()],
            "pw".into(),
        )
        .await?;
        assert_eq!(own.password, "secret-1");
        let other = zarkey_ffi::read_entry(
            dir.clone(),
            "site/new".into(),
            vec![second.secret_key.clone()],
            "pw2".into(),
        )
        .await?;
        assert_eq!(other.password, "secret-1");

        // A recipient whose key nobody holds still fails clearly.
        zarkey_ffi::write_gpg_id(dir.clone(), "".into(), vec!["nobody@zarkey.test".into()])?;
        let err = zarkey_ffi::add_entry_public(
            dir,
            "site/two".into(),
            entry("x"),
            key.public_key.clone(),
            vec![],
        )
        .await
        .err()
        .ok_or("accepted")?;
        assert_eq!(kind(&err), "recipient-not-found");
        Ok(())
    })
}

#[test]
fn one_entry_is_replaced_or_renamed_from_public_keys_only() -> TestResult {
    block_on(async {
        let tmp = tempfile::tempdir()?;
        let dir = tmp.path().join("store").display().to_string();
        let key = zarkey_ffi::generate_key("Own <own@zarkey.test>".into(), "pw".into()).await?;
        zarkey_ffi::create_store(
            dir.clone(),
            vec![RecipientInput {
                fingerprint: key.fingerprint.clone(),
                public_key: key.public_key.clone(),
            }],
            true,
        )
        .await?;
        for (path, password) in [
            ("site/new-1", "one"),
            ("site/taken", "taken"),
            ("keep", "keep"),
        ] {
            zarkey_ffi::add_entry_public(
                dir.clone(),
                path.into(),
                entry(password),
                key.public_key.clone(),
                vec![],
            )
            .await?;
        }
        let read = |path: &'static str| {
            let dir = dir.clone();
            let secret = key.secret_key.clone();
            async move { zarkey_ffi::read_entry(dir, path.into(), vec![secret], "pw".into()).await }
        };

        // Same path: the content is replaced.
        let mut corrected = entry("one");
        corrected.login = Some("bob".into());
        zarkey_ffi::replace_entry_public(
            dir.clone(),
            "site/new-1".into(),
            "site/new-1".into(),
            corrected.clone(),
            key.public_key.clone(),
            vec![],
        )
        .await?;
        assert_eq!(read("site/new-1").await?.login.as_deref(), Some("bob"));

        // Another path: written there, the old file is gone.
        zarkey_ffi::replace_entry_public(
            dir.clone(),
            "site/new-1".into(),
            "site/bob".into(),
            corrected.clone(),
            key.public_key.clone(),
            vec![],
        )
        .await?;
        assert_eq!(read("site/bob").await?.password, "one");
        let mut listed = zarkey_ffi::list_entries(dir.clone())?;
        listed.sort();
        assert_eq!(listed, ["keep", "site/bob", "site/taken"]);

        // A taken target is refused and nothing changes.
        let err = zarkey_ffi::replace_entry_public(
            dir.clone(),
            "site/bob".into(),
            "site/taken".into(),
            entry("clobber"),
            key.public_key.clone(),
            vec![],
        )
        .await
        .err()
        .ok_or("overwrote")?;
        assert_eq!(kind(&err), "already-exists");
        assert_eq!(read("site/taken").await?.password, "taken");
        assert_eq!(read("site/bob").await?.password, "one");

        // A missing entry is refused and nothing is created.
        let err = zarkey_ffi::replace_entry_public(
            dir.clone(),
            "site/missing".into(),
            "site/other".into(),
            entry("x"),
            key.public_key.clone(),
            vec![],
        )
        .await
        .err()
        .ok_or("created")?;
        assert_eq!(kind(&err), "not-found");
        assert_eq!(zarkey_ffi::list_entries(dir.clone())?.len(), 3);
        assert_eq!(read("keep").await?.password, "keep");
        Ok(())
    })
}

#[test]
fn otp_generator_ssh_and_settings_through_the_ffi() -> TestResult {
    let code = zarkey_ffi::totp_at(
        "otpauth://totp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ".into(),
        59,
    )?;
    assert_eq!(
        (
            code.code.as_str(),
            code.seconds_left,
            code.period,
            code.digits
        ),
        ("287082", 1, 30, 6)
    );
    assert!(zarkey_ffi::totp_now("otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ".into()).is_ok());
    let err = zarkey_ffi::totp_now("nonsense".into())
        .err()
        .ok_or("accepted")?;
    assert_eq!(kind(&err), "otp");

    let pw = zarkey_ffi::generate_password_chars(CharsGeneratorOptions {
        length: 24,
        letters: true,
        digits: true,
        symbols: false,
    })?;
    assert_eq!(pw.len(), 24);
    let err = zarkey_ffi::generate_password_chars(CharsGeneratorOptions {
        length: 4,
        letters: true,
        digits: true,
        symbols: true,
    })
    .err()
    .ok_or("accepted")?;
    assert_eq!(kind(&err), "invalid-input");
    let words = zarkey_ffi::generate_password_words(WordsGeneratorOptions {
        count: 5,
        separator: WordSeparator::Space,
        capitalize: true,
        add_number: false,
    })?;
    assert_eq!(words.split(' ').count(), 5);

    let ssh = zarkey_ffi::generate_ssh_key()?;
    assert!(ssh.public_key.starts_with("ssh-ed25519 "));
    assert!(ssh.private_key.contains("BEGIN OPENSSH PRIVATE KEY"));

    let tmp = tempfile::tempdir()?;
    let path = tmp.path().join("settings.json").display().to_string();
    let defaults = zarkey_ffi::load_settings(path.clone())?;
    assert_eq!(defaults, zarkey_ffi::default_settings());
    assert_eq!(defaults.lock_after, "5m");
    assert_eq!(defaults.request_timeout_secs, 60);
    let mut changed = defaults.clone();
    changed.theme = Theme::Dark;
    changed.clear_clipboard = ClearClipboard::Never;
    changed.generator.mode = GeneratorMode::Words;
    zarkey_ffi::save_settings(path.clone(), changed.clone())?;
    assert_eq!(zarkey_ffi::load_settings(path)?, changed);
    Ok(())
}

#[test]
fn trusted_keys_filter_saves_and_missing_entries_are_fixed_through_the_ffi() -> TestResult {
    block_on(async {
        let tmp = tempfile::tempdir()?;
        let dir = tmp.path().join("store").display().to_string();
        let own = zarkey_ffi::generate_key("Own <own@zarkey.test>".into(), "pw".into()).await?;
        let friend =
            zarkey_ffi::generate_key("Friend <f@zarkey.test>".into(), "pw2".into()).await?;
        zarkey_ffi::create_store(
            dir.clone(),
            vec![RecipientInput {
                fingerprint: own.fingerprint.clone(),
                public_key: own.public_key.clone(),
            }],
            true,
        )
        .await?;
        zarkey_ffi::add_entry_public(
            dir.clone(),
            "before".into(),
            entry("1"),
            own.public_key.clone(),
            vec![],
        )
        .await?;

        // Someone with push access adds a key to .gpg-id; the app has not trusted it yet.
        zarkey_ffi::save_public_key(dir.clone(), friend.public_key.clone())?;
        zarkey_ffi::write_gpg_id(
            dir.clone(),
            "".into(),
            vec![own.fingerprint.clone(), friend.fingerprint.clone()],
        )?;
        let described = zarkey_ffi::describe_recipients(dir.clone(), None)?;
        let seeded: Vec<Option<String>> = described.into_iter().map(|r| r.fingerprint).collect();
        assert_eq!(
            seeded,
            [
                Some(own.fingerprint.clone()),
                Some(friend.fingerprint.clone())
            ]
        );
        zarkey_ffi::write_entry(
            dir.clone(),
            "after".into(),
            entry("2"),
            own.secret_key.clone(),
            vec![own.fingerprint.clone()],
        )
        .await?;
        let read_as_friend = |path: &'static str| {
            let dir = dir.clone();
            let secret = friend.secret_key.clone();
            async move { zarkey_ffi::read_entry(dir, path.into(), vec![secret], "pw2".into()).await }
        };
        let err = read_as_friend("after").await.err().ok_or("readable")?;
        assert_eq!(kind(&err), "not-for-this-key");

        // Trusting the friend: "before" and "after" lack its key; re-encrypt only those.
        let trusted = vec![own.fingerprint.clone(), friend.fingerprint.clone()];
        let found = zarkey_ffi::entries_missing_key(dir.clone(), friend.fingerprint.clone(), None)?;
        assert_eq!(found.missing, ["after", "before"]);
        assert!(found.unreadable.is_empty());
        let recorder = Arc::new(Recorder(Mutex::new(Vec::new())));
        let report = zarkey_ffi::reencrypt_entries(
            dir.clone(),
            own.secret_key.clone(),
            "pw".into(),
            trusted,
            found.missing,
            recorder.clone(),
        )
        .await?;
        assert_eq!((report.total, report.succeeded), (2, 2));
        assert_eq!(*recorder.0.lock().expect("lock"), [(0, 2), (1, 2), (2, 2)]);
        assert!(
            zarkey_ffi::entries_missing_key(dir.clone(), friend.fingerprint.clone(), None)?
                .missing
                .is_empty()
        );
        assert_eq!(read_as_friend("after").await?.password, "2");

        // With nothing trusted but the own key, the friend is dropped again.
        zarkey_ffi::reencrypt_all(
            dir.clone(),
            own.secret_key.clone(),
            "pw".into(),
            vec![],
            recorder,
        )
        .await?;
        let err = read_as_friend("after").await.err().ok_or("readable")?;
        assert_eq!(kind(&err), "not-for-this-key");
        Ok(())
    })
}
