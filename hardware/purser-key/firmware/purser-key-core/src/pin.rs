//! The PIN retry counter. CTAP 2.2 (section 6.5.2.3): "Authenticators MUST allow no more than 8 retries", and each
//! correct entry resets the counter. The rule here is the one that makes a counter hold against someone who cuts the
//! power when a wrong PIN is detected: the try is spent (written) **before** the PIN is compared, and given back only
//! after a match. In the product the counter and the comparison live in the secure element (docs/02-architecture.md);
//! this is the same state machine, testable on a laptop.

use subtle::ConstantTimeEq;

/// The most tries; CTAP 2.2 allows no more than 8.
pub const MAX_RETRIES: u8 = 8;

/// Where the counter lives (secure element, or monotonic storage the attacker cannot roll back).
pub trait CounterStore {
    /// Tries left.
    fn load(&self) -> u8;
    /// Writes tries left; returns only once the value is durable.
    fn store(&mut self, left: u8) -> Result<(), StoreError>;
}

/// The counter could not be written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StoreError;

/// Why a PIN was not accepted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PinError {
    /// No tries left: the PIN is blocked (CTAP2_ERR_PIN_BLOCKED); only a reset, which erases every credential, helps.
    Blocked,
    /// Wrong PIN; this many tries are left.
    Wrong {
        /// Tries left.
        left: u8,
    },
    /// The counter could not be written, so nothing was compared.
    Store,
}

/// Checks `entered` against `stored` (both the 32-byte hash the PIN protocol carries), spending a try first.
pub fn verify<S: CounterStore>(store: &mut S, stored: &[u8; 32], entered: &[u8; 32]) -> Result<(), PinError> {
    let left = store.load();
    if left == 0 || left > MAX_RETRIES {
        return Err(PinError::Blocked);
    }
    #[cfg(not(all(kani, feature = "mut_try_unspent")))]
    store.store(left - 1).map_err(|_| PinError::Store)?;
    if bool::from(stored.ct_eq(entered)) {
        store.store(MAX_RETRIES).map_err(|_| PinError::Store)?;
        Ok(())
    } else if left - 1 == 0 {
        Err(PinError::Blocked)
    } else {
        Err(PinError::Wrong { left: left - 1 })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Ram(u8, bool);
    impl CounterStore for Ram {
        fn load(&self) -> u8 {
            self.0
        }
        fn store(&mut self, left: u8) -> Result<(), StoreError> {
            if self.1 {
                return Err(StoreError);
            }
            self.0 = left;
            Ok(())
        }
    }

    const PIN: [u8; 32] = [7; 32];
    const WRONG: [u8; 32] = [8; 32];

    #[test]
    fn blocks_after_eight_wrong_tries_and_a_right_one_resets() {
        let mut s = Ram(MAX_RETRIES, false);
        assert_eq!(verify(&mut s, &PIN, &WRONG), Err(PinError::Wrong { left: 7 }));
        assert_eq!(verify(&mut s, &PIN, &PIN), Ok(()));
        assert_eq!(s.0, MAX_RETRIES);
        for left in (1..MAX_RETRIES).rev() {
            assert_eq!(verify(&mut s, &PIN, &WRONG), Err(PinError::Wrong { left }));
        }
        assert_eq!(verify(&mut s, &PIN, &WRONG), Err(PinError::Blocked));
        assert_eq!(verify(&mut s, &PIN, &PIN), Err(PinError::Blocked), "blocked stays blocked, even for the right PIN");
    }

    #[test]
    fn a_try_is_spent_before_the_compare() {
        // Power cut after the compare: the try was already written.
        struct CutAfterFirstWrite(u8, u32);
        impl CounterStore for CutAfterFirstWrite {
            fn load(&self) -> u8 {
                self.0
            }
            fn store(&mut self, left: u8) -> Result<(), StoreError> {
                self.1 += 1;
                if self.1 == 1 {
                    self.0 = left;
                }
                Ok(())
            }
        }
        let mut s = CutAfterFirstWrite(3, 0);
        let _ = verify(&mut s, &PIN, &WRONG);
        assert_eq!(s.0, 2);
        // A counter that cannot be written compares nothing.
        assert_eq!(verify(&mut Ram(3, true), &PIN, &PIN), Err(PinError::Store));
    }
}

#[cfg(kani)]
#[path = "proofs/pin.rs"]
mod proofs;
