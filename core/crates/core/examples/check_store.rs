//! Decrypt and parse every entry of a store and print only counts and failure kinds.
//!
//! Usage:
//!   gpg --export-secret-keys --armor <KEYID> | cargo run --release --example check_store -- <store-dir>
//!
//! The armored secret key comes from stdin; the passphrase is read from /dev/tty without echo.
//! Nothing decrypted is ever printed. Before decrypting, non-secret key facts are printed (key
//! IDs, algorithms, flags, passphrase protection) together with whether each key unlocks, and
//! the first failing entry gets its full error chain.
//!
//! For automated testing only: if ZARKEY_CHECK_PASSPHRASE_FILE is set, the passphrase is read
//! from that file instead of prompting.

use std::{io::Read, process::ExitCode};

use pgp::{
    composed::SignedSecretKey,
    packet::Signature,
    types::{KeyDetails, Password, S2kParams, SecretParams, StringToKey},
};

use zarkey_core::{Entry, Keyring, Store, crypto};

fn hex_of(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02X}")).collect()
}

fn describe_s2k(s2k: &StringToKey) -> String {
    match s2k {
        StringToKey::Simple { hash_alg } => format!("simple hash={hash_alg:?}"),
        StringToKey::Salted { hash_alg, .. } => format!("salted hash={hash_alg:?}"),
        StringToKey::IteratedAndSalted {
            hash_alg, count, ..
        } => format!("iterated+salted hash={hash_alg:?} count-byte={count}"),
        StringToKey::Argon2 { t, p, m_enc, .. } => format!("argon2 t={t} p={p} m_enc={m_enc}"),
        StringToKey::Private { typ, .. } => {
            format!("private/experimental type {typ} (101 = gnu-dummy/divert-to-card)")
        }
        StringToKey::Other { typ, .. } => format!("unknown type {typ}"),
        StringToKey::Reserved { .. } => "reserved type 2".to_owned(),
    }
}

fn describe_protection(params: &SecretParams) -> String {
    let SecretParams::Encrypted(enc) = params else {
        return "unprotected".to_owned();
    };
    match enc.string_to_key_params() {
        S2kParams::Unprotected => "unprotected".to_owned(),
        S2kParams::LegacyCfb { sym_alg, .. } => format!("legacy CFB, no S2K, cipher={sym_alg:?}"),
        S2kParams::Aead {
            sym_alg,
            aead_mode,
            s2k,
            ..
        } => format!(
            "AEAD usage 253, cipher={sym_alg:?} aead={aead_mode:?} s2k: {}",
            describe_s2k(s2k)
        ),
        S2kParams::Cfb { sym_alg, s2k, .. } => format!(
            "CFB usage 254, cipher={sym_alg:?} s2k: {}",
            describe_s2k(s2k)
        ),
        S2kParams::MalleableCfb { sym_alg, s2k, .. } => format!(
            "malleable CFB usage 255, cipher={sym_alg:?} s2k: {}",
            describe_s2k(s2k)
        ),
    }
}

fn describe_flags(sigs: &[Signature]) -> String {
    let mut names = Vec::new();
    for sig in sigs {
        let f = sig.key_flags();
        for (on, name) in [
            (f.certify(), "C"),
            (f.sign(), "S"),
            (f.encrypt_comms(), "E(comms)"),
            (f.encrypt_storage(), "E(storage)"),
            (f.authentication(), "A"),
        ] {
            if on && !names.contains(&name) {
                names.push(name);
            }
        }
    }
    if names.is_empty() {
        "none found".to_owned()
    } else {
        names.join(",")
    }
}

/// Unlock with rPGP's own API; "ok" only if the passphrase and key packet are accepted.
fn unlock_result(result: pgp::errors::Result<pgp::errors::Result<()>>) -> String {
    match result.and_then(|inner| inner) {
        Ok(()) => "unlock ok".to_owned(),
        Err(e) => format!("unlock failed: {e}"),
    }
}

