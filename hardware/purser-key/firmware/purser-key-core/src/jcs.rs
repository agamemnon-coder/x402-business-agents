//! RFC 8785 (JCS) canonical JSON, the subset Purser's approval terms use (src/lib/terms.ts): objects, arrays, strings,
//! `true`, `false`, `null`. Terms carry no JSON numbers (money is a two-decimal string), so a number is refused here
//! too, and with it every question of number formatting.
//!
//! The device does not re-serialize: it checks that the bytes it was given are already canonical (no whitespace,
//! members in order, the one escaping JCS allows) and then hashes those very bytes. Two different byte strings can
//! therefore never show the same screen, and what is shown is read from the bytes that are hashed.
//!
//! Member names must be printable ASCII without escapes (every name in Purser's terms is); for ASCII, RFC 8785's
//! order (UTF-16 code units) is byte order, so names are compared as bytes and must strictly increase (no duplicates).

/// Why bytes are not canonical terms.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JcsError {
    /// Not UTF-8.
    NotUtf8,
    /// Nothing at all.
    Empty,
    /// Longer than [`MAX_LEN`].
    TooLong,
    /// Nested deeper than [`MAX_DEPTH`].
    TooDeep,
    /// Whitespace between tokens: JCS has none.
    Whitespace,
    /// A JSON number: terms carry none.
    Number,
    /// Something that is not JSON.
    BadToken,
    /// A raw control character in a string, or a string that does not end.
    BadString,
    /// An escape JCS would not write (`\/`, `A`, upper-case hex, ...).
    NonCanonicalEscape,
    /// A member name that is not printable ASCII, or holds an escape.
    KeyNotAscii,
    /// Member names not in strictly increasing order (or a duplicate).
    KeyOrder,
    /// Bytes after the value.
    Trailing,
}

/// The longest terms the device accepts, in bytes (a CTAPHID message holds at most 7609).
pub const MAX_LEN: usize = 4096;
/// The deepest nesting the device accepts.
pub const MAX_DEPTH: usize = 8;

/// Ok when `input` is one JSON value in RFC 8785 canonical form, within the subset above.
pub fn check_canonical(input: &[u8]) -> Result<(), JcsError> {
    if input.is_empty() {
        return Err(JcsError::Empty);
    }
    if input.len() > MAX_LEN {
        return Err(JcsError::TooLong);
    }
    core::str::from_utf8(input).map_err(|_| JcsError::NotUtf8)?;
    let mut p = Parser { b: input, i: 0 };
    p.value(0)?;
    if p.i != input.len() {
        return Err(match input[p.i] {
            b' ' | b'\n' | b'\r' | b'\t' => JcsError::Whitespace,
            _ => JcsError::Trailing,
        });
    }
    Ok(())
}

/// A member of a canonical object, as the screen needs it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Member<'a> {
    /// No member of that name.
    Absent,
    /// A string with no escapes: its text, exactly as in the bytes.
    Text(&'a str),
    /// Anything else (an object, array, literal, or a string with escapes): its raw bytes.
    Raw(&'a [u8]),
}

/// The member `key` of the canonical object `obj` (call [`check_canonical`] on the whole terms first).
pub fn member<'a>(obj: &'a [u8], key: &str) -> Result<Member<'a>, JcsError> {
    let mut found = Member::Absent;
    for_each_member(obj, true, |name, m| {
        if name == key.as_bytes() {
            found = m;
        }
        Ok::<(), JcsError>(())
    })?;
    Ok(found)
}

/// Calls `f` with each member of the object `obj`, in order. With `ordered`, names must strictly increase (canonical
/// terms); without, any order is read (a browser's clientDataJSON), and the caller refuses duplicates itself.
pub fn for_each_member<'a, E: From<JcsError>>(
    obj: &'a [u8],
    ordered: bool,
    mut f: impl FnMut(&'a [u8], Member<'a>) -> Result<(), E>,
) -> Result<(), E> {
    let mut p = Parser { b: obj, i: 0 };
    p.expect(b'{')?;
    if p.peek() == Some(b'}') {
        p.i += 1;
    } else {
        let mut prev: Option<&[u8]> = None;
        loop {
            let name = p.key()?;
            if let (true, Some(before)) = (ordered, prev) {
                if name <= before {
                    return Err(JcsError::KeyOrder.into());
                }
            }
            prev = Some(name);
            p.expect(b':')?;
            let start = p.i;
            let text = p.value(1)?;
            f(
                name,
                match text {
                    Some(t) => Member::Text(t),
                    None => Member::Raw(&obj[start..p.i]),
                },
            )?;
            match p.next()? {
                b',' => continue,
                b'}' => break,
                _ => return Err(JcsError::BadToken.into()),
            }
        }
    }
    if p.i != obj.len() {
        return Err(JcsError::Trailing.into());
    }
    Ok(())
}

