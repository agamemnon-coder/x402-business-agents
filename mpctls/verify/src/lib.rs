// Purser's MPC-TLS presentation verifier (docs/security/mpc-tls.md). It does what TLSNotary's own verifier does and
// nothing more: the notary's signature over the attestation, the server's certificate chain to the given root and its
// signature over the handshake bound in the attestation, and every disclosed byte against the notary-signed
// commitments. It decides nothing: which notary key, which server name and which fields count is Purser's policy, in
// src/proof/mpcTls.ts, over the JSON this returns. Bytes the prover did not disclose come back as zero and are listed
// as not authenticated.

use serde_json::{json, Value};
use tlsn_attestation::{
    presentation::{Presentation, PresentationOutput},
    CryptoProvider,
};
use tlsn_core::webpki::{CertificateDer, RootCertStore, ServerCertVerifier};

#[cfg(target_arch = "wasm32")]
mod wasm;

/// The largest presentation accepted (a bank answer of a few kB makes one of about 10 kB).
pub const MAX_PRESENTATION_BYTES: usize = 1 << 20;

fn ranges(set: &tlsn_core::transcript::PartialTranscript, sent: bool) -> Vec<[usize; 2]> {
    let idx = if sent { set.sent_authed() } else { set.received_authed() };
    idx.iter().map(|r| [r.start, r.end]).collect()
}

fn hex(bytes: &[u8]) -> String {
    const H: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push(H[(b >> 4) as usize] as char);
        s.push(H[(b & 15) as usize] as char);
    }
    s
}

/// Verifies a bincode presentation against one root certificate (DER). Ok: what it proves, as JSON; Err: why not.
pub fn verify(presentation: &[u8], root_der: &[u8]) -> Result<Value, String> {
    if presentation.len() > MAX_PRESENTATION_BYTES {
        return Err(format!("presentation is {} bytes, over the {} accepted", presentation.len(), MAX_PRESENTATION_BYTES));
    }
    let p: Presentation = bincode::deserialize(presentation).map_err(|e| format!("not a TLSNotary presentation: {e}"))?;
    let key = p.verifying_key().clone();
    let roots = RootCertStore { roots: vec![CertificateDer(root_der.to_vec())] };
    let cert = ServerCertVerifier::new(&roots).map_err(|e| format!("root certificate refused: {e}"))?;
    let provider = CryptoProvider { cert, ..Default::default() };
    let PresentationOutput { server_name, connection_info, transcript, extensions, .. } =
        p.verify(&provider).map_err(|e| format!("presentation does not verify: {e}"))?;
    let t = transcript.ok_or("the presentation discloses no transcript")?;
    Ok(json!({
        "ok": true,
        "notary_key": { "alg": key.alg.to_string(), "hex": hex(&key.data) },
        "server_name": server_name.map(|s| s.to_string()),
        "time": connection_info.time,
        "tls_version": format!("{:?}", connection_info.version),
        "sent_len": t.len_sent(),
        "recv_len": t.len_received(),
        "sent_hex": hex(t.sent_unsafe(t.len_sent()).map_err(|e| e.to_string())?.as_slice()),
        "recv_hex": hex(t.received_unsafe(t.len_received()).map_err(|e| e.to_string())?.as_slice()),
        "sent_authed": ranges(&t, true),
        "recv_authed": ranges(&t, false),
        "extensions": extensions.len(),
    }))
}

/// The same answer as text, {ok: false, reason} on refusal: what the WebAssembly face returns.
pub fn verify_json(presentation: &[u8], root_der: &[u8]) -> String {
    match verify(presentation, root_der) {
        Ok(v) => v.to_string(),
        Err(reason) => json!({ "ok": false, "reason": reason }).to_string(),
    }
}
