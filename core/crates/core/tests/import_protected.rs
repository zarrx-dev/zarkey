//! Export files protected with a password: Proton Pass, Aegis and 2FAS. The fixtures hold fake
//! data and were made with independent tools (Python and GnuPG), password `test-password-1`.

use zarkey_core::import::{
    AuthSource, CodeKind, ProtectedFlow, ProtectedKind, csv, otp_sources, protected, proton,
};

const PASSWORD: &str = "test-password-1";

fn fixture(name: &str) -> Vec<u8> {
    let path = format!(
        "{}/tests/fixtures/import/{name}",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

const PROTON_FILES: [&str; 2] = ["protonpass_export.zip", "protonpass.pgp"];

#[test]
fn every_protected_file_is_detected_before_a_password_is_asked() {
    for name in PROTON_FILES {
        let kind = protected::detect(&fixture(name)).unwrap_or_else(|| panic!("{name}"));
        assert_eq!(kind, ProtectedKind::ProtonPass, "{name}");
        assert_eq!(kind.flow(), ProtectedFlow::Passwords);
        assert_eq!(kind.name(), "Proton Pass");
    }
    let aegis = protected::detect(&fixture("aegis_protected.json")).unwrap();
    assert_eq!(
        (aegis, aegis.flow()),
        (ProtectedKind::Aegis, ProtectedFlow::Codes)
    );
    let two_fas = protected::detect(&fixture("2fas_protected.2fas")).unwrap();
    assert_eq!(
        (two_fas, two_fas.flow()),
        (ProtectedKind::TwoFas, ProtectedFlow::Codes)
    );
    // The existing parse paths still say a password is needed.
    for name in ["aegis_protected.json", "2fas_protected.2fas"] {
        assert_eq!(
            otp_sources::parse(&fixture(name)).unwrap_err().kind(),
            "encrypted-export",
            "{name}"
        );
    }
    for name in PROTON_FILES {
        assert_eq!(
            proton::parse(&fixture(name)).unwrap_err().kind(),
            "encrypted-export",
            "{name}"
        );
    }
}

#[test]
fn plain_files_are_not_protected_and_parse_as_before() {
    for name in [
        "aegis.json",
        "2fas.json",
        "chrome.csv",
        "bitwarden.csv",
        "protonpass.csv",
        "protonpass_plain.zip",
    ] {
        assert_eq!(protected::detect(&fixture(name)), None, "{name}");
    }
    assert_eq!(protected::detect(b"hello"), None);
    assert_eq!(protected::detect(b""), None);
    assert_eq!(
        otp_sources::parse(&fixture("aegis.json")).unwrap().source,
        AuthSource::Aegis
    );
    assert_eq!(
        csv::parse(&fixture("protonpass.csv")).unwrap().items.len(),
        2
    );
    // The old placeholders with unreadable ciphertext are refused as before.
    assert_eq!(
        otp_sources::parse(&fixture("aegis_encrypted.json"))
            .unwrap_err()
            .kind(),
        "encrypted-export"
    );
    assert_eq!(
        otp_sources::parse(&fixture("2fas_encrypted.json"))
            .unwrap_err()
            .kind(),
        "encrypted-export"
    );
}

fn check_proton(parsed: &proton::ProtonImport) {
    // Three logins; the note, the alias and the login in the trash are left out.
    assert_eq!(parsed.skipped, 3);
    let titles: Vec<&str> = parsed.items.iter().map(|i| i.title.as_str()).collect();
    assert_eq!(titles, ["Example", "Shop", "Intranet"]);

    let example = &parsed.items[0];
    assert_eq!(example.url, "https://www.example.com/");
    assert_eq!(example.username, "alice");
    assert_eq!(&*example.password, "fake-pass-1");
    assert_eq!(&*example.notes, "Line one\nLine two");
    assert!(
        example
            .otp_uri
            .as_deref()
            .is_some_and(|u| u.contains("JBSWY3DPEHPK3PXP"))
    );
    assert_eq!(
        &*example.to_entry().serialize(),
        "fake-pass-1\n\
         login: alice\n\
         url: https://www.example.com/\n\
         otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&issuer=Example\n\
         email: alice@example.com\n\
         url-2: https://example.com/app\n\
         Security question: first pet: Rex\n\
         PIN: 4321\n\
         notes: |\n  Line one\n  Line two\n"
    );

    // Only an email: it is the login name.
    let shop = &parsed.items[1];
    assert_eq!(
        &*shop.to_entry().serialize(),
        "fake-pass-2\nlogin: bob@example.com\nurl: https://shop.example.com\n"
    );
    // The second vault is read too.
    assert_eq!(parsed.items[2].username, "carol");
}

#[test]
fn proton_pass_opens_with_the_password() {
    for name in PROTON_FILES {
        let parsed = protected::open_passwords(&fixture(name), PASSWORD)
            .unwrap_or_else(|e| panic!("{name}: {e}"));
        check_proton(&parsed);
    }
}

#[test]
fn an_unprotected_proton_export_reads_with_the_same_reader() {
    let data = fixture("protonpass_plain.zip");
    check_proton(&proton::parse(&data).unwrap());
    // The bare data.json inside works too.
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&data)).unwrap();
    let mut json = Vec::new();
    std::io::Read::read_to_end(
        &mut archive.by_name("Proton Pass/data.json").unwrap(),
        &mut json,
    )
    .unwrap();
    check_proton(&proton::parse(&json).unwrap());
}

