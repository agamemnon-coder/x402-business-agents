//! Untrusted text on the screen: a payee name, an invoice number, an account text. They come from a supplier's
//! invoice, so they are data that may be written to fool the person reading the screen. Three rules:
//!
//! 1. **Refused**: characters that change what the screen seems to say without being seen: C0 and C1 control
//!    characters, the bidirectional controls (U+202A..U+202E, U+2066..U+2069, U+200E, U+200F, U+061C; Trojan Source,
//!    CVE-2021-42574), and invisible format characters (zero-width space and joiners, word joiner, BOM, soft hyphen,
//!    line and paragraph separators). Nothing with one of these is shown, so nothing with one is signed.
//! 2. **Flagged**: a character the screen's font (ISO 8859-1) can draw only as something else: a letter that looks
//!    like a Latin one (Cyrillic `а`, Greek `Ο`, full-width `Ａ`, no-break space) is drawn as that Latin letter **in
//!    inverted cells**, and any other character as an inverted `?`; the screen then says how many there are and the
//!    first code points. A `Demo Supplіer` with a Cyrillic `і` cannot pass for the real one.
//! 3. **Cut visibly**: a name longer than its place on the screen ends with an inverted `+N` marker saying how many
//!    characters are not shown, never silently.

/// Why text cannot be shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Unsafe {
    /// A C0 or C1 control character (U+0000..U+001F, U+007F..U+009F).
    Control,
    /// A bidirectional control (explicit embedding, override, isolate or mark).
    Bidi,
    /// An invisible format character (zero-width, word joiner, BOM, soft hyphen, line or paragraph separator).
    Invisible,
}

/// How one character is drawn.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Class {
    /// In the font: drawn as itself.
    Plain,
    /// Looks like this ASCII character: drawn as it, in an inverted cell, and counted.
    Lookalike(char),
    /// Not in the font, and like no ASCII character: drawn as an inverted `?`, and counted.
    Unshowable,
    /// Refused.
    Refused(Unsafe),
}

/// One cell on the screen: the glyph to draw and whether it is inverted (white on black).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cell {
    /// A character of the ISO 8859-1 font.
    pub glyph: char,
    /// Drawn inverted: a flagged character, or a marker the device adds.
    pub inverted: bool,
}

const fn is_bidi(c: u32) -> bool {
    matches!(c, 0x061C | 0x200E | 0x200F | 0x202A..=0x202E | 0x2066..=0x2069)
}

const fn is_invisible(c: u32) -> bool {
    matches!(c, 0x00AD | 0x034F | 0x115F | 0x1160 | 0x17B4 | 0x17B5 | 0x180B..=0x180F | 0x200B..=0x200D
        | 0x2028 | 0x2029 | 0x2060..=0x2064 | 0x206A..=0x206F | 0x3164 | 0xFE00..=0xFE0F | 0xFEFF | 0xFFA0
        | 0xFFF9..=0xFFFB | 0xE0000..=0xE007F)
}

