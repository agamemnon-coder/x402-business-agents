//! CTAPHID (CTAP 2.1, 11.2.4): a message is an initialisation packet (channel id 4, command with bit 7 set 1, byte
//! count 2 big-endian, 57 data bytes) and continuation packets (channel id 4, sequence 0..=127, 59 data bytes), each
//! one 64-byte HID report. The largest message is 57 + 128 × 59 = 7609 bytes. Everything from the host is data: a
//! wrong sequence, a length over the maximum, another channel mid-message or a continuation without a start is an
//! error frame, never a half-read message handed on.

pub const REPORT: usize = 64;
pub const INIT_DATA: usize = REPORT - 7;
pub const CONT_DATA: usize = REPORT - 5;
pub const MAX_MESSAGE: usize = INIT_DATA + 128 * CONT_DATA;
pub const BROADCAST: u32 = 0xffff_ffff;

/// Commands (with bit 7 set, as on the wire).
pub const PING: u8 = 0x81;
pub const MSG: u8 = 0x83;
pub const INIT: u8 = 0x86;
pub const WINK: u8 = 0x88;
pub const CBOR: u8 = 0x90;
pub const CANCEL: u8 = 0x91;
pub const KEEPALIVE: u8 = 0xbb;
pub const ERROR: u8 = 0xbf;
/// The Purser authenticator's vendor command (0x50 in the vendor range 0x40..=0x7f), as on the Solo 2 target.
pub const PURSER_VENDOR: u8 = 0x80 | 0x50;

/// CTAPHID error codes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Error {
    InvalidCmd = 0x01,
    InvalidLen = 0x03,
    InvalidSeq = 0x04,
    ChannelBusy = 0x06,
    InvalidChannel = 0x0b,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Event<'a> {
    /// Nothing complete yet.
    Pending,
    /// One whole message on one channel.
    Message { cid: u32, cmd: u8, data: &'a [u8] },
    /// Answer this channel with an ERROR frame carrying the code; the half-read message is dropped.
    Fail { cid: u32, error: Error },
}

/// Reassembles one message at a time, into a fixed buffer.
pub struct Assembler {
    buf: [u8; MAX_MESSAGE],
    cid: u32,
    cmd: u8,
    need: usize,
    have: usize,
    next_seq: u8,
    busy: bool,
}

impl Default for Assembler {
    fn default() -> Self {
        Self::new()
    }
}

impl Assembler {
    pub const fn new() -> Self {
        Self { buf: [0; MAX_MESSAGE], cid: 0, cmd: 0, need: 0, have: 0, next_seq: 0, busy: false }
    }

    /// Drop whatever is half-read (a timeout, a cancel, a USB reset).
    pub fn reset(&mut self) {
        self.busy = false;
        self.have = 0;
        self.need = 0;
        self.buf.iter_mut().for_each(|b| *b = 0);
    }

    pub fn push(&mut self, report: &[u8; REPORT]) -> Event<'_> {
        let cid = u32::from_be_bytes([report[0], report[1], report[2], report[3]]);
        let b4 = report[4];
        if b4 & 0x80 != 0 {
            // An initialisation packet.
            if self.busy && cid != self.cid {
                return Event::Fail { cid, error: Error::ChannelBusy };
            }
            if cid == 0 || (cid == BROADCAST && b4 != INIT) {
                return Event::Fail { cid, error: Error::InvalidChannel };
            }
            let len = usize::from(u16::from_be_bytes([report[5], report[6]]));
            if len > MAX_MESSAGE {
                self.reset();
                return Event::Fail { cid, error: Error::InvalidLen };
            }
            self.cid = cid;
            self.cmd = b4;
            self.need = len;
            let take = len.min(INIT_DATA);
            self.buf[..take].copy_from_slice(&report[7..7 + take]);
            self.have = take;
            self.next_seq = 0;
            self.busy = self.have < self.need;
            if !self.busy {
                return Event::Message { cid, cmd: b4, data: &self.buf[..self.need] };
            }
            return Event::Pending;
        }
        // A continuation packet.
        if !self.busy {
            return Event::Fail { cid, error: Error::InvalidSeq };
        }
        if cid != self.cid {
            return Event::Fail { cid, error: Error::ChannelBusy };
        }
        if b4 != self.next_seq || b4 > 127 {
            let c = self.cid;
            self.reset();
            return Event::Fail { cid: c, error: Error::InvalidSeq };
        }
        let take = (self.need - self.have).min(CONT_DATA);
        self.buf[self.have..self.have + take].copy_from_slice(&report[5..5 + take]);
        self.have += take;
        self.next_seq += 1;
        if self.have == self.need {
            self.busy = false;
            return Event::Message { cid: self.cid, cmd: self.cmd, data: &self.buf[..self.need] };
        }
        Event::Pending
    }
}

