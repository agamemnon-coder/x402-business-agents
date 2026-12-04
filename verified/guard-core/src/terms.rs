//! The facts the guard reads from the stored terms: their SHA-256, the kind, the amount in integer cents, the currency,
//! the signed expiry, the payout's request id and whether the terms ask for two people. Read from the canonical text
//! itself (RFC 8785, what `termsHash` in src/lib/terms.ts hashes), by the same rules as the TypeScript:
//!
//! - the schema is `kit11.approval-terms/v1` or `/v2` (`canonicalTerms`), else no facts;
//! - `expires_at` is UTC ISO-8601 with `Z`, optionally with milliseconds (`ISO_UTC`), else no facts;
//! - no JSON number anywhere (`assertNoNumbers`), else no facts;
//! - `amount` is a plain amount: 1 to 9 digits, a dot, 2 digits (`plainCents`, src/policy/withinLimit.ts), else None;
//! - `two_people` counts when present and not null (`signedTwoPeople`, src/policy/usualAmount.ts).
//!
//! No allocation: the text is scanned once, top-level members only, nested values skipped with a bounded depth.

use crate::{Hash, Kind};

/// The facts of one stored terms text. `sha256` is SHA-256 of exactly the bytes read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub struct TermsFacts {
    pub sha256: Hash,
    pub kind: Kind,
    pub amount_cents: Option<u64>,
    pub currency: Option<[u8; 3]>,
    pub expires_at_ms: i64,
    /// SHA-256 of the `transfer_request_id` string, or None when the terms name none.
    pub request_id: Option<Hash>,
    pub two_people: bool,
    /// For a policy change: whether any change loosens the policy (`loosens`, src/policy/loosens.ts). Not read from the
    /// text by this crate (that table is not ported): the caller states it, false only for a change that only tightens.
    pub loosens: bool,
}

/// Why the terms give no facts.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TermsError {
    NotAnObject,
    Malformed,
    TooDeep,
    Number,
    Schema,
    Expiry,
    Kind,
}

const MAX_DEPTH: usize = 16;
pub const SCHEMA_V1: &[u8] = b"kit11.approval-terms/v1";
pub const SCHEMA_V2: &[u8] = b"kit11.approval-terms/v2";

struct Cur<'a> {
    b: &'a [u8],
    i: usize,
}

impl<'a> Cur<'a> {
    fn peek(&self) -> Option<u8> {
        self.b.get(self.i).copied()
    }
    fn eat(&mut self, c: u8) -> Result<(), TermsError> {
        if self.peek() == Some(c) {
            self.i += 1;
            Ok(())
        } else {
            Err(TermsError::Malformed)
        }
    }
    fn lit(&mut self, s: &[u8]) -> Result<(), TermsError> {
        if self.b.len() >= self.i + s.len() && &self.b[self.i..self.i + s.len()] == s {
            self.i += s.len();
            Ok(())
        } else {
            Err(TermsError::Malformed)
        }
    }
    /// A JSON string; returns the raw bytes between the quotes (escapes left in) and whether it had any escape.
    fn string(&mut self) -> Result<(&'a [u8], bool), TermsError> {
        self.eat(b'"')?;
        let start = self.i;
        let mut escaped = false;
        loop {
            match self.peek() {
                None => return Err(TermsError::Malformed),
                Some(b'"') => {
                    let s = &self.b[start..self.i];
                    self.i += 1;
                    return Ok((s, escaped));
                }
                Some(b'\\') => {
                    escaped = true;
                    self.i += 1;
                    match self.peek() {
                        Some(b'u') => {
                            self.i += 1;
                            for _ in 0..4 {
                                match self.peek() {
                                    Some(c) if c.is_ascii_hexdigit() => self.i += 1,
                                    _ => return Err(TermsError::Malformed),
                                }
                            }
                        }
                        Some(b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't') => self.i += 1,
                        _ => return Err(TermsError::Malformed),
                    }
                }
                Some(c) if c < 0x20 => return Err(TermsError::Malformed),
                Some(_) => self.i += 1,
            }
        }
    }
    /// Skips any value; refuses numbers (terms carry none).
    fn skip(&mut self, depth: usize) -> Result<(), TermsError> {
        if depth > MAX_DEPTH {
            return Err(TermsError::TooDeep);
        }
        match self.peek() {
            Some(b'"') => self.string().map(|_| ()),
            Some(b't') => self.lit(b"true"),
            Some(b'f') => self.lit(b"false"),
            Some(b'n') => self.lit(b"null"),
            Some(b'{') => {
                self.i += 1;
                if self.peek() == Some(b'}') {
                    self.i += 1;
                    return Ok(());
                }
                loop {
                    self.string()?;
                    self.eat(b':')?;
                    self.skip(depth + 1)?;
                    match self.peek() {
                        Some(b',') => self.i += 1,
                        Some(b'}') => {
                            self.i += 1;
                            return Ok(());
                        }
                        _ => return Err(TermsError::Malformed),
                    }
                }
            }
            Some(b'[') => {
                self.i += 1;
                if self.peek() == Some(b']') {
                    self.i += 1;
                    return Ok(());
                }
                loop {
                    self.skip(depth + 1)?;
                    match self.peek() {
                        Some(b',') => self.i += 1,
                        Some(b']') => {
                            self.i += 1;
                            return Ok(());
                        }
                        _ => return Err(TermsError::Malformed),
                    }
                }
            }
            Some(b'-' | b'0'..=b'9') => Err(TermsError::Number),
            _ => Err(TermsError::Malformed),
        }
    }
}

