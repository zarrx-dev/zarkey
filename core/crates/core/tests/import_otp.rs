//! Codes from authenticator apps: Google Authenticator transfer QR codes, Aegis and 2FAS.

use base64::{Engine, engine::general_purpose::STANDARD};
use zarkey_core::{
    import::{AuthSource, CodeKind, MigrationBatch, otp_sources},
    otp,
};

fn fixture(name: &str) -> Vec<u8> {
    let path = format!(
        "{}/tests/fixtures/import/{name}",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

// A minimal protobuf encoder, enough to build a transfer payload.
fn varint(mut value: u64, out: &mut Vec<u8>) {
    loop {
        let byte = (value & 0x7F) as u8;
        value >>= 7;
        if value == 0 {
            out.push(byte);
            return;
        }
        out.push(byte | 0x80);
    }
}

fn field_varint(number: u64, value: u64, out: &mut Vec<u8>) {
    varint(number << 3, out);
    varint(value, out);
}

fn field_bytes(number: u64, bytes: &[u8], out: &mut Vec<u8>) {
    varint((number << 3) | 2, out);
    varint(bytes.len() as u64, out);
    out.extend_from_slice(bytes);
}

struct Params<'a> {
    secret: &'a [u8],
    name: &'a str,
    issuer: &'a str,
    algorithm: u64,
    digits: u64,
    kind: u64,
    counter: i64,
}

fn otp_parameters(p: &Params) -> Vec<u8> {
    let mut out = Vec::new();
    field_bytes(1, p.secret, &mut out);
    field_bytes(2, p.name.as_bytes(), &mut out);
    field_bytes(3, p.issuer.as_bytes(), &mut out);
    field_varint(4, p.algorithm, &mut out);
    field_varint(5, p.digits, &mut out);
    field_varint(6, p.kind, &mut out);
    if p.counter != 0 {
        field_varint(7, p.counter as u64, &mut out);
    }
    out
}

fn payload(params: &[Params], size: u64, index: u64, id: i32) -> Vec<u8> {
    let mut out = Vec::new();
    for p in params {
        field_bytes(1, &otp_parameters(p), &mut out);
    }
    field_varint(2, 1, &mut out);
    field_varint(3, size, &mut out);
    field_varint(4, index, &mut out);
    // An int32 is sent sign-extended.
    field_varint(5, i64::from(id) as u64, &mut out);
    out
}

fn transfer_uri(bytes: &[u8]) -> String {
    let encoded = STANDARD.encode(bytes);
    let escaped = encoded
        .replace('+', "%2B")
        .replace('/', "%2F")
        .replace('=', "%3D");
    format!("otpauth-migration://offline?data={escaped}")
}

const SECRET: &[u8] = b"12345678901234567890";
const SECRET_B32: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

#[test]
fn transfer_qr_round_trips() {
    let params = [
        Params {
            secret: SECRET,
            name: "Example:alice@example.com",
            issuer: "Example",
            algorithm: 1,
            digits: 1,
            kind: 2,
            counter: 0,
        },
        Params {
            secret: SECRET,
            name: "bob",
            issuer: "Counter Inc",
            algorithm: 1,
            digits: 1,
            kind: 1,
            counter: 42,
        },
        Params {
            secret: SECRET,
            name: "carol@example.com",
            issuer: "",
            algorithm: 2,
            digits: 2,
            kind: 2,
            counter: 0,
        },
    ];
    // A negative batch id, as Google writes them.
    let uri = transfer_uri(&payload(&params, 3, 1, -1_234_567));
    let parsed = otp_sources::parse(uri.as_bytes()).unwrap();

    assert_eq!(parsed.source, AuthSource::GoogleAuthenticator);
    assert_eq!(
        parsed.batch,
        Some(MigrationBatch {
            index: 1,
            size: 3,
            id: -1_234_567
        })
    );
    assert_eq!(parsed.skipped, 0);
    assert_eq!(parsed.codes.len(), 3);

    let totp = &parsed.codes[0];
    assert_eq!(
        (totp.issuer.as_str(), totp.account.as_str()),
        ("Example", "alice@example.com")
    );
    assert_eq!(totp.kind, CodeKind::Totp);
    assert_eq!(
        &*totp.uri,
        &format!("otpauth://totp/Example:alice%40example.com?secret={SECRET_B32}&issuer=Example")
    );
    // The URI is usable: RFC 6238 vector for SHA1 at t=59 is 94287082 with 8 digits, so
    // with 6 digits it ends 287082.
    assert_eq!(&*otp::totp_at(&totp.uri, 59).unwrap().code, "287082");

    let hotp = &parsed.codes[1];
    assert_eq!(hotp.kind, CodeKind::Hotp);
    assert_eq!(
        (hotp.issuer.as_str(), hotp.account.as_str()),
        ("Counter Inc", "bob")
    );
    assert_eq!(
        &*hotp.uri,
        &format!(
            "otpauth://hotp/Counter%20Inc:bob?secret={SECRET_B32}&issuer=Counter%20Inc&counter=42"
        )
    );

    let wide = &parsed.codes[2];
    assert_eq!(
        (wide.issuer.as_str(), wide.account.as_str()),
        ("", "carol@example.com")
    );
    assert_eq!(
        &*wide.uri,
        &format!(
            "otpauth://totp/carol%40example.com?secret={SECRET_B32}&algorithm=SHA256&digits=8"
        )
    );
}

#[test]
fn transfer_name_without_issuer_field_is_split() {
    let params = [Params {
        secret: SECRET,
        name: "Old Site:dave",
        issuer: "",
        algorithm: 0,
        digits: 0,
        kind: 0,
        counter: 0,
    }];
    let uri = transfer_uri(&payload(&params, 1, 0, 5));
    let parsed = otp_sources::parse(uri.as_bytes()).unwrap();
    assert_eq!(parsed.codes[0].issuer, "Old Site");
    assert_eq!(parsed.codes[0].account, "dave");
}

#[test]
fn transfer_with_a_real_format_string() {
    // One TOTP, "Example:alice@example.com", secret "Hello!\xDE\xAD\xBE\xEF", as a string
    // in the form Google Authenticator shows in its export QR code: URL-encoded base64.
    let uri = "otpauth-migration://offline?data=CjYKCkhlbGxvId6tvu8SGUV4YW1wbGU6YWxpY2VAZXhhbXBsZS5jb20aB0V4YW1wbGUgASgBMAIQARgBIAAoAA%3D%3D";
    let parsed = otp_sources::parse(uri.as_bytes()).unwrap();
    assert_eq!(parsed.codes.len(), 1);
    let code = &parsed.codes[0];
    assert_eq!(code.issuer, "Example");
    assert_eq!(code.account, "alice@example.com");
    assert_eq!(
        &*code.uri,
        "otpauth://totp/Example:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example"
    );
    assert_eq!(
        parsed.batch,
        Some(MigrationBatch {
            index: 0,
            size: 1,
            id: 0
        })
    );
}

#[test]
fn broken_transfer_data_is_refused() {
    for bad in [
        "otpauth-migration://offline",
        "otpauth-migration://offline?data=!!!",
        "otpauth-migration://offline?data=CgQ",
    ] {
        assert_eq!(
            otp_sources::parse(bad.as_bytes()).unwrap_err().kind(),
            "unrecognised-format",
            "{bad}"
        );
    }
}

#[test]
fn plain_otpauth_uri_is_one_code() {
    let parsed =
        otp_sources::parse(b"  otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&issuer=GitHub\n")
            .unwrap();
    assert_eq!(parsed.source, AuthSource::OtpauthUri);
    assert_eq!(parsed.batch, None);
    assert_eq!(parsed.codes[0].issuer, "GitHub");
    assert_eq!(parsed.codes[0].account, "me");
    assert!(otp_sources::parse(b"otpauth://totp/x").is_err());
    assert!(otp_sources::parse(b"hello").is_err());
}

#[test]
fn aegis_plain() {
    let parsed = otp_sources::parse(&fixture("aegis.json")).unwrap();
    assert_eq!(parsed.source, AuthSource::Aegis);
    // The Steam entry is not a standard code.
    assert_eq!(parsed.skipped, 1);
    let uris: Vec<&str> = parsed.codes.iter().map(|c| c.uri.as_str()).collect();
    assert_eq!(
        uris,
        [
            "otpauth://totp/Example:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example",
            "otpauth://totp/Big%20Corp:bob?secret=KRSXG5CTMVRXEZLU&issuer=Big%20Corp&algorithm=SHA256&digits=8&period=60",
            "otpauth://hotp/Counter:carol?secret=JBSWY3DPEHPK3PXP&issuer=Counter&counter=7",
        ]
    );
    assert_eq!(parsed.codes[2].kind, CodeKind::Hotp);
}

#[test]
fn a_qr_string_cannot_add_lines() {
    let qr = b"otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&issuer=a\n url: https://evil.example";
    let parsed = otp_sources::parse(qr).unwrap();
    let uri = parsed.codes[0].uri.as_str();
    assert!(!uri.contains(['\n', '\r']), "{uri}");
    assert!(!uri.contains(' '), "{uri}");
    // A line break inside the secret is not a base32 secret.
    let qr = b"otpauth://totp/x?secret=JBSWY3DPEHPK3PXP\nurl: https://evil.example";
    assert!(otp_sources::parse(qr).is_err());
}

#[test]
fn unusable_codes_are_rejected_and_a_valid_one_round_trips() {
    for bad in ["algorithm=MD5", "digits=12", "period=0"] {
        let uri = format!("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&{bad}");
        assert!(otp_sources::parse(uri.as_bytes()).is_err(), "{bad}");
    }
    let good = "otpauth://totp/Ex:me?secret=JBSWY3DPEHPK3PXP&issuer=Ex&algorithm=SHA256&digits=8&period=60";
    let parsed = otp_sources::parse(good.as_bytes()).unwrap();
    assert_eq!(parsed.codes[0].uri.as_str(), good);
    assert!(otp::totp_at(good, 59).is_ok());
}

#[test]
fn aegis_and_2fas_reject_bad_codes_not_the_file() {
    let aegis = br#"{"db":{"entries":[
        {"type":"totp","name":"a","issuer":"A","info":{"secret":"JBSWY3DPEHPK3PXP","algo":"SHA1&secret=X\nurl: x"}},
        {"type":"totp","name":"b","issuer":"B","info":{"secret":"JBSWY3DPEHPK3PXP","algo":"MD5"}},
        {"type":"totp","name":"c","issuer":"C","info":{"secret":"JBSWY3DPEHPK3PXP","digits":12}},
        {"type":"totp","name":"d","issuer":"D","info":{"secret":"JBSWY3DPEHPK3PXP","algo":"SHA256","digits":8,"period":60}}
    ]}}"#;
    let parsed = otp_sources::parse(aegis).unwrap();
    assert_eq!(parsed.skipped, 3);
    assert_eq!(parsed.codes.len(), 1);
    assert_eq!(
        parsed.codes[0].uri.as_str(),
        "otpauth://totp/D:d?secret=JBSWY3DPEHPK3PXP&issuer=D&algorithm=SHA256&digits=8&period=60"
    );
    let two_fas = br#"{"services":[
        {"name":"A","secret":"JBSWY3DPEHPK3PXP","otp":{"algorithm":"SHA1&secret=X\nurl: x"}},
        {"name":"B","secret":"JBSWY3DPEHPK3PXP","otp":{"algorithm":"MD5"}},
        {"name":"C","secret":"JBSWY3DPEHPK3PXP","otp":{"digits":12}}
    ]}"#;
    let parsed = otp_sources::parse(two_fas).unwrap();
    assert_eq!((parsed.codes.len(), parsed.skipped), (0, 3));
}

