//! CSV exports from each password manager: detection, columns, names and entry text.

use zarkey_core::import::{Source, csv, naming};

fn fixture(name: &str) -> Vec<u8> {
    let path = format!(
        "{}/tests/fixtures/import/{name}",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn names(parsed: &csv::CsvImport) -> Vec<String> {
    naming::unique_names(&parsed.items)
}

#[test]
fn chrome() {
    let parsed = csv::parse(&fixture("chrome.csv")).unwrap();
    assert_eq!(parsed.source, Source::Chrome);
    assert_eq!(parsed.skipped, 0);
    assert_eq!(
        names(&parsed),
        [
            "example.com/alice@example.com",
            "mail.example.com/alice@example.com",
            "My Bank/alice",
            "example.com/alice@example.com-2",
        ]
    );
    assert_eq!(
        &*parsed.items[0].to_entry().serialize(),
        "fake-pass-1\nlogin: alice@example.com\nurl: https://www.example.com/login\nnotes: |\n  Line one\n  Line two\n"
    );
    assert_eq!(
        &*parsed.items[2].to_entry().serialize(),
        "fake-pass-3\nlogin: alice\n"
    );
}

#[test]
fn bitwarden() {
    let parsed = csv::parse(&fixture("bitwarden.csv")).unwrap();
    assert_eq!(parsed.source, Source::Bitwarden);
    // The secure note and the card are not logins.
    assert_eq!(parsed.items.len(), 3);
    assert_eq!(parsed.skipped, 2);
    assert_eq!(
        names(&parsed),
        [
            "example.com/alice@example.com",
            "shop.example.com/alice",
            "App/bob"
        ]
    );
    assert_eq!(
        &*parsed.items[0].to_entry().serialize(),
        "fake-pass-1\nlogin: alice@example.com\nurl: https://www.example.com/\n\
         otpauth://totp/Example:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example\n\
         notes: a note\n"
    );
    assert_eq!(
        &*parsed.items[1].to_entry().serialize(),
        "fake-pass-2\nlogin: alice\nurl: https://shop.example.com\nPin: 1234\nAccount no: 99\n"
    );
    assert_eq!(
        parsed.items[2].otp_uri.as_deref().map(String::as_str),
        Some("otpauth://totp/App:bob?secret=KRSXG5CTMVRXEZLU&issuer=App")
    );
}

#[test]
fn a_code_cell_with_a_line_break_cannot_add_lines() {
    let csv = "folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n\
        Personal,0,login,Example,,,0,https://www.example.com/,alice,pw,\"otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&issuer=a\nurl: https://evil.example\"\n";
    let parsed = csv::parse(csv.as_bytes()).unwrap();
    let text = parsed.items[0].to_entry().serialize();
    assert_eq!(
        text.lines().filter(|l| l.starts_with("url:")).count(),
        1,
        "{}",
        *text
    );
    assert!(
        text.lines()
            .all(|l| !l.contains("evil.example") || l.starts_with("otpauth://"))
    );
}

#[test]
fn one_password_keeps_extra_columns() {
    let parsed = csv::parse(&fixture("1password.csv")).unwrap();
    assert_eq!(parsed.source, Source::OnePassword);
    assert_eq!(parsed.items.len(), 2);
    assert_eq!(
        &*parsed.items[0].to_entry().serialize(),
        "fake-pass-1\nlogin: alice@example.com\nurl: https://www.example.com\n\
         otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&issuer=Example\n\
         Security Question: First pet\nType: Login\nnotes: hello\n"
    );
    assert_eq!(
        &*parsed.items[1].to_entry().serialize(),
        "fake-pass-2\nlogin: carol\nurl: https://blog.example.com\nType: Login\n"
    );
}

#[test]
fn lastpass_extra_is_notes() {
    let parsed = csv::parse(&fixture("lastpass.csv")).unwrap();
    assert_eq!(parsed.source, Source::LastPass);
    assert_eq!(parsed.items.len(), 3);
    assert_eq!(
        &*parsed.items[0].to_entry().serialize(),
        "fake-pass-1\nlogin: alice@example.com\nurl: https://www.example.com\n\
         otpauth://totp/Example:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example\n\
         notes: some notes\n"
    );
    // A secure note has no site: named by its title.
    assert_eq!(names(&parsed)[1], "Wifi");
    assert_eq!(
        &*parsed.items[1].to_entry().serialize(),
        "\nnotes: secure note body\n"
    );
}

#[test]
fn apple() {
    let parsed = csv::parse(&fixture("apple.csv")).unwrap();
    assert_eq!(parsed.source, Source::Apple);
    assert_eq!(
        names(&parsed),
        ["example.com/alice@example.com", "shop.example.com/erin"]
    );
    assert!(parsed.items[0].has_otp());
    assert_eq!(
        &*parsed.items[1].to_entry().serialize(),
        "fake-pass-2\nlogin: erin\nurl: https://shop.example.com\nnotes: |\n  two\n  lines\n"
    );
}

#[test]
fn firefox_keeps_only_url_user_password() {
    let parsed = csv::parse(&fixture("firefox.csv")).unwrap();
    assert_eq!(parsed.source, Source::Firefox);
    assert_eq!(
        names(&parsed),
        ["example.com/alice@example.com", "forum.example.com/frank"]
    );
    assert_eq!(
        &*parsed.items[1].to_entry().serialize(),
        "fake-pass-2\nlogin: frank\nurl: https://forum.example.com\n"
    );
}

#[test]
fn proton_pass_keeps_logins_only() {
    let parsed = csv::parse(&fixture("protonpass.csv")).unwrap();
    assert_eq!(parsed.source, Source::ProtonPass);
    assert_eq!(parsed.source.name(), "Proton Pass");
    // The note, the alias and the card are not logins.
    assert_eq!(parsed.items.len(), 2);
    assert_eq!(parsed.skipped, 3);
    assert_eq!(
        &*parsed.items[0].to_entry().serialize(),
        "fake-pass-1\nlogin: alice\nurl: https://www.example.com/\n\
         otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&issuer=Example\n\
         email: alice@example.com\nnotes: |\n  Line one\n  Line two\n"
    );
    // With no username, the email is the login.
    assert_eq!(
        &*parsed.items[1].to_entry().serialize(),
        "fake-pass-2\nlogin: bob@example.com\nurl: https://shop.example.com\n"
    );
}

#[test]
fn every_fixture_is_detected_as_its_own_source() {
    let cases = [
        ("chrome.csv", Source::Chrome),
        ("bitwarden.csv", Source::Bitwarden),
        ("1password.csv", Source::OnePassword),
        ("lastpass.csv", Source::LastPass),
        ("apple.csv", Source::Apple),
        ("firefox.csv", Source::Firefox),
        ("protonpass.csv", Source::ProtonPass),
    ];
    for (file, source) in cases {
        assert_eq!(csv::parse(&fixture(file)).unwrap().source, source, "{file}");
    }
}

#[test]
fn unknown_files_are_refused() {
    for data in [&b"a,b\n1,2\n"[..], b"", b"{\"db\":{}}"] {
        assert_eq!(csv::parse(data).unwrap_err().kind(), "unrecognised-format");
    }
}

#[test]
fn custom_field_cannot_shadow_login_or_url() {
    let data = "name,url,username,password,note\n\
                X,https://example.com,me,pw,\n";
    let mut item = csv::parse(data.as_bytes()).unwrap().items.remove(0);
    item.fields
        .push(("URL".to_owned(), "other".to_owned().into()));
    item.fields.push(("a:b".to_owned(), "v".to_owned().into()));
    let text = item.to_entry().serialize();
    assert_eq!(
        &*text,
        "pw\nlogin: me\nurl: https://example.com\nURL-2: other\na b: v\n"
    );
}
