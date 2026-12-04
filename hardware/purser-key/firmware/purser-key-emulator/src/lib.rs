//! The Purser Key emulator: the firmware's authenticator (`purser-key-app`) on the firmware's Trussed service, on a
//! computer. What differs from the device is only what a computer cannot be: the TRNG is the operating system's, the
//! storage is Trussed's RAM (or a directory) instead of internal flash, the panel is a frame buffer written as PNG,
//! and the confirm button is a message from whoever drives the emulator. **It is software**: it proves the logic
//! (what is checked, drawn and signed, and what is refused), not the isolation a secure element and a trusted path
//! give (hardware/purser-key/docs, docs/security/purser-key.md).
//!
//! Test money only.

pub mod png;

use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use purser_key_app::authenticator::{Authenticator, Config, ALL_ALGORITHMS};
use purser_key_app::backend::{MlDsaBackend, MlDsaContext};
use purser_key_app::ext::MlDsaExtension;
use purser_key_app::panel::{Panel, Press};
use purser_key_core::approval::View;
use purser_key_core::render::{self, Footer, Framebuffer, Geometry, Page};
use trussed::backend::BackendId;
use trussed::pipe::TrussedChannel;
use trussed::platform::{Platform, UserInterface};
use trussed::serde_extensions::{ExtensionDispatch, ExtensionId, ExtensionImpl};
use trussed::service::ServiceResources;
use trussed::types::Context;
use trussed::virt::{self, StoreConfig};
use trussed_core::api::{reply, request};
use trussed_core::Error;

/// The emulator's AAGUID: Purser Key **emulator** (software). The device gets its own, so a server can tell them
/// apart (src/passkey/pqLegGuard.ts PURSER_PQ_AAGUIDS holds both once the device exists).
pub const AAGUID: [u8; 16] =
    [0x6c, 0x1a, 0x7e, 0x4d, 0x2f, 0x83, 0x4b, 0x95, 0xa0, 0xd7, 0x5e, 0x9c, 0x3b, 0x18, 0xf2, 0xa6];

/// The backends the runner offers.
#[derive(Debug, Clone, Copy)]
pub enum Backend {
    /// The Purser ML-DSA backend.
    MlDsa,
}

/// The extensions the runner offers, with their ids.
#[derive(Debug, Clone, Copy)]
pub enum Ext {
    /// The Purser ML-DSA extension (id 0).
    MlDsa,
}

impl From<Ext> for u8 {
    fn from(_: Ext) -> u8 {
        0
    }
}

impl TryFrom<u8> for Ext {
    type Error = Error;
    fn try_from(v: u8) -> Result<Self, Error> {
        match v {
            0 => Ok(Ext::MlDsa),
            _ => Err(Error::InternalError),
        }
    }
}

/// The dispatch: Trussed's core mechanisms, and the ML-DSA backend for the extension.
#[derive(Default)]
pub struct Dispatch {
    mldsa: MlDsaBackend,
}

/// Per-client backend state.
#[derive(Default)]
pub struct DispatchContext {
    mldsa: MlDsaContext,
}

impl ExtensionDispatch for Dispatch {
    type BackendId = Backend;
    type Context = DispatchContext;
    type ExtensionId = Ext;

    fn extension_request<P: Platform>(
        &mut self,
        _backend: &Backend,
        _extension: &Ext,
        ctx: &mut Context<DispatchContext>,
        request: &request::SerdeExtension,
        resources: &mut ServiceResources<P>,
    ) -> Result<reply::SerdeExtension, Error> {
        ExtensionImpl::<MlDsaExtension>::extension_request_serialized(
            &mut self.mldsa,
            &mut ctx.core,
            &mut ctx.backends.mldsa,
            request,
            resources,
        )
    }
}

impl ExtensionId<MlDsaExtension> for Dispatch {
    type Id = Ext;
    const ID: Ext = Ext::MlDsa;
}

