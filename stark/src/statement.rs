// What Purser's per-payment STARK is about (docs/security/stark-proofs.md): the payment record the prover reads, the
// fields it takes from the signed terms (the same reading as Purser's policy code), the two commitments, the payee
// allowlist's Merkle tree, and the public inputs a verifier checks the proof against.
//
// The fields are read from the canonical terms (RFC 8785 JCS, exactly the text whose SHA-256 the CFO signs) the way
// src/policy/withinLimit.ts reads them: amount a plain two-decimal string of 1 to 9 integer digits (plainCents),
// currency three capital letters, beneficiary_id a non-empty string, kind one a payment is paid alone under
// (src/policy/signedApproval.ts ALONE_KINDS). Anything else: no statement, no proof (fail closed).

use alloc::{format, string::String, vec::Vec};
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};
use winter_math::{fields::f64::BaseElement as Felt, FieldElement, StarkField, ToElements};

use crate::rescue::{self, Digest, State, TAG_POLICY, TAG_TERMS, WIDTH};

pub const RECORD_FORMAT: &str = "purser.stark-record/v1";
pub const PROOF_FORMAT: &str = "purser.stark-proof/v1";
pub const AIR_NAME: &str = "purser.payment-policy/v1";
/// The kinds a payment can be proven for: src/policy/signedApproval.ts ALONE_KINDS.
pub const KINDS: [&str; 2] = ["invoice_payment", "supplier_payment"];
pub const TERMS_SCHEMAS: [&str; 2] = ["kit11.approval-terms/v1", "kit11.approval-terms/v2"];
/// Depth of the payee allowlist's Merkle tree: up to 65,536 payees.
pub const TREE_DEPTH: usize = 16;
/// The committed policy names at most this many currencies.
pub const MAX_CURRENCIES: usize = 4;
/// Amounts and limits are proven below 2^40 cents (a plain amount is at most 99,999,999,999 cents < 2^37).
pub const RANGE_BITS: usize = 40;

// ------------------------------------------------------------------------------------------------
// Errors
// ------------------------------------------------------------------------------------------------

/// Why no statement (or no proof) could be made: shown word for word.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal(pub String);
impl core::fmt::Display for Refusal {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.write_str(&self.0)
    }
}
macro_rules! refuse {
    ($($t:tt)*) => { return Err(Refusal(format!($($t)*))) };
}

// ------------------------------------------------------------------------------------------------
// Encodings
// ------------------------------------------------------------------------------------------------

/// src/policy/withinLimit.ts plainCents: /^(\d{1,9})\.(\d{2})$/ to integer cents.
pub fn plain_cents(s: &str) -> Option<u64> {
    let b = s.as_bytes();
    let dot = b.iter().position(|&c| c == b'.')?;
    let (int, frac) = (&b[..dot], &b[dot + 1..]);
    if int.is_empty() || int.len() > 9 || frac.len() != 2 || !int.iter().chain(frac).all(u8::is_ascii_digit) {
        return None;
    }
    let mut v = 0u64;
    for &c in int.iter().chain(frac) {
        v = v * 10 + (c - b'0') as u64;
    }
    Some(v)
}

/// A currency code, three capital letters, as the integer of its ASCII bytes (never zero).
pub fn currency_code(s: &str) -> Option<u64> {
    let b = s.as_bytes();
    if b.len() != 3 || !b.iter().all(u8::is_ascii_uppercase) {
        return None;
    }
    Some(((b[0] as u64) << 16) | ((b[1] as u64) << 8) | b[2] as u64)
}

fn hex_val(c: u8) -> Option<u8> {
    match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        _ => None,
    }
}

/// 64 lowercase hex characters to 32 bytes.
pub fn hex32(s: &str) -> Result<[u8; 32], Refusal> {
    let b = s.as_bytes();
    if b.len() != 64 {
        refuse!("expected 64 lowercase hex characters");
    }
    let mut out = [0u8; 32];
    for i in 0..32 {
        match (hex_val(b[2 * i]), hex_val(b[2 * i + 1])) {
            (Some(h), Some(l)) => out[i] = (h << 4) | l,
            _ => refuse!("expected 64 lowercase hex characters"),
        }
    }
    Ok(out)
}

pub fn to_hex(b: &[u8]) -> String {
    const H: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(b.len() * 2);
    for &x in b {
        s.push(H[(x >> 4) as usize] as char);
        s.push(H[(x & 15) as usize] as char);
    }
    s
}

