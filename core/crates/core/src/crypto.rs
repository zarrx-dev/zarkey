//! OpenPGP operations on top of rPGP: key loading, recipient matching, encrypt, decrypt.

use std::io::Read;

use pgp::{
    composed::{
        ArmorOptions, DecryptionOptions, Deserializable, Esk, Message, MessageBuilder,
        SignedPublicKey, SignedPublicSubKey, SignedSecretKey, TheRing,
    },
    crypto::sym::SymmetricKeyAlgorithm,
    packet::{PublicKeyEncryptedSessionKey, Signature, SignatureType, SubpacketData},
    types::{KeyDetails, Password, Tag, Timestamp},
};
use zeroize::Zeroizing;

use crate::error::{Error, Result};

/// Public keys (for encrypting) and at most one secret key (for decrypting).
#[derive(Debug, Default)]
pub struct Keyring {
    public: Vec<SignedPublicKey>,
    secret: Option<SignedSecretKey>,
}

pub(crate) fn is_armored(data: &[u8]) -> bool {
    data.trim_ascii_start().starts_with(b"-----BEGIN")
}

pub(crate) fn parse_keys<K: Deserializable>(data: &[u8]) -> Result<Vec<K>> {
    let keys: Vec<K> = if is_armored(data) {
        let (iter, _) = K::from_armor_many_buf(data.trim_ascii_start())?;
        iter.collect::<std::result::Result<_, _>>()?
    } else {
        K::from_bytes_many(data)?.collect::<std::result::Result<_, _>>()?
    };
    if keys.is_empty() {
        return Err(Error::NoKeyData);
    }
    Ok(keys)
}

const PRIVATE_BEGIN: &[u8] = b"-----BEGIN PGP PRIVATE KEY BLOCK-----";
const PRIVATE_END: &[u8] = b"-----END PGP PRIVATE KEY BLOCK-----";

/// Most items read from one binary key stream, so a stream that keeps failing cannot loop.
const MAX_BINARY_ITEMS: usize = 512;

