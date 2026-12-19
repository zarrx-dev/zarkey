//! Match authenticator codes to the logins already in the store.

use std::collections::HashSet;

use super::{naming, otp_sources::AuthCode};

/// Where a code goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CodeMatch {
    /// Add the code to this existing entry.
    Attach(String),
    /// No login fits: make a codes-only entry with this name.
    NewEntry(String),
    /// Several logins fit; the person picks one (or a separate entry).
    Choose(Vec<String>),
}

/// An entry name split into the part that names the site and the part that names the user.
struct Parts<'a> {
    name: &'a str,
    site: &'a str,
    user: Option<&'a str>,
}

fn split(name: &str) -> Parts<'_> {
    match name.split_once('/') {
        Some((site, user)) => Parts {
            name,
            site,
            user: Some(user),
        },
        None => Parts {
            name,
            site: name,
            user: None,
        },
    }
}

/// Lower case letters and digits only: "Git Hub" and "github" compare equal.
fn flat(text: &str) -> String {
    text.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Whether an issuer ("GitHub", "Google") names the site: it equals the whole site name
/// or one of the dot-separated labels of its host.
fn issuer_matches_site(issuer: &str, site: &str) -> bool {
    let issuer = flat(issuer);
    if issuer.len() < 2 {
        return false;
    }
    let host = naming::host_of(site).unwrap_or_default();
    flat(site) == issuer || host.split('.').any(|label| flat(label) == issuer)
}

fn local_part(account: &str) -> &str {
    account.split('@').next().unwrap_or(account)
}

/// Case-insensitive account match; an email also matches its local part, but two emails
/// must be the same.
fn account_matches_user(account: &str, user: &str) -> bool {
    let (account, user) = (account.trim().to_lowercase(), user.trim().to_lowercase());
    if account.is_empty() || user.is_empty() {
        return false;
    }
    if account == user {
        return true;
    }
    if account.contains('@') && user.contains('@') {
        return false;
    }
    local_part(&account) == local_part(&user)
}

/// Find the entries for each code. A login that names the user wins over one that names only
/// the site; a code with no account fits every login of its site. When the site has logins but
/// none names the user, the person chooses among them (or a separate entry).
pub fn match_codes(codes: &[AuthCode], entry_names: &[String]) -> Vec<CodeMatch> {
    let parts: Vec<Parts> = entry_names.iter().map(|n| split(n)).collect();
    let mut taken: HashSet<String> = entry_names.iter().map(|n| n.to_lowercase()).collect();
    codes
        .iter()
        .map(|code| {
            let site_hits: Vec<&Parts> = parts
                .iter()
                .filter(|p| issuer_matches_site(&code.issuer, p.site))
                .collect();
            let by_user: Vec<&Parts> = site_hits
                .iter()
                .copied()
                .filter(|p| {
                    code.account.trim().is_empty()
                        || p.user
                            .is_some_and(|u| account_matches_user(&code.account, u))
                })
                .collect();
            let hits = if by_user.is_empty() {
                // No login names this user; a login with no user part may still be theirs.
                site_hits
                    .iter()
                    .copied()
                    .filter(|p| p.user.is_none())
                    .collect()
            } else {
                by_user
            };
            match hits.as_slice() {
                // Logins of the site exist but none names this user: the person decides.
                [] if !site_hits.is_empty() => {
                    CodeMatch::Choose(site_hits.iter().map(|p| p.name.to_owned()).collect())
                }
                [] => CodeMatch::NewEntry(naming::make_unique(new_entry_name(code), &mut taken)),
                [one] => CodeMatch::Attach(one.name.to_owned()),
                many => CodeMatch::Choose(many.iter().map(|p| p.name.to_owned()).collect()),
            }
        })
        .collect()
}

/// `issuer-in-lower-case/account`, safe as a file path.
fn new_entry_name(code: &AuthCode) -> String {
    let issuer = naming::safe_part(&code.issuer.to_lowercase());
    let account = naming::safe_part(&code.account);
    match (issuer.is_empty(), account.is_empty()) {
        (false, false) => format!("{issuer}/{account}"),
        (false, true) => issuer,
        (true, false) => account,
        (true, true) => "authenticator".to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use zeroize::Zeroizing;

    use super::*;
    use crate::import::otp_sources::CodeKind;

    fn code(issuer: &str, account: &str) -> AuthCode {
        AuthCode {
            issuer: issuer.to_owned(),
            account: account.to_owned(),
            uri: Zeroizing::new("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP".to_owned()),
            kind: CodeKind::Totp,
        }
    }

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn one_login_gets_the_code() {
        let store = names(&["github.com/me@example.com", "google.com/me@example.com"]);
        let got = match_codes(
            &[
                code("GitHub", "me@example.com"),
                code("Google", "ME@Example.com"),
                code("GitHub", "me"),
            ],
            &store,
        );
        assert_eq!(
            got,
            [
                CodeMatch::Attach("github.com/me@example.com".to_owned()),
                CodeMatch::Attach("google.com/me@example.com".to_owned()),
                CodeMatch::Attach("github.com/me@example.com".to_owned()),
            ]
        );
    }

    #[test]
    fn no_login_gives_a_new_entry_and_names_do_not_repeat() {
        let store = names(&["github.com/me", "notes/todo"]);
        let got = match_codes(
            &[
                code("Dropbox Inc", "me@example.com"),
                code("Dropbox Inc", "me@example.com"),
                code("GitLab", "someone-else"),
                code("", ""),
            ],
            &store,
        );
        assert_eq!(
            got,
            [
                CodeMatch::NewEntry("dropbox inc/me@example.com".to_owned()),
                CodeMatch::NewEntry("dropbox inc/me@example.com-2".to_owned()),
                CodeMatch::NewEntry("gitlab/someone-else".to_owned()),
                CodeMatch::NewEntry("authenticator".to_owned()),
            ]
        );
    }

    #[test]
    fn a_site_without_the_user_is_a_choice() {
        let store = names(&["github.com/me", "github.com/work"]);
        assert_eq!(
            match_codes(&[code("GitHub", "someone-else")], &store),
            [CodeMatch::Choose(store.clone())]
        );
    }

    #[test]
    fn several_logins_are_a_choice() {
        let store = names(&["github.com/me", "gist.github.com/me", "github.com/work"]);
        let got = match_codes(&[code("GitHub", "me"), code("GitHub", "")], &store);
        assert_eq!(
            got[0],
            CodeMatch::Choose(vec![
                "github.com/me".to_owned(),
                "gist.github.com/me".to_owned()
            ])
        );
        assert_eq!(got[1], CodeMatch::Choose(store.clone()));
    }

    #[test]
    fn a_login_without_user_is_the_fallback() {
        let store = names(&["github.com", "gitlab.com/me"]);
        assert_eq!(
            match_codes(&[code("GitHub", "me")], &store),
            [CodeMatch::Attach("github.com".to_owned())]
        );
    }

    #[test]
    fn two_emails_must_agree() {
        let store = names(&["github.com/me@one.example"]);
        assert_eq!(
            match_codes(&[code("GitHub", "me@two.example")], &store)[0],
            CodeMatch::Choose(store.clone())
        );
    }
}
