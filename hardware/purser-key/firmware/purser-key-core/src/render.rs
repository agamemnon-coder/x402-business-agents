//! The screen, drawn: one layout for two targets of one [`Geometry`]: the Purser Key's 2.13-inch e-paper panel
//! (250 × 122, one bit per pixel, the SSD1680-class panels sold for that size) and the first hardware prototype's
//! 240 × 135 TFT (the M5Stack Cardputer's ST7789V2). Everything is drawn with `embedded-graphics` onto any
//! `DrawTarget<Color = BinaryColor>` (`BinaryColor::On` is ink): the e-paper driver's frame buffer, a colour TFT
//! through a colour-converting adapter (ink to black, paper to white), or the emulator's [`Framebuffer`], which is
//! written out as a PNG of exactly what the panel would show. Integer arithmetic only: no floating point.
//!
//! Fonts are ISO 8859-1 bitmap fonts compiled into the firmware; untrusted text is drawn cell by cell through
//! [`crate::sanitize::cell`], so a character the font cannot draw faithfully is drawn inverted, never as a
//! lookalike in plain sight, and a name longer than its place ends with an inverted `+N`.
//!
//! ```text
//!  ┌──────────────────────────────────────────────┐
//!  │█APPROVE PAYMENT██████████UNTIL 12-04 18:00Z██│  header, inverted
//!  │ Demo Supplier GmbH                           │  payee, bold, two lines, cut visibly (+N)
//!  │                                              │
//!  │ EUR 1,850.00                                 │  amount, large
//!  │ TO DE89 **** **** **** **30 00               │
//!  │ INV DS-2026-0042                VoP MATCH    │
//!  │ (SELLS USD 2,000.00)                         │
//!  │ TERMS 0f2bc96f...b266b1b5                    │  first and last 8 hex of terms_sha256
//!  │█! 2 FLAGGED: U+0456 U+041D██████████████████ │  warnings, inverted, only when there are any
//!  │█PIN OK - PRESS TO SIGN████████████████████EMU│  footer, inverted
//!  └──────────────────────────────────────────────┘
//! ```

use core::convert::Infallible;
use core::fmt::Write;

use embedded_graphics::mono_font::iso_8859_1::{FONT_10X20, FONT_5X8, FONT_6X10, FONT_7X13_BOLD, FONT_9X15_BOLD};
use embedded_graphics::mono_font::{MonoFont, MonoTextStyle, MonoTextStyleBuilder};
use embedded_graphics::pixelcolor::BinaryColor;
use embedded_graphics::prelude::*;
use embedded_graphics::primitives::{PrimitiveStyle, Rectangle};
use embedded_graphics::text::{Baseline, Text};

use crate::approval::{Binding, View};
use crate::display::{Line, PayeeCheck, Screen};
use crate::sanitize::{self, Cell, Cells};
use crate::webauthn::alg_name;

/// A target screen.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Geometry {
    /// Width in pixels.
    pub width: u32,
    /// Height in pixels.
    pub height: u32,
}

/// The Purser Key: 2.13-inch e-paper, 250 × 122, landscape.
pub const EPAPER_213: Geometry = Geometry { width: 250, height: 122 };
/// The first hardware prototype: M5Stack Cardputer, 1.14-inch TFT, 240 × 135, landscape.
pub const TFT_240X135: Geometry = Geometry { width: 240, height: 135 };

/// The widest and tallest target, for the frame buffer.
pub const MAX_WIDTH: u32 = 256;
/// The tallest target.
pub const MAX_HEIGHT: u32 = 135;
/// Bytes per frame-buffer row.
pub const STRIDE: usize = (MAX_WIDTH / 8) as usize;
const MARGIN: i32 = 2;

impl Geometry {
    /// Cells of `font` that fit across, inside the margins.
    pub const fn cols(&self, font: &MonoFont<'_>) -> usize {
        ((self.width as i32 - 2 * MARGIN) / (font.character_size.width + font.character_spacing) as i32) as usize
    }
}

/// A 1-bit frame buffer of a target: bit set = ink.
#[derive(Clone)]
pub struct Framebuffer {
    geometry: Geometry,
    bits: [u8; STRIDE * MAX_HEIGHT as usize],
}

impl Framebuffer {
    /// A white panel of this geometry (at most 256 × 135).
    pub const fn new(geometry: Geometry) -> Self {
        Framebuffer { geometry, bits: [0; STRIDE * MAX_HEIGHT as usize] }
    }

    /// Its geometry.
    pub fn geometry(&self) -> Geometry {
        self.geometry
    }

