//! The device's ML-DSA (src/mldsa.rs, libcrux) against the official vectors the repository commits
//! (test/fixtures/pq-vectors/: NIST ACVP and C2SP Wycheproof, provenance.json): the public key of every ACVP seed; the
//! exact signature of every Wycheproof seed with the empty context, by both signing paths; the verdict of every
//! Wycheproof verification case with the empty context, invalid hints, norms and lengths included. The device signs
//! and checks with the empty context only (RFC 9964 section 5), so a case under another context cannot be asked here.
//!
//!   cargo test -p purser-key-core --features ml-dsa-87 --test mldsa_vectors
//!
//! `answers_a_job_file` lets test/crypto-check/mldsa-implementations.test.ts put its own keys, signatures and altered
//! signatures to this code: PURSER_KEY_MLDSA_JOBS names a file of lines, and the answers go to that name plus ".out".
//! Test keys only.
#![cfg(feature = "ml-dsa-87")]

use purser_key_core::mldsa::{public_key, sign, sign_with, verify, Scratch, MAX_PUBLIC_KEY, MAX_SIGNATURE};

const LEVELS: [(i32, &str, usize); 2] = [(-49, "65", 3309), (-50, "87", 4627)];

// --- Just enough JSON for the fixtures (no new dependency) ----------------------------------------------------------
#[derive(Debug, Clone)]
enum Json {
    Text(String),
    List(Vec<Json>),
    Object(Vec<(String, Json)>),
    Other(String),
}

struct Parser<'a> {
    s: &'a [u8],
    i: usize,
}

impl Parser<'_> {
    fn space(&mut self) {
        while self.s[self.i].is_ascii_whitespace() {
            self.i += 1;
        }
    }
    fn text(&mut self) -> String {
        assert_eq!(self.s[self.i], b'"');
        self.i += 1;
        let mut out = Vec::new();
        while self.s[self.i] != b'"' {
            if self.s[self.i] == b'\\' {
                self.i += 1; // the escaped character as it is: no field read here has an escape
            }
            out.push(self.s[self.i]);
            self.i += 1;
        }
        self.i += 1;
        String::from_utf8(out).unwrap()
    }
    /// After an element: true at a comma, false at `end`.
    fn more(&mut self, end: u8) -> bool {
        self.space();
        let c = self.s[self.i];
        self.i += 1;
        assert!(c == b',' || c == end, "not JSON at byte {}", self.i);
        c == b','
    }
    fn empty(&mut self, end: u8) -> bool {
        self.i += 1;
        self.space();
        let e = self.s[self.i] == end;
        self.i += usize::from(e);
        e
    }
    fn value(&mut self) -> Json {
        self.space();
        match self.s[self.i] {
            b'"' => Json::Text(self.text()),
            b'[' => {
                let mut out = Vec::new();
                if !self.empty(b']') {
                    loop {
                        out.push(self.value());
                        if !self.more(b']') {
                            break;
                        }
                    }
                }
                Json::List(out)
            }
            b'{' => {
                let mut out = Vec::new();
                if !self.empty(b'}') {
                    loop {
                        self.space();
                        let k = self.text();
                        self.space();
                        assert_eq!(self.s[self.i], b':');
                        self.i += 1;
                        out.push((k, self.value()));
                        if !self.more(b'}') {
                            break;
                        }
                    }
                }
                Json::Object(out)
            }
            _ => {
                let from = self.i;
                while self.i < self.s.len() && !b",]} \r\n\t".contains(&self.s[self.i]) {
                    self.i += 1;
                }
                Json::Other(String::from_utf8(self.s[from..self.i].to_vec()).unwrap())
            }
        }
    }
}

impl Json {
    fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Object(o) => o.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }
    fn list(&self, key: &str) -> &[Json] {
        match self.get(key) {
            Some(Json::List(l)) => l,
            other => panic!("{key} is not a list: {other:?}"),
        }
    }
    fn str(&self, key: &str) -> Option<&str> {
        match self.get(key)? {
            Json::Text(s) | Json::Other(s) => Some(s),
            _ => None,
        }
    }
    fn bytes(&self, key: &str) -> Vec<u8> {
        hex(self.str(key).unwrap_or_else(|| panic!("no {key}")))
    }
}

fn hex(s: &str) -> Vec<u8> {
    assert!(s.len().is_multiple_of(2) && s.is_ascii(), "not hex");
    (0..s.len() / 2).map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap()).collect()
}