fn find_sub(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

/// Every secret key found in armored or binary data, tolerating whatever else is in there:
/// text around or between armor blocks, public key blocks, CRLF line endings, extra armor
/// headers, and keys that fail to parse (these are skipped). Errors with `NoKeyData` when no
/// secret key could be read.
pub(crate) fn parse_secret_keys(data: &[u8]) -> Result<Vec<SignedSecretKey>> {
    let mut keys: Vec<SignedSecretKey> = Vec::new();
    if find_sub(data, PRIVATE_BEGIN).is_some() {
        let text: Vec<u8> = {
            let mut out = Vec::with_capacity(data.len());
            let mut i = 0;
            while i < data.len() {
                if data[i] == b'\r' && data.get(i + 1) == Some(&b'\n') {
                    i += 1;
                    continue;
                }
                out.push(data[i]);
                i += 1;
            }
            out
        };
        let mut rest: &[u8] = &text;
        while let Some(start) = find_sub(rest, PRIVATE_BEGIN) {
            let block = &rest[start..];
            let Some(end) = find_sub(block, PRIVATE_END) else {
                break;
            };
            let end = end + PRIVATE_END.len();
            if let Ok((iter, _)) = SignedSecretKey::from_armor_many_buf(&block[..end]) {
                keys.extend(iter.take(MAX_BINARY_ITEMS).filter_map(|k| k.ok()));
            }
            rest = &block[end..];
        }
    } else if !is_armored(data)
        && let Ok(iter) = SignedSecretKey::from_bytes_many(data)
    {
        keys.extend(iter.take(MAX_BINARY_ITEMS).filter_map(|k| k.ok()));
    }
    if keys.is_empty() {
        return Err(Error::NoKeyData);
    }
    Ok(keys)
}

/// Which of several secret keys to use: the first with an encryption-capable secret subkey,
/// else the first.
pub(crate) fn pick_secret_key(keys: Vec<SignedSecretKey>) -> Option<SignedSecretKey> {
    let idx = keys.iter().position(has_encryption_subkey).unwrap_or(0);
    keys.into_iter().nth(idx)
}

/// Whether the key has a secret subkey that can encrypt and is not revoked.
pub(crate) fn has_encryption_subkey(key: &SignedSecretKey) -> bool {
    key.secret_subkeys.iter().any(|s| {
        s.key.algorithm().can_encrypt()
            && !s
                .signatures
                .iter()
                .any(|g| g.typ() == Some(SignatureType::SubkeyRevocation))
    })
}

/// The secret key to use from armored or binary data (see `parse_secret_keys`, `pick_secret_key`).
pub fn read_secret_key(data: &[u8]) -> Result<SignedSecretKey> {
    pick_secret_key(parse_secret_keys(data)?).ok_or(Error::NoKeyData)
}

impl Keyring {
    pub fn new() -> Keyring {
        Keyring::default()
    }

    /// Add every public key found in ASCII-armored or binary data. Returns how many were added.
    pub fn add_public_keys(&mut self, data: &[u8]) -> Result<usize> {
        let keys: Vec<SignedPublicKey> = parse_keys(data)?;
        for key in &keys {
            key.verify_bindings()?;
        }
        let count = keys.len();
        for key in keys {
            self.insert_public(key);
        }
        Ok(count)
    }

    /// Set the secret key from ASCII-armored or binary data. Its public part is added to the
    /// keyring too, so entries can be encrypted to the owner without a separate public key.
    pub fn set_secret_key(&mut self, data: &[u8]) -> Result<()> {
        let key = read_secret_key(data)?;
        key.verify_bindings()?;
        self.insert_public(key.to_public_key());
        self.secret = Some(key);
        Ok(())
    }

    pub fn secret_key(&self) -> Option<&SignedSecretKey> {
        self.secret.as_ref()
    }

    pub fn public_keys(&self) -> &[SignedPublicKey] {
        &self.public
    }

    /// Add already parsed public keys (replacing a key with the same fingerprint). They are
    /// not verified, so nothing is merged from them or into them.
    pub(crate) fn add_extra_keys(&mut self, keys: &[SignedPublicKey]) {
        for key in keys {
            self.replace_public(key.clone());
        }
    }

    /// Add a verified key. It replaces a key with the same fingerprint, taking over that
    /// copy's signatures (see `keep_signatures`).
    fn insert_public(&mut self, mut key: SignedPublicKey) {
        let fp = key.fingerprint();
        if let Some(old) = self.public.iter().find(|k| k.fingerprint() == fp) {
            keep_signatures(&mut key, old);
        }
        self.replace_public(key);
    }

    fn replace_public(&mut self, key: SignedPublicKey) {
        let fp = key.fingerprint();
        if let Some(existing) = self.public.iter_mut().find(|k| k.fingerprint() == fp) {
            *existing = key;
        } else {
            self.public.push(key);
        }
    }

    /// The first key a `.gpg-id` recipient line refers to (see `find_recipients`).
    pub fn find_recipient(&self, spec: &str) -> Result<&SignedPublicKey> {
        self.find_recipient_where(spec, |_| true)
    }

    /// Like `find_recipient`, looking only at the keys `allow` accepts.
    pub fn find_recipient_where(
        &self,
        spec: &str,
        allow: impl Fn(&SignedPublicKey) -> bool,
    ) -> Result<&SignedPublicKey> {
        let mut keys = self.find_recipients_where(spec, allow)?;
        Ok(keys.remove(0))
    }

    /// Every key a `.gpg-id` recipient line refers to.
    ///
    /// 1. A fingerprint or key id (hex, optional `0x` and trailing `!`, primary key or subkey):
    ///    the key or keys it names.
    /// 2. An email address (optionally in `<...>`): every key with a user id whose email part
    ///    equals it, case-insensitive. Several keys are all recipients, not an error. Revoked
    ///    ones are left out, unless all of them are revoked.
    /// 3. Otherwise: a case-insensitive substring of a user id, which must match exactly one
    ///    key (`AmbiguousRecipient` for more, `RecipientNotFound` for none).
    ///
    /// The result is never empty.
    pub fn find_recipients(&self, spec: &str) -> Result<Vec<&SignedPublicKey>> {
        self.find_recipients_where(spec, |_| true)
    }

    /// Like `find_recipients`, looking only at the keys `allow` accepts.
    pub fn find_recipients_where(
        &self,
        spec: &str,
        allow: impl Fn(&SignedPublicKey) -> bool,
    ) -> Result<Vec<&SignedPublicKey>> {
        resolve_spec(&self.public, spec, &allow)
    }

    /// The first key in the keyring that a `.gpg-id` line matches, without the uniqueness
    /// check of `find_recipients`.
    pub fn first_match(&self, spec: &str) -> Option<&SignedPublicKey> {
        self.public.iter().find(|key| key_matches_spec(key, spec))
    }
}

/// Give `key` the signatures that another copy of it has and it lacks, so that the copy
/// loaded last cannot undo an extended expiry or a revocation. Subkeys and user ids that only
/// `old` has are not taken over: entries must not go to a subkey this copy does not hold.
fn keep_signatures(key: &mut SignedPublicKey, old: &SignedPublicKey) {
    fn add(to: &mut Vec<Signature>, from: &[Signature]) {
        for sig in from {
            if !to.contains(sig) {
                to.push(sig.clone());
            }
        }
    }
    let (new, was) = (&mut key.details, &old.details);
    add(&mut new.revocation_signatures, &was.revocation_signatures);
    add(&mut new.direct_signatures, &was.direct_signatures);
    for user in &mut new.users {
        for other in was.users.iter().filter(|o| o.id.id() == user.id.id()) {
            add(&mut user.signatures, &other.signatures);
        }
    }
    for sub in &mut key.public_subkeys {
        let fp = sub.key.fingerprint();
        for other in &old.public_subkeys {
            if other.key.fingerprint() == fp {
                add(&mut sub.signatures, &other.signatures);
            }
        }
    }
}

/// Resolve one `.gpg-id` line against `candidates` (see `Keyring::find_recipients`).
fn resolve_spec<'a>(
    candidates: &'a [SignedPublicKey],
    spec: &str,
    allow: &dyn Fn(&SignedPublicKey) -> bool,
) -> Result<Vec<&'a SignedPublicKey>> {
    let (spec, id) = normalize_spec(spec);
    if let Some(hex) = &id {
        let named: Vec<&SignedPublicKey> = candidates
            .iter()
            .filter(|key| allow(key) && key_matches_id(key, hex))
            .collect();
        if !named.is_empty() {
            return Ok(named);
        }
    }
    resolve_uid(candidates, &spec, allow)
}

