//! Entry names for imported logins: `host/username`, safe as a file path.

use std::collections::HashSet;

use super::ImportItem;

/// The longest path segment in bytes. File systems allow 255 bytes, and `.gpg` and a
/// `-2` style number are added after this.
const MAX_PART_BYTES: usize = 200;

/// The host of a URL without `www.`, lower case. `None` when there is none. Accepts a URL
/// without a scheme.
pub fn host_of(url: &str) -> Option<String> {
    let url = url.trim();
    let rest = url.split_once("://").map_or(url, |(_, rest)| rest);
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let authority = authority.rsplit('@').next().unwrap_or("");
    let host = match authority.rsplit_once(':') {
        Some((host, port)) if port.bytes().all(|b| b.is_ascii_digit()) => host,
        _ => authority,
    };
    let host = host.trim().to_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host);
    (!host.is_empty()).then(|| host.to_owned())
}

/// One path segment: characters that are not safe in a file name become `_`, leading dots
/// are dropped (so `..` cannot appear), and the length is capped.
pub fn safe_part(text: &str) -> String {
    let replaced: String = text
        .trim()
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let mut flat = replaced;
    while flat.contains("..") {
        flat = flat.replace("..", "_");
    }
    let trimmed = flat.trim_start_matches('.').trim_end_matches(['.', ' ']);
    // Cap by bytes (file names are limited in bytes, not characters), cutting at a character
    // boundary, then drop the dots and spaces the cut may have left at the end.
    let mut end = trimmed.len().min(MAX_PART_BYTES);
    while !trimmed.is_char_boundary(end) {
        end -= 1;
    }
    trimmed[..end].trim_end_matches(['.', ' ']).to_owned()
}

/// The entry name for an item: host (or title when the URL has no host), then `/` and the
/// username. Empty parts are left out; an item with nothing to name it is `unnamed`.
pub fn entry_name(item: &ImportItem) -> String {
    let base = host_of(&item.url).map_or_else(|| safe_part(&item.title), |h| safe_part(&h));
    let user = safe_part(&item.username);
    match (base.is_empty(), user.is_empty()) {
        (false, false) => format!("{base}/{user}"),
        (false, true) => base,
        (true, false) => user,
        (true, true) => "unnamed".to_owned(),
    }
}

/// Folder and file name for an item whose username is kept inside the entry, so the path never
/// carries it. The folder is the host (or the title when there is none). The file name is the
/// file's own title, or `login` when the title only repeats the site or names the account. A
/// login without a username whose title is an email address is named by its account too.
pub fn private_name(item: &ImportItem) -> (String, String) {
    let host = host_of(&item.url);
    let title = safe_part(&item.title);
    let account = names_account(&item.title, &item.username) || item.title_account().is_some();
    let mut folder = match &host {
        Some(host) => safe_part(host),
        None if account => String::new(),
        None => title.clone(),
    };
    if folder.is_empty() {
        folder = "unnamed".to_owned();
    }
    let only_site = title.to_lowercase() == folder.to_lowercase()
        || host.is_some_and(|host| is_host(&item.title, &host));
    let leaf = if title.is_empty() || only_site || account {
        "login".to_owned()
    } else {
        title
    };
    (folder, leaf)
}

/// Whether a title is just the host, written with or without a scheme, `www.` or a slash.
fn is_host(title: &str, host: &str) -> bool {
    let title = title.trim();
    let rest = title.split_once("://").map_or(title, |(_, rest)| rest);
    let rest = rest.trim_end_matches('/');
    !rest.contains(['/', ' ']) && host_of(rest).as_deref() == Some(host)
}

/// Whether the text is the username, or holds it as a word of its own, as in `Site (alex)`.
fn names_account(text: &str, username: &str) -> bool {
    let text = safe_part(text).to_lowercase();
    let user = safe_part(username).to_lowercase();
    if user.is_empty() {
        return false;
    }
    let edge = |c: Option<char>| c.is_none_or(|c| !c.is_alphanumeric());
    text == user
        || text.match_indices(&user).any(|(at, found)| {
            edge(text[..at].chars().next_back()) && edge(text[at + found.len()..].chars().next())
        })
}

/// The text, trimmed, when all of it is an email address: no spaces, one `@`, then a domain
/// with a dot. Addresses inside longer text do not count.
pub(crate) fn email_in(text: &str) -> Option<&str> {
    let text = text.trim();
    let (local, domain) = text.split_once('@')?;
    let label =
        |part: &str| !part.is_empty() && part.chars().all(|c| c.is_alphanumeric() || c == '-');
    let shaped = !local.is_empty()
        && !text.contains(char::is_whitespace)
        && domain.contains('.')
        && domain.split('.').all(label);
    shaped.then_some(text)
}

/// Names for all items, unique inside the import: a repeat gets `-2`, `-3`, and so on.
pub fn unique_names(items: &[ImportItem]) -> Vec<String> {
    let mut taken = HashSet::new();
    items
        .iter()
        .map(|item| make_unique(entry_name(item), &mut taken))
        .collect()
}

