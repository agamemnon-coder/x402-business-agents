// The measured engine's release check (docs/security/confidential-engine.md): what Purser Cloud and the notaries ask of
// an engine instance before they release one payment's execution to it. The engine runs in a confidential VM (AMD
// SEV-SNP or Intel TDX) that made its execution key inside; for each payment Purser issues a fresh 32-byte nonce bound
// to the payment's terms hash, and the engine answers with an attestation whose report data binds that nonce, those
// terms and its key:
//
//   REPORT_DATA (64 bytes) = SHA-256("purser/engine-release/v1" || 0x00 || terms_sha256 (32 bytes) || nonce (32 bytes)
//                                     || 0x00 || key algorithm || 0x00 || public key) || nonce
//
// verifyEngineAttestation decides, pure and offline, whether that attestation earns the release: authentic (the SNP or
// TDX verifier), from a VM that is not debuggable, running an image whose measurements are in the signed engine
// manifest (./engineManifest.ts), on a TCB no lower than the policy's floor or than the highest this company has seen
// (no downgrade), for exactly this nonce and these terms. The nonce's freshness and single use are the ledger's
// (src/policy/measuredEngine.ts): this module is handed the challenge as issued and refuses one past its time.
//
// It never throws, and says which check refused. An instance it accepts is an object only it makes (a WeakSet).

import { createHash } from "node:crypto";
import { ALGORITHMS, type SignatureAlgorithm } from "../crypto/signer/signer.js";
import { isVerifiedEngineManifest, type VerifiedEngineManifest } from "./engineManifest.js";
import { AMD_PRODUCTS, AttestError, checkSnpPolicy, verifySnpReport, type AmdCertChain, type AmdProduct, type AttestErrorCode, type TcbVersion } from "./sevSnp.js";
import { checkTdxPolicy, tdxMeasurementOf, verifyTdxQuote, type TcbStatus, type TdxCollateral } from "./tdx.js";

export const ENGINE_RELEASE_DOMAIN = "purser/engine-release/v1";
/** How long after the nonce is issued an attestation for it may be presented. Older is stale. */
export const ENGINE_CHALLENGE_TTL_MS = 5 * 60_000;

const HEX64 = /^[0-9a-f]{64}$/;
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/** The 64 bytes the engine passes as REPORT_DATA (SNP) or REPORTDATA (TDX) for this payment's release. */
export function engineReportData(termsSha256: string, nonce: Uint8Array, key: { algorithm: SignatureAlgorithm; publicKey: Uint8Array }): Uint8Array {
  if (!HEX64.test(termsSha256)) throw new AttestError("bad_policy", "a terms hash is 64 lowercase hex characters");
  if (nonce.length !== 32) throw new AttestError("bad_policy", "an engine release nonce is 32 bytes");
  const enc = new TextEncoder();
  const digest = createHash("sha256").update(enc.encode(ENGINE_RELEASE_DOMAIN)).update(Uint8Array.of(0)).update(Buffer.from(termsSha256, "hex")).update(nonce)
    .update(Uint8Array.of(0)).update(enc.encode(key.algorithm)).update(Uint8Array.of(0)).update(key.publicKey).digest();
  const out = new Uint8Array(64);
  out.set(digest, 0);
  out.set(nonce, 32);
  return out;
}

/** What the engine presents: its platform's evidence and the execution key it made inside the VM. */
export type EngineAttestation =
  | { kind: "sev-snp"; product: AmdProduct; report: Uint8Array; chain: AmdCertChain; key: { algorithm: SignatureAlgorithm; publicKey: Uint8Array } }
  | { kind: "tdx"; quote: Uint8Array; collateral: TdxCollateral; key: { algorithm: SignatureAlgorithm; publicKey: Uint8Array } };

/** The platform floors and choices of the company's measured engine (the measurements come from the manifest only). */
export interface EnginePlatformPolicy {
  /** Accept SEV-SNP from these products (absent: SEV-SNP not accepted). */
  snp?: { products: readonly AmdProduct[]; minTcb: TcbVersion; endorsements?: readonly ("vcek" | "vlek")[]; refuseSmt?: boolean; /** Tests only. */ arkSpkiSha256?: string };
  /** Accept TDX (absent: TDX not accepted). */
  tdx?: { minTcbEvaluationDataNumber: number; acceptedTcbStatuses?: readonly TcbStatus[]; requireSeptVeDisable?: boolean; /** Tests only. */ testOnlyRootSpkiSha256?: string };
}

/** The highest TCB this company's engines have shown, per platform: an attestation below it is a downgrade. */
export interface TcbHighWater { snp?: TcbVersion; tdx?: { evaluationDataNumber: number; teeTcbSvn: number[] } }

/** The challenge as the ledger issued it. */
export interface EngineChallenge { nonce: Uint8Array; termsSha256: string; issuedAt: Date }

