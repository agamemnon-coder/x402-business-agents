//! A PNG of exactly what the panel shows: 1-bit greyscale (black ink, white paper), one PNG pixel per panel pixel
//! (or `scale` × `scale` for a picture in the docs), stored (uncompressed) deflate blocks, so the same screen always
//! gives the same bytes and a test can compare them.

use purser_key_core::render::Framebuffer;

fn crc32(data: &[&[u8]]) -> u32 {
    let mut table = [0u32; 256];
    for (i, t) in table.iter_mut().enumerate() {
        let mut c = i as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 };
        }
        *t = c;
    }
    let mut c = 0xffff_ffffu32;
    for part in data {
        for &b in *part {
            c = table[((c ^ u32::from(b)) & 0xff) as usize] ^ (c >> 8);
        }
    }
    c ^ 0xffff_ffff
}

fn adler32(data: &[u8]) -> u32 {
    let (mut a, mut b) = (1u32, 0u32);
    for &x in data {
        a = (a + u32::from(x)) % 65521;
        b = (b + a) % 65521;
    }
    (b << 16) | a
}

fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    out.extend_from_slice(&crc32(&[kind, data]).to_be_bytes());
}

/// The PNG of a frame buffer, each pixel `scale` × `scale`.
pub fn encode(fb: &Framebuffer, scale: u32) -> Vec<u8> {
    let g = fb.geometry();
    let scale = scale.max(1);
    let (w, h) = (g.width * scale, g.height * scale);
    let row_bytes = w.div_ceil(8) as usize;
    let mut raw = Vec::with_capacity((row_bytes + 1) * h as usize);
    for y in 0..h {
        raw.push(0); // filter: none
        let mut row = vec![0u8; row_bytes];
        for x in 0..w {
            // PNG greyscale: 1 is white. Ink is black.
            if !fb.ink(x / scale, y / scale) {
                row[(x / 8) as usize] |= 0x80 >> (x % 8);
            }
        }
        raw.extend_from_slice(&row);
    }
    let mut z = vec![0x78, 0x01];
    let mut blocks = raw.chunks(65_535).peekable();
    while let Some(b) = blocks.next() {
        z.push(u8::from(blocks.peek().is_none()));
        let len = b.len() as u16;
        z.extend_from_slice(&len.to_le_bytes());
        z.extend_from_slice(&(!len).to_le_bytes());
        z.extend_from_slice(b);
    }
    z.extend_from_slice(&adler32(&raw).to_be_bytes());
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut ihdr = Vec::new();
    ihdr.extend_from_slice(&w.to_be_bytes());
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.extend_from_slice(&[1, 0, 0, 0, 0]); // bit depth 1, greyscale, deflate, no filter, no interlace
    chunk(&mut out, b"IHDR", &ihdr);
    chunk(&mut out, b"IEND", &[]);
    let iend = out.split_off(out.len() - 12);
    chunk(&mut out, b"IDAT", &z);
    out.extend_from_slice(&iend);
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn crc_and_adler_match_the_standard_check_values() {
        assert_eq!(super::crc32(&[b"123456789"]), 0xcbf4_3926);
        assert_eq!(super::adler32(b"Wikipedia"), 0x11e6_0398);
    }
}