/// A digest as 64 hex characters: its four elements, each 8 bytes little-endian (canonical, below p).
pub fn digest_hex(d: &Digest) -> String {
    let mut b = Vec::with_capacity(32);
    for e in d {
        b.extend_from_slice(&e.as_int().to_le_bytes());
    }
    to_hex(&b)
}

/// The inverse of digest_hex: refuses an element that is not below p, so each digest has one spelling.
pub fn digest_from_hex(s: &str) -> Result<Digest, Refusal> {
    let b = hex32(s)?;
    let mut d = [Felt::ZERO; 4];
    for (i, e) in d.iter_mut().enumerate() {
        let v = u64::from_le_bytes(b[8 * i..8 * i + 8].try_into().unwrap());
        if v >= Felt::MODULUS {
            refuse!("a digest element is not below the field's modulus");
        }
        *e = Felt::new(v);
    }
    Ok(d)
}

/// A 32-byte salt as four field elements (each 8 bytes little-endian, reduced).
pub fn salt_elements(s: &str) -> Result<[Felt; 4], Refusal> {
    let b = hex32(s)?;
    Ok(core::array::from_fn(|i| Felt::new(u64::from_le_bytes(b[8 * i..8 * i + 8].try_into().unwrap()))))
}

/// SHA-256 (32 bytes) as eight 32-bit big-endian limbs.
pub fn sha_limbs(h: &[u8; 32]) -> [Felt; 8] {
    core::array::from_fn(|i| Felt::new(u32::from_be_bytes(h[4 * i..4 * i + 4].try_into().unwrap()) as u64))
}

pub fn sha256(b: &[u8]) -> [u8; 32] {
    Sha256::digest(b).into()
}

// ------------------------------------------------------------------------------------------------
// The terms: fields and their commitment
// ------------------------------------------------------------------------------------------------

/// What the statement takes from the signed terms.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TermsFields {
    pub terms_sha256: [u8; 32],
    pub amount_cents: u64,
    pub currency: u64,
    pub payee: String,
}

/// The fields of canonical terms, read as Purser's policy code reads them; refused when the text does not hash to the
/// stated SHA-256 or a field is not what that code would accept.
pub fn terms_fields(canonical: &str, terms_sha256: &str) -> Result<TermsFields, Refusal> {
    let want = hex32(terms_sha256)?;
    let got = sha256(canonical.as_bytes());
    if got != want {
        refuse!("the canonical terms hash to {}, not to the stated terms_sha256 {}", to_hex(&got), terms_sha256);
    }
    let v: serde_json::Value = serde_json::from_str(canonical).map_err(|e| Refusal(format!("the canonical terms are not JSON: {e}")))?;
    let o = match v.as_object() {
        Some(o) => o,
        None => refuse!("the terms are not a JSON object"),
    };
    let s = |k: &str| o.get(k).and_then(|x| x.as_str());
    match s("schema") {
        Some(x) if TERMS_SCHEMAS.contains(&x) => {}
        _ => refuse!("the terms' schema is not kit11.approval-terms/v1 or v2"),
    }
    match s("kind") {
        Some(k) if KINDS.contains(&k) => {}
        other => refuse!("a {} is not a payment this proof covers (invoice_payment, supplier_payment)", other.unwrap_or("terms without a kind")),
    }
    let amount_cents = match s("amount").and_then(plain_cents) {
        Some(c) => c,
        None => refuse!("the amount is not a plain two-decimal amount (1 to 9 integer digits)"),
    };
    let currency = match s("currency").and_then(currency_code) {
        Some(c) => c,
        None => refuse!("the currency is not three capital letters"),
    };
    let payee = match s("beneficiary_id") {
        Some(p) if !p.is_empty() && p.len() <= 256 => String::from(p),
        _ => refuse!("the terms name no beneficiary_id"),
    };
    Ok(TermsFields { terms_sha256: want, amount_cents, currency, payee })
}

/// The terms commitment: a Rescue sponge (TAG_TERMS) over terms_sha256 (eight 32-bit limbs), the amount in cents, the
/// currency, the payee's digest and a 4-element salt, in the order the AIR absorbs them.
pub fn terms_commitment(f: &TermsFields, salt: &[Felt; 4]) -> Digest {
    terms_sponge(f, salt).2
}

