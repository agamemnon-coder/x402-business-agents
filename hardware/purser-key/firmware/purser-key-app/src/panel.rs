//! What the app needs from the parts of the device Trussed does not cover: the screen and the confirm button.
//! On the product both are secure-world peripherals (TrustZone), so the normal world (USB, BLE) can neither draw
//! nor press; in the emulator they are a frame buffer and a pipe from the test harness that plays the finger.

use purser_key_core::render::{Footer, Page};

/// What came of waiting for the confirm button.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Press {
    /// Pressed, this many milliseconds after the last screen refresh completed.
    Pressed {
        /// Time since the screen was fully drawn.
        ms_after_shown: u32,
    },
    /// The cancel button (or a long press), or the person walked away: no.
    Cancelled,
    /// Nothing within the time.
    TimedOut,
}

/// The screen and the button.
pub trait Panel {
    /// Draws a page; true only once the panel shows it (an e-paper refresh has completed).
    fn show(&mut self, page: &Page<'_, '_>, footer: Footer) -> bool;
    /// Waits for the confirm button, at most `timeout_ms`. A press already held when the screen changed does not
    /// count (the panel reports presses that start after the refresh).
    fn wait_for_press(&mut self, timeout_ms: u32) -> Press;
}
