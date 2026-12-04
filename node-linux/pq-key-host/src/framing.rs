//! Chrome native messaging framing: each message is UTF-8 JSON preceded by its length as a 32-bit integer in native
//! byte order (little-endian on x86-64 and arm64 Linux). Chrome sends at most 64 MiB and accepts at most 1 MB from the
//! host; this host accepts at most MAX_IN (a sign request is a few kilobytes) and never writes more than MAX_OUT.

use std::io::{self, Read, Write};

pub const MAX_IN: u32 = 64 * 1024;
pub const MAX_OUT: usize = 1024 * 1024 - 1;

#[derive(Debug)]
#[allow(dead_code)] // the fields are read through Debug, in the error the host answers with
pub enum FrameError {
    Eof,
    TooLarge(u32),
    Empty,
    Truncated,
    Io(String),
}

pub fn read_message<R: Read>(r: &mut R) -> Result<Vec<u8>, FrameError> {
    let mut len = [0u8; 4];
    let mut got = 0;
    while got < 4 {
        match r.read(&mut len[got..]) {
            Ok(0) if got == 0 => return Err(FrameError::Eof),
            Ok(0) => return Err(FrameError::Truncated),
            Ok(n) => got += n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(FrameError::Io(e.to_string())),
        }
    }
    let n = u32::from_ne_bytes(len);
    if n == 0 {
        return Err(FrameError::Empty);
    }
    if n > MAX_IN {
        return Err(FrameError::TooLarge(n));
    }
    let mut buf = vec![0u8; n as usize];
    r.read_exact(&mut buf).map_err(|_| FrameError::Truncated)?;
    Ok(buf)
}

pub fn write_message<W: Write>(w: &mut W, body: &[u8]) -> io::Result<()> {
    if body.len() > MAX_OUT {
        return Err(io::Error::other("response larger than Chrome accepts"));
    }
    w.write_all(&(body.len() as u32).to_ne_bytes())?;
    w.write_all(body)?;
    w.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_round_trip_and_limits_hold() {
        let mut out = Vec::new();
        write_message(&mut out, b"{\"a\":\"b\"}").unwrap();
        assert_eq!(&out[..4], &9u32.to_le_bytes());
        assert_eq!(read_message(&mut out.as_slice()).unwrap(), b"{\"a\":\"b\"}");
        let big = (MAX_IN + 1).to_ne_bytes();
        assert!(matches!(read_message(&mut big.as_slice()), Err(FrameError::TooLarge(_))));
        assert!(matches!(read_message(&mut [0u8; 4].as_slice()), Err(FrameError::Empty)));
        assert!(matches!(read_message(&mut [5u8, 0, 0, 0, b'{'].as_slice()), Err(FrameError::Truncated)));
        assert!(matches!(read_message(&mut [].as_slice()), Err(FrameError::Eof)));
    }
}
