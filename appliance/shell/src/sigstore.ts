// GitHub's build attestation for a release, checked offline (no network, no TUF fetch on the device): a Sigstore bundle
// (v0.3, as actions/attest writes it, one JSON bundle per line of *.intoto.jsonl) against Sigstore trust pinned in the
// image (appliance/pins/sigstore.json: the Fulcio CA chain and Rekor's public key).
//
// What holds when it says yes:
//   1. the leaf certificate chains to the pinned Fulcio intermediate and root, and was valid when Rekor logged it;
//   2. the certificate names this repository's release workflow (its SAN URI) and GitHub Actions as the OIDC issuer;
//   3. the DSSE envelope's signature verifies with that certificate's key (PAE, ECDSA P-256 / SHA-256);
//   4. the in-toto statement's subjects include SHA256SUMS by its SHA-256 (so it covers every file SHA256SUMS lists);
//   5. Rekor's signed entry timestamp (the inclusion promise) verifies under the pinned Rekor key, and the logged entry
//      is this envelope's payload (its payloadHash).
// What it does not do: an online inclusion proof against Rekor's current checkpoint (offline by design), or a check of
// the certificate's revocation (Fulcio certificates live ten minutes and are not revoked). Bundles are data: parsed
// with zod, and anything that does not parse is a refusal.
import { createHash, createPublicKey, createVerify, X509Certificate } from "node:crypto";
import { z } from "zod";

export interface SigstoreTrust { fulcio_chain_pem: string[]; rekor_public_key_pem: string; rekor_log_id: string; identity: { san_prefix: string; issuer: string } }
export type Verdict = { ok: true; detail: string } | { ok: false; detail: string };

const B64 = z.string().regex(/^[A-Za-z0-9+/=_-]*$/).max(1 << 22);
const Bundle = z.object({
  mediaType: z.string().max(120),
  verificationMaterial: z.object({
    certificate: z.object({ rawBytes: B64 }).optional(),
    x509CertificateChain: z.object({ certificates: z.array(z.object({ rawBytes: B64 })).min(1) }).optional(),
    tlogEntries: z.array(z.object({
      logIndex: z.union([z.string().regex(/^\d+$/), z.number().int()]),
      logId: z.object({ keyId: B64 }),
      integratedTime: z.union([z.string().regex(/^\d+$/), z.number().int()]),
      inclusionPromise: z.object({ signedEntryTimestamp: B64 }).optional(),
      canonicalizedBody: B64,
    }).passthrough()).min(1),
  }).passthrough(),
  dsseEnvelope: z.object({ payload: B64, payloadType: z.string().max(120), signatures: z.array(z.object({ sig: B64 }).passthrough()).min(1) }),
}).passthrough();

const Statement = z.object({ _type: z.string(), subject: z.array(z.object({ name: z.string().max(400), digest: z.record(z.string(), z.string()) })).min(1), predicateType: z.string().max(200) }).passthrough();

const b64 = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
const sha256hex = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const pae = (type: string, body: Buffer) => Buffer.concat([Buffer.from(`DSSEv1 ${Buffer.byteLength(type)} ${type} ${body.length} `), body]);
/** The OID 1.3.6.1.4.1.57264.1.1 (Fulcio's OIDC issuer, v1) and .1.8 (v2), DER-encoded, as they appear in the certificate. */
const ISSUER_OIDS = [Buffer.from("060a2b0601040183bf300101", "hex"), Buffer.from("060a2b0601040183bf300108", "hex")];

function issuerIn(der: Buffer, issuer: string): boolean {
  const want = Buffer.from(issuer);
  return ISSUER_OIDS.some((oid) => { const at = der.indexOf(oid); return at >= 0 && der.subarray(at, at + oid.length + 16 + want.length).includes(want); });
}

