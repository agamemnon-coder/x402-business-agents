//! What a Cardputer key means to the Purser Key: Enter confirms (held, see `button`), Esc or Backspace-on-empty
//! cancels, digits enter the PIN. The board glue maps its scanned keys to [`Key`]; nothing here knows the matrix.
//! The PIN is never drawn (the screen shows one dot per digit) and is wiped when dropped.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Key {
    Enter,
    Esc,
    Backspace,
    Digit(u8),
    Other,
}

pub const PIN_MIN: usize = 4;
pub const PIN_MAX: usize = 63;

#[derive(Debug, PartialEq, Eq)]
pub enum PinStep {
    Typing { dots: usize },
    Done,
    Cancelled,
    TooShort,
}

pub struct PinEntry {
    digits: [u8; PIN_MAX],
    len: usize,
}

impl Default for PinEntry {
    fn default() -> Self {
        Self::new()
    }
}

impl PinEntry {
    pub const fn new() -> Self {
        Self { digits: [0; PIN_MAX], len: 0 }
    }
    pub fn key(&mut self, k: Key) -> PinStep {
        match k {
            Key::Digit(d) if d <= 9 && self.len < PIN_MAX => {
                self.digits[self.len] = b'0' + d;
                self.len += 1;
            }
            Key::Backspace if self.len > 0 => {
                self.len -= 1;
                self.digits[self.len] = 0;
            }
            Key::Backspace | Key::Esc => {
                self.wipe();
                return PinStep::Cancelled;
            }
            Key::Enter if self.len < PIN_MIN => return PinStep::TooShort,
            Key::Enter => return PinStep::Done,
            _ => {}
        }
        PinStep::Typing { dots: self.len }
    }
    /// The PIN's bytes (ASCII digits), for the core's PIN check (CTAP's pinUvAuth or the vendor command's).
    pub fn pin(&self) -> &[u8] {
        &self.digits[..self.len]
    }
    pub fn wipe(&mut self) {
        self.digits.iter_mut().for_each(|b| *b = 0);
        self.len = 0;
    }
}

impl Drop for PinEntry {
    fn drop(&mut self) {
        self.wipe();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn digits_backspace_enter_and_cancel() {
        let mut p = PinEntry::new();
        for d in [1, 2, 3] {
            p.key(Key::Digit(d));
        }
        assert_eq!(p.key(Key::Enter), PinStep::TooShort);
        assert_eq!(p.key(Key::Digit(4)), PinStep::Typing { dots: 4 });
        assert_eq!(p.key(Key::Backspace), PinStep::Typing { dots: 3 });
        p.key(Key::Digit(9));
        assert_eq!(p.key(Key::Other), PinStep::Typing { dots: 4 });
        assert_eq!(p.key(Key::Enter), PinStep::Done);
        assert_eq!(p.pin(), b"1239");
        assert_eq!(p.key(Key::Esc), PinStep::Cancelled);
        assert_eq!(p.pin(), b"");
    }
    #[test]
    fn never_longer_than_the_maximum() {
        let mut p = PinEntry::new();
        for _ in 0..100 {
            p.key(Key::Digit(7));
        }
        assert_eq!(p.pin().len(), PIN_MAX);
        assert_eq!(p.key(Key::Digit(10)), PinStep::Typing { dots: PIN_MAX });
    }
}
