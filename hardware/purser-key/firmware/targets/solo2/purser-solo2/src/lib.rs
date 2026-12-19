//! Purser Key on a SoloKeys Solo 2 **Hacker** (NXP LPC55S69, Cortex-M33): the Purser authenticator
//! (`purser-key-app`, unchanged) as one more app of the Solo 2 firmware, reached on its own CTAPHID vendor command,
//! with the key's touch button as its confirm and the computer as its screen. Test money only.
//!
//! **What this loses.** The Solo 2 has no display. The device still checks everything the Purser Key checks (the
//! terms are canonical and showable, the challenge is SHA-256("purser/approve/v1" ‖ terms_sha256) of exactly these
//! terms, the origin and RP, the PIN, the counter, a press at least 1.5 s after the request), but **what the person
//! reads is drawn by the host** (the Purser extension on the computer), not by the device. So "what you see is what
//! you sign" does not hold on this target: malware on that computer can show one payee and amount and have the key
//! sign other, well-formed terms. Purser still refuses terms that are not the proposal's (the challenge and the
//! server's own terms_sha256), so the key cannot be made to sign *for* a proposal it was not asked about; it can be
//! made to sign the wrong proposal's terms while the person reads the right one. A development key, never a CFO's.
//!
//! - [`HostShown`]: the [`Panel`] of a device without a screen: `show` draws nothing and reports the page as shown
//!   (the host's job), and starts the reading-time clock; `wait_for_press` is Trussed's user-presence request (the
//!   touch button, the LED breathing), timed on the Trussed uptime clock.
//! - [`PurserHid`]: the CTAPHID app on [`PURSER_COMMAND`]: the payload is the Purser Key's CTAP2-style message (a
//!   command byte, then CBOR), answered with a status byte, then CBOR, exactly as the emulator's framed stdio does.
//!   The Solo 2's own FIDO app keeps the standard CTAPHID CBOR command; browsers never reach Purser's.
//! - [`AAGUID`], [`ALGORITHMS`]: what the key says it is, and what it signs with (ML-DSA-65 and ES256; ML-DSA-87
//!   signing needs more stack than the LPC55S69's 272 KiB of contiguous RAM leaves, see ../README.md).
#![no_std]
#![forbid(unsafe_code)]
#![deny(missing_docs)]

use ctaphid_dispatch::app::{App, Command, Error, VendorCommand};
use heapless_bytes::BytesView;
use purser_key_app::authenticator::{Authenticator, Config};
use purser_key_app::ext::MlDsaClient;
use purser_key_app::panel::{Panel, Press};
use purser_key_core::render::{Footer, Page};
use purser_key_core::webauthn::{ES256, ML_DSA_65};
use trussed_core::mechanisms::P256;
use trussed_core::types::consent;
use trussed_core::{CryptoClient, FilesystemClient, ManagementClient, UiClient};

pub use purser_key_app::backend::{MlDsaBackend, MlDsaContext};
pub use purser_key_app::ext::MlDsaExtension;

/// The CTAPHID vendor command the Purser app answers (0x50; the Solo 2's admin app has 0x51 to 0x72, its secrets
/// app 0x70).
pub const PURSER_COMMAND: VendorCommand = VendorCommand::H50;

/// "Purser Key (Solo 2 Hacker, dev)": b7e32be4-9f7b-4120-affa-7eb8bafd3f2a (src/passkey/pqLegGuard.ts). Self-asserted
/// (attestation "none"): any device can claim it; Purser uses it to label the leg and to require `purser-uv`.
pub const AAGUID: [u8; 16] =
    [0xb7, 0xe3, 0x2b, 0xe4, 0x9f, 0x7b, 0x41, 0x20, 0xaf, 0xfa, 0x7e, 0xb8, 0xba, 0xfd, 0x3f, 0x2a];

/// What the key makes keys for: ML-DSA-65 and ES256, not ML-DSA-87.
pub const ALGORITHMS: &[i32] = &[ML_DSA_65, ES256];

/// How long the key waits for the touch (CTAP's usual 30 s).
pub const PRESS_TIMEOUT_MS: u32 = 30_000;