/// The cents of a plain amount `^(\d{1,9})\.(\d{2})$`, or None (`plainCents`).
pub fn plain_cents(s: &[u8]) -> Option<u64> {
    let n = s.len();
    if !(4..=12).contains(&n) || s[n - 3] != b'.' {
        return None;
    }
    let mut cents: u64 = 0;
    for (i, &c) in s.iter().enumerate() {
        if i == n - 3 {
            continue;
        }
        if !c.is_ascii_digit() {
            return None;
        }
        cents = cents * 10 + u64::from(c - b'0');
    }
    Some(cents)
}

fn digits(s: &[u8], from: usize, n: usize) -> Option<i64> {
    let mut v: i64 = 0;
    for &c in s.get(from..from + n)? {
        if !c.is_ascii_digit() {
            return None;
        }
        v = v * 10 + i64::from(c - b'0');
    }
    Some(v)
}

/// Days since 1970-01-01 of a proleptic Gregorian date (Howard Hinnant's days_from_civil).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Milliseconds since the epoch of `YYYY-MM-DDTHH:MM:SS(.sss)?Z`, or None. Out-of-range fields (month 13, 25 o'clock)
/// are refused: JavaScript's Date.parse refuses them too, and expiry must never be read later than it is.
pub fn iso_utc_ms(s: &[u8]) -> Option<i64> {
    let ms_part = match s.len() {
        20 => None,
        24 => Some(()),
        _ => return None,
    };
    if s[4] != b'-' || s[7] != b'-' || s[10] != b'T' || s[13] != b':' || s[16] != b':' || s[s.len() - 1] != b'Z' {
        return None;
    }
    let (y, mo, d) = (digits(s, 0, 4)?, digits(s, 5, 2)?, digits(s, 8, 2)?);
    let (h, mi, se) = (digits(s, 11, 2)?, digits(s, 14, 2)?, digits(s, 17, 2)?);
    let ms = if ms_part.is_some() {
        if s[19] != b'.' {
            return None;
        }
        digits(s, 20, 3)?
    } else {
        0
    };
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let dim = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if !(1..=12).contains(&mo) || d < 1 || d > dim[(mo - 1) as usize] || h > 23 || mi > 59 || se > 59 {
        return None;
    }
    Some(((days_from_civil(y, mo, d) * 24 + h) * 60 + mi) * 60_000 + se * 1000 + ms)
}

/// The kind of terms, as the guard treats it.
pub fn kind_of(s: &[u8]) -> Kind {
    match s {
        b"invoice_payment" => Kind::InvoicePayment,
        b"supplier_payment" => Kind::SupplierPayment,
        b"bank_file_payment" => Kind::BankFilePayment,
        b"mcp_firewall_call" => Kind::McpFirewallCall,
        b"policy_change" => Kind::PolicyChange,
        // NO_MONEY_OUT_KINDS (src/notary/guard.ts) other than policy_change and the firewall call.
        b"payee_change" | b"payee_add" | b"agent_onboard" | b"mandate_replace" | b"notary_enrolment"
        | b"partner_notary_enrolment" | b"fx_conversion" => Kind::NoMoneyOut,
        // A batch (its lines are signed through it), an owners_execute (its challenge is an on-chain digest) and any
        // other kind are not decided by this core: refused (fail closed).
        _ => Kind::Unsupported,
    }
}

/// Reads the facts of canonical terms. `sha256` is the caller's SHA-256 of `text` (see `crate::decide`).
pub fn facts_of(text: &[u8], sha256: Hash, loosens: bool) -> Result<TermsFacts, TermsError> {
    let mut c = Cur { b: text, i: 0 };
    if c.peek() != Some(b'{') {
        return Err(TermsError::NotAnObject);
    }
    // The whole text must be one value with nothing after it, and no number anywhere.
    c.skip(0)?;
    if c.i != text.len() {
        return Err(TermsError::Malformed);
    }
    let mut c = Cur { b: text, i: 1 };
    let (mut schema, mut kind, mut amount, mut currency, mut expires, mut rid) = (None, None, None, None, None, None);
    let mut two_people = false;
    if c.peek() != Some(b'}') {
        loop {
            let (key, _) = c.string()?;
            c.eat(b':')?;
            let at = c.i;
            let is_str = c.peek() == Some(b'"');
            let value = if is_str { Some(c.string()?) } else { None };
            if !is_str {
                c.skip(1)?;
            }
            match key {
                b"schema" => schema = value,
                b"kind" => kind = value,
                b"amount" => amount = value,
                b"currency" => currency = value,
                b"expires_at" => expires = value,
                b"transfer_request_id" => rid = value,
                b"two_people" => two_people = !(c.b[at..c.i] == *b"null"),
                _ => {}
            }
            match c.peek() {
                Some(b',') => c.i += 1,
                Some(b'}') => break,
                _ => return Err(TermsError::Malformed),
            }
        }
    }
    match schema {
        Some((s, false)) if s == SCHEMA_V1 || s == SCHEMA_V2 => {}
        _ => return Err(TermsError::Schema),
    }
    let expires_at_ms = match expires {
        Some((s, false)) => iso_utc_ms(s).ok_or(TermsError::Expiry)?,
        _ => return Err(TermsError::Expiry),
    };
    let kind = match kind {
        Some((s, false)) => kind_of(s),
        Some((_, true)) => Kind::Unsupported,
        None => return Err(TermsError::Kind),
    };
    let amount_cents = match amount {
        Some((s, false)) => plain_cents(s),
        _ => None,
    };
    let currency = match currency {
        Some((s, false)) if s.len() == 3 => Some([s[0], s[1], s[2]]),
        _ => None,
    };
    let request_id = match rid {
        Some((s, _)) if !s.is_empty() => Some(crate::sha256(&[s])),
        _ => None,
    };
    Ok(TermsFacts { sha256, kind, amount_cents, currency, expires_at_ms, request_id, two_people, loosens })
}