fn to_hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn fixture(name: &str) -> Json {
    let p = format!("{}/../../../../test/fixtures/pq-vectors/{name}.json", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read(&p).unwrap_or_else(|e| panic!("{p}: {e}"));
    Parser { s: &text, i: 0 }.value()
}

// --- The device's functions, as bytes in and bytes out --------------------------------------------------------------
fn key_of(alg: i32, seed: &[u8]) -> Vec<u8> {
    let mut pk = [0u8; MAX_PUBLIC_KEY];
    let n = public_key(alg, seed.try_into().unwrap(), &mut pk).unwrap();
    pk[..n].to_vec()
}

/// The signature, made by both paths ([`sign`] and the low-stack [`sign_with`], its buffer dirty), which must agree.
fn signature_of(alg: i32, seed: &[u8], message: &[u8], rnd: &[u8]) -> Vec<u8> {
    let (seed, rnd) = (seed.try_into().unwrap(), rnd.try_into().unwrap());
    let (mut a, mut b) = ([0u8; MAX_SIGNATURE], [0xA5u8; MAX_SIGNATURE]);
    let n = sign(alg, seed, message, rnd, &mut a).unwrap();
    let mut scratch = Box::new(Scratch::new());
    assert_eq!(sign_with(alg, seed, message, rnd, &mut scratch, &mut b).unwrap(), n);
    assert_eq!(a[..n], b[..n], "the two signing paths differ");
    a[..n].to_vec()
}

#[test]
fn acvp_key_generation() {
    let f = fixture("acvp-ml-dsa-keygen");
    let mut n = 0;
    for g in f.list("testGroups") {
        let Some(&(alg, ..)) = LEVELS.iter().find(|l| g.str("parameterSet") == Some(&format!("ML-DSA-{}", l.1))) else {
            continue; // ML-DSA-44: not an algorithm of the device
        };
        for t in g.list("tests") {
            assert_eq!(key_of(alg, &t.bytes("seed")), t.bytes("pk"), "tcId {:?}", t.str("tcId"));
            n += 1;
        }
    }
    assert_eq!(n, 6);
}

#[test]
fn wycheproof_signing_from_a_seed() {
    for (alg, level, len) in LEVELS {
        let f = fixture(&format!("wycheproof-mldsa-{level}-sign-seed"));
        let mut n = 0;
        for g in f.list("testGroups") {
            for t in g.list("tests") {
                if t.str("result") != Some("valid")
                    || t.str("ctx").is_some_and(|c| !c.is_empty())
                    || t.str("msg").is_none()
                {
                    continue;
                }
                let seed = g.bytes("privateSeed");
                let rnd = t.str("rnd").map_or(vec![0; 32], hex);
                let s = signature_of(alg, &seed, &t.bytes("msg"), &rnd);
                assert_eq!(s.len(), len);
                assert!(s == t.bytes("sig"), "ML-DSA-{level} tcId {:?}: another signature", t.str("tcId"));
                assert!(verify(alg, &key_of(alg, &seed), &t.bytes("msg"), &s).is_ok());
                n += 1;
            }
        }
        assert!(n >= 4, "ML-DSA-{level}: {n} signing cases");
    }
}

#[test]
fn wycheproof_verification() {
    for (alg, level, _) in LEVELS {
        let f = fixture(&format!("wycheproof-mldsa-{level}-verify"));
        let (mut valid, mut refused) = (0, 0);
        for g in f.list("testGroups") {
            for t in g.list("tests") {
                if t.str("ctx").is_some_and(|c| !c.is_empty()) {
                    continue;
                }
                let ok = verify(alg, &g.bytes("publicKey"), &t.bytes("msg"), &t.bytes("sig")).is_ok();
                assert_eq!(
                    ok,
                    t.str("result") == Some("valid"),
                    "ML-DSA-{level} tcId {:?}: {:?}",
                    t.str("tcId"),
                    t.str("comment")
                );
                if ok {
                    valid += 1
                } else {
                    refused += 1
                }
            }
        }
        assert!(valid >= 5 && refused >= 100, "ML-DSA-{level}: {valid} valid, {refused} refused");
    }
}

/// One line, one answer: `pk <seed>`, `sign <seed> <message> <rnd>`, `verify <pk> <message> <signature>` (ML-DSA-87, hex,
/// `-` for no bytes). Does nothing unless PURSER_KEY_MLDSA_JOBS is set.
#[test]
fn answers_a_job_file() {
    let Ok(path) = std::env::var("PURSER_KEY_MLDSA_JOBS") else { return };
    let arg = |s: &str| if s == "-" { Vec::new() } else { hex(s) };
    let mut out = String::new();
    for line in std::fs::read_to_string(&path).unwrap().lines() {
        let f: Vec<&str> = line.split(' ').collect();
        out += &match f[..] {
            ["pk", seed] => to_hex(&key_of(-50, &arg(seed))),
            ["sign", seed, m, rnd] => to_hex(&signature_of(-50, &arg(seed), &arg(m), &arg(rnd))),
            ["verify", pk, m, s] => verify(-50, &arg(pk), &arg(m), &arg(s)).is_ok().to_string(),
            _ => panic!("not a job: {}", f[0]),
        };
        out.push('\n');
    }
    std::fs::write(path + ".out", out).unwrap();
}