/// The user-id part of `resolve_spec`: exact email match, else a unique substring match.
fn resolve_uid<'a>(
    candidates: &'a [SignedPublicKey],
    spec: &str,
    allow: &dyn Fn(&SignedPublicKey) -> bool,
) -> Result<Vec<&'a SignedPublicKey>> {
    if let Some(email) = spec_email(spec) {
        let mut exact: Vec<&SignedPublicKey> = candidates
            .iter()
            .filter(|key| allow(key) && uid_has_email(key, &email))
            .collect();
        // A revoked key must not block writes to the one that replaced it.
        if exact.iter().any(|key| !primary_revoked(key)) {
            exact.retain(|key| !primary_revoked(key));
        }
        if !exact.is_empty() {
            return Ok(exact);
        }
    }
    let needle = spec.to_lowercase();
    if needle.is_empty() {
        return Err(Error::RecipientNotFound(spec.to_owned()));
    }
    let mut matches = candidates
        .iter()
        .filter(|key| allow(key) && uid_contains(key, &needle));
    let first = matches
        .next()
        .ok_or_else(|| Error::RecipientNotFound(spec.to_owned()))?;
    if matches.next().is_some() {
        return Err(Error::AmbiguousRecipient(spec.to_owned()));
    }
    Ok(vec![first])
}

/// Whether `s` looks like a bare email address.
fn looks_like_address(s: &str) -> bool {
    let Some((local, domain)) = s.split_once('@') else {
        return false;
    };
    !local.is_empty()
        && !domain.is_empty()
        && !domain.contains('@')
        && !s.contains(|c: char| c.is_whitespace() || c == '<' || c == '>')
}

/// The lower-cased address of a recipient line that is an email (bare or in `<...>`).
fn spec_email(spec: &str) -> Option<String> {
    let spec = spec.trim();
    let inner = spec
        .strip_prefix('<')
        .and_then(|s| s.strip_suffix('>'))
        .unwrap_or(spec)
        .trim();
    looks_like_address(inner).then(|| inner.to_lowercase())
}

/// The lower-cased email part of a user id: the text inside `<...>` if there is any, else
/// the whole user id if it is itself an address.
fn uid_email(uid: &str) -> Option<String> {
    let inner = match (uid.find('<'), uid.rfind('>')) {
        (Some(l), Some(r)) if l < r => &uid[l + 1..r],
        _ => uid,
    }
    .trim();
    looks_like_address(inner).then(|| inner.to_lowercase())
}

fn uid_has_email(key: &SignedPublicKey, email: &str) -> bool {
    key.details
        .users
        .iter()
        .any(|u| uid_email(&String::from_utf8_lossy(u.id.id())).is_some_and(|e| e == email))
}

/// Trim a recipient line, drop a trailing `!` (gpg's "this exact key") and, when what is
/// left is a hex key id (8, 16, 40 or 64 digits, optionally `0x`-prefixed), also return it
/// lower-cased.
fn normalize_spec(spec: &str) -> (String, Option<String>) {
    let spec = spec.trim();
    let spec = spec.strip_suffix('!').unwrap_or(spec).trim_end();
    let hex = spec
        .strip_prefix("0x")
        .or_else(|| spec.strip_prefix("0X"))
        .unwrap_or(spec);
    let id = (matches!(hex.len(), 8 | 16 | 40 | 64) && hex.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| hex.to_ascii_lowercase());
    (spec.to_owned(), id)
}

