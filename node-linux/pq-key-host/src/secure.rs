//! Process hardening and the memory the seed lives in.
//!
//! At start: no core dumps (RLIMIT_CORE 0), not dumpable (PR_SET_DUMPABLE 0: another process of the same user can no
//! longer ptrace it or read /proc/<pid>/mem), no new privileges, and every page locked in RAM (mlockall MCL_CURRENT |
//! MCL_FUTURE): the seed, the expanded signing key and the stacks that touch them are never written to swap.
//! The seed and the expanded key sit in buffers this module owns, each mlock'd on its own as well, and are overwritten
//! (zeroize: volatile writes and a compiler fence) the moment the one signature is made.

use zeroize::Zeroize;

pub struct Hardening {
    pub memory_locked: bool,
}

pub fn harden_process() -> Hardening {
    unsafe {
        let zero = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
        libc::setrlimit(libc::RLIMIT_CORE, &zero);
        libc::prctl(libc::PR_SET_DUMPABLE, 0, 0, 0, 0);
        libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0);
        let memory_locked = libc::mlockall(libc::MCL_CURRENT | libc::MCL_FUTURE) == 0;
        Hardening { memory_locked }
    }
}

/// A fixed-size secret buffer on the heap, mlock'd, zeroized on drop.
pub struct Locked<const N: usize> {
    buf: Box<[u8; N]>,
    locked: bool,
}

impl<const N: usize> Locked<N> {
    pub fn new() -> Self {
        let buf = Box::new([0u8; N]);
        let locked = unsafe { libc::mlock(buf.as_ptr() as *mut u8 as *const libc::c_void, N) == 0 };
        Locked { buf, locked }
    }
    pub fn bytes(&self) -> &[u8; N] {
        &self.buf
    }
    pub fn bytes_mut(&mut self) -> &mut [u8; N] {
        &mut self.buf
    }
}

impl<const N: usize> Default for Locked<N> {
    fn default() -> Self {
        Self::new()
    }
}

impl<const N: usize> Drop for Locked<N> {
    fn drop(&mut self) {
        self.buf.zeroize();
        if self.locked {
            unsafe {
                libc::munlock(self.buf.as_ptr() as *mut u8 as *const libc::c_void, N);
            }
        }
    }
}

/// Overwrites a stretch of the stack below the caller, where the signing code's temporaries were (best effort: Rust
/// gives no guarantee about where a callee put its locals, so this complements, not replaces, mlockall and zeroize).
#[inline(never)]
pub fn scrub_stack() {
    let mut area = [0u8; 64 * 1024];
    area.zeroize();
    std::hint::black_box(&area);
}

/// 32 bytes from the OS (getrandom(2)).
pub fn os_random32() -> Result<Locked<32>, String> {
    let mut l = Locked::<32>::new();
    getrandom::getrandom(l.bytes_mut()).map_err(|e| format!("getrandom: {e}"))?;
    Ok(l)
}