/// The three states the AIR starts its three permutations from, and the digest.
pub fn terms_sponge(f: &TermsFields, salt: &[Felt; 4]) -> ([State; 3], [Felt; 6], Digest) {
    let payee = rescue::bytes_digest(f.payee.as_bytes());
    let x = [Felt::new(f.amount_cents), Felt::new(f.currency), payee[0], payee[1], payee[2], payee[3]];
    let mut s: State = [Felt::ZERO; WIDTH];
    s[0] = Felt::new(TAG_TERMS);
    s[4..12].copy_from_slice(&sha_limbs(&f.terms_sha256));
    let s0 = s;
    rescue::permute(&mut s);
    for (k, e) in x.iter().enumerate() {
        s[4 + k] += *e;
    }
    s[10] += salt[0];
    s[11] += salt[1];
    let s1 = s;
    rescue::permute(&mut s);
    s[4] += salt[2];
    s[5] += salt[3];
    let s2 = s;
    rescue::permute(&mut s);
    ([s0, s1, s2], x, rescue::digest(&s))
}

// ------------------------------------------------------------------------------------------------
// The policy: opening, allowlist tree and commitment
// ------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Limit {
    pub currency: String,
    pub amount: String,
}

/// The tenant's policy as committed: what only the tenant (and the prover) knows. Its commitment is public.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct PolicyOpening {
    /// The policy version (src/policy/versions.ts) this commitment is made under.
    pub version: u64,
    /// The limit to pay alone in force (src/policy/aloneLimit.ts aloneLimitInForce), or none.
    pub limit: Option<Limit>,
    /// The currencies the policy allows a payment in (at most 4).
    pub currencies: Vec<String>,
    /// The payee allowlist: beneficiary ids (at most 65,536).
    pub payees: Vec<String>,
    /// 32 random bytes, hex: hides the policy behind its commitment.
    pub salt: String,
}

/// The policy as field elements, with its tree.
pub struct PolicyValues {
    pub version: u64,
    pub limit_cents: u64,
    pub limit_currency: u64,
    pub currencies: [Felt; MAX_CURRENCIES],
    pub tree: PayeeTree,
    pub salt: [Felt; 4],
}

pub fn policy_values(p: &PolicyOpening) -> Result<PolicyValues, Refusal> {
    let (limit_cents, limit_currency) = match &p.limit {
        // No limit in force: the limit's currency is 0, which no payment's currency is, so nothing is within it.
        None => (0, 0),
        Some(l) => match (plain_cents(&l.amount), currency_code(&l.currency)) {
            (Some(c), Some(k)) if c > 0 => (c, k),
            _ => refuse!("the limit is not a plain amount above zero in a three-letter currency"),
        },
    };
    if p.currencies.is_empty() || p.currencies.len() > MAX_CURRENCIES {
        refuse!("the policy names 1 to {MAX_CURRENCIES} currencies");
    }
    let mut currencies = [Felt::ZERO; MAX_CURRENCIES];
    for (i, c) in p.currencies.iter().enumerate() {
        currencies[i] = match currency_code(c) {
            Some(k) => Felt::new(k),
            None => refuse!("{c} is not a three-letter currency"),
        };
    }
    if p.payees.len() > 1 << TREE_DEPTH {
        refuse!("the allowlist holds at most {} payees", 1 << TREE_DEPTH);
    }
    if p.payees.iter().any(|x| x.is_empty() || x.len() > 256) {
        refuse!("an allowlisted beneficiary id is empty or longer than 256 bytes");
    }
    Ok(PolicyValues { version: p.version, limit_cents, limit_currency, currencies, tree: PayeeTree::new(&p.payees), salt: salt_elements(&p.salt)? })
}

/// The policy commitment: a Rescue sponge (TAG_POLICY) over the tenant's digest, the version, the limit (cents and
/// currency), the four currency slots, the allowlist's root and a 4-element salt, in the order the AIR absorbs them.
pub fn policy_sponge(tenant: &Digest, v: &PolicyValues) -> ([State; 3], Digest) {
    let root = v.tree.root();
    let mut s: State = [Felt::ZERO; WIDTH];
    s[0] = Felt::new(TAG_POLICY);
    s[4..8].copy_from_slice(tenant);
    s[8] = Felt::new(v.version);
    s[9] = Felt::new(v.limit_cents);
    s[10] = Felt::new(v.limit_currency);
    s[11] = v.currencies[0];
    let s0 = s;
    rescue::permute(&mut s);
    let y = [v.currencies[1], v.currencies[2], v.currencies[3], root[0], root[1], root[2], root[3]];
    for (k, e) in y.iter().enumerate() {
        s[4 + k] += *e;
    }
    s[11] += v.salt[0];
    let s1 = s;
    rescue::permute(&mut s);
    s[4] += v.salt[1];
    s[5] += v.salt[2];
    s[6] += v.salt[3];
    let s2 = s;
    rescue::permute(&mut s);
    ([s0, s1, s2], rescue::digest(&s))
}