/// The primary user ID of a key (the first one if none is marked primary).
pub fn primary_user_id(key: &SignedPublicKey) -> Option<String> {
    let user = key
        .details
        .users
        .iter()
        .find(|u| u.is_primary())
        .or_else(|| key.details.users.first())?;
    Some(String::from_utf8_lossy(user.id.id()).into_owned())
}

fn uid_contains(key: &SignedPublicKey, needle: &str) -> bool {
    key.details.users.iter().any(|u| {
        String::from_utf8_lossy(u.id.id())
            .to_lowercase()
            .contains(needle)
    })
}

/// Whether a `.gpg-id` recipient line refers to this key: an email or other part of a user
/// ID (case-insensitive), a short, long or full key ID or fingerprint of the primary key or
/// any subkey, with an optional `0x` prefix and an optional trailing `!`.
///
/// This asks about the key alone (as if it were the only candidate); to know what a line
/// resolves to among several keys use `Keyring::find_recipients`.
pub fn key_matches_spec(key: &SignedPublicKey, spec: &str) -> bool {
    resolve_spec(std::slice::from_ref(key), spec, &|_| true).is_ok()
}

/// Whether a `.gpg-id` line names this key by key ID or fingerprint (primary key or any
/// subkey, optional `0x` prefix and trailing `!`). User ids and emails do not count.
pub fn key_matches_id_spec(key: &SignedPublicKey, spec: &str) -> bool {
    let (_, id) = normalize_spec(spec);
    id.is_some_and(|hex| key_matches_id(key, &hex))
}

/// Whether a `.gpg-id` line names this key by an email or user id (not by key id).
pub fn key_matches_uid_spec(key: &SignedPublicKey, spec: &str) -> bool {
    let (spec, _) = normalize_spec(spec);
    resolve_uid(std::slice::from_ref(key), &spec, &|_| true).is_ok()
}

/// The keys of `candidates` a `.gpg-id` line resolves to (see `Keyring::find_recipients`);
/// none when the line is unknown or ambiguous.
pub fn resolve_line<'a>(candidates: &'a [SignedPublicKey], spec: &str) -> Vec<&'a SignedPublicKey> {
    resolve_spec(candidates, spec, &|_| true).unwrap_or_default()
}

/// Key IDs (16 hex digits, upper-case) a message to this key may carry: the primary key and
/// every subkey that can encrypt, in the v4 form (last 8 bytes of the fingerprint) and the
/// legacy key id form.
pub fn encryption_key_ids(key: &SignedPublicKey) -> Vec<String> {
    fn ids<K: KeyDetails>(key: &K, out: &mut Vec<String>) {
        let fp = key.fingerprint();
        let all = fp.as_bytes();
        out.push(hex_of(&all[all.len().saturating_sub(8)..]).to_uppercase());
        out.push(hex_of(key.legacy_key_id().as_ref()).to_uppercase());
    }
    let mut out = Vec::new();
    ids(&key.primary_key, &mut out);
    for sub in &key.public_subkeys {
        if sub.key.algorithm().can_encrypt() {
            ids(sub, &mut out);
        }
    }
    out
}

