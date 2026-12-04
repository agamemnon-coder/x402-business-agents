//! What the screen says, read only from the canonical terms bytes that are hashed (never from anything else the host
//! sends). The device renders one kind of terms, `invoice_payment`, and refuses any other kind, any member it does
//! not know, and any value it cannot show exactly: a screen that leaves something out is not "what you see is what
//! you sign".

use core::fmt::{self, Write};

use crate::jcs::{self, JcsError, Member};
use crate::sanitize::{self, Marks, Unsafe};

/// Why the terms cannot be shown (and so will not be signed).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DisplayError {
    /// The terms are not canonical JSON.
    Terms(JcsError),
    /// A schema this device does not know.
    UnknownSchema,
    /// A kind this device cannot render.
    UnknownKind,
    /// A member this device does not know: it cannot say what it means, so it shows nothing and signs nothing.
    UnknownMember,
    /// A member the screen needs is missing.
    Missing(&'static str),
    /// A member the screen needs is not plain text (an escape, a number, an object where text belongs).
    NotText(&'static str),
    /// An amount that is not a two-decimal string of integer cents.
    BadAmount,
    /// A currency that is not three upper-case letters.
    BadCurrency,
    /// An IBAN with a wrong shape or a wrong mod-97 check.
    BadIban,
    /// A value too long for the screen's pages.
    TooLong(&'static str),
    /// Untrusted text with a character that changes what the screen seems to say (control, bidi, invisible).
    Unsafe(&'static str, Unsafe),
}

impl From<JcsError> for DisplayError {
    fn from(e: JcsError) -> Self {
        DisplayError::Terms(e)
    }
}

/// A line of at most `N` bytes of UTF-8, built without an allocator.
#[derive(Clone, Copy)]
pub struct Line<const N: usize> {
    buf: [u8; N],
    len: usize,
}

impl<const N: usize> Line<N> {
    /// An empty line.
    pub const fn new() -> Self {
        Line { buf: [0; N], len: 0 }
    }

    /// The text.
    pub fn as_str(&self) -> &str {
        // Only `write_str` fills the buffer, and it copies whole `&str`s.
        core::str::from_utf8(&self.buf[..self.len]).unwrap_or("")
    }
}

impl<const N: usize> Default for Line<N> {
    fn default() -> Self {
        Self::new()
    }
}

impl<const N: usize> Write for Line<N> {
    fn write_str(&mut self, s: &str) -> fmt::Result {
        let end = self.len.checked_add(s.len()).ok_or(fmt::Error)?;
        if end > N {
            return Err(fmt::Error);
        }
        self.buf[self.len..end].copy_from_slice(s.as_bytes());
        self.len = end;
        Ok(())
    }
}

impl<const N: usize> fmt::Debug for Line<N> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Debug::fmt(self.as_str(), f)
    }
}

impl<const N: usize> PartialEq<&str> for Line<N> {
    fn eq(&self, other: &&str) -> bool {
        self.as_str() == *other
    }
}

/// The character that hides the middle of an IBAN.
pub const MASK: char = '\u{2022}';

/// An IBAN (ISO 13616, compact: upper-case letters and digits, 15 to 34 characters) with its mod-97 check verified,
/// grouped by four, the first four and last four characters shown and the middle masked:
/// `DE89370400440532013000` -> `DE89 •••• •••• •••• ••30 00`.
pub fn mask_iban(iban: &str) -> Result<Line<96>, DisplayError> {
    let b = iban.as_bytes();
    if !(15..=34).contains(&b.len())
        || !b[..2].iter().all(u8::is_ascii_uppercase)
        || !b[2..4].iter().all(u8::is_ascii_digit)
        || !b.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
    {
        return Err(DisplayError::BadIban);
    }
    // Mod 97 over the rearranged IBAN (the first four characters moved to the end, letters as 10..35).
    let mut rem: u32 = 0;
    for &c in b[4..].iter().chain(&b[..4]) {
        let v = if c.is_ascii_digit() { u32::from(c - b'0') } else { u32::from(c - b'A') + 10 };
        rem = if v >= 10 { (rem * 100 + v) % 97 } else { (rem * 10 + v) % 97 };
    }
    if rem != 1 {
        return Err(DisplayError::BadIban);
    }
    let mut out = Line::<96>::new();
    for (i, &c) in b.iter().enumerate() {
        if i > 0 && i % 4 == 0 {
            out.write_char(' ').map_err(|_| DisplayError::TooLong("iban"))?;
        }
        let shown = if i < 4 || i >= b.len() - 4 { char::from(c) } else { MASK };
        out.write_char(shown).map_err(|_| DisplayError::TooLong("iban"))?;
    }
    Ok(out)
}

/// An amount as Purser writes money (a decimal string with exactly two decimals, which is integer cents) and its
/// currency, as the screen shows them: `("1850.00", "EUR")` -> `EUR 1,850.00`. Returns the cents too.
pub fn format_amount(amount: &str, currency: &str) -> Result<(Line<48>, u64), DisplayError> {
    if currency.len() != 3 || !currency.bytes().all(|c| c.is_ascii_uppercase()) {
        return Err(DisplayError::BadCurrency);
    }
    let (units, cents) = amount.split_once('.').ok_or(DisplayError::BadAmount)?;
    let ok_units = !units.is_empty()
        && units.len() <= 13
        && units.bytes().all(|c| c.is_ascii_digit())
        && (units == "0" || !units.starts_with('0'));
    if !ok_units || cents.len() != 2 || !cents.bytes().all(|c| c.is_ascii_digit()) {
        return Err(DisplayError::BadAmount);
    }
    let whole: u64 = units.parse().map_err(|_| DisplayError::BadAmount)?;
    let frac: u64 = cents.parse().map_err(|_| DisplayError::BadAmount)?;
    let total = whole.checked_mul(100).and_then(|w| w.checked_add(frac)).ok_or(DisplayError::BadAmount)?;
    let mut out = Line::<48>::new();
    let err = |_| DisplayError::TooLong("amount");
    write!(out, "{currency} ").map_err(err)?;
    for (i, c) in units.chars().enumerate() {
        if i > 0 && (units.len() - i) % 3 == 0 {
            out.write_char(',').map_err(err)?;
        }
        out.write_char(c).map_err(err)?;
    }
    write!(out, ".{cents}").map_err(err)?;
    Ok((out, total))
}

/// The terms-hash fingerprint the person compares with Purser's screen: the first 8 bytes of terms_sha256 in
/// lower-case hex, in four groups (`a3f9 1c07 5be2 90d4`).
pub fn fingerprint(terms_sha256: &[u8; 32]) -> Line<24> {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = Line::<24>::new();
    for (i, byte) in terms_sha256[..8].iter().enumerate() {
        if i > 0 && i % 2 == 0 {
            let _ = out.write_char(' ');
        }
        let _ = out.write_char(char::from(HEX[usize::from(byte >> 4)]));
        let _ = out.write_char(char::from(HEX[usize::from(byte & 0x0f)]));
    }
    out
}

/// The first and last 8 hex characters of terms_sha256 (`0f2bc96f...b266b1b5`): what the person compares with the
/// hash Purser shows beside the proposal (its first 8 characters are the prefix Purser accepts typed).
pub fn hash_ends(terms_sha256: &[u8; 32]) -> Line<24> {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = Line::<24>::new();
    let put = |out: &mut Line<24>, bytes: &[u8]| {
        for byte in bytes {
            let _ = out.write_char(char::from(HEX[usize::from(byte >> 4)]));
            let _ = out.write_char(char::from(HEX[usize::from(byte & 0x0f)]));
        }
    };
    put(&mut out, &terms_sha256[..4]);
    let _ = out.write_str("...");
    put(&mut out, &terms_sha256[28..]);
    out
}

/// What a Verification of Payee provider answered, as signed into v2 terms.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PayeeCheck {
    /// The name matches the account.
    Match,
    /// The name is close to the account holder's.
    CloseMatch,
    /// The name does not match: shown in large type; Purser refuses to execute it in any case.
    NoMatch,
    /// Not checked.
    NotChecked,
}