/// Letters of other scripts that a reader takes for Latin ones (a subset of Unicode's confusables, the ones a
/// payee name is likely to be forged with).
fn lookalike(c: char) -> Option<char> {
    let l = match c {
        // Cyrillic
        'А' => 'A',
        'В' => 'B',
        'Е' => 'E',
        'К' => 'K',
        'М' => 'M',
        'Н' => 'H',
        'О' => 'O',
        'Р' => 'P',
        'С' => 'C',
        'Т' => 'T',
        'Х' => 'X',
        'У' => 'Y',
        'І' => 'I',
        'Ј' => 'J',
        'Ѕ' => 'S',
        'Ԛ' => 'Q',
        'Ԝ' => 'W',
        'а' => 'a',
        'е' => 'e',
        'о' => 'o',
        'р' => 'p',
        'с' => 'c',
        'у' => 'y',
        'х' => 'x',
        'і' => 'i',
        'ј' => 'j',
        'ѕ' => 's',
        'ԁ' => 'd',
        'һ' => 'h',
        'ԛ' => 'q',
        'ԝ' => 'w',
        'ӏ' => 'l',
        'ь' => 'b',
        'п' => 'n',
        'г' => 'r',
        'к' => 'k',
        'м' => 'm',
        'т' => 't',
        'в' => 'b',
        'н' => 'h',
        // Greek
        'Α' => 'A',
        'Β' => 'B',
        'Ε' => 'E',
        'Ζ' => 'Z',
        'Η' => 'H',
        'Ι' => 'I',
        'Κ' => 'K',
        'Μ' => 'M',
        'Ν' => 'N',
        'Ο' => 'O',
        'Ρ' => 'P',
        'Τ' => 'T',
        'Υ' => 'Y',
        'Χ' => 'X',
        'ο' => 'o',
        'α' => 'a',
        'ν' => 'v',
        'ρ' => 'p',
        'ι' => 'i',
        'κ' => 'k',
        'τ' => 't',
        'υ' => 'u',
        'ϲ' => 'c',
        'ϳ' => 'j',
        // Latin letters outside ISO 8859-1 that read as ASCII ones
        'ı' => 'i',
        'ȷ' => 'j',
        'ɡ' => 'g',
        'ɑ' => 'a',
        'ʏ' => 'Y',
        'ᴀ' => 'A',
        'ʀ' => 'R',
        'Ɩ' => 'l',
        // Spaces that look like a space
        '\u{00A0}' | '\u{2000}'..='\u{200A}' | '\u{202F}' | '\u{205F}' | '\u{3000}' => ' ',
        // Hyphens and dashes that look like '-'
        '\u{2010}'..='\u{2015}' | '\u{2212}' => '-',
        // Full-width ASCII (U+FF01..U+FF5E)
        '\u{FF01}'..='\u{FF5E}' => char::from_u32(c as u32 - 0xFEE0)?,
        _ => return None,
    };
    Some(l)
}

/// The class of one character.
pub fn classify(c: char) -> Class {
    let u = c as u32;
    if u < 0x20 || (0x7F..=0x9F).contains(&u) {
        Class::Refused(Unsafe::Control)
    } else if is_bidi(u) {
        Class::Refused(Unsafe::Bidi)
    } else if is_invisible(u) {
        Class::Refused(Unsafe::Invisible)
    } else if u <= 0x7E || (0xA1..=0xFF).contains(&u) {
        Class::Plain
    } else if let Some(l) = lookalike(c) {
        Class::Lookalike(l)
    } else {
        Class::Unshowable
    }
}

/// The cell one character is drawn as (call [`check`] first: a refused character is drawn as an inverted `?`).
pub fn cell(c: char) -> Cell {
    match classify(c) {
        Class::Plain => Cell { glyph: c, inverted: false },
        Class::Lookalike(l) => Cell { glyph: l, inverted: true },
        Class::Unshowable | Class::Refused(_) => Cell { glyph: '?', inverted: true },
    }
}

/// What the screen must say about a text: how many characters were flagged, and the first two code points.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Marks {
    /// Characters drawn as a Latin lookalike.
    pub lookalike: u16,
    /// Characters drawn as `?`.
    pub unshowable: u16,
    /// The first flagged code points (0 when fewer were flagged).
    pub first: [u32; 2],
}

impl Marks {
    /// No character was flagged.
    pub fn is_clean(&self) -> bool {
        self.lookalike == 0 && self.unshowable == 0
    }

    /// Adds another text's marks.
    pub fn add(&mut self, other: &Marks) {
        for cp in other.first.iter().copied().filter(|&c| c != 0) {
            if let Some(slot) = self.first.iter_mut().find(|s| **s == 0) {
                *slot = cp;
            }
        }
        self.lookalike = self.lookalike.saturating_add(other.lookalike);
        self.unshowable = self.unshowable.saturating_add(other.unshowable);
    }
}