struct Parser<'a> {
    b: &'a [u8],
    i: usize,
}

impl<'a> Parser<'a> {
    fn peek(&self) -> Option<u8> {
        self.b.get(self.i).copied()
    }

    fn next(&mut self) -> Result<u8, JcsError> {
        let c = self.peek().ok_or(JcsError::BadToken)?;
        self.i += 1;
        Ok(c)
    }

    fn expect(&mut self, want: u8) -> Result<(), JcsError> {
        match self.next()? {
            c if c == want => Ok(()),
            b' ' | b'\n' | b'\r' | b'\t' => Err(JcsError::Whitespace),
            _ => Err(JcsError::BadToken),
        }
    }

    /// One value. Returns the text of a string without escapes, None for anything else.
    fn value(&mut self, depth: usize) -> Result<Option<&'a str>, JcsError> {
        match self.peek().ok_or(JcsError::BadToken)? {
            b'{' => self.object(depth + 1).map(|_| None),
            b'[' => self.array(depth + 1).map(|_| None),
            b'"' => self.string(),
            b't' => self.literal(b"true").map(|_| None),
            b'f' => self.literal(b"false").map(|_| None),
            b'n' => self.literal(b"null").map(|_| None),
            b'-' | b'0'..=b'9' => Err(JcsError::Number),
            b' ' | b'\n' | b'\r' | b'\t' => Err(JcsError::Whitespace),
            _ => Err(JcsError::BadToken),
        }
    }

    fn literal(&mut self, word: &[u8]) -> Result<(), JcsError> {
        if self.b.len() - self.i >= word.len() && &self.b[self.i..self.i + word.len()] == word {
            self.i += word.len();
            Ok(())
        } else {
            Err(JcsError::BadToken)
        }
    }

    fn object(&mut self, depth: usize) -> Result<(), JcsError> {
        if depth > MAX_DEPTH {
            return Err(JcsError::TooDeep);
        }
        self.expect(b'{')?;
        if self.peek() == Some(b'}') {
            self.i += 1;
            return Ok(());
        }
        let mut prev: Option<&[u8]> = None;
        loop {
            let name = self.key()?;
            if let Some(p) = prev {
                if name <= p {
                    return Err(JcsError::KeyOrder);
                }
            }
            prev = Some(name);
            self.expect(b':')?;
            self.value(depth)?;
            match self.next()? {
                b',' => continue,
                b'}' => return Ok(()),
                b' ' | b'\n' | b'\r' | b'\t' => return Err(JcsError::Whitespace),
                _ => return Err(JcsError::BadToken),
            }
        }
    }

    fn array(&mut self, depth: usize) -> Result<(), JcsError> {
        if depth > MAX_DEPTH {
            return Err(JcsError::TooDeep);
        }
        self.expect(b'[')?;
        if self.peek() == Some(b']') {
            self.i += 1;
            return Ok(());
        }
        loop {
            self.value(depth)?;
            match self.next()? {
                b',' => continue,
                b']' => return Ok(()),
                b' ' | b'\n' | b'\r' | b'\t' => return Err(JcsError::Whitespace),
                _ => return Err(JcsError::BadToken),
            }
        }
    }

    /// A member name: printable ASCII, no escapes.
    fn key(&mut self) -> Result<&'a [u8], JcsError> {
        self.expect(b'"')?;
        let start = self.i;
        loop {
            match self.next().map_err(|_| JcsError::BadString)? {
                b'"' => return Ok(&self.b[start..self.i - 1]),
                b'\\' => return Err(JcsError::KeyNotAscii),
                0x20..=0x7e => {}
                _ => return Err(JcsError::KeyNotAscii),
            }
        }
    }

    /// A string value. JCS (ECMAScript JSON.stringify) escapes exactly `"` `\` and the controls below U+0020: the
    /// five with short forms as \b \t \n \f \r, the rest as \u00xx in lower-case hex. Everything else is literal.
    fn string(&mut self) -> Result<Option<&'a str>, JcsError> {
        self.expect(b'"')?;
        let start = self.i;
        let mut escaped = false;
        loop {
            match self.next().map_err(|_| JcsError::BadString)? {
                b'"' => break,
                b'\\' => {
                    escaped = true;
                    match self.next().map_err(|_| JcsError::BadString)? {
                        b'"' | b'\\' | b'b' | b'f' | b'n' | b'r' | b't' => {}
                        b'u' => self.unicode_escape()?,
                        _ => return Err(JcsError::NonCanonicalEscape),
                    }
                }
                0x00..=0x1f => return Err(JcsError::BadString),
                _ => {}
            }
        }
        if escaped {
            return Ok(None);
        }
        // The whole input was checked as UTF-8 and quotes are ASCII, so this slice is UTF-8 too.
        core::str::from_utf8(&self.b[start..self.i - 1]).map(Some).map_err(|_| JcsError::NotUtf8)
    }

    fn unicode_escape(&mut self) -> Result<(), JcsError> {
        let mut v: u32 = 0;
        for _ in 0..4 {
            let c = self.next().map_err(|_| JcsError::BadString)?;
            let d = match c {
                b'0'..=b'9' => c - b'0',
                b'a'..=b'f' => c - b'a' + 10,
                _ => return Err(JcsError::NonCanonicalEscape),
            };
            v = (v << 4) | u32::from(d);
        }
        // Only a control character without a short form is written as \u00xx.
        match v {
            0x08 | 0x09 | 0x0a | 0x0c | 0x0d => Err(JcsError::NonCanonicalEscape),
            0x00..=0x1f => Ok(()),
            _ => Err(JcsError::NonCanonicalEscape),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_canonical_terms() {
        let t = br#"{"a":"x","b":{"c":null,"d":[true,false,"y"]},"e":"\u001f\n"}"#;
        assert_eq!(check_canonical(t), Ok(()));
    }

    #[test]
    fn refuses_what_jcs_would_not_write() {
        assert_eq!(check_canonical(br#"{"a": "x"}"#), Err(JcsError::Whitespace));
        assert_eq!(check_canonical(br#"{"a":"x"} "#), Err(JcsError::Whitespace));
        assert_eq!(check_canonical(br#"{"b":"x","a":"y"}"#), Err(JcsError::KeyOrder));
        assert_eq!(check_canonical(br#"{"a":"x","a":"y"}"#), Err(JcsError::KeyOrder));
        assert_eq!(check_canonical(br#"{"amount":1850}"#), Err(JcsError::Number));
        assert_eq!(check_canonical(br#"{"a":"\/"}"#), Err(JcsError::NonCanonicalEscape));
        assert_eq!(check_canonical(br#"{"a":"\u0041"}"#), Err(JcsError::NonCanonicalEscape));
        assert_eq!(check_canonical(br#"{"a":"\u000a"}"#), Err(JcsError::NonCanonicalEscape));
        assert_eq!(check_canonical(br#"{"a":"\u001F"}"#), Err(JcsError::NonCanonicalEscape));
        assert_eq!(check_canonical(b"{\"a\":\"\x01\"}"), Err(JcsError::BadString));
        assert_eq!(check_canonical(br#"{"\u0061":"x"}"#), Err(JcsError::KeyNotAscii));
        assert_eq!(check_canonical("{\"é\":\"x\"}".as_bytes()), Err(JcsError::KeyNotAscii));
        assert_eq!(check_canonical(br#"{"a":"x"}{}"#), Err(JcsError::Trailing));
        assert_eq!(check_canonical(b"{\"a\":\"\xff\"}"), Err(JcsError::NotUtf8));
        assert_eq!(check_canonical(br#"[[[[[[[[["deep"]]]]]]]]]"#), Err(JcsError::TooDeep));
        assert_eq!(check_canonical(b""), Err(JcsError::Empty));
    }

    #[test]
    fn reads_members_from_the_hashed_bytes() {
        let t = br#"{"amount":"1850.00","payee_check":{"result":"match"},"vendor":"Demo \"Q\" GmbH"}"#;
        assert_eq!(check_canonical(t), Ok(()));
        assert_eq!(member(t, "amount"), Ok(Member::Text("1850.00")));
        assert_eq!(member(t, "missing"), Ok(Member::Absent));
        // A string with escapes is not handed to the screen as text: the device refuses to show it.
        assert_eq!(member(t, "vendor"), Ok(Member::Raw(br#""Demo \"Q\" GmbH""#)));
        let Ok(Member::Raw(check)) = member(t, "payee_check") else { panic!("payee_check is an object") };
        assert_eq!(member(check, "result"), Ok(Member::Text("match")));
    }

    /// Every input of up to 3 bytes (16.8 million): an answer or an error, never a stop; two bytes is the least there is.
    #[test]
    fn every_short_input() {
        for n in 0..=3usize {
            for v in 0..1u32 << (8 * n) {
                let b = v.to_be_bytes();
                if check_canonical(&b[4 - n..]).is_ok() {
                    assert!(n >= 2);
                }
            }
        }
    }
}
