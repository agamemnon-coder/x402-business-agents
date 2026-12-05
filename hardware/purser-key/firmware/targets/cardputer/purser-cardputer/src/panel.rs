//! The core draws one layout, in one bit per pixel (ink and paper), over a `Geometry` (`purser-key-core`'s renderer);
//! the Cardputer's TFT takes RGB565. This maps ink to black and paper to white, as the purser-key docs say, and keeps
//! a fixed strip for the device's own label: "DEV KIT - NO SECURE ELEMENT" is on every screen, in the same place, so
//! an approval screen never looks like a product's.

pub const WIDTH: u16 = 240;
pub const HEIGHT: u16 = 135;
/// The label strip at the bottom; the core's layout gets the rest.
pub const LABEL_STRIP: u16 = 11;
pub const LAYOUT_HEIGHT: u16 = HEIGHT - LABEL_STRIP;

pub const INK: u16 = 0x0000;
pub const PAPER: u16 = 0xffff;
/// The label strip: amber on black, to stand apart from the terms.
pub const LABEL_FG: u16 = 0xfd20;
pub const LABEL_BG: u16 = 0x0000;

/// One-bit pixel (`true` = ink) to RGB565.
pub const fn rgb565(ink: bool) -> u16 {
    if ink {
        INK
    } else {
        PAPER
    }
}

/// Where a layout pixel lands on the panel; `None` outside the layout area (the label strip is never drawn over).
pub fn place(x: u16, y: u16) -> Option<(u16, u16)> {
    if x < WIDTH && y < LAYOUT_HEIGHT {
        Some((x, y))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ink_is_black_paper_is_white_and_the_label_strip_is_kept() {
        assert_eq!(rgb565(true), 0x0000);
        assert_eq!(rgb565(false), 0xffff);
        assert_eq!(place(239, LAYOUT_HEIGHT - 1), Some((239, LAYOUT_HEIGHT - 1)));
        assert_eq!(place(0, LAYOUT_HEIGHT), None);
        assert_eq!(place(240, 0), None);
        assert_eq!((WIDTH, HEIGHT), (240, 135));
        assert_eq!(crate::NO_SECURE_ELEMENT, "DEV KIT - NO SECURE ELEMENT");
    }
}
