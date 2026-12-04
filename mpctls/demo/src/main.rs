// One MPC-TLS session for Purser's prototype (docs/security/mpc-tls.md), after TLSNotary's attestation example
// (crates/examples/attestation at v0.1.0-beta.1). The Purser prover and a notary jointly act as the TLS client to the
// local fake bank (scripts/mpc-tls/fakeBank.ts): neither holds the session keys alone. The prover asks for one transfer,
// the notary signs an attestation over commitments to the exchanged bytes, and the prover writes a presentation that
// discloses the request target, the Host header and four fields of the answer (id, status, amount, currency), never the
// Authorization header's value nor the rest of the answer. Test world only: a test CA, a fake bank, a fake token.
//
// Usage (the token comes from the environment, never argv):
//   PURSER_MPCTLS_FAKE_TOKEN=... purser-mpctls-demo <host> <port> <server-name> <ca.der> <transfer-id> \
//     <notary-key.hex> <out.presentation> <out.metrics.json>
// The notary key file holds 32 bytes of hex (a P-256 scalar) made for the run and thrown away.

use std::{
    env,
    future::IntoFuture,
    pin::Pin,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    task::{Context, Poll},
    time::Instant,
};

use anyhow::{Context as _, Result, anyhow, bail};
use futures::io::{AsyncReadExt as _, AsyncWriteExt as _};
use http_body_util::{BodyExt, Empty};
use hyper::{Request, body::Bytes};
use hyper_util::rt::TokioIo;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio_util::compat::{FuturesAsyncReadCompatExt, TokioAsyncReadCompatExt};

use tlsn::{
    Session,
    attestation::{
        Attestation, AttestationConfig, CryptoProvider,
        presentation::Presentation,
        request::{Request as AttestationRequest, RequestConfig},
        signing::{Secp256r1Signer, SignatureAlgId},
    },
    config::{
        prove::ProveConfig, prover::ProverConfig, tls::TlsClientConfig,
        tls_commit::mpc::MpcTlsConfig, verifier::VerifierConfig,
    },
    connection::{CertBinding, ConnectionInfo, HandshakeData, ServerName, TranscriptLength},
    prover::ProverOutput,
    transcript::{ContentType, TranscriptCommitConfig},
    verifier::{VerifierCommitStart, VerifierOutput},
    webpki::{CertificateDer, RootCertStore},
};
use tlsn_formats::{
    http::{BodyContent, DefaultHttpCommitter, HttpCommit, HttpTranscript},
    json::JsonValue,
};

/// What the prover may send and receive, set before the session (TLSNotary preprocesses for exactly this much).
const MAX_SENT: usize = 1 << 11;
const MAX_RECV: usize = 1 << 12;
/// The answer's fields a presentation discloses; every other byte of the answer stays hidden.
const DISCLOSED_FIELDS: [&str; 4] = ["id", "status", "amount", "currency"];

/// Counts the bytes each way on the prover's end of the prover-notary channel: every MPC message crosses it.
struct Counting<S> {
    inner: S,
    read: Arc<AtomicU64>,
    written: Arc<AtomicU64>,
}

impl<S: AsyncRead + Unpin> AsyncRead for Counting<S> {
    fn poll_read(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &mut ReadBuf<'_>) -> Poll<std::io::Result<()>> {
        let before = buf.filled().len();
        let r = Pin::new(&mut self.inner).poll_read(cx, buf);
        self.read.fetch_add((buf.filled().len() - before) as u64, Ordering::Relaxed);
        r
    }
}

