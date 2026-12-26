//! Kani, over the PIN's limit as it is compiled into the firmware (../../../kani.sh).
use super::*;

/// A store that may fail at any write, and whose failed write may or may not have reached it (a power cut).
struct Any {
    left: u8,
    /// The first value written durably in this call.
    first: Option<u8>,
}
impl CounterStore for Any {
    fn load(&self) -> u8 {
        self.left
    }
    fn store(&mut self, left: u8) -> Result<(), StoreError> {
        let ok: bool = kani::any();
        if ok || kani::any() {
            self.left = left;
            if self.first.is_none() {
                self.first = Some(left);
            }
        }
        if ok {
            Ok(())
        } else {
            Err(StoreError)
        }
    }
}

/// The PIN's limit holds: from every state of the counter, for every PIN and every power cut, an answer about a PIN
/// (right or wrong) is given only after one try was written off, never when none is left or the counter is damaged, and
/// only the right PIN gives tries back. So at most [`MAX_RETRIES`] wrong ones are ever compared in a row.
#[kani::proof]
#[kani::unwind(34)]
fn the_pin_limit_holds() {
    let before: u8 = kani::any();
    let (stored, entered): ([u8; 32], [u8; 32]) = (kani::any(), kani::any());
    let mut s = Any { left: before, first: None };
    let out = verify(&mut s, &stored, &entered);
    let right = stored == entered;
    if before == 0 || before > MAX_RETRIES {
        assert!(out == Err(PinError::Blocked) && s.left == before, "blocked stays blocked, for the right PIN too");
        return;
    }
    match out {
        Ok(()) => assert!(right && s.first == Some(before - 1) && s.left == MAX_RETRIES),
        Err(PinError::Wrong { left }) => {
            assert!(!right && left == before - 1 && s.left == left, "a wrong PIN costs a try")
        }
        Err(PinError::Blocked) => assert!(!right && before == 1 && s.left == 0),
        Err(PinError::Store) => assert!(right || s.left <= before, "a cut never gives a wrong PIN a try back"),
    }
}