    /// Whether the pixel at (x, y) is ink.
    pub fn ink(&self, x: u32, y: u32) -> bool {
        x < self.geometry.width
            && y < self.geometry.height
            && self.bits[y as usize * STRIDE + (x / 8) as usize] & (0x80 >> (x % 8)) != 0
    }

    /// One row, most significant bit first, `ceil(width / 8)` bytes; bits past the width are 0.
    pub fn row(&self, y: u32) -> &[u8] {
        let start = y as usize * STRIDE;
        &self.bits[start..start + self.geometry.width.div_ceil(8) as usize]
    }
}

impl OriginDimensions for Framebuffer {
    fn size(&self) -> Size {
        Size::new(self.geometry.width, self.geometry.height)
    }
}

impl DrawTarget for Framebuffer {
    type Color = BinaryColor;
    type Error = Infallible;

    fn draw_iter<I: IntoIterator<Item = Pixel<BinaryColor>>>(&mut self, pixels: I) -> Result<(), Infallible> {
        let Geometry { width, height } = self.geometry;
        for Pixel(p, c) in pixels {
            if p.x < 0 || p.y < 0 || p.x as u32 >= width || p.y as u32 >= height {
                continue;
            }
            let i = p.y as usize * STRIDE + (p.x as usize / 8);
            let m = 0x80u8 >> (p.x as usize % 8);
            match c {
                BinaryColor::On => self.bits[i] |= m,
                BinaryColor::Off => self.bits[i] &= !m,
            }
        }
        Ok(())
    }
}

/// The footer: what the device is waiting for, or what happened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Footer {
    /// Waiting for the PIN-verified person's press.
    PressToSign,
    /// Waiting for a press (user presence only).
    PressToConfirm,
    /// Signed, with this counter value.
    Signed(u32),
    /// Refused: nothing was signed.
    Refused,
    /// The person cancelled, or no press came: nothing was signed.
    Cancelled,
    /// Nothing asked.
    Idle,
}

/// A page the device can show.
#[derive(Debug)]
pub enum Page<'v, 'a> {
    /// A checked approval (payment or binding).
    Approval(&'v View<'a>),
    /// Making a credential.
    NewKey {
        /// For this RP.
        rp_id: &'a str,
        /// Algorithm.
        alg: i32,
        /// An approval credential (refuses to sign blind) or a login one.
        approval: bool,
    },
    /// Signing in (the standard CTAP path, login credentials only).
    SignIn {
        /// For this RP.
        rp_id: &'a str,
    },
    /// A refusal and its reason.
    Refused {
        /// The reason, in plain words.
        reason: &'a str,
    },
    /// The idle screen.
    Idle {
        /// The signature counter.
        counter: u32,
    },
}

/// Text rows are placed on this grid; the footer and warning rows are placed from the bottom of the target.
struct Pen {
    g: Geometry,
}

fn style(font: &'static MonoFont<'static>, inverted: bool) -> MonoTextStyle<'static, BinaryColor> {
    let (fg, bg) = if inverted { (BinaryColor::Off, BinaryColor::On) } else { (BinaryColor::On, BinaryColor::Off) };
    MonoTextStyleBuilder::new().font(font).text_color(fg).background_color(bg).build()
}

fn text<D: DrawTarget<Color = BinaryColor>>(
    d: &mut D,
    s: &str,
    x: i32,
    y: i32,
    font: &'static MonoFont<'static>,
    inverted: bool,
) -> Result<(), D::Error> {
    Text::with_baseline(s, Point::new(x, y), style(font, inverted), Baseline::Top).draw(d).map(|_| ())
}

fn cells<D: DrawTarget<Color = BinaryColor>>(
    d: &mut D,
    c: &[Cell],
    x: i32,
    y: i32,
    font: &'static MonoFont<'static>,
) -> Result<(), D::Error> {
    let w = (font.character_size.width + font.character_spacing) as i32;
    for (i, cell) in c.iter().enumerate() {
        let mut b = [0u8; 4];
        text(d, cell.glyph.encode_utf8(&mut b), x + i as i32 * w, y, font, cell.inverted)?;
    }
    Ok(())
}

impl Pen {
    fn bar<D: DrawTarget<Color = BinaryColor>>(&self, d: &mut D, y: i32, h: u32) -> Result<(), D::Error> {
        Rectangle::new(Point::new(0, y), Size::new(self.g.width, h))
            .into_styled(PrimitiveStyle::with_fill(BinaryColor::On))
            .draw(d)
    }

