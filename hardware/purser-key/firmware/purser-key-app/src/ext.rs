//! The Purser ML-DSA extension of Trussed: the syscalls an app uses to make and use ML-DSA keys that stay inside the
//! Trussed service's keystore, as its P-256 keys do.
//!
//! Why an extension, and why chunks: Trussed 0.2 has no ML-DSA mechanism (trussed-core 0.2.3 has a feature for
//! ML-DSA-44 only), and its interchange buffers are sized for classical keys: a serde-extension reply carries at
//! most `MAX_MESSAGE_LENGTH + 2 * MAX_SHORT_DATA_LENGTH` = 1280 bytes, and `Reply::Sign` at most 1024. An ML-DSA-87
//! public key is 2592 bytes and a signature 4627. So `Generate`, `PublicKey` and `Sign` leave their output in the
//! backend's per-client buffer, and the app reads it with `Read` in chunks of at most [`CHUNK`] bytes. Only public
//! keys and signatures ever pass through it; the seed never leaves the keystore.

use serde::{Deserialize, Serialize};
use trussed_core::serde_extensions::{Extension, ExtensionClient, ExtensionResult};
use trussed_core::types::{KeyId, Message};
use trussed_core::Error;

/// The extension.
pub struct MlDsaExtension;

impl Extension for MlDsaExtension {
    type Request = MlDsaRequest;
    type Reply = MlDsaReply;
}

/// The largest chunk `Read` returns.
pub const CHUNK: usize = 1024;

/// A request.
#[derive(Debug, Serialize, Deserialize)]
#[allow(clippy::large_enum_variant)] // serialized by Trussed; never boxed in no_std
pub enum MlDsaRequest {
    /// Makes a seed in the keystore (internal, secret, never serializable); its public key goes to the buffer.
    Generate(GenerateRequest),
    /// Puts the public key of a stored seed in the buffer.
    PublicKey(PublicKeyRequest),
    /// Signs a message (at most 1024 bytes) with a stored seed; the signature goes to the buffer.
    Sign(SignRequest),
    /// Reads the buffer from an offset.
    Read(ReadRequest),
    /// Deletes a stored seed.
    Delete(DeleteRequest),
}

/// Makes a key.
#[derive(Debug, Serialize, Deserialize)]
pub struct GenerateRequest {
    /// -49 (ML-DSA-65) or -50 (ML-DSA-87).
    pub alg: i32,
}
/// The public key of a key.
#[derive(Debug, Serialize, Deserialize)]
pub struct PublicKeyRequest {
    /// The key.
    pub key: KeyId,
}
/// Signs.
#[derive(Debug, Serialize, Deserialize)]
pub struct SignRequest {
    /// The key.
    pub key: KeyId,
    /// The message (authenticatorData ‖ clientDataHash).
    pub message: Message,
}
/// Reads the output buffer.
#[derive(Debug, Serialize, Deserialize)]
pub struct ReadRequest {
    /// Offset into the buffer.
    pub offset: u16,
}
/// Deletes a key.
#[derive(Debug, Serialize, Deserialize)]
pub struct DeleteRequest {
    /// The key.
    pub key: KeyId,
}

/// A reply.
#[derive(Debug, Serialize, Deserialize)]
#[allow(clippy::large_enum_variant)] // serialized by Trussed; never boxed in no_std
pub enum MlDsaReply {
    /// A key was made; its public key is in the buffer.
    Generated(GeneratedReply),
    /// The buffer holds `len` bytes.
    Ready(ReadyReply),
    /// Bytes of the buffer.
    Chunk(ChunkReply),
}

/// A key was made.
#[derive(Debug, Serialize, Deserialize)]
pub struct GeneratedReply {
    /// Its id in the keystore.
    pub key: KeyId,
    /// The public key's length, in the buffer.
    pub len: u16,
}
/// The buffer is ready.
#[derive(Debug, Serialize, Deserialize)]
pub struct ReadyReply {
    /// Its algorithm (for PublicKey and Sign).
    pub alg: i32,
    /// Its length.
    pub len: u16,
}
/// A chunk.
#[derive(Debug, Serialize, Deserialize)]
pub struct ChunkReply {
    /// At most [`CHUNK`] bytes.
    pub data: Message,
}

macro_rules! wire {
    ($req:ident, $reply:ident, $($rq:ident => $rp:ident),*) => {
        $(impl From<$rq> for MlDsaRequest {
            fn from(r: $rq) -> Self { MlDsaRequest::$req(r) }
        })*
        $(impl TryFrom<MlDsaReply> for $rp {
            type Error = Error;
            fn try_from(r: MlDsaReply) -> Result<Self, Error> {
                match r { MlDsaReply::$reply(r) => Ok(r), _ => Err(Error::InternalError) }
            }
        })*
    };
}
wire!(Generate, Generated, GenerateRequest => GeneratedReply);
wire!(PublicKey, Ready, PublicKeyRequest => ReadyReply);
wire!(Read, Chunk, ReadRequest => ChunkReply);
impl From<SignRequest> for MlDsaRequest {
    fn from(r: SignRequest) -> Self {
        MlDsaRequest::Sign(r)
    }
}
impl From<DeleteRequest> for MlDsaRequest {
    fn from(r: DeleteRequest) -> Self {
        MlDsaRequest::Delete(r)
    }
}

/// The client side.
pub trait MlDsaClient: ExtensionClient<MlDsaExtension> {
    /// Makes a key.
    fn mldsa_generate(&mut self, alg: i32) -> ExtensionResult<'_, MlDsaExtension, GeneratedReply, Self> {
        self.extension(GenerateRequest { alg })
    }
    /// Puts a key's public key in the buffer.
    fn mldsa_public_key(&mut self, key: KeyId) -> ExtensionResult<'_, MlDsaExtension, ReadyReply, Self> {
        self.extension(PublicKeyRequest { key })
    }
    /// Signs into the buffer.
    fn mldsa_sign(&mut self, key: KeyId, message: Message) -> ExtensionResult<'_, MlDsaExtension, ReadyReply, Self> {
        self.extension(SignRequest { key, message })
    }
    /// Reads the buffer.
    fn mldsa_read(&mut self, offset: u16) -> ExtensionResult<'_, MlDsaExtension, ChunkReply, Self> {
        self.extension(ReadRequest { offset })
    }
    /// Deletes a key.
    fn mldsa_delete(&mut self, key: KeyId) -> ExtensionResult<'_, MlDsaExtension, ReadyReply, Self> {
        self.extension(DeleteRequest { key })
    }
}

impl<C: ExtensionClient<MlDsaExtension>> MlDsaClient for C {}