fn hex_of(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The fingerprint of a key as upper-case hex, the form gpg prints.
pub fn fingerprint_hex<K: KeyDetails>(key: &K) -> String {
    hex_of(key.fingerprint().as_bytes()).to_uppercase()
}

fn id_matches<K: KeyDetails>(key: &K, hex: &str) -> bool {
    match hex.len() {
        8 => hex_of(key.legacy_key_id().as_ref()).ends_with(hex),
        16 => hex_of(key.legacy_key_id().as_ref()) == hex,
        _ => hex_of(key.fingerprint().as_bytes()) == hex,
    }
}

fn key_matches_id(key: &SignedPublicKey, hex: &str) -> bool {
    id_matches(key, hex) || key.public_subkeys.iter().any(|sub| id_matches(sub, hex))
}

fn created_secs(sig: &Signature) -> u32 {
    sig.created().map_or(0, |t| t.as_secs())
}

fn allows_encryption(sig: &Signature) -> bool {
    let flags = sig.key_flags();
    flags.encrypt_comms() || flags.encrypt_storage()
}

/// Whether a key created at `created` has expired by `now`, under the key expiration that
/// `sig` states.
pub(crate) fn key_expired(sig: &Signature, created: Timestamp, now: u32) -> bool {
    // No subpacket, or no seconds (which is how zero reads), means the key never expires.
    sig.key_expiration_time()
        .and_then(|life| life.as_secs())
        .is_some_and(|secs| created.as_secs().saturating_add(secs) <= now)
}

/// The newest direct key signature that the primary key made and that verifies.
pub(crate) fn newest_direct_signature(key: &SignedPublicKey) -> Option<&Signature> {
    key.details
        .direct_signatures
        .iter()
        .filter(|s| s.typ() == Some(SignatureType::Key) && s.verify_key(&key.primary_key).is_ok())
        .max_by_key(|s| created_secs(s))
}

/// The newest valid self-certification of the primary user id.
fn primary_certification(key: &SignedPublicKey) -> Option<&Signature> {
    key.details
        .users
        .iter()
        .filter_map(|user| {
            user.signatures
                .iter()
                .filter(|s| {
                    matches!(
                        s.typ(),
                        Some(
                            SignatureType::CertGeneric
                                | SignatureType::CertPersona
                                | SignatureType::CertCasual
                                | SignatureType::CertPositive
                        )
                    ) && s
                        .verify_certification(&key.primary_key, Tag::UserId, &user.id)
                        .is_ok()
                })
                .max_by_key(|s| created_secs(s))
        })
        .max_by_key(|s| (s.is_primary(), created_secs(s)))
}

/// Whether the primary key may be encrypted to: its key flags allow it, or it states none (old
/// keys). Read the way gpg does: from the newest direct key signature, else from the newest
/// self-certification of the primary user id.
fn primary_may_encrypt(key: &SignedPublicKey) -> bool {
    fn has_flags(sig: &Signature) -> bool {
        sig.config().is_some_and(|c| {
            c.hashed_subpackets()
                .any(|p| matches!(p.data, SubpacketData::KeyFlags(_)))
        })
    }
    let direct = newest_direct_signature(key).filter(|s| has_flags(s));
    let certification = || primary_certification(key).filter(|s| has_flags(s));
    direct.or_else(certification).is_none_or(allows_encryption)
}

/// Whether the primary key has expired, read like its flags: from the newest direct key
/// signature that states an expiration, else from the primary user id's self-certification.
fn primary_expired(key: &SignedPublicKey, now: u32) -> bool {
    newest_direct_signature(key)
        .filter(|s| s.key_expiration_time().is_some())
        .or_else(|| primary_certification(key))
        .is_some_and(|s| key_expired(s, key.primary_key.created_at(), now))
}

/// Whether the primary key has revoked itself. A revocation that does not verify is ignored:
/// anyone who can edit the shared store could otherwise disable a key.
fn primary_revoked(key: &SignedPublicKey) -> bool {
    key.details.revocation_signatures.iter().any(|s| {
        s.typ() == Some(SignatureType::KeyRevocation) && s.verify_key(&key.primary_key).is_ok()
    })
}

/// How errors name a key: its primary user id, else its fingerprint.
fn key_name(key: &SignedPublicKey) -> String {
    primary_user_id(key).unwrap_or_else(|| fingerprint_hex(key))
}

/// What a message to one recipient is encrypted to.
enum Target<'a> {
    Subkey(&'a SignedPublicSubKey),
    Primary,
}

/// The newest-created subkey that may be encrypted to, else the primary key if it may be. A
/// revoked primary key makes the whole key revoked, and an expired one makes it expired.
/// Subkey bindings are not verified here: that happens when a key enters a `Keyring`.
fn encryption_target(key: &SignedPublicKey, now: u32) -> Result<Target<'_>> {
    if primary_revoked(key) {
        return Err(Error::KeyRevoked(key_name(key)));
    }
    let expired = || Error::KeyExpired(key_name(key));
    if primary_expired(key, now) {
        return Err(expired());
    }
    let mut newest: Option<&SignedPublicSubKey> = None;
    let mut left_out_expired = false;
    for sub in &key.public_subkeys {
        let revoked = sub
            .signatures
            .iter()
            .any(|s| s.typ() == Some(SignatureType::SubkeyRevocation));
        if revoked || !sub.key.algorithm().can_encrypt() {
            continue;
        }
        // Only the newest binding counts: it may extend or shorten the subkey's life.
        let binding = sub
            .signatures
            .iter()
            .filter(|s| s.typ() == Some(SignatureType::SubkeyBinding))
            .max_by_key(|s| created_secs(s));
        let Some(binding) = binding.filter(|s| allows_encryption(s)) else {
            continue;
        };
        if key_expired(binding, sub.key.created_at(), now) {
            left_out_expired = true;
        } else if newest.is_none_or(|n| sub.key.created_at() >= n.key.created_at()) {
            newest = Some(sub);
        }
    }
    match newest {
        Some(sub) => Ok(Target::Subkey(sub)),
        None if key.primary_key.algorithm().can_encrypt() && primary_may_encrypt(key) => {
            Ok(Target::Primary)
        }
        None if left_out_expired => Err(expired()),
        None => Err(Error::NoEncryptionKey(hex_of(key.fingerprint().as_bytes()))),
    }
}