    fn right(&self, s: &str, font: &MonoFont<'_>) -> i32 {
        self.g.width as i32
            - MARGIN
            - (font.character_size.width + font.character_spacing) as i32 * s.chars().count() as i32
    }

    fn header<D: DrawTarget<Color = BinaryColor>>(&self, d: &mut D, left: &str, right: &str) -> Result<(), D::Error> {
        self.bar(d, 0, 11)?;
        text(d, left, MARGIN, 1, &FONT_6X10, true)?;
        text(d, right, self.right(right, &FONT_6X10), 1, &FONT_6X10, true)
    }

    fn footer_y(&self) -> i32 {
        self.g.height as i32 - 11
    }

    fn footer<D: DrawTarget<Color = BinaryColor>>(&self, d: &mut D, f: Footer) -> Result<(), D::Error> {
        let y = self.footer_y();
        self.bar(d, y, 11)?;
        let mut l = Line::<48>::new();
        let _ = match f {
            Footer::PressToSign => l.write_str("PIN OK - PRESS TO SIGN"),
            Footer::PressToConfirm => l.write_str("PRESS TO CONFIRM"),
            Footer::Signed(n) => write!(l, "SIGNED #{n}"),
            Footer::Refused => l.write_str("REFUSED - NOTHING SIGNED"),
            Footer::Cancelled => l.write_str("NOT CONFIRMED - NOTHING SIGNED"),
            Footer::Idle => l.write_str("PURSER KEY"),
        };
        text(d, l.as_str(), MARGIN, y + 1, &FONT_6X10, true)?;
        // Every screen says it is the emulator, so a picture of it is never taken for the device.
        text(d, "EMU", self.right("EMU", &FONT_6X10), y + 1, &FONT_6X10, true)
    }

    /// Untrusted text on `lines` rows of `font`, cut visibly; returns the characters not shown.
    #[allow(clippy::too_many_arguments)]
    fn untrusted<D: DrawTarget<Color = BinaryColor>>(
        &self,
        d: &mut D,
        t: &str,
        x: i32,
        y: i32,
        font: &'static MonoFont<'static>,
        lines: usize,
        lead: usize,
    ) -> Result<usize, D::Error> {
        let width = self.g.cols(font).saturating_sub(lead);
        let step = font.character_size.height as i32;
        let (rows, cut) = if lines >= 2 {
            let (r, c) = sanitize::lay_out::<48, 2>(t, width);
            ([r[0], r[1]], c)
        } else {
            let (r, c) = sanitize::lay_out::<48, 1>(t, width);
            ([r[0], Cells::new()], c)
        };
        for (i, row) in rows.iter().enumerate().take(lines.min(2)) {
            cells(d, row.as_slice(), x, y + step * i as i32, font)?;
        }
        Ok(cut)
    }
}

/// The expiry as the header shows it: `2026-12-04T18:00:00Z` -> `UNTIL 12-04 18:00Z`.
pub fn until(expires_at: &str) -> Line<32> {
    let mut l = Line::<32>::new();
    let b = expires_at.as_bytes();
    if b.len() >= 17 && b[4] == b'-' && b[10] == b'T' && expires_at.ends_with('Z') && expires_at.is_ascii() {
        let _ = write!(l, "UNTIL {} {}Z", &expires_at[5..10], &expires_at[11..16]);
    } else {
        let _ = write!(l, "UNTIL {}", &expires_at[..expires_at.len().min(20)]);
    }
    l
}

/// The warning row of a payment screen (empty when there is nothing to warn of), given how many payee characters
/// the target could not show.
pub fn warnings(s: &Screen<'_>, payee_cut: usize) -> Line<160> {
    let mut w = Line::<160>::new();
    let flagged = s.marks.lookalike + s.marks.unshowable;
    if flagged > 0 {
        let _ = write!(w, "! {flagged} FLAGGED:");
        for cp in s.marks.first.iter().filter(|&&c| c != 0) {
            let _ = write!(w, " U+{cp:04X}");
        }
    }
    if payee_cut > 0 {
        let _ = write!(w, "{}! NAME CUT +{}", if w.as_str().is_empty() { "" } else { " " }, payee_cut);
    }
    if s.payee_check == Some(PayeeCheck::NoMatch) {
        let _ = write!(w, "{}! NAME NOT ACCOUNT'S", if w.as_str().is_empty() { "" } else { " " });
    }
    w
}

