//! Password generator: random characters or random words (EFF large wordlist).
//!
//! All randomness comes from the operating system (`SysRng`).

use rand::{RngExt, rand_core::UnwrapErr, rngs::SysRng, seq::SliceRandom};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::error::{Error, Result};

/// The EFF large wordlist (7776 words), one per line, without the dice numbers.
/// From https://www.eff.org/dice, licensed CC BY 3.0 US.
const WORDLIST: &str = include_str!("eff_large_wordlist.txt");

const LETTERS: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS: &[u8] = b"0123456789";
const SYMBOLS: &[u8] = b"!@#$%^&*-_=+?.,:;";

pub const CHARS_MIN_LENGTH: u32 = 8;
pub const CHARS_MAX_LENGTH: u32 = 64;
pub const WORDS_MIN_COUNT: u32 = 3;
pub const WORDS_MAX_COUNT: u32 = 8;

/// Options for `generate_chars`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CharsOptions {
    pub length: u32,
    pub letters: bool,
    pub digits: bool,
    pub symbols: bool,
}

impl Default for CharsOptions {
    fn default() -> Self {
        CharsOptions {
            length: 20,
            letters: true,
            digits: true,
            symbols: true,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Separator {
    #[default]
    Hyphen,
    Dot,
    Space,
    Underscore,
}

impl Separator {
    fn as_str(self) -> &'static str {
        match self {
            Separator::Hyphen => "-",
            Separator::Dot => ".",
            Separator::Space => " ",
            Separator::Underscore => "_",
        }
    }
}

/// Options for `generate_words`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WordsOptions {
    pub count: u32,
    pub separator: Separator,
    pub capitalize: bool,
    /// Append one random digit to one random word.
    pub add_number: bool,
}

impl Default for WordsOptions {
    fn default() -> Self {
        WordsOptions {
            count: 4,
            separator: Separator::Hyphen,
            capitalize: false,
            add_number: false,
        }
    }
}

impl CharsOptions {
    pub fn validate(&self) -> Result<()> {
        if !(CHARS_MIN_LENGTH..=CHARS_MAX_LENGTH).contains(&self.length) {
            return Err(Error::InvalidInput(format!(
                "length must be {CHARS_MIN_LENGTH} to {CHARS_MAX_LENGTH}"
            )));
        }
        if !(self.letters || self.digits || self.symbols) {
            return Err(Error::InvalidInput(
                "choose at least one kind of character".to_owned(),
            ));
        }
        Ok(())
    }
}

impl WordsOptions {
    pub fn validate(&self) -> Result<()> {
        if !(WORDS_MIN_COUNT..=WORDS_MAX_COUNT).contains(&self.count) {
            return Err(Error::InvalidInput(format!(
                "word count must be {WORDS_MIN_COUNT} to {WORDS_MAX_COUNT}"
            )));
        }
        Ok(())
    }
}

fn pick(rng: &mut UnwrapErr<SysRng>, set: &[u8]) -> char {
    char::from(set[rng.random_range(0..set.len())])
}

/// Random characters, with at least one from every enabled class.
pub fn generate_chars(options: &CharsOptions) -> Result<Zeroizing<String>> {
    options.validate()?;
    let mut rng = UnwrapErr(SysRng);
    let classes: Vec<&[u8]> = [
        (options.letters, LETTERS),
        (options.digits, DIGITS),
        (options.symbols, SYMBOLS),
    ]
    .into_iter()
    .filter_map(|(on, set)| on.then_some(set))
    .collect();
    let all: Vec<u8> = classes.iter().flat_map(|s| s.iter().copied()).collect();

    let mut chars: Vec<char> = classes.iter().map(|set| pick(&mut rng, set)).collect();
    while chars.len() < options.length as usize {
        chars.push(pick(&mut rng, &all));
    }
    chars.shuffle(&mut rng);
    Ok(Zeroizing::new(chars.into_iter().collect()))
}

/// The wordlist as a slice of words.
pub fn wordlist() -> Vec<&'static str> {
    WORDLIST.lines().filter(|l| !l.is_empty()).collect()
}

