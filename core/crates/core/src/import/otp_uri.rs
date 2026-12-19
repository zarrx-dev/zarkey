//! Helpers for `otpauth://` URIs: percent-encoding, base32, and turning a bare secret into
//! a URI.

use zeroize::Zeroizing;

const BASE32: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/// Percent-encode everything but the unreserved characters.
pub fn percent_encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(char::from(byte));
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// Decode `%XX` escapes (and `+` as a space when `plus_is_space`). A bad escape is kept as it
/// is. Invalid UTF-8 is replaced.
pub fn percent_decode(text: &str, plus_is_space: bool) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        match bytes[at] {
            b'%' => {
                let pair = bytes
                    .get(at + 1)
                    .and_then(|h| hex(*h))
                    .zip(bytes.get(at + 2).and_then(|l| hex(*l)));
                if let Some((high, low)) = pair {
                    out.push(high * 16 + low);
                    at += 3;
                } else {
                    out.push(b'%');
                    at += 1;
                }
            }
            b'+' if plus_is_space => {
                out.push(b' ');
                at += 1;
            }
            other => {
                out.push(other);
                at += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex(byte: u8) -> Option<u8> {
    char::from(byte)
        .to_digit(16)
        .and_then(|d| u8::try_from(d).ok())
}

/// Base32 (RFC 4648) without padding.
pub fn base32_encode(bytes: &[u8]) -> Zeroizing<String> {
    let mut out = Zeroizing::new(String::with_capacity(bytes.len().div_ceil(5) * 8));
    let mut buffer: u32 = 0;
    let mut bits = 0;
    for byte in bytes {
        buffer = (buffer << 8) | u32::from(*byte);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(char::from(BASE32[((buffer >> bits) & 31) as usize]));
        }
        buffer &= (1 << bits) - 1;
    }
    if bits > 0 {
        out.push(char::from(BASE32[((buffer << (5 - bits)) & 31) as usize]));
    }
    out
}

/// A secret as typed by people or exported by apps (spaces, dashes, padding, any case) in
/// plain upper-case base32. `None` when it is not base32 or too short to be a secret.
pub fn clean_base32(secret: &str) -> Option<Zeroizing<String>> {
    let cleaned: Zeroizing<String> = Zeroizing::new(
        secret
            .chars()
            .filter(|c| !c.is_whitespace() && *c != '-' && *c != '=')
            .map(|c| c.to_ascii_uppercase())
            .collect(),
    );
    let valid = cleaned.len() >= 8 && cleaned.bytes().all(|b| BASE32.contains(&b));
    valid.then_some(cleaned)
}

/// The `otpauth://` label: `issuer:account`, each part percent-encoded.
fn label(issuer: &str, account: &str) -> String {
    match (issuer.is_empty(), account.is_empty()) {
        (false, false) => format!("{}:{}", percent_encode(issuer), percent_encode(account)),
        (false, true) => percent_encode(issuer),
        (true, false) => percent_encode(account),
        (true, true) => "code".to_owned(),
    }
}

/// How to build a URI. Defaults (SHA1, 6 digits, 30 seconds) are left out of the URI.
pub struct UriParts<'a> {
    pub hotp: bool,
    pub issuer: &'a str,
    pub account: &'a str,
    /// Plain base32.
    pub secret: &'a str,
    pub algorithm: &'a str,
    pub digits: u32,
    pub period: u32,
    pub counter: i64,
}

/// Build a URI from checked parts. `None` when the secret is not base32, the algorithm is not
/// SHA1, SHA256 or SHA512 (`SHA-256` and any case are fine), the digits are not 1 to 9, the
/// period is 0, or an HOTP counter is negative: code generation would refuse those.
pub fn build_uri(parts: &UriParts) -> Option<Zeroizing<String>> {
    let secret = clean_base32(parts.secret)?;
    let algorithm = parts.algorithm.to_ascii_uppercase().replace('-', "");
    if !matches!(algorithm.as_str(), "SHA1" | "SHA256" | "SHA512") {
        return None;
    }
    if !(1..=9).contains(&parts.digits) || parts.period == 0 || parts.counter < 0 {
        return None;
    }
    let kind = if parts.hotp { "hotp" } else { "totp" };
    let mut uri = Zeroizing::new(format!(
        "otpauth://{kind}/{}?secret={}",
        label(parts.issuer, parts.account),
        *secret
    ));
    if !parts.issuer.is_empty() {
        uri.push_str("&issuer=");
        uri.push_str(&percent_encode(parts.issuer));
    }
    if algorithm != "SHA1" {
        uri.push_str("&algorithm=");
        uri.push_str(&algorithm);
    }
    if parts.digits != 6 {
        uri.push_str(&format!("&digits={}", parts.digits));
    }
    if parts.hotp {
        uri.push_str(&format!("&counter={}", parts.counter));
    } else if parts.period != 30 {
        uri.push_str(&format!("&period={}", parts.period));
    }
    Some(uri)
}

