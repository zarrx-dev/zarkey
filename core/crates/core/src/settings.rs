//! App settings, saved as JSON at a path the caller chooses.
//!
//! Reading is forgiving on purpose: a missing file, a file that is not valid JSON, unknown
//! fields, missing fields and values that are not allowed all fall back to the defaults, one
//! field at a time.

use std::{fs, path::Path};

use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Map, Value};

use crate::{
    error::{Error, Result},
    generator::{CharsOptions, WordsOptions},
    store::write_atomic,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PassphrasePeriod {
    #[serde(rename = "24h")]
    Hours24,
    #[serde(rename = "72h")]
    Hours72,
    #[serde(rename = "7d")]
    Days7,
    #[serde(rename = "never")]
    Never,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ClearClipboard {
    #[serde(rename = "30s")]
    Seconds30,
    #[serde(rename = "1m")]
    Minute1,
    #[serde(rename = "never")]
    Never,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    System,
    Light,
    Dark,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GeneratorMode {
    Chars,
    Words,
}

/// How the vault list is laid out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VaultListStyle {
    Flat,
    Groups,
    Folders,
}

/// The password generator choices the app remembers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GeneratorSettings {
    pub mode: GeneratorMode,
    pub chars: CharsOptions,
    pub words: WordsOptions,
}

impl Default for GeneratorSettings {
    fn default() -> Self {
        GeneratorSettings {
            mode: GeneratorMode::Chars,
            chars: CharsOptions::default(),
            words: WordsOptions::default(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Settings {
    /// How long the app may sit in the background before it locks, for example `5m`.
    /// The core keeps the text; the app decides what it means.
    pub lock_after: String,
    pub passphrase_period: PassphrasePeriod,
    pub passphrase_after_restart: bool,
    pub clear_clipboard: ClearClipboard,
    pub block_screenshots: bool,
    pub theme: Theme,
    pub auto_sync: bool,
    /// Use the icon of the installed Android app an entry is tied to.
    pub app_icons: bool,
    /// Download an entry's site icon, straight from the site.
    pub site_icons: bool,
    /// Flat list, groups under folder headers, or folders to open.
    pub vault_list_style: VaultListStyle,
    /// Autofill offers to save a login typed into another app. Read by the autofill service.
    pub offer_save_logins: bool,
    /// Copy the one-time code after a password fill on a screen without a code field.
    pub copy_code_after_fill: bool,
    pub generator: GeneratorSettings,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            lock_after: "5m".to_owned(),
            passphrase_period: PassphrasePeriod::Hours72,
            passphrase_after_restart: true,
            clear_clipboard: ClearClipboard::Seconds30,
            block_screenshots: true,
            theme: Theme::System,
            auto_sync: true,
            app_icons: true,
            site_icons: true,
            vault_list_style: VaultListStyle::Flat,
            offer_save_logins: true,
            copy_code_after_fill: false,
            generator: GeneratorSettings::default(),
        }
    }
}

/// Replace `slot` with the value of `key` if it is present and of the right type.
fn take<T: DeserializeOwned>(object: &Map<String, Value>, key: &str, slot: &mut T) {
    if let Some(value) = object.get(key)
        && let Ok(parsed) = serde_json::from_value(value.clone())
    {
        *slot = parsed;
    }
}

fn object<'a>(object: &'a Map<String, Value>, key: &str) -> Option<&'a Map<String, Value>> {
    object.get(key).and_then(Value::as_object)
}

impl Settings {
    /// Parse settings text, falling back to defaults field by field.
    pub fn from_json(text: &str) -> Settings {
        let mut settings = Settings::default();
        let Ok(Value::Object(root)) = serde_json::from_str::<Value>(text) else {
            return settings;
        };
        take(&root, "lock_after", &mut settings.lock_after);
        take(&root, "passphrase_period", &mut settings.passphrase_period);
        take(
            &root,
            "passphrase_after_restart",
            &mut settings.passphrase_after_restart,
        );
        take(&root, "clear_clipboard", &mut settings.clear_clipboard);
        take(&root, "block_screenshots", &mut settings.block_screenshots);
        take(&root, "theme", &mut settings.theme);
        take(&root, "auto_sync", &mut settings.auto_sync);
        take(&root, "app_icons", &mut settings.app_icons);
        take(&root, "site_icons", &mut settings.site_icons);
        take(&root, "vault_list_style", &mut settings.vault_list_style);
        take(&root, "offer_save_logins", &mut settings.offer_save_logins);
        take(
            &root,
            "copy_code_after_fill",
            &mut settings.copy_code_after_fill,
        );

        if let Some(generator) = object(&root, "generator") {
            let g = &mut settings.generator;
            take(generator, "mode", &mut g.mode);
            if let Some(chars) = object(generator, "chars") {
                take(chars, "length", &mut g.chars.length);
                take(chars, "letters", &mut g.chars.letters);
                take(chars, "digits", &mut g.chars.digits);
                take(chars, "symbols", &mut g.chars.symbols);
            }
            if let Some(words) = object(generator, "words") {
                take(words, "count", &mut g.words.count);
                take(words, "separator", &mut g.words.separator);
                take(words, "capitalize", &mut g.words.capitalize);
                take(words, "add_number", &mut g.words.add_number);
            }
        }
        settings.sanitize();
        settings
    }

    /// Put values that the app does not offer back to their defaults.
    pub fn sanitize(&mut self) {
        let defaults = Settings::default();
        if self.lock_after.trim().is_empty() {
            self.lock_after = defaults.lock_after;
        }
        if self.generator.chars.validate().is_err() {
            self.generator.chars = defaults.generator.chars;
        }
        if self.generator.words.validate().is_err() {
            self.generator.words = defaults.generator.words;
        }
    }

    /// Read the settings file. A missing or unreadable-as-JSON file gives the defaults; only a
    /// real I/O failure is an error.
    pub fn load(path: impl AsRef<Path>) -> Result<Settings> {
        match fs::read_to_string(path.as_ref()) {
            Ok(text) => Ok(Settings::from_json(&text)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Settings::default()),
            Err(e) => Err(e.into()),
        }
    }

    /// Save the settings (after `sanitize`) as pretty JSON, replacing the file atomically.
    pub fn save(&self, path: impl AsRef<Path>) -> Result<()> {
        let mut clean = self.clone();
        clean.sanitize();
        let json =
            serde_json::to_string_pretty(&clean).map_err(|e| Error::Settings(e.to_string()))?;
        write_atomic(path.as_ref(), format!("{json}\n").as_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::generator::Separator;

    #[test]
    fn defaults_match_the_plan() {
        let s = Settings::default();
        assert_eq!(s.lock_after, "5m");
        assert_eq!(s.passphrase_period, PassphrasePeriod::Hours72);
        assert!(s.passphrase_after_restart);
        assert_eq!(s.clear_clipboard, ClearClipboard::Seconds30);
        assert!(s.block_screenshots);
        assert_eq!(s.theme, Theme::System);
        assert!(s.auto_sync);
        assert!(s.app_icons);
        assert!(s.site_icons);
        assert_eq!(s.generator.mode, GeneratorMode::Chars);
    }

    #[test]
    fn icon_switches_round_trip_and_default_on_when_missing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let s = Settings {
            app_icons: false,
            site_icons: false,
            ..Settings::default()
        };
        s.save(&path).unwrap();
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("\"app_icons\": false"), "{text}");
        assert!(text.contains("\"site_icons\": false"), "{text}");
        assert_eq!(Settings::load(&path).unwrap(), s);

        let old = Settings::from_json(r#"{ "theme": "dark" }"#);
        assert!(old.app_icons && old.site_icons);
    }

    #[test]
    fn vault_list_style_round_trips_and_defaults_to_flat_when_missing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let s = Settings {
            vault_list_style: VaultListStyle::Folders,
            ..Settings::default()
        };
        s.save(&path).unwrap();
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("\"vault_list_style\": \"folders\""), "{text}");
        assert_eq!(Settings::load(&path).unwrap(), s);

        let old = Settings::from_json(r#"{ "theme": "dark" }"#);
        assert_eq!(old.vault_list_style, VaultListStyle::Flat);
        let bad = Settings::from_json(r#"{ "vault_list_style": "tree" }"#);
        assert_eq!(bad.vault_list_style, VaultListStyle::Flat);
    }

    #[test]
    fn offer_save_logins_round_trips_and_defaults_to_on_when_missing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let s = Settings {
            offer_save_logins: false,
            ..Settings::default()
        };
        s.save(&path).unwrap();
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("\"offer_save_logins\": false"), "{text}");
        assert_eq!(Settings::load(&path).unwrap(), s);

        assert!(Settings::default().offer_save_logins);
        let old = Settings::from_json(r#"{ "theme": "dark" }"#);
        assert!(old.offer_save_logins);
    }

    #[test]
    fn copy_code_after_fill_round_trips_and_defaults_to_off_when_missing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let s = Settings {
            copy_code_after_fill: true,
            ..Settings::default()
        };
        s.save(&path).unwrap();
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("\"copy_code_after_fill\": true"), "{text}");
        assert_eq!(Settings::load(&path).unwrap(), s);

        assert!(!Settings::default().copy_code_after_fill);
        let old = Settings::from_json(r#"{ "theme": "dark" }"#);
        assert!(!old.copy_code_after_fill);
    }

    #[test]
    fn save_and_load_round_trip_with_exact_json_names() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sub/settings.json");
        let mut s = Settings {
            theme: Theme::Dark,
            passphrase_period: PassphrasePeriod::Days7,
            clear_clipboard: ClearClipboard::Never,
            ..Settings::default()
        };
        s.generator.mode = GeneratorMode::Words;
        s.generator.words.separator = Separator::Dot;
        s.save(&path).unwrap();

        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("\"passphrase_period\": \"7d\""), "{text}");
        assert!(text.contains("\"theme\": \"dark\""), "{text}");
        assert!(text.contains("\"separator\": \"dot\""), "{text}");
        assert_eq!(Settings::load(&path).unwrap(), s);
    }

    #[test]
    fn missing_or_broken_files_give_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        assert_eq!(Settings::load(&path).unwrap(), Settings::default());
        fs::write(&path, "{ not json").unwrap();
        assert_eq!(Settings::load(&path).unwrap(), Settings::default());
        fs::write(&path, "[1, 2]").unwrap();
        assert_eq!(Settings::load(&path).unwrap(), Settings::default());
    }

    #[test]
    fn unknown_and_missing_fields_fall_back_one_by_one() {
        let s = Settings::from_json(
            r#"{ "theme": "light", "future_option": 1, "auto_sync": false,
                 "generator": { "mode": "words", "words": { "count": 6 }, "extra": true } }"#,
        );
        assert_eq!(s.theme, Theme::Light);
        assert!(!s.auto_sync);
        assert_eq!(s.generator.mode, GeneratorMode::Words);
        assert_eq!(s.generator.words.count, 6);
        assert_eq!(s.lock_after, "5m");
        assert_eq!(s.generator.chars, CharsOptions::default());
    }

    #[test]
    fn a_file_saved_with_the_removed_request_timeout_still_loads() {
        let s = Settings::from_json(
            r#"{ "theme": "dark", "request_timeout_secs": 120, "auto_sync": false }"#,
        );
        assert_eq!(s.theme, Theme::Dark);
        assert!(!s.auto_sync);
        assert!(
            !serde_json::to_string(&s)
                .unwrap()
                .contains("request_timeout")
        );
    }

    #[test]
    fn values_that_are_not_allowed_fall_back() {
        let s = Settings::from_json(
            r#"{ "theme": "purple", "passphrase_period": "1h", "clear_clipboard": 5,
                 "lock_after": "  ", "block_screenshots": "yes",
                 "generator": { "chars": { "length": 3 }, "words": { "count": 99 } } }"#,
        );
        assert_eq!(s, Settings::default());
    }
}