/// Checks untrusted text: Err with the first refused class, else the marks the screen must show.
pub fn check(text: &str) -> Result<Marks, Unsafe> {
    let mut m = Marks::default();
    for c in text.chars() {
        let flagged = match classify(c) {
            Class::Refused(u) => return Err(u),
            Class::Plain => false,
            Class::Lookalike(_) => {
                m.lookalike = m.lookalike.saturating_add(1);
                true
            }
            Class::Unshowable => {
                m.unshowable = m.unshowable.saturating_add(1);
                true
            }
        };
        if flagged {
            if let Some(slot) = m.first.iter_mut().find(|s| **s == 0) {
                *slot = c as u32;
            }
        }
    }
    Ok(m)
}

/// A run of at most `N` cells: text as the screen draws it.
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Cells<const N: usize> {
    cells: [Cell; N],
    len: usize,
}

impl<const N: usize> Cells<N> {
    /// No cells.
    pub const fn new() -> Self {
        Cells { cells: [Cell { glyph: ' ', inverted: false }; N], len: 0 }
    }

    /// The cells.
    pub fn as_slice(&self) -> &[Cell] {
        &self.cells[..self.len]
    }

    /// Number of cells.
    pub fn len(&self) -> usize {
        self.len
    }

    /// No cells.
    pub fn is_empty(&self) -> bool {
        self.len == 0
    }

    /// Appends a cell; false when full.
    pub fn push(&mut self, c: Cell) -> bool {
        if self.len == N {
            return false;
        }
        self.cells[self.len] = c;
        self.len += 1;
        true
    }

    /// Appends plain ASCII as normal (`inverted` false) or inverted cells; false when it did not fit.
    pub fn push_str(&mut self, s: &str, inverted: bool) -> bool {
        s.chars().all(|c| self.push(Cell { glyph: c, inverted }))
    }

    /// The glyphs, with inverted cells between `[` and `]`, for tests and logs.
    pub fn plain<const M: usize>(&self) -> crate::display::Line<M> {
        use core::fmt::Write;
        let mut out = crate::display::Line::<M>::new();
        let mut inv = false;
        for c in self.as_slice() {
            if c.inverted != inv {
                let _ = out.write_char(if c.inverted { '[' } else { ']' });
                inv = c.inverted;
            }
            let _ = out.write_char(c.glyph);
        }
        if inv {
            let _ = out.write_char(']');
        }
        out
    }
}

impl<const N: usize> Default for Cells<N> {
    fn default() -> Self {
        Self::new()
    }
}

impl<const N: usize> core::fmt::Debug for Cells<N> {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        core::fmt::Debug::fmt(self.plain::<512>().as_str(), f)
    }
}

/// Lays `text` (already [`check`]ed) out on `LINES` lines of `width` cells. When it does not fit, the last cells
/// are an inverted `+N` (N characters not shown), so a cut is always visible. Returns the lines and N.
pub fn lay_out<const W: usize, const LINES: usize>(text: &str, width: usize) -> ([Cells<W>; LINES], usize) {
    let width = width.min(W);
    let mut lines = [Cells::<W>::new(); LINES];
    let total = text.chars().count();
    let capacity = width * LINES;
    if total <= capacity {
        for (i, c) in text.chars().enumerate() {
            lines[i / width].push(cell(c));
        }
        return (lines, 0);
    }
    // Find how many characters to keep so that "+N" (N = hidden) fits after them.
    let mut keep = capacity.saturating_sub(2);
    loop {
        let hidden = total - keep;
        let marker = 1 + digits(hidden);
        if keep + marker <= capacity {
            break;
        }
        keep -= 1;
    }
    let hidden = total - keep;
    let mut i = 0;
    for c in text.chars().take(keep) {
        lines[i / width].push(cell(c));
        i += 1;
    }
    let mut buf = [0u8; 8];
    let digits_s = fmt_usize(hidden, &mut buf);
    for c in core::iter::once('+').chain(digits_s.chars()) {
        lines[i / width].push(Cell { glyph: c, inverted: true });
        i += 1;
    }
    (lines, hidden)
}

