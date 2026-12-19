use zarkey_core::{Entry, Line};

fn roundtrip(text: &str) {
    let entry = Entry::parse(text);
    assert_eq!(entry.serialize().as_str(), text, "round trip of {text:?}");
}

#[test]
fn round_trips_byte_for_byte() {
    for text in [
        "",
        "\n",
        "hunter2",
        "hunter2\n",
        "hunter2\nlogin: alice\nurl: https://example.com\n",
        "hunter2\nlogin: alice\nurl: https://example.com",
        "pw\n\n\nfree text: with colon\nnot a field:nospace\n",
        "pw\notpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&issuer=Example\n",
        "pw\r\nlogin: bob\r\n",
        "pw\nkey:  two spaces\nKEY: value: with: colons\nempty: \n: no key\n",
        "pw\n  indented note\n\n",
        "p\u{e4}ss \u{1f511}\nnote \u{e9}\n",
    ] {
        roundtrip(text);
    }
}

#[test]
fn parses_the_documented_shape() {
    let text = "s3cret\nLogin: alice\nURL: https://example.com/a: b\n\
                otpauth://totp/x?secret=ABC\nsome note\n";
    let entry = Entry::parse(text);

    assert_eq!(entry.password(), "s3cret");
    assert_eq!(entry.login(), Some("alice"));
    assert_eq!(entry.field("login"), Some("alice"));
    assert_eq!(entry.field("LOGIN"), Some("alice"));
    assert_eq!(entry.url(), Some("https://example.com/a: b"));
    assert_eq!(entry.otp_uri(), Some("otpauth://totp/x?secret=ABC"));
    assert_eq!(entry.field("missing"), None);

    let kinds: Vec<&str> = entry
        .lines()
        .iter()
        .map(|l| match l {
            Line::Field { .. } => "field",
            Line::Otp(_) => "otp",
            Line::Note(_) => "note",
        })
        .collect();
    assert_eq!(kinds, ["field", "field", "otp", "note"]);
}

#[test]
fn field_keys_keep_their_case() {
    let entry = Entry::parse("pw\nUserName: bob\n");
    match &entry.lines()[0] {
        Line::Field { key, value, .. } => {
            assert_eq!(key.as_str(), "UserName");
            assert_eq!(value.as_str(), "bob");
        }
        other => panic!("unexpected line {other:?}"),
    }
}

#[test]
fn login_accepts_username_and_user() {
    assert_eq!(Entry::parse("p\nusername: a\n").login(), Some("a"));
    assert_eq!(Entry::parse("p\nuser: b\n").login(), Some("b"));
    assert_eq!(Entry::parse("p\nuser: b\nlogin: c\n").login(), Some("c"));
    assert_eq!(Entry::parse("p\nother: b\n").login(), None);
}

#[test]
fn builder_helpers_serialize_as_pass_text() {
    let mut entry = Entry::new("pw");
    entry.push_field("login", "alice");
    entry.push_note("hello");
    assert_eq!(entry.serialize().as_str(), "pw\nlogin: alice\nhello\n");
}

#[test]
fn block_fields_round_trip() {
    for text in [
        "pw\nrecovery-codes: |\n  4f9k-2m8p\n  7hq3-xx1z\nurl: https://github.com\n",
        "pw\nlogin: a\nnote line\nk: |\n    deep\n    deeper\notpauth://totp/x?secret=ABC\nurl: u",
        "pw\nk: |-\n  a\n  b\n",
        "pw\nk: |\n\ta\n\tb\n",
        "pw\nk: |\n  a\n\n  b\n\nafter: 1\n",
        "pw\nk: |\n  a\n   \n\n",
        "pw\nk: |\n",
        "pw\nk: |\nnext: 1\n",
        "pw\nk: |\n\n\nnext: 1\n",
        "pw\nk: |\n  a",
        "pw\nk: |\n \t mixed\n \t x\n",
    ] {
        roundtrip(text);
    }
}

#[test]
fn block_value_is_dedented_and_joined() {
    let entry =
        Entry::parse("pw\nrecovery-codes: |\n  4f9k-2m8p\n  7hq3-xx1z\nurl: https://github.com\n");
    assert_eq!(entry.field("recovery-codes"), Some("4f9k-2m8p\n7hq3-xx1z"));
    assert_eq!(entry.url(), Some("https://github.com"));
    assert_eq!(entry.lines().len(), 2);

    let entry = Entry::parse("pw\nk: |-\n    a\n      b\n  \n    c\n\nafter: 1\n");
    assert_eq!(entry.field("k"), Some("a\n  b\n\nc"));
    assert_eq!(entry.field("after"), Some("1"));
    assert_eq!(entry.lines().len(), 3);

    let entry = Entry::parse("pw\nk: |\n\ta\n\tb\n");
    assert_eq!(entry.field("k"), Some("a\nb"));
}

#[test]
fn empty_block_stays_an_ordinary_field() {
    let entry = Entry::parse("pw\nk: |\nnext: 1\n");
    assert_eq!(entry.field("k"), Some("|"));
    let entry = Entry::parse("pw\nk: |\n\n\n");
    assert_eq!(entry.field("k"), Some("|"));
    assert_eq!(entry.serialize().as_str(), "pw\nk: |\n\n\n");
}

#[test]
fn editing_a_block_value_writes_block_form() {
    let mut entry = Entry::parse("pw\nlogin: a\ncodes: |-\n    x\n    y\nurl: u\n");
    assert!(entry.set_field("codes", "p\nq\nr"));
    assert_eq!(
        entry.serialize().as_str(),
        "pw\nlogin: a\ncodes: |\n  p\n  q\n  r\nurl: u\n"
    );
    assert!(entry.set_field("codes", "single"));
    assert_eq!(
        entry.serialize().as_str(),
        "pw\nlogin: a\ncodes: single\nurl: u\n"
    );
    assert!(!entry.set_field("nope", "x"));

    let mut entry = Entry::new("pw");
    entry.push_field("codes", "a\n\nb");
    assert_eq!(entry.serialize().as_str(), "pw\ncodes: |\n  a\n\n  b\n");
    let back = Entry::parse(entry.serialize().as_str());
    assert_eq!(back.field("codes"), Some("a\n\nb"));
}

#[test]
fn rejects_non_utf8() {
    assert!(Entry::from_bytes(&[0xff, 0xfe, b'\n']).is_err());
}

#[test]
fn set_otp_refuses_control_characters() {
    let mut entry = Entry::parse("pw\nlogin: a\n");
    assert!(!entry.set_otp("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP\nurl: evil"));
    assert!(!entry.set_otp("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP\r"));
    assert!(entry.otp_uri().is_none());
    assert!(entry.set_otp("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP"));
    assert!(entry.otp_uri().is_some());
}
