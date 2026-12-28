//! The part of `p256-cortex-m4`'s interface that Trussed's P-256 mechanism calls, on RustCrypto's `p256` 0.14.
//!
//! Upstream (0.1.0-alpha.6, December 2021, MIT, by Nicolas Stalder) has assembly for a Cortex-M4 and a software path
//! for everything else on `p256` 0.9. That path pulls in `crypto-bigint` 0.2.5, which RUSTSEC-2026-0387 names, and no
//! newer release exists. The emulator only ever runs the software path, so this crate is that path alone, written
//! against a `p256` that uses a fixed `crypto-bigint`. The Solo 2 build has its own workspace and keeps the assembly
//! (`targets/solo2`).

#![no_std]
#![forbid(unsafe_op_in_unsafe_fn)]
#![warn(missing_docs)]

use p256::ecdsa::signature::{hazmat::PrehashSigner, Signer, Verifier};
use p256::elliptic_curve::sec1::ToSec1Point;
use rand_core::{CryptoRng, RngCore};
use zeroize::Zeroizing;

/// The bytes are not a key, a point or a signature.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct Error;

/// Result type.
pub type Result<T> = core::result::Result<T, Error>;

/// A secret key.
#[derive(Clone)]
pub struct SecretKey(p256::SecretKey);

/// A public key.
#[derive(Clone, Debug)]
pub struct PublicKey(p256::PublicKey);

/// A key pair.
#[derive(Clone)]
pub struct Keypair {
    /// Its public key.
    pub public: PublicKey,
    /// Its secret key.
    pub secret: SecretKey,
}

/// A signature.
#[derive(Clone, Debug)]
pub struct Signature(p256::ecdsa::Signature);

/// The x-coordinate two keys agree on.
pub struct SharedSecret(Zeroizing<[u8; 32]>);

impl Keypair {
    /// A new key pair.
    pub fn random(rng: impl CryptoRng + RngCore) -> Self {
        let secret = SecretKey::random(rng);
        Keypair { public: secret.public_key(), secret }
    }
}

impl SecretKey {
    /// A new secret key: 32 random bytes, drawn again until they are a number in 1..=n-1.
    pub fn random(mut rng: impl CryptoRng + RngCore) -> Self {
        let mut bytes = Zeroizing::new([0u8; 32]);
        loop {
            rng.fill_bytes(bytes.as_mut());
            if let Ok(key) = Self::from_bytes(bytes.as_ref()) {
                return key;
            }
        }
    }

    /// From 32 big-endian bytes; anything but a number in 1..=n-1 is refused.
    pub fn from_bytes(bytes: impl AsRef<[u8]>) -> Result<Self> {
        let bytes = bytes.as_ref();
        if bytes.len() != 32 {
            return Err(Error);
        }
        p256::SecretKey::from_slice(bytes).map(SecretKey).map_err(|_| Error)
    }

    /// The secret number, big-endian.
    ///
    /// # Safety
    /// Memory-safe. `unsafe`, as upstream has it, because the caller must keep the bytes secret.
    pub unsafe fn to_bytes(&self) -> [u8; 32] {
        self.0.to_bytes().into()
    }

    /// Its public key.
    pub fn public_key(&self) -> PublicKey {
        PublicKey(self.0.public_key())
    }

    /// Signs SHA-256 of the message, with RFC 6979's nonce: the generator is not used, as in upstream's software path.
    pub fn sign(&self, message: &[u8], _rng: impl CryptoRng + RngCore) -> Signature {
        Signature(p256::ecdsa::SigningKey::from(&self.0).sign(message))
    }

    /// Signs a 32-byte hash as it is. Any other length panics, as upstream's software path does.
    pub fn sign_prehashed(&self, hash: &[u8], _rng: impl CryptoRng + RngCore) -> Signature {
        assert_eq!(hash.len(), 32, "a hash of 32 bytes");
        Signature(p256::ecdsa::SigningKey::from(&self.0).sign_prehash(hash).expect("a 32-byte hash can be signed"))
    }

    /// ECDH key agreement.
    pub fn agree(&self, other: &PublicKey) -> SharedSecret {
        let shared = self.0.diffie_hellman(&other.0);
        SharedSecret(Zeroizing::new((*shared.raw_secret_bytes()).into()))
    }
}

impl PublicKey {
    /// From x then y, 32 big-endian bytes each.
    pub fn from_untagged_bytes(bytes: &[u8]) -> Result<Self> {
        if bytes.len() != 64 {
            return Err(Error);
        }
        let mut sec1 = [4u8; 65];
        sec1[1..].copy_from_slice(bytes);
        Self::from_sec1_bytes(&sec1)
    }

    /// From a SEC 1 point, compressed or not; a point off the curve and the point at infinity are refused.
    pub fn from_sec1_bytes(bytes: &[u8]) -> Result<Self> {
        p256::PublicKey::from_sec1_bytes(bytes).map(PublicKey).map_err(|_| Error)
    }

    /// x then y.
    pub fn to_untagged_bytes(&self) -> [u8; 64] {
        let mut out = [0u8; 64];
        out.copy_from_slice(&self.to_uncompressed_sec1_bytes()[1..]);
        out
    }

    /// `02` or `03`, then x.
    pub fn to_compressed_sec1_bytes(&self) -> [u8; 33] {
        let mut out = [0u8; 33];
        out.copy_from_slice(self.0.to_sec1_point(true).as_bytes());
        out
    }

    /// `04`, then x, then y.
    pub fn to_uncompressed_sec1_bytes(&self) -> [u8; 65] {
        let mut out = [0u8; 65];
        out.copy_from_slice(self.0.to_sec1_point(false).as_bytes());
        out
    }

    /// x, big-endian.
    pub fn x(&self) -> [u8; 32] {
        let mut out = [0u8; 32];
        out.copy_from_slice(&self.to_uncompressed_sec1_bytes()[1..33]);
        out
    }

    /// y, big-endian.
    pub fn y(&self) -> [u8; 32] {
        let mut out = [0u8; 32];
        out.copy_from_slice(&self.to_uncompressed_sec1_bytes()[33..]);
        out
    }

    /// Whether the signature is this key's over SHA-256 of the message.
    #[must_use = "the answer says whether the message is authentic"]
    pub fn verify(&self, message: &[u8], signature: &Signature) -> bool {
        p256::ecdsa::VerifyingKey::from(&self.0).verify(message, &signature.0).is_ok()
    }
}

impl Signature {
    /// From r then s, 32 big-endian bytes each; both must be in 1..=n-1.
    pub fn from_untagged_bytes(bytes: &[u8]) -> Result<Self> {
        p256::ecdsa::Signature::from_slice(bytes).map(Signature).map_err(|_| Error)
    }

    /// r then s.
    pub fn to_untagged_bytes(&self) -> [u8; 64] {
        self.0.to_bytes().into()
    }

    /// Writes the ASN.1 DER form and says how long it is.
    pub fn to_sec1_bytes(&self, buffer: &mut [u8; 72]) -> usize {
        let der = self.0.to_der();
        let bytes = der.as_bytes();
        buffer[..bytes.len()].copy_from_slice(bytes);
        bytes.len()
    }
}

impl SharedSecret {
    /// The x-coordinate, big-endian.
    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
}