fn digits(mut n: usize) -> usize {
    let mut d = 1;
    while n >= 10 {
        n /= 10;
        d += 1;
    }
    d
}

/// `n` in decimal, into `buf`.
pub fn fmt_usize(mut n: usize, buf: &mut [u8; 8]) -> &str {
    let mut i = buf.len();
    loop {
        i -= 1;
        buf[i] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 || i == 0 {
            break;
        }
    }
    core::str::from_utf8(&buf[i..]).unwrap_or("?")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_controls_bidi_and_invisible_characters() {
        assert_eq!(check("Demo Supplier GmbH"), Ok(Marks::default()));
        assert_eq!(check("Müller & Söhne KG"), Ok(Marks::default()), "ISO 8859-1 letters are drawn as themselves");
        // "Demo Supplier" written right-to-left after an override: the screen would show the letters reversed.
        assert_eq!(check("Demo \u{202E}reilppuS"), Err(Unsafe::Bidi));
        for c in [
            '\u{202A}', '\u{202B}', '\u{202C}', '\u{202D}', '\u{2066}', '\u{2067}', '\u{2068}', '\u{2069}', '\u{200E}',
            '\u{200F}', '\u{061C}',
        ] {
            assert_eq!(check(&std::format!("A{c}B")), Err(Unsafe::Bidi), "{:04X}", c as u32);
        }
        for c in ['\u{0007}', '\u{001B}', '\u{007F}', '\u{0085}', '\u{009B}'] {
            assert_eq!(check(&std::format!("A{c}B")), Err(Unsafe::Control), "{:04X}", c as u32);
        }
        for c in ['\u{200B}', '\u{200D}', '\u{2060}', '\u{FEFF}', '\u{00AD}', '\u{2028}', '\u{E0041}'] {
            assert_eq!(check(&std::format!("A{c}B")), Err(Unsafe::Invisible), "{:04X}", c as u32);
        }
    }

    #[test]
    fn flags_lookalikes_and_unshowable_characters_visibly() {
        // A Cyrillic і (U+0456) and о (U+043E) in an otherwise Latin name.
        let forged = "Demo Supplіer GmbН";
        let m = check(forged).unwrap();
        assert_eq!((m.lookalike, m.unshowable, m.first), (2, 0, [0x0456, 0x041D]));
        let (lines, cut) = lay_out::<40, 1>(forged, 40);
        assert_eq!(cut, 0);
        assert_eq!(lines[0].plain::<80>(), "Demo Suppl[i]er Gmb[H]");
        let m = check("株式会社 Demo").unwrap();
        assert_eq!((m.lookalike, m.unshowable), (0, 4));
        assert_eq!(lay_out::<40, 1>("株 Ｄemo", 40).0[0].plain::<80>(), "[?] [D]emo");
    }

    #[test]
    fn cuts_long_names_visibly() {
        let (lines, cut) = lay_out::<10, 2>("ABCDEFGHIJKLMNOPQRSTUVWXYZ", 10);
        assert_eq!(cut, 8);
        assert_eq!((lines[0].plain::<40>().as_str(), lines[1].plain::<40>().as_str()), ("ABCDEFGHIJ", "KLMNOPQR[+8]"));
        let (lines, cut) = lay_out::<10, 2>("ABCDEFGHIJKLMNOPQRST", 10);
        assert_eq!((cut, lines[1].plain::<40>().as_str()), (0, "KLMNOPQRST"));
        let long: std::string::String = core::iter::repeat_n('x', 250).collect();
        let (lines, cut) = lay_out::<35, 2>(&long, 35);
        assert_eq!(cut, 250 - 66);
        assert!(lines[1].plain::<80>().as_str().ends_with("[+184]"));
    }
}