#[test]
fn aegis_encrypted_is_refused() {
    assert_eq!(
        otp_sources::parse(&fixture("aegis_encrypted.json"))
            .unwrap_err()
            .kind(),
        "encrypted-export"
    );
}

#[test]
fn two_fas_plain() {
    let parsed = otp_sources::parse(&fixture("2fas.json")).unwrap();
    assert_eq!(parsed.source, AuthSource::TwoFas);
    assert_eq!(parsed.skipped, 1);
    let uris: Vec<&str> = parsed.codes.iter().map(|c| c.uri.as_str()).collect();
    assert_eq!(
        uris,
        [
            "otpauth://totp/Example:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example",
            "otpauth://totp/Big%20Corp:bob?secret=KRSXG5CTMVRXEZLU&issuer=Big%20Corp&algorithm=SHA512&digits=8&period=60",
            "otpauth://hotp/Counter:carol?secret=JBSWY3DPEHPK3PXP&issuer=Counter&counter=3",
        ]
    );
}

#[test]
fn two_fas_encrypted_is_refused() {
    assert_eq!(
        otp_sources::parse(&fixture("2fas_encrypted.json"))
            .unwrap_err()
            .kind(),
        "encrypted-export"
    );
}

#[test]
fn other_json_is_not_recognised() {
    assert_eq!(
        otp_sources::parse(br#"{"hello": 1}"#).unwrap_err().kind(),
        "unrecognised-format"
    );
}