fn payment<D: DrawTarget<Color = BinaryColor>>(p: &Pen, d: &mut D, s: &Screen<'_>) -> Result<(), D::Error> {
    p.header(d, "APPROVE PAYMENT", until(s.expires_at).as_str())?;
    let cut = p.untrusted(d, s.payee, MARGIN, 13, &FONT_7X13_BOLD, 2, 0)?;
    // The amount in the largest font it fits in on this target (never cut).
    let amount_font = [&FONT_10X20, &FONT_9X15_BOLD, &FONT_7X13_BOLD]
        .into_iter()
        .find(|f| p.g.cols(f) >= s.amount.as_str().len())
        .unwrap_or(&FONT_6X10);
    text(d, s.amount.as_str(), MARGIN, 40, amount_font, false)?;
    // The account: the IBAN mask (U+2022) is drawn as '*'; account text is untrusted and drawn cell by cell.
    let mut acct = Cells::<64>::new();
    acct.push_str("TO ", false);
    for ch in s.account.as_str().chars() {
        acct.push(if ch == crate::display::MASK { Cell { glyph: '*', inverted: false } } else { sanitize::cell(ch) });
    }
    let font = if acct.len() > p.g.cols(&FONT_6X10) { &FONT_5X8 } else { &FONT_6X10 };
    cells(d, acct.as_slice(), MARGIN, 60, font)?;
    let vop = match s.payee_check {
        Some(PayeeCheck::Match) => "VoP MATCH",
        Some(PayeeCheck::CloseMatch) => "VoP CLOSE",
        Some(PayeeCheck::NoMatch) => "VoP NO MATCH",
        Some(PayeeCheck::NotChecked) => "VoP NOT RUN",
        None => "",
    };
    text(d, "INV", MARGIN, 70, &FONT_6X10, false)?;
    match s.invoice_no {
        Some(i) => p.untrusted(d, i, MARGIN + 24, 70, &FONT_6X10, 1, 4 + vop.len() + 1).map(|_| ())?,
        None => text(d, "-", MARGIN + 24, 70, &FONT_6X10, false)?,
    }
    text(d, vop, p.right(vop, &FONT_6X10), 70, &FONT_6X10, s.payee_check == Some(PayeeCheck::NoMatch))?;
    if let Some(sells) = &s.sells {
        let mut l = Line::<64>::new();
        let _ = write!(l, "SELLS {}", sells.as_str());
        text(d, l.as_str(), MARGIN, 80, &FONT_6X10, false)?;
    }
    let mut l = Line::<48>::new();
    let _ = write!(l, "TERMS {}", s.hash_ends.as_str());
    text(d, l.as_str(), MARGIN, 90, &FONT_6X10, false)?;
    let w = warnings(s, cut);
    if !w.as_str().is_empty() {
        let y = p.footer_y() - 11;
        p.bar(d, y, 11)?;
        let (row, _) = sanitize::lay_out::<48, 1>(w.as_str(), p.g.cols(&FONT_6X10));
        let mut inv = Cells::<48>::new();
        for c in row[0].as_slice() {
            inv.push(Cell { glyph: c.glyph, inverted: true });
        }
        cells(d, inv.as_slice(), MARGIN, y + 1, &FONT_6X10)?;
    }
    Ok(())
}

fn binding<D: DrawTarget<Color = BinaryColor>>(p: &Pen, d: &mut D, b: &Binding<'_>) -> Result<(), D::Error> {
    p.header(d, "LINK KEYS", "PURSER")?;
    text(d, "Bind the post-quantum key", MARGIN, 14, &FONT_7X13_BOLD, false)?;
    text(d, "to the passkey on this key", MARGIN, 27, &FONT_7X13_BOLD, false)?;
    let mut l = Line::<64>::new();
    let _ = write!(l, "{:<9} {}", alg_name(b.pq_alg), b.pq_id.as_str());
    text(d, l.as_str(), MARGIN, 45, &FONT_6X10, false)?;
    let mut l = Line::<64>::new();
    let _ = write!(l, "{:<9} {}", "ES256", b.classical_id.as_str());
    text(d, l.as_str(), MARGIN, 56, &FONT_6X10, false)?;
    text(d, "FOR", MARGIN, 71, &FONT_6X10, false)?;
    p.untrusted(d, b.rp_id, MARGIN + 24, 71, &FONT_6X10, 1, 4)?;
    let mut l = Line::<48>::new();
    let _ = write!(l, "BIND  {}", b.hash_ends.as_str());
    text(d, l.as_str(), MARGIN, 90, &FONT_6X10, false)
}

fn rp_rows<D: DrawTarget<Color = BinaryColor>>(p: &Pen, d: &mut D, rp_id: &str, y: i32) -> Result<(), D::Error> {
    if sanitize::check(rp_id).is_err() {
        return text(d, "(an RP ID that cannot be shown)", MARGIN, y, &FONT_6X10, true);
    }
    p.untrusted(d, rp_id, MARGIN, y, &FONT_6X10, 2, 0).map(|_| ())
}