impl<S: AsyncWrite + Unpin> AsyncWrite for Counting<S> {
    fn poll_write(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &[u8]) -> Poll<std::io::Result<usize>> {
        let r = Pin::new(&mut self.inner).poll_write(cx, buf);
        if let Poll::Ready(Ok(n)) = &r {
            self.written.fetch_add(*n as u64, Ordering::Relaxed);
        }
        r
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

/// Peak resident memory of this process (prover and notary together), from /proc, in kB.
fn peak_rss_kb() -> Option<u64> {
    let s = std::fs::read_to_string("/proc/self/status").ok()?;
    s.lines().find(|l| l.starts_with("VmHWM:"))?.split_whitespace().nth(1)?.parse().ok()
}

struct Args {
    host: String,
    port: u16,
    server_name: String,
    ca_der: Vec<u8>,
    transfer_id: String,
    notary_key: Vec<u8>,
    out_presentation: String,
    out_metrics: String,
    token: String,
}

fn args() -> Result<Args> {
    let a: Vec<String> = env::args().skip(1).collect();
    if a.len() != 8 {
        bail!("usage: purser-mpctls-demo <host> <port> <server-name> <ca.der> <transfer-id> <notary-key.hex> <out.presentation> <out.metrics.json>");
    }
    let token = env::var("PURSER_MPCTLS_FAKE_TOKEN").context("PURSER_MPCTLS_FAKE_TOKEN is not set")?;
    if !a[4].chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        bail!("transfer id must be [A-Za-z0-9_-]");
    }
    Ok(Args {
        host: a[0].clone(),
        port: a[1].parse()?,
        server_name: a[2].clone(),
        ca_der: std::fs::read(&a[3])?,
        transfer_id: a[4].clone(),
        notary_key: hex::decode(std::fs::read_to_string(&a[5])?.trim())?,
        out_presentation: a[6].clone(),
        out_metrics: a[7].clone(),
        token,
    })
}

#[tokio::main]
async fn main() -> Result<()> {
    let a = args()?;
    let (notary_socket, prover_socket) = tokio::io::duplex(1 << 23);
    let (read, written) = (Arc::new(AtomicU64::new(0)), Arc::new(AtomicU64::new(0)));
    let prover_socket = Counting { inner: prover_socket, read: read.clone(), written: written.clone() };

    let roots = RootCertStore { roots: vec![CertificateDer(a.ca_der.clone())] };
    let notary_roots = roots.clone();
    let key = a.notary_key.clone();
    let notary_task = tokio::spawn(async move { notary(notary_socket, notary_roots, &key).await });

    let t0 = Instant::now();
    let proved = prover(prover_socket, &a, roots).await;
    // A notary failure explains a prover failure (the prover then only sees the channel close): report it first.
    notary_task.await?.context("the notary")?;
    let (attestation, secrets, phases) = proved?;
    let total_ms = t0.elapsed().as_millis();

    // The presentation: what Purser shows a third party.
    let t1 = Instant::now();
    let transcript = HttpTranscript::parse(secrets.transcript())?;
    let mut b = secrets.transcript_proof_builder();
    let req = &transcript.requests[0];
    b.reveal_sent(req.without_data())?;
    b.reveal_sent(&req.request.target)?;
    for h in &req.headers {
        if h.name.as_str().eq_ignore_ascii_case("host") {
            b.reveal_sent(h)?;
        } else {
            b.reveal_sent(h.without_value())?;
        }
    }
    let resp = &transcript.responses[0];
    b.reveal_recv(resp.without_data())?;
    for h in &resp.headers {
        b.reveal_recv(h)?;
    }
    let body = resp.body.as_ref().ok_or(anyhow!("the bank's answer has no body"))?;
    let BodyContent::Json(json) = &body.content else { bail!("the bank's answer is not JSON") };
    let JsonValue::Object(obj) = &json.root else { bail!("the bank's answer is not a JSON object") };
    // The top-level structure is disclosed (braces, commas, every key), so a verifier sees each disclosed value in its
    // place (DECO's context integrity); a value not in DISCLOSED_FIELDS is hidden whole.
    b.reveal_recv(obj.without_pairs())?;
    for kv in &obj.elems {
        if DISCLOSED_FIELDS.iter().any(|f| kv.key == *f) {
            b.reveal_recv(kv)?;
        } else {
            b.reveal_recv(kv.without_value())?;
        }
    }
    for f in DISCLOSED_FIELDS {
        json.get(f).ok_or(anyhow!("the answer has no {f}"))?;
    }
    let proof = b.build()?;
    let provider = CryptoProvider::default();
    let mut pb = attestation.presentation_builder(&provider);
    pb.identity_proof(secrets.identity_proof()).transcript_proof(proof);
    let presentation: Presentation = pb.build()?;
    let bytes = bincode::serialize(&presentation)?;
    std::fs::write(&a.out_presentation, &bytes)?;
    let present_ms = t1.elapsed().as_millis();

    let metrics = serde_json::json!({
        "tlsn": "v0.1.0-beta.1",
        "mode": "MPC-TLS (TLS 1.2, ECDHE P-256, AES-128-GCM)",
        "server_name": a.server_name,
        "max_sent_bytes": MAX_SENT,
        "max_recv_bytes": MAX_RECV,
        "session_ms": total_ms,
        "phases_ms": phases,
        "presentation_ms": present_ms,
        "prover_to_notary_bytes": written.load(Ordering::Relaxed),
        "notary_to_prover_bytes": read.load(Ordering::Relaxed),
        "presentation_bytes": bytes.len(),
        "peak_rss_kb_prover_and_notary": peak_rss_kb(),
        "notary_key_alg": presentation.verifying_key().alg.to_string(),
        "notary_key_hex": hex::encode(&presentation.verifying_key().data),
    });
    std::fs::write(&a.out_metrics, serde_json::to_string_pretty(&metrics)?)?;
    println!("{}", serde_json::to_string_pretty(&metrics)?);
    Ok(())
}

async fn prover<S: AsyncWrite + AsyncRead + Send + Sync + Unpin + 'static>(
    socket: S,
    a: &Args,
    roots: RootCertStore,
) -> Result<(Attestation, tlsn::attestation::Secrets, serde_json::Value)> {
    let t = Instant::now();
    let session = Session::new(socket.compat());
    let (driver, mut handle) = session.split();
    let driver_task = tokio::spawn(driver);

    let prover = handle
        .new_prover(ProverConfig::builder().build()?)?
        .commit(MpcTlsConfig::builder().max_sent_data(MAX_SENT).max_recv_data(MAX_RECV).build()?)
        .await?;
    let setup_ms = t.elapsed().as_millis();

    let t = Instant::now();
    let tcp = tokio::net::TcpStream::connect((a.host.as_str(), a.port)).await?;
    tcp.set_nodelay(true)?;
    let (tls, prover) = prover.connect(
        TlsClientConfig::builder()
            .server_name(ServerName::Dns(a.server_name.clone().try_into()?))
            .root_store(roots)
            .build()?,
        tcp.compat(),
    )?;
    let prover_task = tokio::spawn(prover.into_future());
    let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(tls.compat())).await?;
    tokio::spawn(conn);
    let request = Request::builder()
        .uri(format!("/api/v1/transfers/{}", a.transfer_id))
        .header("Host", a.server_name.as_str())
        .header("Accept", "application/json")
        .header("Accept-Encoding", "identity")
        .header("Connection", "close")
        .header("Authorization", format!("Bearer {}", a.token))
        .body(Empty::<Bytes>::new())?;
    let response = sender.send_request(request).await.context("sending the request")?;
    let status = response.status();
    // Drain the body so the connection closes cleanly.
    let _ = response.into_body().collect().await.context("reading the answer's body")?;
    if !status.is_success() {
        bail!("the fake bank answered {status}");
    }
    let mut prover = prover_task.await?.context("the MPC-TLS connection")?;
    let online_ms = t.elapsed().as_millis();

    let t = Instant::now();
    let transcript = HttpTranscript::parse(prover.transcript())?;
    let mut builder = TranscriptCommitConfig::builder(prover.transcript());
    DefaultHttpCommitter::default().commit_transcript(&mut builder, &transcript)?;
    let commit = builder.build()?;
    let mut rb = RequestConfig::builder();
    // The notary signs with P-256 (TLSNotary's request default is secp256k1).
    rb.signature_alg(SignatureAlgId::SECP256R1).transcript_commit(commit);
    let request_config = rb.build()?;
    let mut pb = ProveConfig::builder(prover.transcript());
    if let Some(c) = request_config.transcript_commit() {
        pb.transcript_commit(c.clone());
    }
    let ProverOutput { transcript_commitments, transcript_secrets, .. } = prover.prove(&pb.build()?).await.context("proving")?;
    let prover_transcript = prover.transcript().clone();
    let tls_transcript = prover.tls_transcript().clone();
    prover.close().await.context("closing the prover")?;
    let prove_ms = t.elapsed().as_millis();

    let t = Instant::now();
    let mut ab = AttestationRequest::builder(&request_config);
    ab.server_name(ServerName::Dns(a.server_name.clone().try_into()?))
        .handshake_data(HandshakeData {
            certs: tls_transcript.server_cert_chain().ok_or(anyhow!("no server certificate chain"))?.to_vec(),
            sig: tls_transcript.server_signature().ok_or(anyhow!("no server signature"))?.clone(),
            binding: tls_transcript.certificate_binding().clone(),
        })
        .transcript(prover_transcript)
        .transcript_commitments(transcript_secrets, transcript_commitments);
    let (request, secrets) = ab.build(&CryptoProvider::default())?;
    handle.close();
    let mut socket = driver_task.await?.context("the prover's session driver")?;
    socket.write_all(&bincode::serialize(&request)?).await?;
    socket.close().await?;
    let mut att = Vec::new();
    socket.read_to_end(&mut att).await.context("reading the attestation")?;
    let attestation: Attestation = bincode::deserialize(&att).context("the notary's attestation")?;
    request.validate(&attestation, &CryptoProvider::default())?;
    let attest_ms = t.elapsed().as_millis();

    Ok((
        attestation,
        secrets,
        serde_json::json!({ "setup_preprocess": setup_ms, "tls_online": online_ms, "prove_commit": prove_ms, "attest": attest_ms }),
    ))
}

