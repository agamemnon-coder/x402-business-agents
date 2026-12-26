//! The CBOR the device speaks (RFC 8949, the CTAP2 canonical subset): definite lengths only, integers up to 64 bits,
//! byte and text strings, arrays, maps, `true`, `false`, `null`. No floats, tags, or indefinite lengths: a request
//! with one is refused. The writer writes the shortest form; callers write map keys in CTAP2 canonical order.
//!
//! No allocator: the writer fills a caller's buffer, the reader borrows from the request.

/// Why bytes are not the CBOR the device reads, or a buffer is too small.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CborError {
    /// The input ended inside an item.
    Truncated,
    /// A major type or simple value the device does not read (floats, tags, indefinite lengths, undefined).
    Unsupported,
    /// A length or integer encoded longer than needed, or text that is not UTF-8.
    Malformed,
    /// Nested deeper than [`MAX_DEPTH`].
    TooDeep,
    /// An item of another type than the one asked for.
    Type,
    /// The output buffer is full.
    Full,
}

/// The deepest nesting read.
pub const MAX_DEPTH: usize = 6;

/// A CBOR writer into a fixed buffer.
pub struct Writer<'b> {
    buf: &'b mut [u8],
    len: usize,
    full: bool,
}

impl<'b> Writer<'b> {
    /// A writer at the start of `buf`.
    pub fn new(buf: &'b mut [u8]) -> Self {
        Writer { buf, len: 0, full: false }
    }

    /// Bytes written; Err when anything did not fit.
    pub fn finish(self) -> Result<usize, CborError> {
        if self.full {
            Err(CborError::Full)
        } else {
            Ok(self.len)
        }
    }

    /// Bytes written so far.
    pub fn len(&self) -> usize {
        self.len
    }

    /// Nothing written yet.
    pub fn is_empty(&self) -> bool {
        self.len == 0
    }

    /// Raw bytes (an already encoded item).
    pub fn raw(&mut self, b: &[u8]) -> &mut Self {
        if self.full || self.buf.len() - self.len < b.len() {
            self.full = true;
            return self;
        }
        self.buf[self.len..self.len + b.len()].copy_from_slice(b);
        self.len += b.len();
        self
    }

    fn head(&mut self, major: u8, v: u64) -> &mut Self {
        let m = major << 5;
        if v < 24 {
            self.raw(&[m | v as u8])
        } else if v <= 0xff {
            self.raw(&[m | 24, v as u8])
        } else if v <= 0xffff {
            let b = (v as u16).to_be_bytes();
            self.raw(&[m | 25, b[0], b[1]])
        } else if v <= 0xffff_ffff {
            let b = (v as u32).to_be_bytes();
            self.raw(&[m | 26, b[0], b[1], b[2], b[3]])
        } else {
            self.raw(&[m | 27]).raw(&v.to_be_bytes())
        }
    }

    /// An unsigned integer.
    pub fn uint(&mut self, v: u64) -> &mut Self {
        self.head(0, v)
    }

    /// A signed integer.
    pub fn int(&mut self, v: i64) -> &mut Self {
        if v >= 0 {
            self.head(0, v as u64)
        } else {
            self.head(1, (-1 - v) as u64)
        }
    }

    /// A byte string.
    pub fn bytes(&mut self, b: &[u8]) -> &mut Self {
        self.head(2, b.len() as u64).raw(b)
    }

    /// A text string.
    pub fn text(&mut self, t: &str) -> &mut Self {
        self.head(3, t.len() as u64).raw(t.as_bytes())
    }

    /// The head of an array of `n` items.
    pub fn array(&mut self, n: usize) -> &mut Self {
        self.head(4, n as u64)
    }

    /// The head of a map of `n` pairs.
    pub fn map(&mut self, n: usize) -> &mut Self {
        self.head(5, n as u64)
    }

    /// `true` or `false`.
    pub fn bool(&mut self, b: bool) -> &mut Self {
        self.raw(&[if b { 0xf5 } else { 0xf4 }])
    }
}