/// `name` if free, else `name-2`, `name-3`, ... Marks the result as taken. Compared in lower
/// case, so two names that differ only in case never share a file on a case-folding disk.
pub fn make_unique(name: String, taken: &mut HashSet<String>) -> String {
    let mut candidate = name.clone();
    let mut n = 2;
    while !taken.insert(candidate.to_lowercase()) {
        candidate = format!("{name}-{n}");
        n += 1;
    }
    candidate
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(title: &str, url: &str, user: &str) -> ImportItem {
        ImportItem::new(title, url, user, "pw")
    }

    #[test]
    fn hosts() {
        assert_eq!(
            host_of("https://www.Example.com/login?x=1").unwrap(),
            "example.com"
        );
        assert_eq!(
            host_of("http://user:pw@example.com:8080/a").unwrap(),
            "example.com"
        );
        assert_eq!(host_of("example.com/path").unwrap(), "example.com");
        assert_eq!(
            host_of("androidapp://com.example.app").unwrap(),
            "com.example.app"
        );
        assert_eq!(host_of(""), None);
    }

    #[test]
    fn names() {
        assert_eq!(
            entry_name(&item("Ex", "https://www.example.com", "me@example.com")),
            "example.com/me@example.com"
        );
        assert_eq!(
            entry_name(&item("Ex", "https://example.com", "")),
            "example.com"
        );
        assert_eq!(entry_name(&item("My Bank", "", "joe")), "My Bank/joe");
        assert_eq!(entry_name(&item("My Bank", "", "")), "My Bank");
        assert_eq!(entry_name(&item("", "", "")), "unnamed");
    }

    #[test]
    fn unsafe_characters_cannot_escape() {
        let name = entry_name(&item("", "https://example.com", "../../etc/passwd"));
        assert_eq!(name, "example.com/____etc_passwd");
        assert!(!name.contains(".."));
        assert_eq!(entry_name(&item("..", "", "")), "_");
        assert_eq!(entry_name(&item(".hidden", "", "")), "hidden");
        assert_eq!(entry_name(&item("a:b*c?", "", "")), "a_b_c_");
        assert_eq!(entry_name(&item("/abs", "", "")), "_abs");
        let long = entry_name(&item(&"x".repeat(500), "", ""));
        assert_eq!(long.len(), MAX_PART_BYTES);
    }

    #[test]
    fn long_names_are_capped_by_bytes_at_a_character() {
        // 3 bytes each: 66 characters is 198 bytes, a 67th would pass 200.
        let cjk = safe_part(&"名".repeat(100));
        assert_eq!(cjk, "名".repeat(66));
        // 4 bytes each: 50 characters is exactly 200 bytes.
        let emoji = safe_part(&"🔑".repeat(100));
        assert_eq!(emoji, "🔑".repeat(50));
        // A cut that ends in dots or spaces drops them.
        let text = format!("{}. . .tail", "x".repeat(198));
        assert_eq!(safe_part(&text), "x".repeat(198));
        // The suffixes added later still fit in 255 bytes with `.gpg`.
        let mut taken = HashSet::new();
        make_unique(cjk.clone(), &mut taken);
        let second = make_unique(cjk, &mut taken);
        assert!(second.len() + ".gpg".len() <= 255);
    }

    fn private(title: &str, url: &str, user: &str) -> String {
        let (folder, leaf) = private_name(&item(title, url, user));
        format!("{folder}/{leaf}")
    }

    #[test]
    fn an_address_as_the_whole_title_is_not_a_file_name() {
        let url = "https://github.com";
        for user in ["", "  "] {
            assert_eq!(private(" alex@mail.test ", url, user), "github.com/login");
            assert_eq!(private("alex@mail.test", "", user), "unnamed/login");
        }
    }

    #[test]
    fn other_private_names_stay() {
        let url = "https://github.com";
        let mail = "alex@mail.test";
        for (title, user, name) in [
            ("GitHub alex", mail, "github.com/GitHub alex"),
            ("alex", mail, "github.com/alex"),
            (
                "GitHub (alex@mail.test)",
                "",
                "github.com/GitHub (alex@mail.test)",
            ),
            ("GitHub (alex@mail.test)", mail, "github.com/login"),
            (mail, "alex", "github.com/login"),
            ("Work", "", "github.com/Work"),
            ("@home", "", "github.com/@home"),
            ("R&D @ office", "", "github.com/R&D @ office"),
        ] {
            assert_eq!(private(title, url, user), name, "{title}");
        }
    }

    #[test]
    fn only_a_whole_address_is_an_email() {
        assert_eq!(email_in(" Alex@Mail.Test "), Some("Alex@Mail.Test"));
        for text in [
            "",
            "@home",
            "@mail.test",
            "alex@",
            "alex@localhost",
            "alex@.test",
            "alex@mail.test.",
            "a@b@mail.test",
            "R&D @ office",
            "GitHub (alex@mail.test)",
            "(alex@mail.test)",
        ] {
            assert_eq!(email_in(text), None, "{text}");
        }
    }

    #[test]
    fn repeats_get_a_number() {
        let items = [
            item("", "https://example.com", "me"),
            item("", "https://www.example.com", "me"),
            item("", "https://example.com", "Me"),
            item("", "https://example.com", "me"),
            item("", "https://example.com", "other"),
        ];
        assert_eq!(
            unique_names(&items),
            [
                "example.com/me",
                "example.com/me-2",
                "example.com/Me-3",
                "example.com/me-4",
                "example.com/other"
            ]
        );
    }
}