fn capitalize(word: &str) -> String {
    let mut chars = word.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

/// Random words from the EFF large wordlist.
pub fn generate_words(options: &WordsOptions) -> Result<Zeroizing<String>> {
    options.validate()?;
    let mut rng = UnwrapErr(SysRng);
    let list = wordlist();
    let mut words: Vec<String> = (0..options.count)
        .map(|_| {
            let word = list[rng.random_range(0..list.len())];
            if options.capitalize {
                capitalize(word)
            } else {
                word.to_owned()
            }
        })
        .collect();
    if options.add_number {
        let index = rng.random_range(0..words.len());
        words[index].push(pick(&mut rng, DIGITS));
    }
    Ok(Zeroizing::new(words.join(options.separator.as_str())))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chars(length: u32, letters: bool, digits: bool, symbols: bool) -> CharsOptions {
        CharsOptions {
            length,
            letters,
            digits,
            symbols,
        }
    }

    #[test]
    fn wordlist_is_the_full_eff_list() {
        let list = wordlist();
        assert_eq!(list.len(), 7776);
        assert_eq!(list[0], "abacus");
        assert_eq!(list[7775], "zoom");
    }

    #[test]
    fn chars_have_the_length_and_every_enabled_class() {
        for length in [8, 9, 20, 64] {
            for _ in 0..200 {
                let pw = generate_chars(&chars(length, true, true, true)).unwrap();
                assert_eq!(pw.len(), length as usize);
                assert!(pw.bytes().any(|b| b.is_ascii_alphabetic()));
                assert!(pw.bytes().any(|b| b.is_ascii_digit()));
                assert!(pw.bytes().any(|b| SYMBOLS.contains(&b)));
            }
        }
    }

    #[test]
    fn chars_only_use_enabled_classes() {
        for _ in 0..100 {
            let digits = generate_chars(&chars(12, false, true, false)).unwrap();
            assert!(digits.bytes().all(|b| b.is_ascii_digit()));
            let letters = generate_chars(&chars(12, true, false, false)).unwrap();
            assert!(letters.bytes().all(|b| b.is_ascii_alphabetic()));
            let no_letters = generate_chars(&chars(12, false, true, true)).unwrap();
            assert!(!no_letters.bytes().any(|b| b.is_ascii_alphabetic()));
        }
    }

    #[test]
    fn chars_reject_bad_options() {
        assert!(generate_chars(&chars(7, true, true, true)).is_err());
        assert!(generate_chars(&chars(65, true, true, true)).is_err());
        let err = generate_chars(&chars(20, false, false, false)).unwrap_err();
        assert_eq!(err.kind(), "invalid-input");
    }

    #[test]
    fn chars_are_not_repeated() {
        let a = generate_chars(&CharsOptions::default()).unwrap();
        let b = generate_chars(&CharsOptions::default()).unwrap();
        assert_ne!(a, b);
    }

    #[test]
    fn words_follow_the_options() {
        let list = wordlist();
        for count in 3..=8 {
            for (sep, text) in [
                (Separator::Hyphen, "-"),
                (Separator::Dot, "."),
                (Separator::Space, " "),
                (Separator::Underscore, "_"),
            ] {
                let pw = generate_words(&WordsOptions {
                    count,
                    separator: sep,
                    capitalize: false,
                    add_number: false,
                })
                .unwrap();
                // A few EFF words contain a hyphen, so only check the other separators exactly.
                if sep != Separator::Hyphen {
                    let parts: Vec<&str> = pw.split(text).collect();
                    assert_eq!(parts.len(), count as usize);
                    assert!(parts.iter().all(|p| list.contains(p)));
                }
            }
        }
    }

    #[test]
    fn words_capitalize_and_number() {
        for _ in 0..100 {
            let pw = generate_words(&WordsOptions {
                count: 5,
                separator: Separator::Space,
                capitalize: true,
                add_number: true,
            })
            .unwrap();
            let parts: Vec<&str> = pw.split(' ').collect();
            assert_eq!(parts.len(), 5);
            assert!(
                parts
                    .iter()
                    .all(|p| p.chars().next().unwrap().is_uppercase())
            );
            assert_eq!(pw.bytes().filter(|b| b.is_ascii_digit()).count(), 1);
        }
        let plain = generate_words(&WordsOptions::default()).unwrap();
        assert!(
            !plain
                .bytes()
                .any(|b| b.is_ascii_digit() || b.is_ascii_uppercase())
        );
    }

    #[test]
    fn words_reject_bad_counts() {
        for count in [0, 2, 9] {
            let options = WordsOptions {
                count,
                ..WordsOptions::default()
            };
            assert!(generate_words(&options).is_err());
        }
    }
}