/// The error `encrypt` would give for this recipient, without encrypting anything.
pub(crate) fn check_can_encrypt(key: &SignedPublicKey) -> Result<()> {
    encryption_target(key, Timestamp::now().as_secs()).map(|_| ())
}

/// Encrypt `plaintext` to every key in `recipients`: ASCII-armored OpenPGP (like `gpg --armor`,
/// LF line endings), SEIPDv1, AES-256. This is what every entry write produces.
pub fn encrypt(plaintext: &[u8], recipients: &[&SignedPublicKey]) -> Result<Vec<u8>> {
    encrypt_as(plaintext, recipients, true)
}

/// Same as `encrypt` but binary OpenPGP. Entries are never written this way; it exists so
/// binary entries (older stores) can be produced for read paths and tests.
pub fn encrypt_binary(plaintext: &[u8], recipients: &[&SignedPublicKey]) -> Result<Vec<u8>> {
    encrypt_as(plaintext, recipients, false)
}

fn encrypt_as(plaintext: &[u8], recipients: &[&SignedPublicKey], armored: bool) -> Result<Vec<u8>> {
    let mut builder = MessageBuilder::from_bytes("", plaintext.to_vec())
        .seipd_v1(&mut rand::rng(), SymmetricKeyAlgorithm::AES256);

    let now = Timestamp::now().as_secs();
    for key in recipients {
        match encryption_target(key, now)? {
            Target::Subkey(sub) => builder.encrypt_to_key(&mut rand::rng(), sub)?,
            Target::Primary => builder.encrypt_to_key(&mut rand::rng(), *key)?,
        };
    }
    if armored {
        let text = builder.to_armored_string(&mut rand::rng(), ArmorOptions::default())?;
        Ok(text.into_bytes())
    } else {
        Ok(builder.to_vec(&mut rand::rng())?)
    }
}

/// The 16-hex (upper-case) key ID a PKESK is addressed to. A v6 packet carries a fingerprint,
/// of which the last 8 bytes are used; an anonymous recipient gives all zeros.
fn pkesk_key_id(pkesk: &PublicKeyEncryptedSessionKey) -> String {
    let bytes: Vec<u8> = match pkesk {
        PublicKeyEncryptedSessionKey::V3 { id, .. } => id.as_ref().to_vec(),
        PublicKeyEncryptedSessionKey::V6 { fingerprint, .. } => match fingerprint {
            Some(fp) => {
                let all = fp.as_bytes();
                all[all.len().saturating_sub(8)..].to_vec()
            }
            None => vec![0; 8],
        },
        PublicKeyEncryptedSessionKey::Other { .. } => vec![0; 8],
    };
    hex_of(&bytes).to_uppercase()
}

fn pkesk_matches(pkesk: &PublicKeyEncryptedSessionKey, key: &SignedSecretKey) -> bool {
    pkesk.match_identity(&key.primary_key)
        || key
            .secret_subkeys
            .iter()
            .any(|sub| pkesk.match_identity(&sub.key))
}

/// Parse binary or ASCII-armored OpenPGP data, `None` when it is not a message.
pub(crate) fn parse_message_opt(data: &[u8]) -> Option<Message<'_>> {
    if is_armored(data) {
        Message::from_armor(data.trim_ascii_start())
            .ok()
            .map(|m| m.0)
    } else {
        Message::from_bytes(data).ok()
    }
}

/// Parse binary or armored OpenPGP data, giving `NotOpenPgp` when it is not a message.
fn parse_message(data: &[u8]) -> Result<Message<'_>> {
    parse_message_opt(data).ok_or(Error::NotOpenPgp)
}

/// Decrypt binary or armored OpenPGP data with the secret key and its passphrase.
///
/// Before decrypting, the packets are inspected so that data this key cannot open is told
/// apart: `NotOpenPgp` (not a message), `NotForThisKey` (public-key encrypted to other keys
/// only) and `PasswordProtected` (only password-encrypted session keys).
pub fn decrypt(
    ciphertext: &[u8],
    secret_key: &SignedSecretKey,
    passphrase: &str,
) -> Result<Zeroizing<Vec<u8>>> {
    decrypt_any(ciphertext, &[secret_key], passphrase)
}

