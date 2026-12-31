use thiserror::Error;

pub type Result<T> = std::result::Result<T, Error>;

/// The single error type of the crate. Messages never contain secret data.
#[derive(Debug, Error)]
pub enum Error {
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),

    #[error("openpgp error: {0}")]
    Pgp(#[from] pgp::errors::Error),

    #[error("invalid entry path: {0}")]
    InvalidPath(String),

    #[error("entry not found: {0}")]
    NotFound(String),

    #[error("store directory not found: {0}")]
    StoreNotFound(String),

    #[error("no .gpg-id with recipients found for entry: {0}")]
    NoRecipients(String),

    #[error("recipient matches no key in the keyring: {0}")]
    RecipientNotFound(String),

    #[error("recipient matches more than one key: {0}")]
    AmbiguousRecipient(String),

    #[error("key has no encryption-capable subkey: {0}")]
    NoEncryptionKey(String),

    #[error("the key has expired: {0}")]
    KeyExpired(String),

    #[error("the key has been revoked: {0}")]
    KeyRevoked(String),

    #[error("no secret key loaded in the keyring")]
    NoSecretKey,

    #[error("none of the recipients is a trusted key: {0}")]
    NoTrustedRecipients(String),

    #[error("no key found in the supplied data")]
    NoKeyData,

    #[error("decrypted entry is not valid UTF-8")]
    InvalidUtf8,

    #[error("git error: {0}")]
    Git(#[from] git2::Error),

    #[error("push rejected by remote: {0}")]
    PushRejected(String),

    #[error("no CA certificates could be loaded from: {0}")]
    CaCerts(String),

    #[error("repository HEAD is not on a branch")]
    DetachedHead,

    #[error("wrong passphrase for the secret key")]
    WrongPassphrase,

    #[error("the key is protected by a passphrase")]
    KeyIsProtected,

    #[error("this key's passphrase protection is not supported: {0}")]
    UnsupportedKeyProtection(String),

    #[error("the entry is not encrypted for this key")]
    NotForThisKey { key_ids: Vec<String> },

    #[error("the entry is protected with a password")]
    PasswordProtected,

    #[error("the file is not an OpenPGP message")]
    NotOpenPgp,

    #[error("invalid input: {0}")]
    InvalidInput(String),

    #[error("already exists: {0}")]
    AlreadyExists(String),

    #[error("one-time password error: {0}")]
    Otp(String),

    #[error("ssh key error: {0}")]
    SshKey(String),

    #[error("settings error: {0}")]
    Settings(String),

    #[error("the file is not in a format that can be imported")]
    UnrecognisedFormat,

    #[error("the export is protected with a password")]
    EncryptedExport,

    #[error("wrong password for the export file")]
    WrongFilePassword,
}

impl Error {
    /// A short stable name for the error variant, safe to print.
    pub fn kind(&self) -> &'static str {
        match self {
            Error::Io(_) => "io",
            Error::Pgp(_) => "pgp",
            Error::InvalidPath(_) => "invalid-path",
            Error::NotFound(_) => "not-found",
            Error::StoreNotFound(_) => "store-not-found",
            Error::NoRecipients(_) => "no-recipients",
            Error::RecipientNotFound(_) => "recipient-not-found",
            Error::AmbiguousRecipient(_) => "ambiguous-recipient",
            Error::NoEncryptionKey(_) => "no-encryption-key",
            Error::KeyExpired(_) => "key-expired",
            Error::KeyRevoked(_) => "key-revoked",
            Error::NoSecretKey => "no-secret-key",
            Error::NoTrustedRecipients(_) => "no-trusted-recipients",
            Error::NoKeyData => "no-key-data",
            Error::InvalidUtf8 => "invalid-utf8",
            Error::Git(e) if e.code() == git2::ErrorCode::Auth => "auth-failed",
            Error::Git(_) => "git",
            Error::PushRejected(_) => "push-rejected",
            Error::CaCerts(_) => "ca-certs",
            Error::DetachedHead => "detached-head",
            Error::WrongPassphrase => "wrong-passphrase",
            Error::KeyIsProtected => "key-is-protected",
            Error::UnsupportedKeyProtection(_) => "unsupported-key-protection",
            Error::NotForThisKey { .. } => "not-for-this-key",
            Error::PasswordProtected => "password-protected",
            Error::NotOpenPgp => "not-openpgp",
            Error::InvalidInput(_) => "invalid-input",
            Error::AlreadyExists(_) => "already-exists",
            Error::Otp(_) => "otp",
            Error::SshKey(_) => "ssh-key",
            Error::Settings(_) => "settings",
            Error::UnrecognisedFormat => "unrecognised-format",
            Error::EncryptedExport => "encrypted-export",
            Error::WrongFilePassword => "wrong-file-password",
        }
    }
}
