//! The ML-DSA backend: runs inside the Trussed service, beside the keystore, and answers [`MlDsaExtension`]
//! requests. A key is a 32-byte FIPS 204 seed, stored by the keystore as an internal, sensitive, locally generated,
//! non-serializable secret (no Trussed call returns or wraps it), with its algorithm in the first byte. It is
//! expanded only for one key generation or one signature, and every copy is wiped.

use purser_key_core::mldsa;
use purser_key_core::webauthn::{ML_DSA_65, ML_DSA_87};
use rand_core::RngCore;
use trussed::backend::Backend;
use trussed::key::{Flags, Info, Kind, Secrecy};
use trussed::platform::Platform;
use trussed::serde_extensions::ExtensionImpl;
use trussed::service::ServiceResources;
use trussed::store::Keystore;
use trussed::types::CoreContext;
use trussed_core::types::{KeyId, Location, Message};
use trussed_core::Error;
use zeroize::Zeroize;

use crate::ext::{ChunkReply, GeneratedReply, MlDsaExtension, MlDsaReply, MlDsaRequest, ReadyReply, CHUNK};

/// The backend.
#[derive(Default)]
pub struct MlDsaBackend;

/// Its per-client state: the output buffer (a public key or a signature, never a secret), and the room the
/// expanded key pair takes while one signature is made ([`mldsa::Scratch`], wiped before the call returns), so that
/// on a board only libcrux's own working set is on the stack (measurements.json, `cortex_m33_qemu`). A runner with
/// many Trussed clients keeps one context for the client that has this backend, not one per client (about 12 KB).
pub struct MlDsaContext {
    out: [u8; mldsa::MAX_SIGNATURE],
    len: usize,
    scratch: mldsa::Scratch,
}

impl MlDsaContext {
    /// An empty context (`const`, for a `static` on a board).
    pub const fn new() -> Self {
        MlDsaContext { out: [0; mldsa::MAX_SIGNATURE], len: 0, scratch: mldsa::Scratch::new() }
    }
}

impl Default for MlDsaContext {
    fn default() -> Self {
        Self::new()
    }
}

impl Backend for MlDsaBackend {
    type Context = MlDsaContext;
}

const KIND: Kind = Kind::Symmetric(33);

fn tag(alg: i32) -> Option<u8> {
    match alg {
        ML_DSA_65 => Some(65),
        ML_DSA_87 => Some(87),
        _ => None,
    }
}

fn alg_of(tag: u8) -> Option<i32> {
    match tag {
        65 => Some(ML_DSA_65),
        87 => Some(ML_DSA_87),
        _ => None,
    }
}

/// Loads a seed: its algorithm and the 32 bytes (the caller wipes them).
fn load(ks: &impl Keystore, key: &KeyId) -> Result<(i32, [u8; 32]), Error> {
    let mut k = ks.load_key(Secrecy::Secret, Some(KIND), key)?;
    let r = match (k.material.len(), k.material.first().copied().and_then(alg_of)) {
        (33, Some(alg)) => {
            let mut seed = [0u8; 32];
            seed.copy_from_slice(&k.material[1..]);
            Ok((alg, seed))
        }
        _ => Err(Error::WrongKeyKind),
    };
    k.material.as_mut_slice().zeroize();
    r
}

impl ExtensionImpl<MlDsaExtension> for MlDsaBackend {
    fn extension_request<P: Platform>(
        &mut self,
        core_ctx: &mut CoreContext,
        ctx: &mut MlDsaContext,
        request: &MlDsaRequest,
        resources: &mut ServiceResources<P>,
    ) -> Result<MlDsaReply, Error> {
        let mut ks = resources.keystore(core_ctx.path.clone())?;
        let mut pk = [0u8; mldsa::MAX_PUBLIC_KEY];
        match request {
            MlDsaRequest::Generate(r) => {
                let t = tag(r.alg).ok_or(Error::MechanismNotAvailable)?;
                let mut material = [0u8; 33];
                material[0] = t;
                ks.rng().fill_bytes(&mut material[1..]);
                let info = Info { flags: Flags::LOCAL | Flags::SENSITIVE, kind: KIND };
                let stored = ks.store_key(Location::Internal, Secrecy::Secret, info, &material);
                let mut seed = [0u8; 32];
                seed.copy_from_slice(&material[1..]);
                material.zeroize();
                let key = stored?;
                let n = mldsa::public_key(r.alg, seed, &mut pk).map_err(|_| Error::FunctionFailed)?;
                seed.zeroize();
                ctx.out[..n].copy_from_slice(&pk[..n]);
                ctx.len = n;
                Ok(MlDsaReply::Generated(GeneratedReply { key, len: n as u16 }))
            }
            MlDsaRequest::PublicKey(r) => {
                let (alg, mut seed) = load(&ks, &r.key)?;
                let n = mldsa::public_key(alg, seed, &mut pk).map_err(|_| Error::FunctionFailed);
                seed.zeroize();
                let n = n?;
                ctx.out[..n].copy_from_slice(&pk[..n]);
                ctx.len = n;
                Ok(MlDsaReply::Ready(ReadyReply { alg, len: n as u16 }))
            }
            MlDsaRequest::Sign(r) => {
                let (alg, mut seed) = load(&ks, &r.key)?;
                let mut rnd = [0u8; 32];
                ks.rng().fill_bytes(&mut rnd);
                let n = mldsa::sign_with(alg, seed, &r.message, rnd, &mut ctx.scratch, &mut ctx.out)
                    .map_err(|_| Error::FunctionFailed);
                rnd.zeroize();
                // A faulted ML-DSA signature can leak the key: every signature is verified before it leaves
                // (hardware/purser-key/docs/06-threat-model-and-certification.md, section 2). Against a public key
                // derived again from the seed, not the one the signing run expanded, so a fault in that run's key
                // expansion is caught too.
                let pk_len = mldsa::public_key(alg, seed, &mut pk).map_err(|_| Error::FunctionFailed);
                seed.zeroize();
                let (n, pk_len) = (n?, pk_len?);
                if mldsa::verify(alg, &pk[..pk_len], &r.message, &ctx.out[..n]).is_err() {
                    ctx.out.zeroize();
                    ctx.len = 0;
                    return Err(Error::FunctionFailed);
                }
                ctx.len = n;
                Ok(MlDsaReply::Ready(ReadyReply { alg, len: n as u16 }))
            }
            MlDsaRequest::Read(r) => {
                let start = usize::from(r.offset);
                if start > ctx.len {
                    return Err(Error::InvalidSerializedRequest);
                }
                let end = (start + CHUNK).min(ctx.len);
                let data = Message::try_from(&ctx.out[start..end]).map_err(|_| Error::InternalError)?;
                Ok(MlDsaReply::Chunk(ChunkReply { data }))
            }
            MlDsaRequest::Delete(r) => {
                load(&ks, &r.key)?.1.zeroize();
                if !ks.delete_key(&r.key) {
                    return Err(Error::NoSuchKey);
                }
                Ok(MlDsaReply::Ready(ReadyReply { alg: 0, len: 0 }))
            }
        }
    }
}