/// Like `decrypt`, with several secret keys that share one passphrase: the first key (in the
/// order given) that one of the message's recipients addresses is used. `NotForThisKey` is
/// given only when none of the keys matches; its key IDs are those of the message.
pub fn decrypt_any(
    ciphertext: &[u8],
    secret_keys: &[&SignedSecretKey],
    passphrase: &str,
) -> Result<Zeroizing<Vec<u8>>> {
    let Some(&first) = secret_keys.first() else {
        return Err(Error::NoSecretKey);
    };
    let mut secret_key = first;
    let message = parse_message(ciphertext)?;
    if let Message::Encrypted { esk, .. } = &message {
        let pkesks: Vec<&PublicKeyEncryptedSessionKey> = esk
            .iter()
            .filter_map(|e| match e {
                Esk::PublicKeyEncryptedSessionKey(p) => Some(p),
                Esk::SymKeyEncryptedSessionKey(_) => None,
            })
            .collect();
        let held = secret_keys
            .iter()
            .find(|k| pkesks.iter().any(|p| pkesk_matches(p, k)));
        if let Some(&held) = held {
            secret_key = held;
        } else if pkesks.is_empty() {
            if esk
                .iter()
                .any(|e| matches!(e, Esk::SymKeyEncryptedSessionKey(_)))
            {
                return Err(Error::PasswordProtected);
            }
        } else {
            let mut key_ids: Vec<String> = Vec::new();
            for id in pkesks.iter().map(|p| pkesk_key_id(p)) {
                if !key_ids.contains(&id) {
                    key_ids.push(id);
                }
            }
            return Err(Error::NotForThisKey { key_ids });
        }
    }
    let password = Password::from(passphrase);
    let ring = TheRing {
        secret_keys: vec![secret_key],
        key_passwords: vec![&password],
        // gpg 2.4 writes OCB packets (type 20) for keys that advertise AEAD support.
        decrypt_options: DecryptionOptions::new().enable_gnupg_aead(),
        ..Default::default()
    };
    let (mut message, _) = message.decrypt_the_ring(ring, true)?;
    if message.is_compressed() {
        message = message.decompress()?;
    }
    Ok(Zeroizing::new(message.as_data_vec()?))
}

/// The key IDs (16 hex digits, upper-case, without repeats) a message is encrypted to. An
/// anonymous recipient shows as all zeros. Empty for anything that is not public-key
/// encrypted. Fails with `NotOpenPgp` when the data is not a message.
pub fn recipient_key_ids(ciphertext: &[u8]) -> Result<Vec<String>> {
    let mut key_ids: Vec<String> = Vec::new();
    if let Message::Encrypted { esk, .. } = &parse_message(ciphertext)? {
        for e in esk {
            if let Esk::PublicKeyEncryptedSessionKey(p) = e {
                let id = pkesk_key_id(p);
                if !key_ids.contains(&id) {
                    key_ids.push(id);
                }
            }
        }
    }
    Ok(key_ids)
}

/// Whether the data is an OpenPGP message with a password-encrypted session key (`gpg -c`).
/// Nothing is decrypted.
pub fn is_password_encrypted(data: &[u8]) -> bool {
    matches!(
        parse_message_opt(data),
        Some(Message::Encrypted { esk, .. })
            if esk.iter().any(|e| matches!(e, Esk::SymKeyEncryptedSessionKey(_)))
    )
}

/// Decrypt data that was encrypted with a password only (`gpg -c`). A wrong password gives
/// `WrongPassphrase`; data without a password-encrypted session key gives `InvalidInput`.
pub fn decrypt_with_password(ciphertext: &[u8], password: &str) -> Result<Zeroizing<Vec<u8>>> {
    decrypt_with_password_limited(ciphertext, password, MAX_DECRYPTED)
}

/// The most a password-encrypted file may hold once decrypted and decompressed (the same
/// limit as a file inside a Proton Pass zip). A small compressed file can expand to gigabytes.
const MAX_DECRYPTED: u64 = 256 << 20;

