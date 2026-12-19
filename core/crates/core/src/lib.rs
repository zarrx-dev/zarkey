//! Core of Zarkey: read and write a `pass`-compatible password store.

pub mod crypto;
pub mod entry;
mod error;
pub mod generator;
pub mod git;
pub mod import;
pub mod keys;
pub mod otp;
pub mod settings;
pub mod sshkey;
pub mod store;

pub use crypto::Keyring;
pub use entry::{Entry, Line};
pub use error::{Error, Result};
pub use store::Store;