/// Runs a Trussed syscall to completion (the runner's service answers in the OS_EVENT interrupt).
macro_rules! tcall {
    ($e:expr) => {{
        match $e {
            Err(_) => Err(()),
            Ok(mut f) => loop {
                if let core::task::Poll::Ready(r) = f.poll() {
                    break r.map_err(|_| ());
                }
            },
        }
    }};
}

/// The panel of a key without a screen. See the crate's documentation for what that loses.
pub struct HostShown<U> {
    ui: U,
    asked_at_ms: Option<u64>,
}

impl<U: UiClient + ManagementClient> HostShown<U> {
    /// Over a Trussed client of its own (for the user-presence request and the clock).
    pub fn new(ui: U) -> Self {
        HostShown { ui, asked_at_ms: None }
    }

    fn now_ms(&mut self) -> Option<u64> {
        tcall!(self.ui.uptime()).ok().map(|r| r.uptime.as_millis() as u64)
    }
}

impl<U: UiClient + ManagementClient> Panel for HostShown<U> {
    /// Draws nothing. Reports the page as shown, because the host shows it; when the page asks for a press, the
    /// reading time starts now. Refuses (false) only if the clock cannot be read, so nothing is signed.
    fn show(&mut self, _page: &Page<'_, '_>, footer: Footer) -> bool {
        match footer {
            Footer::PressToSign | Footer::PressToConfirm => {
                self.asked_at_ms = self.now_ms();
                self.asked_at_ms.is_some()
            }
            _ => {
                self.asked_at_ms = None;
                true
            }
        }
    }

    /// Trussed's user-presence request: the LED breathes until the touch button is pressed or the time runs out. A
    /// touch held from before the request does not count (the board's `begin_button_request`). `ms_after_shown` is
    /// measured from the request, so the core's 1.5 s reading time is time the host had to show the terms.
    fn wait_for_press(&mut self, timeout_ms: u32) -> Press {
        let Some(asked) = self.asked_at_ms.take() else { return Press::Cancelled };
        let r = tcall!(self.ui.confirm_user_present(timeout_ms));
        match r.map(|r| r.result) {
            Ok(Ok(())) => match self.now_ms() {
                Some(now) => {
                    Press::Pressed { ms_after_shown: now.saturating_sub(asked).min(u64::from(u32::MAX)) as u32 }
                }
                None => Press::Cancelled,
            },
            Ok(Err(consent::Error::TimedOut)) => Press::TimedOut,
            _ => Press::Cancelled,
        }
    }
}

/// The Purser app as a CTAPHID app.
pub struct PurserHid<C, U: UiClient + ManagementClient> {
    auth: Authenticator<'static, C, HostShown<U>>,
}

/// The configuration of a Solo 2 for this Purser RP and these origins.
pub fn config(rp_id: &'static str, origins: &'static [&'static str]) -> Config<'static> {
    Config { algorithms: ALGORITHMS, aaguid: AAGUID, rp_id, origins, press_timeout_ms: PRESS_TIMEOUT_MS }
}

impl<C, U> PurserHid<C, U>
where
    C: CryptoClient + FilesystemClient + P256 + MlDsaClient,
    U: UiClient + ManagementClient,
{
    /// The app: `client` has the Purser ML-DSA backend; `ui` is a second client for the button and the clock.
    pub fn new(client: C, ui: U, config: Config<'static>) -> Self {
        // Built inside RTIC's `init`, where a Trussed syscall never returns: no storage access here (the idle
        // screen's counter read hung the first flashed key with USB attached but unanswered, 19 Dec 2026).
        PurserHid { auth: Authenticator::new_without_idle(client, HostShown::new(ui), config) }
    }
}

impl<C, U> App<'static> for PurserHid<C, U>
where
    C: CryptoClient + FilesystemClient + P256 + MlDsaClient,
    U: UiClient + ManagementClient,
{
    fn commands(&self) -> &'static [Command] {
        &[Command::Vendor(PURSER_COMMAND)]
    }

    fn call(&mut self, command: Command, request: &[u8], response: &mut BytesView) -> Result<(), Error> {
        if command != Command::Vendor(PURSER_COMMAND) {
            return Err(Error::InvalidCommand);
        }
        // The answer is written in place (no second 7,609-byte buffer on the stack under the ML-DSA signer).
        response.resize_to_capacity();
        let n = self.auth.call(request, response.as_mut_slice());
        response.truncate(n);
        Ok(())
    }
}
