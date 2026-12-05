//! The confirm key: the person reads the terms on the TFT, then holds the key at least 1.5 s (as on the emulator and
//! the Solo 2 target). A key already down when the terms appear does not count (it must be released and pressed
//! again: a key taped down, or a press meant for something else, never confirms), a release before 1.5 s refuses,
//! and the cancel key refuses at any time.

pub const HOLD_MS: u64 = 1500;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Waiting,
    Confirmed,
    Refused(Why),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Why {
    ReleasedEarly,
    Cancelled,
    TimedOut,
}

pub struct HoldToConfirm {
    shown_at: u64,
    timeout_ms: u64,
    down_at: Option<u64>,
    held_before_shown: bool,
    done: Option<Decision>,
}

impl HoldToConfirm {
    /// The terms are on the screen at `now`; `key_is_down` is the key's state at that moment.
    pub fn new(now: u64, key_is_down: bool, timeout_ms: u64) -> Self {
        Self { shown_at: now, timeout_ms, down_at: None, held_before_shown: key_is_down, done: None }
    }
    pub fn key_down(&mut self, now: u64) {
        if self.done.is_none() && !self.held_before_shown && now >= self.shown_at {
            self.down_at = Some(now);
        }
    }
    pub fn key_up(&mut self, now: u64) -> Decision {
        if self.held_before_shown {
            self.held_before_shown = false;
            return self.poll(now);
        }
        if self.done.is_none() {
            if let Some(d) = self.down_at.take() {
                self.done = Some(if now.saturating_sub(d) >= HOLD_MS {
                    Decision::Confirmed
                } else {
                    Decision::Refused(Why::ReleasedEarly)
                });
            }
        }
        self.poll(now)
    }
    pub fn cancel(&mut self) -> Decision {
        if self.done.is_none() {
            self.done = Some(Decision::Refused(Why::Cancelled));
        }
        self.poll(0)
    }
    /// Called every tick: confirmed as soon as the hold reaches 1.5 s (no need to let go), refused after the timeout.
    pub fn poll(&mut self, now: u64) -> Decision {
        if let Some(d) = self.done {
            return d;
        }
        if let Some(d) = self.down_at {
            if now.saturating_sub(d) >= HOLD_MS {
                self.done = Some(Decision::Confirmed);
                return Decision::Confirmed;
            }
        }
        if now.saturating_sub(self.shown_at) > self.timeout_ms {
            self.done = Some(Decision::Refused(Why::TimedOut));
            return Decision::Refused(Why::TimedOut);
        }
        Decision::Waiting
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn confirms_only_a_fresh_press_held_1_5_s() {
        let mut b = HoldToConfirm::new(1000, false, 60_000);
        b.key_down(2000);
        assert_eq!(b.poll(3499), Decision::Waiting);
        assert_eq!(b.poll(3500), Decision::Confirmed);
    }
    #[test]
    fn refuses_an_early_release_a_cancel_and_the_timeout() {
        let mut b = HoldToConfirm::new(0, false, 60_000);
        b.key_down(100);
        assert_eq!(b.key_up(1599), Decision::Refused(Why::ReleasedEarly));
        b.key_down(2000);
        assert_eq!(b.poll(9000), Decision::Refused(Why::ReleasedEarly)); // decided once, for good
        let mut c = HoldToConfirm::new(0, false, 60_000);
        assert_eq!(c.cancel(), Decision::Refused(Why::Cancelled));
        let mut t = HoldToConfirm::new(0, false, 30_000);
        assert_eq!(t.poll(30_001), Decision::Refused(Why::TimedOut));
    }
    #[test]
    fn a_key_already_down_when_the_terms_appear_never_confirms() {
        let mut b = HoldToConfirm::new(0, true, 60_000);
        b.key_down(10); // the same press, still down
        assert_eq!(b.poll(5000), Decision::Waiting);
        assert_eq!(b.key_up(5001), Decision::Waiting);
        b.key_down(6000); // a new press after release
        assert_eq!(b.poll(7500), Decision::Confirmed);
    }
}