export type EngineReleaseCode =
  | "stale_attestation" | "measurement_not_in_manifest" | "debug_enabled" | "tcb_downgraded" | "manifest_unverified" | "platform_not_accepted"
  | "report_data_mismatch" | AttestErrorCode;

/** An engine instance that earned one payment's release: made only by verifyEngineAttestation. */
export interface TrustedEngineInstance {
  readonly platform: "sev-snp" | "tdx";
  /** SEV-SNP's MEASUREMENT, or TDX's MRTD (hex). */
  readonly measurement: string;
  readonly rtmr: readonly string[] | null;
  readonly key: { readonly algorithm: SignatureAlgorithm; readonly publicKey: Uint8Array; readonly fingerprint: string };
  readonly termsSha256: string;
  readonly nonce: string;
  /** The TCB it showed, to raise the company's high-water mark. */
  readonly tcb: TcbHighWater;
  readonly manifestCommit: string;
  readonly verifiedAt: string;
}
const trusted = new WeakSet<TrustedEngineInstance>();
export const isTrustedEngineInstance = (v: unknown): v is TrustedEngineInstance => typeof v === "object" && v !== null && trusted.has(v as TrustedEngineInstance);

export type EngineReleaseVerdict = { ok: true; instance: TrustedEngineInstance } | { ok: false; code: EngineReleaseCode; reason: string };

class Refused extends Error { constructor(readonly code: EngineReleaseCode, message: string) { super(message); } }

const below = (a: TcbVersion, m: TcbVersion) => a.bootloader < m.bootloader || a.tee < m.tee || a.snp < m.snp || a.microcode < m.microcode;

/** The attestation's codes, as the release names them: an unpinned image is one not in the manifest; a low TCB a downgrade. */
function mapped(e: AttestError): Refused {
  if (e.code === "measurement_mismatch") return new Refused("measurement_not_in_manifest", `${e.message}: not in the signed engine manifest`);
  if (e.code === "tcb_too_old") return new Refused("tcb_downgraded", e.message);
  return new Refused(e.code, e.message);
}

/**
 * Whether this attestation earns the release of the payment the challenge was issued for. Checks, in order: the
 * manifest is one verifyEngineManifest made; the challenge is not stale; the platform is one the policy accepts; the
 * evidence is authentic and meets the platform policy with the manifest's measurements (debug refused, minimum TCB);
 * the TCB is no lower than the company's high-water mark; REPORT_DATA binds these terms, this nonce and this key.
 */
