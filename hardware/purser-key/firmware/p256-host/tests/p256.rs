//! The software P-256 behind the emulator: known answers for a signature (RFC 6979, A.2.5) and an ECDH secret (NIST
//! CAVS, KAS ECC CDH primitive, P-256, count 0), and what it must refuse. Breaks if a key, a point or a signature out of
//! range is taken, or if a changed message verifies.

use p256_cortex_m4::{Error, Keypair, PublicKey, SecretKey, Signature};
use rand_core::{CryptoRng, RngCore};

fn hex<const N: usize>(s: &str) -> [u8; N] {
    let mut out = [0u8; N];
    assert_eq!(s.len(), 2 * N);
    for (i, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap();
    }
    out
}

/// Gives the blocks it was handed, then stops the test.
struct Fixed(Vec<[u8; 32]>);
impl RngCore for Fixed {
    fn next_u32(&mut self) -> u32 {
        unreachable!()
    }
    fn next_u64(&mut self) -> u64 {
        unreachable!()
    }
    fn fill_bytes(&mut self, dest: &mut [u8]) {
        dest.copy_from_slice(&self.0.remove(0));
    }
    fn try_fill_bytes(&mut self, dest: &mut [u8]) -> Result<(), rand_core::Error> {
        self.fill_bytes(dest);
        Ok(())
    }
}
impl CryptoRng for Fixed {}

const X: &str = "c9afa9d845ba75166b5c215767b1d6934e50c3db36e89b127b8a622b120f6721";
const N: &str = "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551";

#[test]
fn signs_rfc_6979s_sample() {
    let key = SecretKey::from_bytes(hex::<32>(X)).unwrap();
    let public = key.public_key();
    assert_eq!(public.x(), hex("60fed4ba255a9d31c961eb74c6356d68c049b8923b61fa6ce669622e60f29fb6"));
    assert_eq!(public.y(), hex("7903fe1008b8bc99a41ae9e95628bc64f2f1b20c2d7e9f5177a3c294d4462299"));
    let signature = key.sign(b"sample", Fixed(vec![]));
    let raw = hex::<64>(concat!(
        "efd48b2aacb6a8fd1140dd9cd45e81d69d2c877b56aaf991c34d0ea84eaf3716",
        "f7cb1c942d657c41d436c7a1b6e29f65f3e900dbb9aff4064dc4ab2f843acda8"
    ));
    assert_eq!(signature.to_untagged_bytes(), raw);
    let sha256 = hex::<32>("af2bdbe1aa9b6ec1e2ade1d694f41fc71a831d0268e9891562113d8a62add1bf");
    assert_eq!(key.sign_prehashed(&sha256, Fixed(vec![])).to_untagged_bytes(), raw);
    let mut der = [0u8; 72];
    let len = signature.to_sec1_bytes(&mut der);
    assert_eq!(der[..5], [0x30, 0x46, 0x02, 0x21, 0x00]);
    assert_eq!(len, 72);
    assert!(public.verify(b"sample", &signature));
    assert!(!public.verify(b"samplf", &signature));
}

#[test]
fn agrees_as_nist_says() {
    let key =
        SecretKey::from_bytes(hex::<32>("7d7dc5f71eb29ddaf80d6214632eeae03d9058af1fb6d22ed80badb62bc1a534")).unwrap();
    let theirs = PublicKey::from_untagged_bytes(&hex::<64>(concat!(
        "700c48f77f56584c5cc632ca65640db91b6bacce3a4df6b42ce7cc838833d287",
        "db71e509e3fd9b060ddb20ba5c51dcc5948d46fbf640dfe0441782cab85fa4ac"
    )))
    .unwrap();
    assert_eq!(*key.agree(&theirs).as_bytes(), hex("46fc62106420ff012e54a434fbdd2d25ccc5852060561e68040dd7778997bd7b"));
}

#[test]
fn a_point_comes_back_from_each_encoding() {
    let public = SecretKey::from_bytes(hex::<32>(X)).unwrap().public_key();
    for back in [
        PublicKey::from_sec1_bytes(&public.to_compressed_sec1_bytes()),
        PublicKey::from_sec1_bytes(&public.to_uncompressed_sec1_bytes()),
        PublicKey::from_untagged_bytes(&public.to_untagged_bytes()),
    ] {
        assert_eq!(back.unwrap().to_untagged_bytes(), public.to_untagged_bytes());
    }
}

#[test]
fn a_new_key_is_drawn_again_until_it_is_in_range() {
    let pair = Keypair::random(Fixed(vec![[0; 32], [0xff; 32], hex(N), hex(X)]));
    assert_eq!(unsafe { pair.secret.to_bytes() }, hex::<32>(X));
    assert_eq!(pair.public.to_untagged_bytes(), pair.secret.public_key().to_untagged_bytes());
}

#[test]
fn refuses_what_is_not_a_key_a_point_or_a_signature() {
    for bad in [&[0u8; 32][..], &hex::<32>(N), &[1u8; 31], &[1u8; 33], &[]] {
        assert_eq!(SecretKey::from_bytes(bad).err(), Some(Error));
    }
    let public = SecretKey::from_bytes(hex::<32>(X)).unwrap().public_key();
    let mut off = public.to_untagged_bytes();
    off[63] ^= 1;
    assert!(PublicKey::from_untagged_bytes(&off).is_err());
    assert!(PublicKey::from_untagged_bytes(&off[..63]).is_err());
    assert!(PublicKey::from_sec1_bytes(&[0]).is_err());
    assert!(PublicKey::from_sec1_bytes(&[]).is_err());
    let one = hex::<32>("0000000000000000000000000000000000000000000000000000000000000001");
    for (r, s) in [([0; 32], one), (one, [0; 32]), (hex(N), one), (one, hex(N))] {
        assert!(Signature::from_untagged_bytes(&[r, s].concat()).is_err());
    }
    assert!(Signature::from_untagged_bytes(&[1; 63]).is_err());
}
