//! App settings through UniFFI: records and enums mirroring `zarkey_core::settings`.

use zarkey_core::settings as core;

use crate::{
    FfiResult,
    extras::{CharsGeneratorOptions, WordsGeneratorOptions},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PassphrasePeriod {
    Hours24,
    Hours72,
    Days7,
    Never,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ClearClipboard {
    Seconds30,
    Minute1,
    Never,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Theme {
    System,
    Light,
    Dark,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum GeneratorMode {
    Chars,
    Words,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum VaultListStyle {
    Flat,
    Groups,
    Folders,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GeneratorSettings {
    pub mode: GeneratorMode,
    pub chars: CharsGeneratorOptions,
    pub words: WordsGeneratorOptions,
}

/// App settings. Defaults: lock after `5m`, passphrase every 72 hours, passphrase after
/// restart, clear clipboard after 30 seconds, 60 second request timeout, screenshots
/// blocked, system theme, auto sync on, generator on characters.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Settings {
    pub lock_after: String,
    pub passphrase_period: PassphrasePeriod,
    pub passphrase_after_restart: bool,
    pub clear_clipboard: ClearClipboard,
    /// One of 30, 60 or 120.
    pub request_timeout_secs: u32,
    pub block_screenshots: bool,
    pub theme: Theme,
    pub auto_sync: bool,
    pub app_icons: bool,
    pub site_icons: bool,
    pub vault_list_style: VaultListStyle,
    pub offer_save_logins: bool,
    pub generator: GeneratorSettings,
}

impl From<core::Settings> for Settings {
    fn from(s: core::Settings) -> Self {
        Settings {
            lock_after: s.lock_after,
            passphrase_period: match s.passphrase_period {
                core::PassphrasePeriod::Hours24 => PassphrasePeriod::Hours24,
                core::PassphrasePeriod::Hours72 => PassphrasePeriod::Hours72,
                core::PassphrasePeriod::Days7 => PassphrasePeriod::Days7,
                core::PassphrasePeriod::Never => PassphrasePeriod::Never,
            },
            passphrase_after_restart: s.passphrase_after_restart,
            clear_clipboard: match s.clear_clipboard {
                core::ClearClipboard::Seconds30 => ClearClipboard::Seconds30,
                core::ClearClipboard::Minute1 => ClearClipboard::Minute1,
                core::ClearClipboard::Never => ClearClipboard::Never,
            },
            request_timeout_secs: s.request_timeout_secs,
            block_screenshots: s.block_screenshots,
            theme: match s.theme {
                core::Theme::System => Theme::System,
                core::Theme::Light => Theme::Light,
                core::Theme::Dark => Theme::Dark,
            },
            auto_sync: s.auto_sync,
            app_icons: s.app_icons,
            site_icons: s.site_icons,
            vault_list_style: match s.vault_list_style {
                core::VaultListStyle::Flat => VaultListStyle::Flat,
                core::VaultListStyle::Groups => VaultListStyle::Groups,
                core::VaultListStyle::Folders => VaultListStyle::Folders,
            },
            offer_save_logins: s.offer_save_logins,
            generator: GeneratorSettings {
                mode: match s.generator.mode {
                    core::GeneratorMode::Chars => GeneratorMode::Chars,
                    core::GeneratorMode::Words => GeneratorMode::Words,
                },
                chars: s.generator.chars.into(),
                words: s.generator.words.into(),
            },
        }
    }
}

impl From<Settings> for core::Settings {
    fn from(s: Settings) -> Self {
        core::Settings {
            lock_after: s.lock_after,
            passphrase_period: match s.passphrase_period {
                PassphrasePeriod::Hours24 => core::PassphrasePeriod::Hours24,
                PassphrasePeriod::Hours72 => core::PassphrasePeriod::Hours72,
                PassphrasePeriod::Days7 => core::PassphrasePeriod::Days7,
                PassphrasePeriod::Never => core::PassphrasePeriod::Never,
            },
            passphrase_after_restart: s.passphrase_after_restart,
            clear_clipboard: match s.clear_clipboard {
                ClearClipboard::Seconds30 => core::ClearClipboard::Seconds30,
                ClearClipboard::Minute1 => core::ClearClipboard::Minute1,
                ClearClipboard::Never => core::ClearClipboard::Never,
            },
            request_timeout_secs: s.request_timeout_secs,
            block_screenshots: s.block_screenshots,
            theme: match s.theme {
                Theme::System => core::Theme::System,
                Theme::Light => core::Theme::Light,
                Theme::Dark => core::Theme::Dark,
            },
            auto_sync: s.auto_sync,
            app_icons: s.app_icons,
            site_icons: s.site_icons,
            vault_list_style: match s.vault_list_style {
                VaultListStyle::Flat => core::VaultListStyle::Flat,
                VaultListStyle::Groups => core::VaultListStyle::Groups,
                VaultListStyle::Folders => core::VaultListStyle::Folders,
            },
            offer_save_logins: s.offer_save_logins,
            generator: core::GeneratorSettings {
                mode: match s.generator.mode {
                    GeneratorMode::Chars => core::GeneratorMode::Chars,
                    GeneratorMode::Words => core::GeneratorMode::Words,
                },
                chars: s.generator.chars.into(),
                words: s.generator.words.into(),
            },
        }
    }
}

/// The default settings.
#[uniffi::export]
pub fn default_settings() -> Settings {
    core::Settings::default().into()
}

/// Read the settings file at `path`. A missing or unreadable-as-JSON file gives the defaults;
/// unknown, missing or not-allowed fields fall back to their defaults one by one.
#[uniffi::export]
pub fn load_settings(path: String) -> FfiResult<Settings> {
    Ok(core::Settings::load(&path)?.into())
}

/// Save the settings as JSON at `path`, replacing the file atomically.
#[uniffi::export]
pub fn save_settings(path: String, settings: Settings) -> FfiResult<()> {
    Ok(core::Settings::from(settings).save(&path)?)
}
