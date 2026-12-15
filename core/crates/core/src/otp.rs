//! Time-based one-time passwords from `otpauth://totp/...` URIs.

use totp_rs::Totp;
use zeroize::Zeroizing;

use crate::error::{Error, Result};

/// The current code of an entry and how long it stays valid.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OtpCode {
    pub code: Zeroizing<String>,
    /// Seconds until the code changes, from 1 to `period`.
    pub seconds_left: u32,
    pub period: u32,
    pub digits: u32,
}

/// Services show secrets in lower case, with spaces or with `=` padding; the parser wants
/// plain upper-case base32. Only the `secret` parameter is touched.
fn normalize_secret(uri: &str) -> String {
    let Some((head, query)) = uri.split_once('?') else {
        return uri.to_owned();
    };
    let query: Vec<String> = query
        .split('&')
        .map(|pair| match pair.split_once('=') {
            Some((key, value)) if key.eq_ignore_ascii_case("secret") => {
                let value: String = value
                    .replace("%20", "")
                    .chars()
                    .filter(|c| !c.is_whitespace() && *c != '=')
                    .collect();
                format!("secret={}", value.to_uppercase())
            }
            _ => pair.to_owned(),
        })
        .collect();
    format!("{head}?{}", query.join("&"))
}

fn parse(uri: &str) -> Result<Totp> {
    // Unchecked: many services issue secrets shorter than the 128 bits the RFC recommends.
    let uri = Zeroizing::new(normalize_secret(uri.trim()));
    let totp = Totp::from_url_unchecked(uri.as_str()).map_err(|e| Error::Otp(e.to_string()))?;
    if totp.step() == 0 || totp.step() > u64::from(u32::MAX) {
        return Err(Error::Otp(
            "period must be between 1 and 4294967295 seconds".to_owned(),
        ));
    }
    if !(1..=9).contains(&totp.digits()) {
        return Err(Error::Otp("digits must be between 1 and 9".to_owned()));
    }
    Ok(totp)
}

/// The code for `uri` at `unix_time` (seconds). Supports SHA1, SHA256 and SHA512, any
/// `digits` from 1 to 9 and any `period`.
pub fn totp_at(uri: &str, unix_time: u64) -> Result<OtpCode> {
    let totp = parse(uri)?;
    let period = totp.step();
    let code = totp.generate(unix_time).to_string();
    // Both fit: `parse` bounded them.
    Ok(OtpCode {
        code: Zeroizing::new(code),
        seconds_left: u32::try_from(period - unix_time % period).unwrap_or(u32::MAX),
        period: u32::try_from(period).unwrap_or(u32::MAX),
        digits: u32::from(totp.digits()),
    })
}

/// The code for `uri` right now, by the system clock.
pub fn totp_now(uri: &str) -> Result<OtpCode> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| Error::Otp("system clock is before 1970".to_owned()))?
        .as_secs();
    totp_at(uri, now)
}

#[cfg(test)]
mod tests {
    use super::*;

    // RFC 6238 appendix B secrets, base32 of the ASCII keys.
    const SHA1: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    const SHA256: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA";
    const SHA512: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA";

    fn uri(alg: &str, secret: &str) -> String {
        format!("otpauth://totp/Example:me?secret={secret}&issuer=Example&algorithm={alg}&digits=8")
    }

    #[test]
    fn rfc6238_vectors_for_all_three_algorithms() {
        for (time, sha1, sha256, sha512) in [
            (59, "94287082", "46119246", "90693936"),
            (1111111109, "07081804", "68084774", "25091201"),
            (20000000000, "65353130", "77737706", "47863826"),
        ] {
            assert_eq!(&*totp_at(&uri("SHA1", SHA1), time).unwrap().code, sha1);
            assert_eq!(
                &*totp_at(&uri("SHA256", SHA256), time).unwrap().code,
                sha256
            );
            assert_eq!(
                &*totp_at(&uri("SHA512", SHA512), time).unwrap().code,
                sha512
            );
        }
    }

    #[test]
    fn defaults_are_sha1_six_digits_thirty_seconds() {
        let uri = format!("otpauth://totp/me?secret={SHA1}");
        let code = totp_at(&uri, 59).unwrap();
        assert_eq!(&*code.code, "287082");
        assert_eq!((code.digits, code.period, code.seconds_left), (6, 30, 1));
        assert_eq!(totp_at(&uri, 60).unwrap().seconds_left, 30);
        assert_eq!(totp_at(&uri, 75).unwrap().seconds_left, 15);
    }

    #[test]
    fn custom_period_and_short_lowercase_secret() {
        let uri = "otpauth://totp/x?secret=jbswy3dpehpk3pxp&period=60&digits=7";
        let code = totp_at(uri, 100).unwrap();
        assert_eq!(code.code.len(), 7);
        assert_eq!((code.period, code.seconds_left), (60, 20));
        // Same code for the whole period.
        assert_eq!(
            totp_at(uri, 60).unwrap().code,
            totp_at(uri, 119).unwrap().code
        );
        assert_ne!(
            totp_at(uri, 119).unwrap().code,
            totp_at(uri, 120).unwrap().code
        );
    }

    #[test]
    fn bad_uris_are_errors_not_panics() {
        for bad in [
            "",
            "https://example.com",
            "otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1",
            "otpauth://totp/x",
            "otpauth://totp/x?secret=!!!",
            "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=0",
            "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=12",
            "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=MD5",
        ] {
            assert_eq!(totp_at(bad, 59).unwrap_err().kind(), "otp", "{bad}");
        }
    }

    #[test]
    fn now_works() {
        assert!(totp_now(&format!("otpauth://totp/me?secret={SHA1}")).is_ok());
    }
}
