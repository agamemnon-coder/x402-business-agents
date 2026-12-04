//! Strict JSON for what the key host is asked to sign over: Purser's approval terms (src/lib/terms.ts) and the
//! WebAuthn clientDataJSON. A value here has no numbers (Purser's terms carry money as decimal strings and refuse JSON
//! numbers, src/lib/terms.ts assertNoNumbers), no duplicate member names (JSON.parse would keep the last one silently;
//! here the whole message is refused) and at most MAX_DEPTH levels. canonical() is RFC 8785 (JCS) for such values:
//! members sorted by their UTF-16 code units, strings escaped as ECMAScript's JSON.stringify does, no whitespace. For
//! values without numbers that is byte for byte what the server's jcs() writes, so the SHA-256 recomputed here is the
//! terms_sha256 the CFO approves (tested against a committed record, docs/film/under-the-hood/try-proof.json).

use serde::de::{self, Deserializer, MapAccess, SeqAccess, Visitor};
use serde::Deserialize;
use std::fmt;

pub const MAX_DEPTH: usize = 16;
pub const MAX_MEMBERS: usize = 512;

#[derive(Debug, Clone, PartialEq)]
pub enum J {
    Null,
    Bool(bool),
    Str(String),
    Arr(Vec<J>),
    Obj(Vec<(String, J)>),
}

impl J {
    pub fn get(&self, key: &str) -> Option<&J> {
        match self {
            J::Obj(m) => m.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }
    pub fn str(&self, key: &str) -> Option<&str> {
        match self.get(key) {
            Some(J::Str(s)) => Some(s.as_str()),
            _ => None,
        }
    }
    pub fn depth(&self) -> usize {
        match self {
            J::Arr(a) => 1 + a.iter().map(J::depth).max().unwrap_or(0),
            J::Obj(m) => 1 + m.iter().map(|(_, v)| v.depth()).max().unwrap_or(0),
            _ => 0,
        }
    }
    fn count(&self) -> usize {
        match self {
            J::Arr(a) => 1 + a.iter().map(J::count).sum::<usize>(),
            J::Obj(m) => 1 + m.iter().map(|(_, v)| v.count()).sum::<usize>(),
            _ => 1,
        }
    }
    /// Refuses what this module does not accept beyond the parser's own checks.
    pub fn check(&self) -> Result<(), String> {
        if self.depth() > MAX_DEPTH {
            return Err(format!("nested deeper than {MAX_DEPTH} levels"));
        }
        if self.count() > MAX_MEMBERS {
            return Err(format!("more than {MAX_MEMBERS} values"));
        }
        Ok(())
    }
}

struct JVisitor;

impl<'de> Visitor<'de> for JVisitor {
    type Value = J;
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("JSON without numbers")
    }
    fn visit_unit<E: de::Error>(self) -> Result<J, E> {
        Ok(J::Null)
    }
    fn visit_none<E: de::Error>(self) -> Result<J, E> {
        Ok(J::Null)
    }
    fn visit_bool<E: de::Error>(self, v: bool) -> Result<J, E> {
        Ok(J::Bool(v))
    }
    fn visit_str<E: de::Error>(self, v: &str) -> Result<J, E> {
        Ok(J::Str(v.to_owned()))
    }
    fn visit_string<E: de::Error>(self, v: String) -> Result<J, E> {
        Ok(J::Str(v))
    }
    fn visit_i64<E: de::Error>(self, _: i64) -> Result<J, E> {
        Err(E::custom("numbers are refused (Purser writes amounts and counts as strings)"))
    }
    fn visit_u64<E: de::Error>(self, _: u64) -> Result<J, E> {
        Err(E::custom("numbers are refused (Purser writes amounts and counts as strings)"))
    }
    fn visit_f64<E: de::Error>(self, _: f64) -> Result<J, E> {
        Err(E::custom("numbers are refused (Purser writes amounts and counts as strings)"))
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<J, A::Error> {
        let mut out = Vec::new();
        while let Some(v) = seq.next_element::<J>()? {
            if out.len() >= MAX_MEMBERS {
                return Err(de::Error::custom("too many array items"));
            }
            out.push(v);
        }
        Ok(J::Arr(out))
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<J, A::Error> {
        let mut out: Vec<(String, J)> = Vec::new();
        while let Some(k) = map.next_key::<String>()? {
            if out.iter().any(|(e, _)| *e == k) {
                return Err(de::Error::custom(format!("duplicate member name {k:?}")));
            }
            if out.len() >= MAX_MEMBERS {
                return Err(de::Error::custom("too many object members"));
            }
            let v = map.next_value::<J>()?;
            out.push((k, v));
        }
        Ok(J::Obj(out))
    }
}

impl<'de> Deserialize<'de> for J {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<J, D::Error> {
        d.deserialize_any(JVisitor)
    }
}

/// Parses strict JSON text (no numbers, no duplicate names, bounded depth and size).
pub fn parse(text: &str) -> Result<J, String> {
    let v: J = serde_json::from_str(text).map_err(|e| e.to_string())?;
    v.check()?;
    Ok(v)
}

fn escape_into(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

fn canonical_into(v: &J, out: &mut String) {
    match v {
        J::Null => out.push_str("null"),
        J::Bool(true) => out.push_str("true"),
        J::Bool(false) => out.push_str("false"),
        J::Str(s) => escape_into(s, out),
        J::Arr(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                canonical_into(x, out);
            }
            out.push(']');
        }
        J::Obj(m) => {
            let mut keys: Vec<&(String, J)> = m.iter().collect();
            keys.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
            out.push('{');
            for (i, (k, x)) in keys.into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                escape_into(k, out);
                out.push(':');
                canonical_into(x, out);
            }
            out.push('}');
        }
    }
}

/// RFC 8785 canonical form of a value without numbers.
pub fn canonical(v: &J) -> String {
    let mut out = String::new();
    canonical_into(v, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_numbers_duplicates_and_depth() {
        assert!(parse(r#"{"amount":1850}"#).is_err());
        assert!(parse(r#"{"a":"1","a":"2"}"#).is_err());
        let deep = format!("{}{}", "[".repeat(40), "]".repeat(40));
        assert!(parse(&deep).is_err());
        assert!(parse(r#"{"a":"x"}"#).is_ok());
    }

    #[test]
    fn sorts_by_utf16_and_escapes_like_json_stringify() {
        let v = parse("{\"b\":\"\\u0001\\n\",\"a\":[true,null],\"\u{e9}\":\"\u{1F600}\",\"\u{FB01}\":\"x\"}").unwrap();
        assert_eq!(canonical(&v), "{\"a\":[true,null],\"b\":\"\\u0001\\n\",\"\u{e9}\":\"\u{1F600}\",\"\u{FB01}\":\"x\"}");
    }
}
