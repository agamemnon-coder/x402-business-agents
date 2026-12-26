//! Kani, over the signature counter as it is compiled into the firmware (../../../kani.sh).
use super::*;

/// A store that may fail at any call, and whose failed write may or may not have reached it (a power cut).
struct Any(u32);
impl CounterStore for Any {
    fn load(&mut self) -> Result<u32, CounterError> {
        if kani::any() {
            Ok(self.0)
        } else {
            Err(CounterError::Store)
        }
    }
    fn store(&mut self, value: u32) -> Result<(), CounterError> {
        let ok: bool = kani::any();
        if ok || kani::any() {
            self.0 = value;
        }
        if ok {
            Ok(())
        } else {
            Err(CounterError::Store)
        }
    }
}

/// The counter never goes back and no value is given twice: from every state of the store, over five uses in a row with
/// any of them cut off, each value given is above every one given before, and stands in the store before it is given.
#[kani::proof]
#[kani::unwind(6)]
fn the_counter_never_goes_back() {
    let start: u32 = kani::any();
    let mut s = Any(start);
    let mut last = start;
    for _ in 0..5 {
        let before = s.0;
        if let Ok(v) = next(&mut s) {
            assert!(v > last, "above every value given before");
            assert!(s.0 == v, "written before it is used");
            assert!(v != u32::MAX, "it ends before it could wrap");
            last = v;
        }
        assert!(s.0 >= before, "the store never holds less than it did");
    }
}