/// A one-time code from a password manager's export: an `otpauth://` URI is checked and
/// rebuilt from its parts, a bare base32 secret becomes
/// `otpauth://totp/<issuer>:<account>?secret=...&issuer=...`. `None` when the value is
/// empty, is neither, or is a URI that code generation would not accept.
pub fn normalize_totp(value: &str, issuer: &str, account: &str) -> Option<Zeroizing<String>> {
    let value = value.trim();
    if value.is_empty() {
        return None;
    }
    if value.len() >= 10 && value[..10].eq_ignore_ascii_case("otpauth://") {
        return super::otp_sources::parse_otpauth(value).ok().map(|c| c.uri);
    }
    let secret = clean_base32(value)?;
    build_uri(&UriParts {
        hotp: false,
        issuer,
        account,
        secret: &secret,
        algorithm: "SHA1",
        digits: 6,
        period: 30,
        counter: 0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base32_matches_rfc_vectors() {
        assert_eq!(&*base32_encode(b"foobar"), "MZXW6YTBOI");
        assert_eq!(&*base32_encode(b"fooba"), "MZXW6YTB");
        assert_eq!(&*base32_encode(b"f"), "MY");
        assert_eq!(&*base32_encode(b""), "");
    }

    #[test]
    fn percent_round_trip() {
        let text = "me+x@example.com Ö";
        assert_eq!(percent_decode(&percent_encode(text), false), text);
        assert_eq!(percent_decode("a%2Bb+c", true), "a+b c");
        assert_eq!(percent_decode("100%", false), "100%");
    }

    #[test]
    fn bare_secret_becomes_a_uri() {
        let uri = normalize_totp("jbsw y3dp ehpk 3pxp", "Example Site", "me@example.com").unwrap();
        assert_eq!(
            &*uri,
            "otpauth://totp/Example%20Site:me%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example%20Site"
        );
    }

    #[test]
    fn a_uri_is_rebuilt_and_junk_is_dropped() {
        let uri = "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP";
        assert_eq!(&*normalize_totp(uri, "", "").unwrap(), uri);
        assert!(normalize_totp("", "", "").is_none());
        assert!(normalize_totp("not a secret!", "", "").is_none());
    }

    #[test]
    fn a_valid_sha256_eight_digit_code_round_trips() {
        let uri = "otpauth://totp/Ex:me?secret=JBSWY3DPEHPK3PXP&issuer=Ex&algorithm=SHA256&digits=8&period=60";
        assert_eq!(&*normalize_totp(uri, "", "").unwrap(), uri);
        let lower = uri.replace("SHA256", "sha-256");
        assert_eq!(&*normalize_totp(&lower, "", "").unwrap(), uri);
    }

    #[test]
    fn a_uri_with_a_line_break_cannot_add_lines() {
        let cell = "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&issuer=a\nurl: https://evil.example";
        let uri = normalize_totp(cell, "", "").unwrap();
        assert!(!uri.contains(['\n', '\r']));
        assert!(!uri.contains(' ') && !uri.contains("url:"));
        let cell = "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP\nurl: https://evil.example";
        assert!(normalize_totp(cell, "", "").is_none());
    }

    #[test]
    fn unusable_algorithms_digits_and_periods_are_rejected() {
        for bad in [
            "algorithm=MD5",
            "digits=12",
            "digits=0",
            "period=0",
            "algorithm=SHA1%26secret%3DX",
        ] {
            let uri = format!("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&{bad}");
            assert!(normalize_totp(&uri, "", "").is_none(), "{bad}");
        }
        let uri = "otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=-1";
        assert!(normalize_totp(uri, "", "").is_none());
    }
}
