//! Kani, over the reader of what the host sends (../../../kani.sh): no length makes it read past the end. The two readers
//! as a whole call themselves for what is in a list, which is too large for this proof; every short input is tried on them
//! instead (../cbor.rs and ../jcs.rs, `every_short_input`).
use super::*;

/// Where every byte is read: from any place in any input of up to 12 bytes, the head of an item and then as many bytes as
/// that head says (any length up to 2^64) are read without a crash, within the input, or refused.
#[kani::proof]
#[kani::unwind(10)]
fn a_length_never_reads_past_the_end() {
    let b: [u8; 12] = kani::any();
    let (n, i): (usize, usize) = (kani::any(), kani::any());
    kani::assume(n <= 12 && i <= n);
    let mut r = Reader { b: &b[..n], i };
    if let Ok((_, v)) = r.head() {
        assert!(r.i > i && r.i <= n);
        if let Ok(len) = usize::try_from(v) {
            let at = r.i;
            match r.take(len) {
                Ok(x) => assert!(x.len() == len && r.i == at + len && r.i <= n),
                Err(e) => assert!(e == CborError::Truncated && len > n - at && r.i == at, "refused, and nothing read"),
            }
        }
    }
}