export function verifyEngineAttestation(att: EngineAttestation, ctx: { manifest: VerifiedEngineManifest; policy: EnginePlatformPolicy; challenge: EngineChallenge; highWater?: TcbHighWater; now: Date }): EngineReleaseVerdict {
  try {
    if (!isVerifiedEngineManifest(ctx.manifest)) throw new Refused("manifest_unverified", "the engine manifest was not verified under the code transparency key");
    const { challenge, now } = ctx;
    if (!HEX64.test(challenge.termsSha256) || challenge.nonce.length !== 32) throw new Refused("bad_policy", "the challenge is not a terms hash and a 32-byte nonce");
    const age = now.getTime() - challenge.issuedAt.getTime();
    if (age > ENGINE_CHALLENGE_TTL_MS || age < -60_000) throw new Refused("stale_attestation", `the attestation answers a nonce issued ${Math.round(age / 1000)} s ago (at most ${ENGINE_CHALLENGE_TTL_MS / 1000} s)`);
    if (!ALGORITHMS.includes(att.key.algorithm)) throw new Refused("bad_policy", `unknown key algorithm ${String(att.key.algorithm)}`);
    const want = engineReportData(challenge.termsSha256, challenge.nonce, att.key);
    let reportData: Uint8Array, measurement: string, rtmr: string[] | null, tcb: TcbHighWater;
    if (att.kind === "sev-snp") {
      const p = ctx.policy.snp;
      if (!p) throw new Refused("platform_not_accepted", "this company's measured engine does not accept SEV-SNP");
      if (!p.products.length || !p.products.every((x) => AMD_PRODUCTS.includes(x))) throw new Refused("bad_policy", "the SNP policy names no product, or one not verified here");
      if (!p.products.includes(att.product)) throw new Refused("unsupported_product", `${att.product} is not a product this policy accepts`);
      if (!ctx.manifest.snpMeasurements.length) throw new Refused("measurement_not_in_manifest", "the engine manifest lists no SEV-SNP image");
      const v = verifySnpReport(att.report, att.chain, { product: att.product, now, ...(p.arkSpkiSha256 ? { arkSpkiSha256: p.arkSpkiSha256 } : {}) });
      if (!(p.endorsements ?? ["vcek", "vlek"]).includes(v.endorsement)) throw new Refused("endorsement_mismatch", `a ${v.endorsement.toUpperCase()}-signed report is not accepted by this policy`);
      checkSnpPolicy(v, { measurements: ctx.manifest.snpMeasurements, minTcb: p.minTcb, ...(p.refuseSmt ? { refuseSmt: true } : {}) });
      const t = v.report.reportedTcb;
      if (ctx.highWater?.snp && below(t, ctx.highWater.snp)) throw new Refused("tcb_downgraded", `reported TCB ${JSON.stringify(t)} is below ${JSON.stringify(ctx.highWater.snp)}, which this company's engines have shown before`);
      reportData = v.report.reportData; measurement = hex(v.report.measurement); rtmr = null; tcb = { snp: { ...t } };
    } else {
      const p = ctx.policy.tdx;
      if (!p) throw new Refused("platform_not_accepted", "this company's measured engine does not accept TDX");
      if (!ctx.manifest.tdxMeasurements.length) throw new Refused("measurement_not_in_manifest", "the engine manifest lists no TDX image");
      const v = verifyTdxQuote(att.quote, att.collateral, { now, ...(p.testOnlyRootSpkiSha256 ? { testOnlyRootSpkiSha256: p.testOnlyRootSpkiSha256 } : {}) });
      checkTdxPolicy(v, { measurements: ctx.manifest.tdxMeasurements, minTcbEvaluationDataNumber: p.minTcbEvaluationDataNumber, ...(p.acceptedTcbStatuses ? { acceptedTcbStatuses: p.acceptedTcbStatuses } : {}), ...(p.requireSeptVeDisable ? { requireSeptVeDisable: true } : {}) });
      const svn = Array.from(v.quote.body.teeTcbSvn);
      const hw = ctx.highWater?.tdx;
      if (hw && (v.tcb.evaluationDataNumber < hw.evaluationDataNumber || svn.some((s, i) => s < (hw.teeTcbSvn[i] ?? 0)))) {
        throw new Refused("tcb_downgraded", `TEE_TCB_SVN ${svn.slice(0, 4).join(".")} with collateral ${v.tcb.evaluationDataNumber} is below what this company's engines have shown (${hw.teeTcbSvn.slice(0, 4).join(".")}, ${hw.evaluationDataNumber})`);
      }
      const m = tdxMeasurementOf(v.quote);
      reportData = v.quote.body.reportData; measurement = m.mrTd; rtmr = [...m.rtmr]; tcb = { tdx: { evaluationDataNumber: v.tcb.evaluationDataNumber, teeTcbSvn: svn } };
    }
    if (hex(reportData) !== hex(want)) {
      const fresh = hex(reportData.subarray(32)) === hex(challenge.nonce);
      throw new Refused(fresh ? "report_data_mismatch" : "stale_attestation", fresh ? "the attestation does not bind these terms and this key" : "the attestation does not carry the nonce issued for this payment: it is not fresh");
    }
    const instance: TrustedEngineInstance = Object.freeze({
      platform: att.kind, measurement, rtmr: rtmr ? Object.freeze(rtmr) : null,
      key: Object.freeze({ algorithm: att.key.algorithm, publicKey: new Uint8Array(att.key.publicKey), fingerprint: createHash("sha256").update(att.key.publicKey).digest("hex") }),
      termsSha256: challenge.termsSha256, nonce: hex(challenge.nonce), tcb, manifestCommit: ctx.manifest.manifest.git.commit, verifiedAt: now.toISOString(),
    });
    trusted.add(instance);
    return { ok: true, instance };
  } catch (e) {
    if (e instanceof Refused) return { ok: false, code: e.code, reason: e.message };
    if (e instanceof AttestError) { const m = mapped(e); return { ok: false, code: m.code, reason: m.message }; }
    return { ok: false, code: "bad_report", reason: "the attestation could not be read" };
  }
}

/** The company's high-water mark after an accepted instance: never lower, component by component. */
export function raiseHighWater(hw: TcbHighWater, i: TrustedEngineInstance): TcbHighWater {
  const out: TcbHighWater = { ...hw };
  if (i.tcb.snp) {
    const a = hw.snp, b = i.tcb.snp;
    out.snp = a ? { bootloader: Math.max(a.bootloader, b.bootloader), tee: Math.max(a.tee, b.tee), snp: Math.max(a.snp, b.snp), microcode: Math.max(a.microcode, b.microcode) } : { ...b };
  }
  if (i.tcb.tdx) {
    const a = hw.tdx, b = i.tcb.tdx;
    out.tdx = a ? { evaluationDataNumber: Math.max(a.evaluationDataNumber, b.evaluationDataNumber), teeTcbSvn: b.teeTcbSvn.map((s, k) => Math.max(s, a.teeTcbSvn[k] ?? 0)) } : { ...b, teeTcbSvn: [...b.teeTcbSvn] };
  }
  return out;
}