pub fn policy_commitment(tenant: &str, p: &PolicyOpening) -> Result<Digest, Refusal> {
    Ok(policy_sponge(&rescue::bytes_digest(tenant.as_bytes()), &policy_values(p)?).1)
}

/// The allowlist: leaf i is leaf(bytes_digest(payee i)); empty leaves are the zero digest (no leaf hash is zero
/// short of a preimage). Levels are kept, with the empty subtrees' hashes standing in for the absent nodes.
pub struct PayeeTree {
    pub payees: Vec<String>,
    levels: Vec<Vec<Digest>>,
    empty: Vec<Digest>,
}

impl PayeeTree {
    pub fn new(payees: &[String]) -> Self {
        let mut empty = Vec::with_capacity(TREE_DEPTH + 1);
        empty.push([Felt::ZERO; 4]);
        for k in 0..TREE_DEPTH {
            let e = empty[k];
            empty.push(rescue::merge(&e, &e));
        }
        let mut levels: Vec<Vec<Digest>> = Vec::with_capacity(TREE_DEPTH + 1);
        levels.push(payees.iter().map(|p| rescue::leaf(&rescue::bytes_digest(p.as_bytes()))).collect());
        for k in 0..TREE_DEPTH {
            let prev = &levels[k];
            let next: Vec<Digest> = (0..prev.len().div_ceil(2))
                .map(|i| {
                    let l = prev[2 * i];
                    let r = prev.get(2 * i + 1).copied().unwrap_or(empty[k]);
                    rescue::merge(&l, &r)
                })
                .collect();
            levels.push(next);
        }
        Self { payees: payees.to_vec(), levels, empty }
    }

    pub fn root(&self) -> Digest {
        self.levels[TREE_DEPTH].first().copied().unwrap_or(self.empty[TREE_DEPTH])
    }

    /// The siblings from the leaf up and, at each level, whether the running node is the right child.
    pub fn path(&self, index: usize) -> ([Digest; TREE_DEPTH], [bool; TREE_DEPTH]) {
        let mut sib = [[Felt::ZERO; 4]; TREE_DEPTH];
        let mut right = [false; TREE_DEPTH];
        let mut i = index;
        for k in 0..TREE_DEPTH {
            right[k] = i & 1 == 1;
            sib[k] = self.levels[k].get(i ^ 1).copied().unwrap_or(self.empty[k]);
            i >>= 1;
        }
        (sib, right)
    }

    pub fn position(&self, payee: &str) -> Option<usize> {
        self.payees.iter().position(|p| p == payee)
    }
}

// ------------------------------------------------------------------------------------------------
// The record the prover reads, and the proof file
// ------------------------------------------------------------------------------------------------

/// The checkpoint the payment is in: the signed audit checkpoint (src/audit/checkpoint.ts) covering its records.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct CheckpointRef {
    pub n: u64,
    pub entries: u64,
    pub head: String,
}

/// One executed payment, as the prover reads it (npm run stark:prove -- <record>). Private: never published.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PaymentRecord {
    pub format: String,
    pub tenant: String,
    pub checkpoint: CheckpointRef,
    /// The canonical terms (RFC 8785), exactly the text whose SHA-256 was approved.
    pub canonical: String,
    pub terms_sha256: String,
    /// How the payment was approved: "passkey" (the CFO signed terms_sha256) or "policy" (code, within the limit).
    pub approval: String,
    /// 32 random bytes, hex: hides the terms' fields behind the terms commitment.
    pub terms_salt: String,
    pub policy: PolicyOpening,
}