/// One item as read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Item<'a> {
    /// An integer (major types 0 and 1), as i128 so every CBOR integer fits.
    Int(i128),
    /// A byte string.
    Bytes(&'a [u8]),
    /// A text string.
    Text(&'a str),
    /// An array: its items' encoding, and how many there are.
    Array(Reader<'a>, usize),
    /// A map: its pairs' encoding, and how many pairs there are.
    Map(Reader<'a>, usize),
    /// `true` or `false`.
    Bool(bool),
    /// `null`.
    Null,
}

/// A CBOR reader over borrowed bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Reader<'a> {
    b: &'a [u8],
    i: usize,
}

impl<'a> Reader<'a> {
    /// A reader at the start of `b`.
    pub fn new(b: &'a [u8]) -> Self {
        Reader { b, i: 0 }
    }

    /// Bytes not read yet.
    pub fn remaining(&self) -> usize {
        self.b.len() - self.i
    }

    fn take(&mut self, n: usize) -> Result<&'a [u8], CborError> {
        if self.remaining() < n && !cfg!(all(kani, feature = "mut_reader_no_end")) {
            return Err(CborError::Truncated);
        }
        let s = &self.b[self.i..self.i + n];
        self.i += n;
        Ok(s)
    }

    fn head(&mut self) -> Result<(u8, u64), CborError> {
        let ib = self.take(1)?[0];
        let (major, info) = (ib >> 5, ib & 0x1f);
        if major == 7 && info >= 24 {
            return Err(CborError::Unsupported); // floats and extended simple values
        }
        let v = match info {
            0..=23 => u64::from(info),
            24 => {
                let v = u64::from(self.take(1)?[0]);
                if v < 24 {
                    return Err(CborError::Malformed);
                }
                v
            }
            25 => {
                let b = self.take(2)?;
                let v = u64::from(u16::from_be_bytes([b[0], b[1]]));
                if v <= 0xff {
                    return Err(CborError::Malformed);
                }
                v
            }
            26 => {
                let b = self.take(4)?;
                let v = u64::from(u32::from_be_bytes([b[0], b[1], b[2], b[3]]));
                if v <= 0xffff {
                    return Err(CborError::Malformed);
                }
                v
            }
            27 => {
                let b = self.take(8)?;
                let mut a = [0u8; 8];
                a.copy_from_slice(b);
                let v = u64::from_be_bytes(a);
                if v <= 0xffff_ffff {
                    return Err(CborError::Malformed);
                }
                v
            }
            _ => return Err(CborError::Unsupported),
        };
        Ok((major, v))
    }

    fn skip(&mut self, depth: usize) -> Result<(), CborError> {
        self.item_at(depth).map(|_| ())
    }

    fn item_at(&mut self, depth: usize) -> Result<Item<'a>, CborError> {
        if depth > MAX_DEPTH {
            return Err(CborError::TooDeep);
        }
        let (major, v) = self.head()?;
        let len = |v: u64| usize::try_from(v).map_err(|_| CborError::Truncated);
        Ok(match major {
            0 => Item::Int(i128::from(v)),
            1 => Item::Int(-1 - i128::from(v)),
            2 => Item::Bytes(self.take(len(v)?)?),
            3 => Item::Text(core::str::from_utf8(self.take(len(v)?)?).map_err(|_| CborError::Malformed)?),
            4 | 5 => {
                let n = len(v)?;
                let start = self.i;
                for _ in 0..(if major == 5 { n.checked_mul(2).ok_or(CborError::Truncated)? } else { n }) {
                    self.skip(depth + 1)?;
                }
                let inner = Reader { b: &self.b[..self.i], i: start };
                if major == 4 {
                    Item::Array(inner, n)
                } else {
                    Item::Map(inner, n)
                }
            }
            7 => match v {
                20 => Item::Bool(false),
                21 => Item::Bool(true),
                22 => Item::Null,
                _ => return Err(CborError::Unsupported),
            },
            _ => return Err(CborError::Unsupported),
        })
    }

    /// The next item.
    pub fn item(&mut self) -> Result<Item<'a>, CborError> {
        self.item_at(0)
    }

    /// The next item, and nothing after it.
    pub fn only(mut self) -> Result<Item<'a>, CborError> {
        let it = self.item()?;
        if self.remaining() != 0 {
            return Err(CborError::Malformed);
        }
        Ok(it)
    }
}