/// The reports that carry one answer: an initialisation packet, then continuations. `None` if it is too long.
pub fn frames(cid: u32, cmd: u8, data: &[u8]) -> Option<Frames<'_>> {
    if data.len() > MAX_MESSAGE || u16::try_from(data.len()).is_err() {
        return None;
    }
    Some(Frames { cid, cmd, data, sent: 0, seq: None })
}

pub struct Frames<'a> {
    cid: u32,
    cmd: u8,
    data: &'a [u8],
    sent: usize,
    seq: Option<u8>,
}

impl Iterator for Frames<'_> {
    type Item = [u8; REPORT];
    fn next(&mut self) -> Option<[u8; REPORT]> {
        let mut r = [0u8; REPORT];
        r[..4].copy_from_slice(&self.cid.to_be_bytes());
        match self.seq {
            None => {
                r[4] = self.cmd;
                r[5..7].copy_from_slice(&(self.data.len() as u16).to_be_bytes());
                let take = self.data.len().min(INIT_DATA);
                r[7..7 + take].copy_from_slice(&self.data[..take]);
                self.sent = take;
                self.seq = Some(0);
                Some(r)
            }
            Some(s) if self.sent < self.data.len() => {
                r[4] = s;
                let take = (self.data.len() - self.sent).min(CONT_DATA);
                r[5..5 + take].copy_from_slice(&self.data[self.sent..self.sent + take]);
                self.sent += take;
                self.seq = Some(s + 1);
                Some(r)
            }
            Some(_) => None,
        }
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec::Vec;

    fn roundtrip(len: usize) {
        let data: Vec<u8> = (0..len).map(|i| (i * 7 + 3) as u8).collect();
        let mut a = Assembler::new();
        let mut got = None;
        for f in frames(0x0102_0304, CBOR, &data).unwrap() {
            if let Event::Message { cid, cmd, data } = a.push(&f) {
                got = Some((cid, cmd, data.to_vec()));
            }
        }
        assert_eq!(got, Some((0x0102_0304, CBOR, data)), "length {len}");
    }

    #[test]
    fn every_length_round_trips_up_to_the_maximum() {
        for len in [0, 1, 56, 57, 58, 115, 116, 117, 1000, MAX_MESSAGE] {
            roundtrip(len);
        }
        assert_eq!(MAX_MESSAGE, 7609);
        assert!(frames(1, CBOR, &[0u8; MAX_MESSAGE + 1]).is_none());
    }

    #[test]
    fn refuses_a_wrong_sequence_another_channel_a_stray_continuation_and_an_oversized_length() {
        let data = [9u8; 200];
        let f: Vec<[u8; REPORT]> = frames(5, CBOR, &data).unwrap().collect();
        let mut a = Assembler::new();
        assert_eq!(a.push(&f[0]), Event::Pending);
        // Another channel starts while channel 5 is mid-message: busy.
        let other: Vec<[u8; REPORT]> = frames(6, CBOR, &data).unwrap().collect();
        assert_eq!(a.push(&other[0]), Event::Fail { cid: 6, error: Error::ChannelBusy });
        // Sequence 1 before 0: the half-read message is dropped.
        assert_eq!(a.push(&f[2]), Event::Fail { cid: 5, error: Error::InvalidSeq });
        assert_eq!(a.push(&f[1]), Event::Fail { cid: 5, error: Error::InvalidSeq });
        let mut big = [0u8; REPORT];
        big[..4].copy_from_slice(&7u32.to_be_bytes());
        big[4] = CBOR;
        big[5..7].copy_from_slice(&(MAX_MESSAGE as u16 + 1).to_be_bytes());
        assert_eq!(a.push(&big), Event::Fail { cid: 7, error: Error::InvalidLen });
        let mut bc = [0u8; REPORT];
        bc[..4].copy_from_slice(&BROADCAST.to_be_bytes());
        bc[4] = CBOR;
        assert_eq!(a.push(&bc), Event::Fail { cid: BROADCAST, error: Error::InvalidChannel });
    }

    #[test]
    fn the_purser_vendor_command_is_in_the_vendor_range() {
        assert_eq!(PURSER_VENDOR, 0xd0);
        assert!((0x40..=0x7f).contains(&(PURSER_VENDOR & 0x7f)));
    }
}
