//! HMAC-SHA-256 (RFC 2104), for pinUvAuthParam (CTAP 2.1 PIN/UV auth protocol 2 uses the full 32 bytes).

use sha2::{Digest, Sha256};
use zeroize::Zeroize;

pub(crate) fn hmac_sha256(key: &[u8; 32], message: &[u8]) -> [u8; 32] {
    let mut pad = [0u8; 64];
    pad[..32].copy_from_slice(key);
    for b in pad.iter_mut() {
        *b ^= 0x36;
    }
    let inner = Sha256::new().chain_update(pad).chain_update(message).finalize();
    for b in pad.iter_mut() {
        *b ^= 0x36 ^ 0x5c;
    }
    let out = Sha256::new().chain_update(pad).chain_update(inner).finalize().into();
    pad.zeroize();
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn matches_rfc_4231_case_2_shape() {
        // RFC 4231 test case 1 uses a 20-byte key; padded with zeros to 32 bytes it is the same HMAC key.
        let mut key = [0u8; 32];
        key[..20].copy_from_slice(&[0x0b; 20]);
        let mac = super::hmac_sha256(&key, b"Hi There");
        let hex: std::string::String = mac.iter().map(|b| std::format!("{b:02x}")).collect();
        assert_eq!(hex, "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
    }
}