async fn notary<S: AsyncWrite + AsyncRead + Send + Sync + Unpin + 'static>(
    socket: S,
    roots: RootCertStore,
    key: &[u8],
) -> Result<()> {
    let session = Session::new(socket.compat());
    let (driver, mut handle) = session.split();
    let driver_task = tokio::spawn(driver);
    let verifier = match handle.new_verifier(VerifierConfig::builder().root_store(roots).build()?)?.commit().await? {
        VerifierCommitStart::Mpc(v) => v.accept().await?.run().await?,
        VerifierCommitStart::Proxy(v) => {
            v.reject(Some("this notary runs MPC-TLS only")).await?;
            bail!("proxy mode refused");
        }
    };
    let (VerifierOutput { transcript_commitments, .. }, verifier) = verifier.verify().await?.accept().await?;
    let tls = verifier.tls_transcript().clone();
    verifier.close().await?;
    let app_len = |records: &[tlsn::transcript::Record]| -> u32 {
        records.iter().filter(|r| matches!(r.typ, ContentType::ApplicationData)).map(|r| r.ciphertext.len() as u32).sum()
    };
    let (sent_len, recv_len) = (app_len(tls.sent()), app_len(tls.recv()));
    handle.close();
    let mut socket = driver_task.await??;
    let mut req = Vec::new();
    socket.read_to_end(&mut req).await?;
    let request: AttestationRequest = bincode::deserialize(&req)?;

    let mut provider = CryptoProvider::default();
    provider.signer.set_signer(Box::new(Secp256r1Signer::new(key)?));
    let mut cb = AttestationConfig::builder();
    cb.supported_signature_algs(Vec::from_iter(provider.signer.supported_algs()));
    let CertBinding::V1_2(binding) = tls.certificate_binding() else { bail!("only TLS 1.2 bindings are supported") };
    let att_config = cb.build()?;
    let mut builder = Attestation::builder(&att_config).accept_request(request)?;
    builder
        .connection_info(ConnectionInfo {
            time: tls.time(),
            version: tls.version(),
            transcript_length: TranscriptLength { sent: sent_len, received: recv_len },
        })
        .server_ephemeral_key(binding.server_ephemeral_key.clone())
        .transcript_commitments(transcript_commitments);
    let attestation = builder.build(&provider)?;
    socket.write_all(&bincode::serialize(&attestation)?).await?;
    socket.close().await?;
    Ok(())
}