fn decrypt_with_password_limited(
    ciphertext: &[u8],
    password: &str,
    limit: u64,
) -> Result<Zeroizing<Vec<u8>>> {
    let message = parse_message(ciphertext)?;
    let has_skesk = matches!(
        &message,
        Message::Encrypted { esk, .. }
            if esk.iter().any(|e| matches!(e, Esk::SymKeyEncryptedSessionKey(_)))
    );
    if !has_skesk {
        return Err(Error::InvalidInput(
            "not a password-encrypted file".to_owned(),
        ));
    }
    let password = Password::from(password);
    let ring = TheRing {
        message_password: vec![&password],
        decrypt_options: DecryptionOptions::new().enable_gnupg_aead(),
        ..Default::default()
    };
    let wrong = |_| Error::WrongPassphrase;
    let (mut message, _) = message.decrypt_the_ring(ring, true).map_err(wrong)?;
    if message.is_compressed() {
        message = message
            .decompress()
            .map_err(|_| Error::InvalidInput("cannot decompress the file".to_owned()))?;
    }
    // Read at most one byte past the limit, so an oversized file is noticed but never held.
    let mut plain = Zeroizing::new(Vec::new());
    let read = (&mut message)
        .take(limit.saturating_add(1))
        .read_to_end(&mut plain);
    if read.is_err() {
        return Err(Error::WrongPassphrase);
    }
    if plain.len() as u64 > limit {
        return Err(Error::InvalidInput("the file is too large".to_owned()));
    }
    Ok(plain)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys::generate_key;

    fn key() -> (SignedPublicKey, String, String) {
        let generated = generate_key("Test User <test@zarkey.invalid>", "pw").unwrap();
        let mut ring = Keyring::new();
        ring.add_public_keys(generated.public_key.as_bytes())
            .unwrap();
        let key = ring.public_keys()[0].clone();
        let sub = &key.public_subkeys[0];
        let sub_fpr = hex_of(sub.fingerprint().as_bytes());
        let sub_id = sub_fpr[sub_fpr.len() - 16..].to_owned();
        (key, sub_id, sub_fpr)
    }

    /// A password-encrypted, compressed message of `plain`, like `gpg -c` makes.
    fn compressed_message(plain: &[u8], password: &str) -> Vec<u8> {
        use pgp::types::{CompressionAlgorithm, StringToKey};
        let mut builder = MessageBuilder::from_bytes("", plain.to_vec())
            .seipd_v1(&mut rand::rng(), SymmetricKeyAlgorithm::AES256);
        builder.compression(CompressionAlgorithm::ZLIB);
        builder
            .encrypt_with_password(
                StringToKey::new_default(&mut rand::rng()),
                &Password::from(password),
            )
            .unwrap();
        builder.to_vec(&mut rand::rng()).unwrap()
    }

    #[test]
    fn a_password_file_that_expands_past_the_limit_is_refused() {
        let message = compressed_message(&vec![0u8; 1 << 20], "pw");
        assert!(message.len() < 4096, "the test message should be small");
        // Within the limit it opens.
        let plain = decrypt_with_password_limited(&message, "pw", 1 << 20).unwrap();
        assert_eq!(plain.len(), 1 << 20);
        // Over the limit it is refused, and not as a wrong password.
        let err = decrypt_with_password_limited(&message, "pw", (1 << 20) - 1).unwrap_err();
        assert!(matches!(err, Error::InvalidInput(_)), "{err:?}");
        // A wrong password is still a wrong password.
        let err = decrypt_with_password(&message, "nope").unwrap_err();
        assert!(matches!(err, Error::WrongPassphrase), "{err:?}");
    }

    #[test]
    fn matches_every_kind_of_gpg_id_line() {
        let (key, sub_id, sub_fpr) = key();
        let fpr = fingerprint_hex(&key);
        let long = fpr[24..].to_owned();
        let short = fpr[32..].to_owned();
        let matching = [
            "test@zarkey.invalid".to_owned(),
            "TEST@ZARKEY.INVALID".to_owned(),
            "Test User <test@zarkey.invalid>".to_owned(),
            fpr.clone(),
            fpr.to_lowercase(),
            format!("0x{fpr}"),
            format!("{fpr}!"),
            long.clone(),
            format!("0x{long}"),
            short.clone(),
            format!("0x{short}!"),
            sub_id.clone(),
            sub_id.to_uppercase(),
            format!("{sub_id}!"),
            sub_fpr.clone(),
            format!("  {}  ", sub_fpr.to_uppercase()),
            sub_id[8..].to_owned(),
        ];
        for spec in &matching {
            assert!(key_matches_spec(&key, spec), "should match: {spec:?}");
        }
    }

    #[test]
    fn does_not_match_other_keys() {
        let (key, ..) = key();
        let other = "0123456789abcdef0123456789abcdef01234567";
        for spec in [
            "someone@else.invalid",
            "",
            "!",
            other,
            &other[24..],
            &other[32..],
            "0x0123456789abcdef",
        ] {
            assert!(!key_matches_spec(&key, spec), "should not match: {spec:?}");
        }
    }

    #[test]
    fn find_recipient_accepts_short_ids_and_bang() {
        let (key, sub_id, _) = key();
        let mut ring = Keyring::new();
        ring.insert_public(key.clone());
        let fpr = fingerprint_hex(&key);
        for spec in [
            format!("{sub_id}!"),
            fpr[32..].to_owned(),
            "test@zarkey.invalid".to_owned(),
        ] {
            assert!(ring.find_recipient(&spec).is_ok(), "{spec}");
        }
        assert!(ring.find_recipient("nobody@x.invalid").is_err());
        assert!(ring.first_match(&sub_id).is_some());
    }
}