/// The longest payee name the device accepts at all; longer than its place on the screen, it is cut visibly
/// (`+N`) by the renderer.
pub const MAX_PAYEE: usize = 256;
/// The longest account text: shown whole or not at all on every target screen (it is where the money goes).
pub const MAX_ACCOUNT: usize = 36;
/// The longest invoice number accepted (shown cut visibly when longer than its place).
pub const MAX_INVOICE: usize = 64;

/// Every line of the approval screen.
#[derive(Debug)]
pub struct Screen<'t> {
    /// Who is paid, exactly as in the terms (and so as hashed); checked by [`sanitize::check`].
    pub payee: &'t str,
    /// The account: a masked, checked IBAN when the terms carry `iban`, else the terms' `account` text as is.
    pub account: Line<96>,
    /// Amount and currency.
    pub amount: Line<48>,
    /// The amount in integer cents.
    pub amount_cents: u64,
    /// What is sold when the payment converts currency (`conversion`).
    pub sells: Option<Line<48>>,
    /// The payee check of v2 terms.
    pub payee_check: Option<PayeeCheck>,
    /// The invoice number, when there is one; checked by [`sanitize::check`].
    pub invoice_no: Option<&'t str>,
    /// Until when the approval may be used (the device has no trusted clock: it shows this, Purser enforces it).
    pub expires_at: &'t str,
    /// The terms-hash fingerprint (first 8 bytes, grouped): what the host protocol reports.
    pub fingerprint: Line<24>,
    /// The first and last 8 hex characters of terms_sha256, as the screen shows them.
    pub hash_ends: Line<24>,
    /// Characters flagged in the untrusted text (payee, invoice number, account text).
    pub marks: Marks,
}