/// Draws a page and its footer on a white target of geometry `g`.
pub fn draw<D: DrawTarget<Color = BinaryColor>>(
    d: &mut D,
    g: Geometry,
    page: &Page<'_, '_>,
    f: Footer,
) -> Result<(), D::Error> {
    let p = Pen { g };
    d.clear(BinaryColor::Off)?;
    match page {
        Page::Approval(View::Payment(s)) => payment(&p, d, s)?,
        Page::Approval(View::Binding(b)) => binding(&p, d, b)?,
        Page::NewKey { rp_id, alg, approval } => {
            p.header(d, "NEW KEY", if *approval { "APPROVALS" } else { "SIGN-IN" })?;
            let mut l = Line::<48>::new();
            let _ = write!(l, "Create an {} key", alg_name(*alg));
            text(d, l.as_str(), MARGIN, 16, &FONT_7X13_BOLD, false)?;
            text(d, "for", MARGIN, 34, &FONT_6X10, false)?;
            rp_rows(&p, d, rp_id, 46)?;
            if *approval {
                text(d, "It signs only terms it shows.", MARGIN, 72, &FONT_6X10, false)?;
            }
            text(d, "The key never leaves this key.", MARGIN, 84, &FONT_6X10, false)?;
        }
        Page::SignIn { rp_id } => {
            p.header(d, "SIGN IN", "")?;
            text(d, "Sign in to", MARGIN, 16, &FONT_7X13_BOLD, false)?;
            rp_rows(&p, d, rp_id, 34)?;
            text(d, "Not a payment: no terms shown.", MARGIN, 72, &FONT_6X10, false)?;
        }
        Page::Refused { reason } => {
            p.header(d, "REFUSED", "")?;
            let (lines, _) = sanitize::lay_out::<40, 4>(reason, g.cols(&FONT_7X13_BOLD));
            for (i, l) in lines.iter().enumerate() {
                cells(d, l.as_slice(), MARGIN, 15 + 13 * i as i32, &FONT_7X13_BOLD)?;
            }
        }
        Page::Idle { counter } => {
            p.header(d, "PURSER KEY", "EMULATOR")?;
            text(d, "Purser Key", MARGIN, 20, &FONT_10X20, false)?;
            text(d, "Software emulator: test money only.", MARGIN, 50, &FONT_6X10, false)?;
            let mut l = Line::<48>::new();
            let _ = write!(l, "Signatures made: {counter}");
            text(d, l.as_str(), MARGIN, 64, &FONT_6X10, false)?;
        }
    }
    p.footer(d, f)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::approval::tests::{client_data, policy, SAMPLE_CHALLENGE_B64U, SAMPLE_TERMS};
    use crate::approval::{check, Request};

    fn ink_in(fb: &Framebuffer, x0: u32, y0: u32, x1: u32, y1: u32) -> u32 {
        (y0..y1).flat_map(|y| (x0..x1).map(move |x| (x, y))).filter(|&(x, y)| fb.ink(x, y)).count() as u32
    }

    #[test]
    fn draws_one_layout_on_both_targets() {
        let cdj = client_data(SAMPLE_CHALLENGE_B64U, "");
        let req = Request { rp_id: "purser.example", terms: SAMPLE_TERMS, client_data_json: cdj.as_bytes() };
        let checked = check(&req, &policy()).unwrap();
        for g in [EPAPER_213, TFT_240X135] {
            let mut fb = Framebuffer::new(g);
            draw(&mut fb, g, &Page::Approval(checked.view()), Footer::PressToSign).unwrap();
            let (w, h) = (g.width, g.height);
            // Header and footer bars are mostly ink; the amount row has ink; no warning bar on a clean payee.
            assert!(ink_in(&fb, 0, 0, w, 11) > 1900, "{g:?}");
            assert!(ink_in(&fb, 0, h - 11, w, h) > 1900, "{g:?}");
            assert!(ink_in(&fb, 0, 40, 130, 60) > 200, "{g:?}");
            assert_eq!(ink_in(&fb, 0, h - 22, w, h - 11), 0, "{g:?}");
            assert!(!fb.ink(w, 5), "nothing past the target's width");
        }
        assert_eq!((EPAPER_213.cols(&FONT_6X10), TFT_240X135.cols(&FONT_6X10)), (41, 39));
        assert_eq!(until("2026-12-04T18:00:00Z"), "UNTIL 12-04 18:00Z");
    }
}