fn uris(codes: &[zarkey_core::import::AuthCode]) -> Vec<&str> {
    codes.iter().map(|c| c.uri.as_str()).collect()
}

#[test]
fn aegis_opens_with_the_password() {
    let parsed = protected::open_codes(&fixture("aegis_protected.json"), PASSWORD).unwrap();
    assert_eq!(parsed.source, AuthSource::Aegis);
    // The Steam entry cannot be used.
    assert_eq!(parsed.skipped, 1);
    assert_eq!(
        uris(&parsed.codes),
        [
            "otpauth://totp/Example:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example",
            "otpauth://totp/Shop:bob?secret=GEZDGNBVGY3TQOJQ&issuer=Shop&algorithm=SHA256&digits=8&period=60",
            "otpauth://hotp/Counter:carol?secret=MFRGGZDFMZTWQ2LK&issuer=Counter&counter=7",
        ]
    );
    assert_eq!(parsed.codes[2].kind, CodeKind::Hotp);
}

#[test]
fn two_fas_opens_with_the_password() {
    let parsed = protected::open_codes(&fixture("2fas_protected.2fas"), PASSWORD).unwrap();
    assert_eq!(parsed.source, AuthSource::TwoFas);
    assert_eq!(parsed.skipped, 1);
    assert_eq!(
        uris(&parsed.codes),
        [
            "otpauth://totp/Example:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example",
            "otpauth://totp/Shop:bob?secret=GEZDGNBVGY3TQOJQ&issuer=Shop&algorithm=SHA256&digits=8&period=60",
            "otpauth://hotp/Counter:carol?secret=MFRGGZDFMZTWQ2LK&issuer=Counter&counter=7",
        ]
    );
}

#[test]
fn a_wrong_password_has_its_own_error() {
    for name in PROTON_FILES {
        let err = protected::open_passwords(&fixture(name), "not-the-password").unwrap_err();
        assert_eq!(err.kind(), "wrong-file-password", "{name}");
    }
    for name in ["aegis_protected.json", "2fas_protected.2fas"] {
        let err = protected::open_codes(&fixture(name), "not-the-password").unwrap_err();
        assert_eq!(err.kind(), "wrong-file-password", "{name}");
        // An empty password is wrong too, not a crash.
        assert_eq!(
            protected::open_codes(&fixture(name), "")
                .unwrap_err()
                .kind(),
            "wrong-file-password"
        );
    }
}

#[test]
fn the_wrong_kind_of_open_is_refused() {
    assert_eq!(
        protected::open_codes(&fixture("protonpass.pgp"), PASSWORD)
            .unwrap_err()
            .kind(),
        "unrecognised-format"
    );
    assert_eq!(
        protected::open_passwords(&fixture("aegis_protected.json"), PASSWORD)
            .unwrap_err()
            .kind(),
        "unrecognised-format"
    );
    assert_eq!(
        protected::open_codes(&fixture("aegis.json"), PASSWORD)
            .unwrap_err()
            .kind(),
        "unrecognised-format"
    );
}

#[test]
fn aegis_skips_bad_slots_and_tries_only_a_few() {
    let vault: serde_json::Value =
        serde_json::from_slice(&fixture("aegis_protected.json")).unwrap();
    let good = vault["header"]["slots"][1].clone();
    let mut bad = good.clone();
    bad["n"] = serde_json::json!(1u64 << 40);
    let with_slots = |slots: Vec<&serde_json::Value>| {
        let mut file = vault.clone();
        file["header"]["slots"] = serde_json::json!(slots);
        serde_json::to_vec(&file).unwrap()
    };
    // A bad slot before the good one is skipped.
    let file = with_slots(vec![&bad, &good]);
    assert!(protected::open_codes(&file, PASSWORD).is_ok());
    // A file whose good slot comes after eight others is not worth the work.
    let mut slots = vec![&bad; 8];
    slots.push(&good);
    let err = protected::open_codes(&with_slots(slots), PASSWORD).unwrap_err();
    assert_eq!(err.kind(), "unrecognised-format");
    // Usable slots the password does not open are a wrong password.
    let err = protected::open_codes(&with_slots(vec![&bad, &good]), "other").unwrap_err();
    assert_eq!(err.kind(), "wrong-file-password");
}

#[test]
fn a_damaged_file_is_not_a_wrong_password() {
    // Slots whose parameters make no sense (the old placeholder file).
    assert_eq!(
        protected::open_codes(&fixture("aegis_encrypted.json"), PASSWORD)
            .unwrap_err()
            .kind(),
        "unrecognised-format"
    );
    // Absurd scrypt settings from a hostile file are refused before any work is done.
    let mut vault: serde_json::Value =
        serde_json::from_slice(&fixture("aegis_protected.json")).unwrap();
    vault["header"]["slots"][1]["n"] = serde_json::json!(1u64 << 40);
    let hostile = serde_json::to_vec(&vault).unwrap();
    assert_eq!(
        protected::open_codes(&hostile, PASSWORD)
            .unwrap_err()
            .kind(),
        "unrecognised-format"
    );
    // Cut-off data.
    let pgp = fixture("protonpass.pgp");
    assert!(protected::open_passwords(&pgp[..pgp.len() / 2], PASSWORD).is_err());
}