/** Verify one bundle for the SHA-256 of SHA256SUMS. */
export function verifyBundle(bundleJson: string, sumsSha256: string, trust: SigstoreTrust): Verdict {
  let bundle: z.infer<typeof Bundle>;
  try { bundle = Bundle.parse(JSON.parse(bundleJson)); } catch { return { ok: false, detail: "the attestation is not a Sigstore bundle" }; }
  const vm = bundle.verificationMaterial;
  const leafRaw = vm.certificate?.rawBytes ?? vm.x509CertificateChain?.certificates[0]?.rawBytes;
  if (!leafRaw) return { ok: false, detail: "the bundle carries no signing certificate" };
  let leaf: X509Certificate;
  try { leaf = new X509Certificate(b64(leafRaw)); } catch { return { ok: false, detail: "the signing certificate does not parse" }; }

  // 1. The chain to the pinned Fulcio CA.
  const chain = trust.fulcio_chain_pem.map((p) => new X509Certificate(p));
  let child = leaf, chained = true;
  for (const ca of chain) { if (!child.verify(ca.publicKey)) { chained = false; break; } child = ca; }
  if (!chained || !chain.at(-1)!.verify(chain.at(-1)!.publicKey)) return { ok: false, detail: "the certificate does not chain to the pinned Fulcio CA" };

  // 5 (first: its time is the one the certificate must have been valid at). Rekor's promise, under the pinned key.
  const entry = vm.tlogEntries[0]!;
  if (b64(entry.logId.keyId).toString("hex") !== trust.rekor_log_id) return { ok: false, detail: "the entry is not in the pinned Rekor log" };
  if (!entry.inclusionPromise) return { ok: false, detail: "the entry has no signed entry timestamp (offline check impossible)" };
  const integrated = Number(entry.integratedTime), logIndex = Number(entry.logIndex);
  const setPayload = `{"body":${JSON.stringify(entry.canonicalizedBody)},"integratedTime":${integrated},"logID":${JSON.stringify(trust.rekor_log_id)},"logIndex":${logIndex}}`;
  const setOk = createVerify("SHA256").update(setPayload).verify(createPublicKey(trust.rekor_public_key_pem), b64(entry.inclusionPromise.signedEntryTimestamp));
  if (!setOk) return { ok: false, detail: "Rekor's signed entry timestamp does not verify under the pinned key" };
  const at = integrated * 1000;
  if (at < Date.parse(leaf.validFrom) || at > Date.parse(leaf.validTo)) return { ok: false, detail: "the certificate was not valid when Rekor logged the entry" };

  // 2. Who signed: this repository's release workflow, through GitHub Actions' OIDC.
  const san = (leaf.subjectAltName ?? "").split(/,\s*/).find((x) => x.startsWith("URI:"))?.slice(4) ?? "";
  if (!san.startsWith(trust.identity.san_prefix)) return { ok: false, detail: `signed by ${san.slice(0, 120) || "an unnamed workflow"}, not this repository's release workflow` };
  if (!issuerIn(leaf.raw, trust.identity.issuer)) return { ok: false, detail: "the certificate's OIDC issuer is not GitHub Actions" };

  // 3. The envelope's signature.
  const payload = b64(bundle.dsseEnvelope.payload);
  const sigOk = bundle.dsseEnvelope.signatures.some((s) => createVerify("SHA256").update(pae(bundle.dsseEnvelope.payloadType, payload)).verify(leaf.publicKey, b64(s.sig)));
  if (!sigOk) return { ok: false, detail: "the attestation's signature does not verify" };
  let body: unknown;
  try { body = JSON.parse(b64(entry.canonicalizedBody).toString("utf8")); } catch { return { ok: false, detail: "the logged entry does not parse" }; }
  const logged = (body as { spec?: { payloadHash?: { value?: string } } }).spec?.payloadHash?.value;
  if (logged !== sha256hex(payload)) return { ok: false, detail: "the logged entry is not this attestation" };

  // 4. What it attests: SHA256SUMS.
  let st: z.infer<typeof Statement>;
  try { st = Statement.parse(JSON.parse(payload.toString("utf8"))); } catch { return { ok: false, detail: "the attestation's statement does not parse" }; }
  if (!st.subject.some((s) => s.digest.sha256 === sumsSha256)) return { ok: false, detail: "the attestation does not name this SHA256SUMS" };
  return { ok: true, detail: `${st.predicateType.replace(/^https:\/\//, "")} by ${san.replace(/^https:\/\/github\.com\//, "")}, logged in Rekor at index ${logIndex}` };
}

/** A *.intoto.jsonl file: one bundle per line; yes when any line verifies. */
export function verifyJsonl(text: string, sumsSha256: string, trust: SigstoreTrust): Verdict {
  const lines = text.split("\n").filter((l) => l.trim());
  if (!lines.length) return { ok: false, detail: "the attestation file is empty" };
  let last: Verdict = { ok: false, detail: "no bundle" };
  for (const l of lines.slice(0, 8)) { last = verifyBundle(l, sumsSha256, trust); if (last.ok) return last; }
  return last;
}
