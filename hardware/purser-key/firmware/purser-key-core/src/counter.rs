//! The signature counter: one monotonic counter for every credential on the device (W3C WebAuthn section 6.1.1
//! allows a global counter). Purser's server refuses an assertion whose counter is not above the last it stored
//! (src/passkey/webauthn.ts), so a replayed assertion is refused there; the device's half is that no two signatures
//! ever carry the same value, even across a power cut: the next value is **written before** it is used, and a
//! counter that cannot be written signs nothing. At the top of the range the device stops signing rather than wrap.

/// Where the counter lives (the product: the secure element's monotonic counter; the emulator: a Trussed file).
pub trait CounterStore {
    /// The last value used (0 when none was).
    fn load(&mut self) -> Result<u32, CounterError>;
    /// Writes a value; returns only once it is durable.
    fn store(&mut self, value: u32) -> Result<(), CounterError>;
}

/// The counter cannot give a value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CounterError {
    /// It could not be read or written.
    Store,
    /// It reached its end: the device signs no more.
    Exhausted,
}

/// The next value, already stored.
pub fn next<S: CounterStore>(store: &mut S) -> Result<u32, CounterError> {
    let v = store.load()?.checked_add(1).ok_or(CounterError::Exhausted)?;
    if v == u32::MAX {
        return Err(CounterError::Exhausted);
    }
    store.store(v)?;
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Ram(u32, bool);
    impl CounterStore for Ram {
        fn load(&mut self) -> Result<u32, CounterError> {
            Ok(self.0)
        }
        fn store(&mut self, v: u32) -> Result<(), CounterError> {
            if self.1 {
                return Err(CounterError::Store);
            }
            self.0 = v;
            Ok(())
        }
    }

    #[test]
    fn every_value_is_stored_before_use_and_never_repeats() {
        let mut s = Ram(0, false);
        assert_eq!((next(&mut s), next(&mut s)), (Ok(1), Ok(2)));
        assert_eq!(s.0, 2);
        // A counter that cannot be written gives nothing to sign with.
        assert_eq!(next(&mut Ram(5, true)), Err(CounterError::Store));
        // At the end it stops; it never wraps to a value the server has seen.
        assert_eq!(next(&mut Ram(u32::MAX - 1, false)), Err(CounterError::Exhausted));
        assert_eq!(next(&mut Ram(u32::MAX, false)), Err(CounterError::Exhausted));
    }
}