/// The members `invoice_payment` terms may carry (src/ap/payerCore.ts PaymentTerms, src/lib/terms.ts). Sorted.
const KNOWN: &[&str] = &[
    "account",
    "amount",
    "balances_after",
    "balances_before",
    "clearing",
    "conversion",
    "currency",
    "expires_at",
    "fee_reserve",
    "floors",
    "iban",
    "invoice_no",
    "kind",
    "method",
    "pay_currency",
    "pay_on",
    "payee",
    "payee_check",
    "proposal_id",
    "rail",
    "schema",
    "vendor",
];

fn text<'t>(terms: &'t [u8], key: &'static str) -> Result<Option<&'t str>, DisplayError> {
    match jcs::member(terms, key)? {
        Member::Absent => Ok(None),
        Member::Text(t) => Ok(Some(t)),
        Member::Raw(_) => Err(DisplayError::NotText(key)),
    }
}

fn required<'t>(terms: &'t [u8], key: &'static str) -> Result<&'t str, DisplayError> {
    text(terms, key)?.ok_or(DisplayError::Missing(key))
}

fn checked(field: &'static str, t: &str) -> Result<Marks, DisplayError> {
    sanitize::check(t).map_err(|u| DisplayError::Unsafe(field, u))
}

/// The screen for canonical terms (checked with [`jcs::check_canonical`]) whose hash is `terms_sha256`.
pub fn screen_for<'t>(terms: &'t [u8], terms_sha256: &[u8; 32]) -> Result<Screen<'t>, DisplayError> {
    jcs::check_canonical(terms)?;
    jcs::for_each_member(terms, true, |name, _| {
        if KNOWN.iter().any(|k| k.as_bytes() == name) {
            Ok(())
        } else {
            Err(DisplayError::UnknownMember)
        }
    })?;
    let schema = required(terms, "schema")?;
    let v2 = match schema {
        "kit11.approval-terms/v1" => false,
        "kit11.approval-terms/v2" => true,
        _ => return Err(DisplayError::UnknownSchema),
    };
    if required(terms, "kind")? != "invoice_payment" {
        return Err(DisplayError::UnknownKind);
    }
    let payee = match text(terms, "payee")? {
        Some(p) => p,
        None => required(terms, "vendor")?,
    };
    let mut marks = checked("payee", payee)?;
    if payee.trim().is_empty() {
        return Err(DisplayError::Missing("payee"));
    }
    if payee.chars().count() > MAX_PAYEE {
        return Err(DisplayError::TooLong("payee"));
    }
    let account = match text(terms, "iban")? {
        Some(iban) => mask_iban(iban)?,
        None => {
            let a = required(terms, "account")?;
            marks.add(&checked("account", a)?);
            // The account is shown whole or not at all: it is what the money goes to.
            if a.chars().count() > MAX_ACCOUNT {
                return Err(DisplayError::TooLong("account"));
            }
            let mut l = Line::<96>::new();
            l.write_str(a).map_err(|_| DisplayError::TooLong("account"))?;
            l
        }
    };
    let (amount, amount_cents) = format_amount(required(terms, "amount")?, required(terms, "currency")?)?;
    let sells = match jcs::member(terms, "conversion")? {
        Member::Absent | Member::Raw(b"null") => None,
        Member::Raw(c) if c.first() == Some(&b'{') => {
            let need = |k: &'static str| match jcs::member(c, k) {
                Ok(Member::Text(t)) => Ok(t),
                Ok(Member::Absent) => Err(DisplayError::Missing(k)),
                Ok(Member::Raw(_)) => Err(DisplayError::NotText(k)),
                Err(e) => Err(DisplayError::Terms(e)),
            };
            Some(format_amount(need("sell_amount")?, need("sell_currency")?)?.0)
        }
        _ => return Err(DisplayError::NotText("conversion")),
    };
    let payee_check = match (v2, jcs::member(terms, "payee_check")?) {
        (false, Member::Absent) => None,
        (true, Member::Raw(c)) if c.first() == Some(&b'{') => Some(match jcs::member(c, "result")? {
            Member::Text("match") => PayeeCheck::Match,
            Member::Text("close_match") => PayeeCheck::CloseMatch,
            Member::Text("no_match") => PayeeCheck::NoMatch,
            Member::Text("not_checked") => PayeeCheck::NotChecked,
            _ => return Err(DisplayError::NotText("payee_check")),
        }),
        (true, Member::Absent) => return Err(DisplayError::Missing("payee_check")),
        _ => return Err(DisplayError::NotText("payee_check")),
    };
    let invoice_no = match text(terms, "invoice_no")? {
        Some(i) => {
            marks.add(&checked("invoice_no", i)?);
            if i.chars().count() > MAX_INVOICE {
                return Err(DisplayError::TooLong("invoice_no"));
            }
            Some(i)
        }
        None => None,
    };
    let expires_at = required(terms, "expires_at")?;
    if !expires_at.bytes().all(|b| b.is_ascii_graphic()) || expires_at.len() > 32 {
        return Err(DisplayError::NotText("expires_at"));
    }
    Ok(Screen {
        payee,
        account,
        amount,
        amount_cents,
        sells,
        payee_check,
        invoice_no,
        expires_at,
        fingerprint: fingerprint(terms_sha256),
        hash_ends: hash_ends(terms_sha256),
        marks,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_the_middle_of_a_checked_iban() {
        // The ISO 13616 / ECBS documentation example, not an account.
        assert_eq!(mask_iban("DE89370400440532013000").unwrap(), "DE89 •••• •••• •••• ••30 00");
        assert_eq!(mask_iban("GB82WEST12345698765432").unwrap(), "GB82 •••• •••• •••• ••54 32");
        assert_eq!(mask_iban("DE89370400440532013001").unwrap_err(), DisplayError::BadIban);
        assert_eq!(mask_iban("DE89 3704 0044 0532 0130 00").unwrap_err(), DisplayError::BadIban);
        assert_eq!(mask_iban("de89370400440532013000").unwrap_err(), DisplayError::BadIban);
    }

    #[test]
    fn formats_integer_cents() {
        let (l, c) = format_amount("1850.00", "EUR").unwrap();
        assert_eq!((l.as_str(), c), ("EUR 1,850.00", 185_000));
        assert_eq!(format_amount("0.05", "USD").unwrap().0, "USD 0.05");
        assert_eq!(format_amount("1234567.89", "GBP").unwrap().0, "GBP 1,234,567.89");
        for bad in ["1850", "1850.0", "1850.000", "01850.00", "-1.00", "1e3.00", "", ".50"] {
            assert_eq!(format_amount(bad, "EUR").unwrap_err(), DisplayError::BadAmount, "{bad}");
        }
        assert_eq!(format_amount("1.00", "eur").unwrap_err(), DisplayError::BadCurrency);
    }

    #[test]
    fn fingerprint_is_the_first_eight_bytes() {
        let mut h = [0u8; 32];
        h[..8].copy_from_slice(&[0xa3, 0xf9, 0x1c, 0x07, 0x5b, 0xe2, 0x90, 0xd4]);
        assert_eq!(fingerprint(&h), "a3f9 1c07 5be2 90d4");
        h[28..].copy_from_slice(&[0x5b, 0x26, 0x6b, 0x1b]);
        assert_eq!(hash_ends(&h), "a3f91c07...5b266b1b");
    }
}