/// What a proof states, in the clear: everything a verifier checks it against.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct PublicStatement {
    pub tenant: String,
    pub policy_version: u64,
    pub policy_commitment: String,
    pub terms_sha256: String,
    pub terms_commitment: String,
    /// The approval-tier bit: true when the CFO's passkey signature over terms_sha256 is claimed (checked outside the
    /// STARK, with the WebAuthn assertion); false when the amount must be within the committed limit.
    pub cfo_signed: bool,
    pub checkpoint: CheckpointRef,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProofFile {
    pub format: String,
    pub air: String,
    pub public: PublicStatement,
    /// The Winterfell proof, base64url without padding.
    pub proof: String,
}

/// The public inputs as field elements.
#[derive(Debug, Clone)]
pub struct PublicInputs {
    pub terms_sha256: [Felt; 8],
    pub terms_commitment: Digest,
    pub tenant: Digest,
    pub version: Felt,
    pub policy_commitment: Digest,
    pub tier: Felt,
    /// Bound into the transcript (Fiat–Shamir) only: n, entries and the head's eight limbs.
    pub checkpoint: [Felt; 10],
}

impl ToElements<Felt> for PublicInputs {
    fn to_elements(&self) -> Vec<Felt> {
        let mut v = Vec::with_capacity(40);
        v.extend_from_slice(&self.terms_sha256);
        v.extend_from_slice(&self.terms_commitment);
        v.extend_from_slice(&self.tenant);
        v.push(self.version);
        v.extend_from_slice(&self.policy_commitment);
        v.push(self.tier);
        v.extend_from_slice(&self.checkpoint);
        v
    }
}

fn small(v: u64, what: &str) -> Result<Felt, Refusal> {
    if v >= 1 << 53 {
        refuse!("{what} is too large");
    }
    Ok(Felt::new(v))
}

impl PublicStatement {
    pub fn inputs(&self) -> Result<PublicInputs, Refusal> {
        if self.tenant.is_empty() || self.tenant.len() > 256 {
            refuse!("the tenant id is empty or too long");
        }
        let head = hex32(&self.checkpoint.head)?;
        let hl = sha_limbs(&head);
        let mut checkpoint = [Felt::ZERO; 10];
        checkpoint[0] = small(self.checkpoint.n, "the checkpoint number")?;
        checkpoint[1] = small(self.checkpoint.entries, "the checkpoint's entries")?;
        checkpoint[2..].copy_from_slice(&hl);
        Ok(PublicInputs {
            terms_sha256: sha_limbs(&hex32(&self.terms_sha256)?),
            terms_commitment: digest_from_hex(&self.terms_commitment)?,
            tenant: rescue::bytes_digest(self.tenant.as_bytes()),
            version: small(self.policy_version, "the policy version")?,
            policy_commitment: digest_from_hex(&self.policy_commitment)?,
            tier: if self.cfo_signed { Felt::ONE } else { Felt::ZERO },
            checkpoint,
        })
    }
}

// ------------------------------------------------------------------------------------------------
// base64url (no padding), for the proof bytes
// ------------------------------------------------------------------------------------------------

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

pub fn b64u_encode(b: &[u8]) -> String {
    let mut s = String::with_capacity(b.len().div_ceil(3) * 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for k in 0..=c.len() {
            s.push(B64[((n >> (18 - 6 * k)) & 63) as usize] as char);
        }
    }
    s
}

pub fn b64u_decode(s: &str) -> Result<Vec<u8>, Refusal> {
    let mut val = [255u8; 256];
    for (i, &c) in B64.iter().enumerate() {
        val[c as usize] = i as u8;
    }
    let b = s.as_bytes();
    if b.len() % 4 == 1 {
        refuse!("the proof is not base64url");
    }
    let mut out = Vec::with_capacity(b.len() * 3 / 4);
    for c in b.chunks(4) {
        let mut n = 0u32;
        for (k, &x) in c.iter().enumerate() {
            let v = val[x as usize];
            if v == 255 {
                refuse!("the proof is not base64url");
            }
            n |= (v as u32) << (18 - 6 * k);
        }
        let bytes = [(n >> 16) as u8, (n >> 8) as u8, n as u8];
        out.extend_from_slice(&bytes[..c.len() - 1]);
        // Non-canonical trailing bits are refused: one spelling per proof.
        let used = (c.len() - 1) * 8;
        if n & ((1u32 << (24 - used)) - 1) != 0 && c.len() < 4 {
            refuse!("the proof is not canonical base64url");
        }
    }
    Ok(out)
}