/// Prints only non-secret facts about the key packets and whether the passphrase unlocks them.
fn print_key_diagnostics(key: &SignedSecretKey, passphrase: &str) {
    let password = Password::from(passphrase);
    let primary = &key.primary_key;
    let mut primary_sigs: Vec<Signature> = key.details.direct_signatures.clone();
    for user in &key.details.users {
        primary_sigs.extend(user.signatures.iter().cloned());
    }
    println!("key diagnostics:");
    println!(
        "  primary {} fingerprint {} algo {:?} flags [{}]",
        hex_of(primary.legacy_key_id().as_ref()),
        hex_of(primary.fingerprint().as_bytes()),
        primary.algorithm(),
        describe_flags(&primary_sigs),
    );
    println!(
        "    protection: {}",
        describe_protection(primary.secret_params())
    );
    println!(
        "    {}",
        unlock_result(primary.unlock(&password, |_, _| Ok(())))
    );
    println!("  secret subkeys: {}", key.secret_subkeys.len());
    for sub in &key.secret_subkeys {
        println!(
            "  subkey {} algo {:?} flags [{}]",
            hex_of(sub.key.legacy_key_id().as_ref()),
            sub.key.algorithm(),
            describe_flags(&sub.signatures),
        );
        println!(
            "    protection: {}",
            describe_protection(sub.key.secret_params())
        );
        println!(
            "    {}",
            unlock_result(sub.key.unlock(&password, |_, _| Ok(())))
        );
    }
}

fn print_error_chain(e: &zarkey_core::Error) {
    println!("  kind: {}", e.kind());
    println!("  error: {e}");
    let mut source = std::error::Error::source(e);
    while let Some(s) = source {
        println!("  caused by: {s}");
        source = s.source();
    }
}

fn run() -> Result<bool, String> {
    let dir = std::env::args()
        .nth(1)
        .ok_or("usage: check_store <store-dir>  (armored secret key on stdin)")?;

    let mut key_data = zeroize::Zeroizing::new(Vec::new());
    std::io::stdin()
        .read_to_end(&mut key_data)
        .map_err(|e| format!("reading key from stdin: {e}"))?;

    let mut keyring = Keyring::new();
    keyring
        .set_secret_key(&key_data)
        .map_err(|e| format!("loading secret key: {} ({e})", e.kind()))?;
    drop(key_data);

    let store = Store::open(&dir).map_err(|e| format!("opening store: {} ({e})", e.kind()))?;
    let entries = store
        .list()
        .map_err(|e| format!("listing store: {} ({e})", e.kind()))?;

    let passphrase =
        zeroize::Zeroizing::new(match std::env::var_os("ZARKEY_CHECK_PASSPHRASE_FILE") {
            Some(file) => {
                let text = zeroize::Zeroizing::new(
                    std::fs::read_to_string(&file)
                        .map_err(|e| format!("reading passphrase file: {e}"))?,
                );
                text.trim_end_matches(['\r', '\n']).to_owned()
            }
            // rpassword reads from /dev/tty on unix, so the piped stdin does not interfere.
            None => rpassword::prompt_password("Key passphrase: ")
                .map_err(|e| format!("reading passphrase: {e}"))?,
        });

    let secret = keyring.secret_key().ok_or("no secret key")?;
    print_key_diagnostics(secret, &passphrase);
    let mut ok = 0usize;
    let mut failures: Vec<(String, &'static str)> = Vec::new();

    for path in &entries {
        let result = store
            .read_ciphertext(path)
            .and_then(|ct| crypto::decrypt(&ct, secret, &passphrase))
            .and_then(|plain| Entry::from_bytes(&plain).map(|_| ()));
        match result {
            Ok(()) => ok += 1,
            Err(e) => {
                if failures.is_empty() {
                    println!("first failure: {path}");
                    print_error_chain(&e);
                }
                failures.push((path.clone(), e.kind()));
            }
        }
    }

    println!("total: {}", entries.len());
    println!("decrypted ok: {ok}");
    println!("failed: {}", failures.len());
    for (path, kind) in &failures {
        println!("  {path}: {kind}");
    }
    Ok(failures.is_empty())
}

fn main() -> ExitCode {
    match run() {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(1),
        Err(msg) => {
            eprintln!("error: {msg}");
            ExitCode::from(2)
        }
    }
}