/// No Trussed UI: the panel and the button are the app's ([`Panel`]).
pub struct NoUi;
impl UserInterface for NoUi {}

/// The emulator's Trussed platform: the OS's random numbers, Trussed's virtual store.
pub struct EmuPlatform<'a> {
    rng: rand_core::OsRng,
    store: virt::Store<'a>,
    ui: NoUi,
}

impl<'a> Platform for EmuPlatform<'a> {
    type R = rand_core::OsRng;
    type S = virt::Store<'a>;
    type UI = NoUi;
    fn rng(&mut self) -> &mut Self::R {
        &mut self.rng
    }
    fn store(&self) -> Self::S {
        self.store
    }
    fn user_interface(&mut self) -> &mut Self::UI {
        &mut self.ui
    }
}

/// The Trussed client the app gets.
pub type Client<'a> = virt::Client<'a, Dispatch>;

const BACKENDS: &[BackendId<Backend>] = &[BackendId::Custom(Backend::MlDsa), BackendId::Core];

/// Runs `f` with a Trussed client on a service with the emulator's platform; `state_dir` keeps the internal store
/// on disk (credentials, counter, PIN) between runs, else it lives in RAM.
pub fn with_client<R>(state_dir: Option<std::path::PathBuf>, f: impl FnOnce(Client<'_>) -> R) -> R {
    let mut cfg = StoreConfig::ram();
    if let Some(dir) = state_dir {
        cfg.internal = virt::StorageConfig::filesystem(dir.join("internal.littlefs"));
    }
    cfg.with_store(|store| {
        let platform = EmuPlatform { rng: rand_core::OsRng, store, ui: NoUi };
        let channel = TrussedChannel::new();
        let (requester, responder) = channel.split().expect("a fresh channel");
        let mut runner = virt::Runner::new();
        runner.add_endpoint(responder, "purser-key", BACKENDS);
        let client = Client::new(requester, runner.syscall(), None);
        runner.run(platform, Dispatch::default(), || f(client))
    })
}

/// What the person does at the device.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Finger {
    /// Presses confirm. `after_ms`: on the emulator's simulated clock, the press comes this long after the screen
    /// was drawn; `None`: measured on the real clock.
    Press {
        /// Simulated delay since the refresh.
        after_ms: Option<u32>,
    },
    /// Presses cancel.
    Cancel,
}

/// A screen refresh, as the emulator reports it.
pub struct Refresh<'a> {
    /// `payment`, `binding`, `newkey`, `signin`, `refused` or `idle`.
    pub kind: &'static str,
    /// The footer.
    pub footer: Footer,
    /// The refusal reason, for `refused`.
    pub reason: Option<&'a str>,
    /// The frame buffer.
    pub frame: &'a Framebuffer,
}

/// The emulated panel: a frame buffer per refresh, reported to `sink`, and the button fed by `fingers`.
pub struct EmuPanel<F: FnMut(&Refresh<'_>)> {
    geometry: Geometry,
    fingers: Receiver<Finger>,
    sink: F,
    shown_at: Instant,
}

impl<F: FnMut(&Refresh<'_>)> EmuPanel<F> {
    /// A panel of this geometry.
    pub fn new(geometry: Geometry, fingers: Receiver<Finger>, sink: F) -> Self {
        EmuPanel { geometry, fingers, sink, shown_at: Instant::now() }
    }
}

/// The kind name of a page.
pub fn page_kind(page: &Page<'_, '_>) -> &'static str {
    match page {
        Page::Approval(View::Payment(_)) => "payment",
        Page::Approval(View::Binding(_)) => "binding",
        Page::NewKey { .. } => "newkey",
        Page::SignIn { .. } => "signin",
        Page::Refused { .. } => "refused",
        Page::Idle { .. } => "idle",
    }
}

