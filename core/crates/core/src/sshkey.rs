//! An ed25519 SSH key pair for git over SSH.
//!
//! The private key is OpenSSH text, which `git::Auth::SshKey` takes straight from memory.

// ssh-key still takes the older `rand_core` generator, so it comes from its own re-export.
use ssh_key::{Algorithm, LineEnding, PrivateKey, rand_core::OsRng};
use zeroize::Zeroizing;

use crate::error::{Error, Result};

const COMMENT: &str = "zarkey";

#[derive(Debug)]
pub struct SshKeyPair {
    /// `-----BEGIN OPENSSH PRIVATE KEY-----` text, not encrypted.
    pub private_key: Zeroizing<String>,
    /// One `authorized_keys` line: `ssh-ed25519 AAAA... zarkey`.
    pub public_key: String,
}

fn ssh_error(e: ssh_key::Error) -> Error {
    Error::SshKey(e.to_string())
}

/// Generate a new key pair with the OS random generator.
pub fn generate_ssh_key() -> Result<SshKeyPair> {
    let mut key = PrivateKey::random(&mut OsRng, Algorithm::Ed25519).map_err(ssh_error)?;
    key.set_comment(COMMENT);
    let private_key = key.to_openssh(LineEnding::LF).map_err(ssh_error)?;
    let public_key = key.public_key().to_openssh().map_err(ssh_error)?;
    Ok(SshKeyPair {
        private_key,
        public_key,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_a_valid_ed25519_pair() {
        let pair = generate_ssh_key().unwrap();
        assert!(
            pair.private_key
                .starts_with("-----BEGIN OPENSSH PRIVATE KEY-----\n")
        );
        assert!(pair.public_key.starts_with("ssh-ed25519 AAAA"));
        assert!(pair.public_key.ends_with(" zarkey"));
        assert!(!pair.public_key.contains('\n'));

        let parsed = PrivateKey::from_openssh(pair.private_key.as_bytes()).unwrap();
        assert_eq!(parsed.public_key().to_openssh().unwrap(), pair.public_key);
        assert!(!parsed.is_encrypted());
    }

    #[test]
    fn keys_are_unique() {
        let a = generate_ssh_key().unwrap();
        let b = generate_ssh_key().unwrap();
        assert_ne!(a.public_key, b.public_key);
    }
}