impl<'a> Item<'a> {
    /// A byte string.
    pub fn as_bytes(&self) -> Result<&'a [u8], CborError> {
        match self {
            Item::Bytes(b) => Ok(b),
            _ => Err(CborError::Type),
        }
    }

    /// A text string.
    pub fn as_text(&self) -> Result<&'a str, CborError> {
        match self {
            Item::Text(t) => Ok(t),
            _ => Err(CborError::Type),
        }
    }

    /// An integer.
    pub fn as_int(&self) -> Result<i128, CborError> {
        match self {
            Item::Int(v) => Ok(*v),
            _ => Err(CborError::Type),
        }
    }

    /// A boolean.
    pub fn as_bool(&self) -> Result<bool, CborError> {
        match self {
            Item::Bool(v) => Ok(*v),
            _ => Err(CborError::Type),
        }
    }

    /// Calls `f` with each item of an array.
    pub fn each(&self, mut f: impl FnMut(Item<'a>) -> Result<(), CborError>) -> Result<(), CborError> {
        let Item::Array(mut r, n) = *self else { return Err(CborError::Type) };
        for _ in 0..n {
            f(r.item_at(1)?)?;
        }
        Ok(())
    }

    /// Calls `f` with each key and value of a map. Duplicate keys are refused (RFC 8949 section 5.6).
    pub fn pairs(&self, mut f: impl FnMut(Item<'a>, Item<'a>) -> Result<(), CborError>) -> Result<(), CborError> {
        let Item::Map(r, n) = *self else { return Err(CborError::Type) };
        let mut keys = r;
        for k in 0..n {
            let key = keys.item_at(1)?;
            keys.skip(1)?;
            let mut later = keys;
            for _ in k + 1..n {
                if later.item_at(1)? == key {
                    return Err(CborError::Malformed);
                }
                later.skip(1)?;
            }
        }
        let mut r = r;
        for _ in 0..n {
            let key = r.item_at(1)?;
            let value = r.item_at(1)?;
            f(key, value)?;
        }
        Ok(())
    }

    /// The value of the integer key `k` of a map.
    pub fn get_int(&self, k: i128) -> Result<Option<Item<'a>>, CborError> {
        let mut found = None;
        self.pairs(|key, value| {
            if key == Item::Int(k) {
                found = Some(value);
            }
            Ok(())
        })?;
        Ok(found)
    }

    /// The value of the text key `k` of a map.
    pub fn get_text(&self, k: &str) -> Result<Option<Item<'a>>, CborError> {
        let mut found = None;
        self.pairs(|key, value| {
            if key == Item::Text(k) {
                found = Some(value);
            }
            Ok(())
        })?;
        Ok(found)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_shortest_forms_and_reads_them_back() {
        let mut buf = [0u8; 64];
        let mut w = Writer::new(&mut buf);
        w.map(3).int(1).int(-7).int(-1).bytes(&[1, 2, 3]).text("up").bool(true);
        let n = w.finish().unwrap();
        assert_eq!(&buf[..n], &[0xa3, 0x01, 0x26, 0x20, 0x43, 1, 2, 3, 0x62, b'u', b'p', 0xf5]);
        let m = Reader::new(&buf[..n]).only().unwrap();
        assert_eq!(m.get_int(1).unwrap(), Some(Item::Int(-7)));
        assert_eq!(m.get_int(-1).unwrap().unwrap().as_bytes().unwrap(), &[1, 2, 3]);
        assert_eq!(m.get_text("up").unwrap(), Some(Item::Bool(true)));
        let mut big = [0u8; 16];
        let mut w = Writer::new(&mut big);
        w.uint(24).uint(256).int(-25);
        let n = w.finish().unwrap();
        assert_eq!(&big[..n], &[0x18, 24, 0x19, 1, 0, 0x38, 24]);
    }

    #[test]
    fn refuses_what_ctap2_does_not_allow() {
        assert_eq!(Reader::new(&[0x18, 5]).item(), Err(CborError::Malformed), "non-shortest length");
        assert_eq!(Reader::new(&[0x5f]).item(), Err(CborError::Unsupported), "indefinite length");
        assert_eq!(Reader::new(&[0xf9, 0, 0]).item(), Err(CborError::Unsupported), "a float");
        assert_eq!(Reader::new(&[0xc0, 0]).item(), Err(CborError::Unsupported), "a tag");
        assert_eq!(Reader::new(&[0x43, 1]).item(), Err(CborError::Truncated));
        assert_eq!(Reader::new(&[0x62, 0xff, 0xfe]).item(), Err(CborError::Malformed), "text not UTF-8");
        assert_eq!(Reader::new(&[0x01, 0x02]).only(), Err(CborError::Malformed), "trailing bytes");
        let dup = Reader::new(&[0xa2, 0x01, 0x01, 0x01, 0x02]).only().unwrap();
        assert_eq!(dup.get_int(1), Err(CborError::Malformed), "a duplicate key");
        let deep = [0x81u8; 16];
        assert_eq!(Reader::new(&deep).item(), Err(CborError::TooDeep));
        let mut small = [0u8; 2];
        let mut w = Writer::new(&mut small);
        w.bytes(&[1, 2, 3]);
        assert_eq!(w.finish(), Err(CborError::Full));
    }

    /// Every input of up to 3 bytes (16.8 million): an answer or an error, never a stop, and never past the end.
    #[test]
    fn every_short_input() {
        for n in 0..=3usize {
            for v in 0..1u32 << (8 * n) {
                let b = v.to_be_bytes();
                let mut r = Reader::new(&b[4 - n..]);
                if r.item().is_ok() {
                    assert!(r.remaining() < n, "an item is at least one byte");
                }
            }
        }
    }
}

#[cfg(kani)]
#[path = "proofs/readers.rs"]
mod proofs;