impl<F: FnMut(&Refresh<'_>)> Panel for EmuPanel<F> {
    fn show(&mut self, page: &Page<'_, '_>, footer: Footer) -> bool {
        let mut fb = Framebuffer::new(self.geometry);
        if render::draw(&mut fb, self.geometry, page, footer).is_err() {
            return false;
        }
        // A press queued before this refresh is not a confirmation of this screen.
        while self.fingers.try_recv().is_ok() {}
        self.shown_at = Instant::now();
        let reason = match page {
            Page::Refused { reason } => Some(*reason),
            _ => None,
        };
        (self.sink)(&Refresh { kind: page_kind(page), footer, reason, frame: &fb });
        true
    }

    fn wait_for_press(&mut self, timeout_ms: u32) -> Press {
        match self.fingers.recv_timeout(Duration::from_millis(u64::from(timeout_ms))) {
            Ok(Finger::Press { after_ms: Some(ms) }) => Press::Pressed { ms_after_shown: ms },
            Ok(Finger::Press { after_ms: None }) => {
                Press::Pressed { ms_after_shown: self.shown_at.elapsed().as_millis().min(u128::from(u32::MAX)) as u32 }
            }
            Ok(Finger::Cancel) => Press::Cancelled,
            Err(RecvTimeoutError::Timeout) | Err(RecvTimeoutError::Disconnected) => Press::TimedOut,
        }
    }
}

/// The emulator's configuration.
pub struct EmuConfig {
    /// The Purser RP.
    pub rp_id: String,
    /// Allowed origins.
    pub origins: Vec<String>,
    /// How long to wait for a press.
    pub press_timeout_ms: u32,
}

/// Runs the authenticator: `requests` gives CTAP requests, `answer` takes each answer.
pub fn run<F: FnMut(&Refresh<'_>)>(
    cfg: &EmuConfig,
    geometry: Geometry,
    state_dir: Option<std::path::PathBuf>,
    fingers: Receiver<Finger>,
    sink: F,
    requests: Receiver<Vec<u8>>,
    mut answer: impl FnMut(&[u8]),
) {
    let origins: Vec<&str> = cfg.origins.iter().map(String::as_str).collect();
    with_client(state_dir, |client| {
        let config = Config {
            algorithms: ALL_ALGORITHMS,
            aaguid: AAGUID,
            rp_id: &cfg.rp_id,
            origins: &origins,
            press_timeout_ms: cfg.press_timeout_ms,
        };
        let mut auth = Authenticator::new(client, EmuPanel::new(geometry, fingers, sink), config);
        let mut out = vec![0u8; purser_key_app::authenticator::MAX_MSG + 1];
        for req in requests {
            let n = auth.call(&req, &mut out);
            answer(&out[..n]);
        }
    })
}

/// The PNG of the approval screen the device draws for canonical `terms` (asked with their own challenge, from
/// `https://purser.example`), or why it refuses them.
pub fn approval_png(terms: &[u8], g: Geometry, scale: u32) -> Result<Vec<u8>, String> {
    use purser_key_core::approval::{self, Policy, Request};
    let challenge = approval::approval_challenge(&approval::terms_sha256(terms));
    let mut c = [0u8; 43];
    approval::b64url_32(&challenge, &mut c);
    let origin = "https://purser.example";
    let cdj = format!(
        r#"{{"type":"webauthn.get","challenge":"{}","origin":"{origin}","crossOrigin":false}}"#,
        std::str::from_utf8(&c).unwrap_or("")
    );
    let policy = Policy { rp_id: "purser.example", origins: &[origin] };
    let checked =
        approval::check(&Request { rp_id: "purser.example", terms, client_data_json: cdj.as_bytes() }, &policy)
            .map_err(|e| format!("{e:?}"))?;
    let mut fb = Framebuffer::new(g);
    let _ = render::draw(&mut fb, g, &Page::Approval(checked.view()), Footer::PressToSign);
    Ok(png::encode(&fb, scale))
}
