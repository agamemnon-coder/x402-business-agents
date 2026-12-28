// Remote attestation of a Purser OS laptop (Keylime-style: https://keylime.dev/; docs/security/purser-os-hardening.md, 7).
// The laptop proves its measured boot to notary N1 and to Purser Cloud; N1 co-signs, and the Cloud lets the laptop's
// notary N2 count toward an approval, only while the laptop's latest attestation matched the pinned policy.
//
// Enrolment (once, with the owner present, like Keylime's registrar):
//   1. the laptop sends its EK public area, its EK certificate (and chain) and a new AK public area;
//   2. checkEkCertificate: the EK is a real TPM's, by a pinned manufacturer root: the X1 Carbon Gen 12's discrete TPM's
//      maker's (docs/security/linux-node.md: the Security Chip is the discrete TPM, not Intel PTT; firstboot shows the
//      manufacturer), as read from its EK certificate's chain at enrolment, never assumed;
//   3. makeCredential: a random secret, encrypted so that only that TPM can recover it, and only for that AK;
//   4. the laptop answers with TPM2_ActivateCredential's result; checkActivation compares it in constant time;
//   5. the AK's Name is pinned in the policy (ak_name). From then on only quotes by that AK count. The EK's Name is
//      pinned beside it (ek_name, P05-033): clearing the TPM gives a new AK but keeps the EK (the endorsement seed
//      survives TPM2_Clear), so the EK is what names the chip. A re-enrolment (a new AK for the same device) is
//      accepted only from the EK the device first enrolled with (reenrolChallenge), and a laptop reported lost is not
//      enrolled again under any name while its EK is the same (src/notary/deviceFeed.ts registerNotaryDevice).
// Attestation (each link handshake and at least every max_age_seconds):
//   N1 sends a fresh 32-byte nonce; the laptop answers with tpm2_quote over the policy's PCRs (sha256 bank) with that
//   nonce, the PCR values, and (optional) the IMA list; attestDevice checks the quote (src/attest/tpm2.ts), then
//   every PCR against the policy: firmware PCRs 0, 2 and 7 against their pinned values, PCR 11 against the signed
//   policy digests of the blessed releases (systemd-measure's .pcrs files: the same signature the disk key is sealed
//   under, so "a UKI the owner signed" is proven, not claimed), and PCR 10 against the IMA list replayed, every file in
//   it on the allowlist.
// Everything from the laptop is data: parsed with zod, then checked; a field the policy does not name is refused.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { BIOS_TEXT_MAX, BiosPolicy, biosQuoteNonce, biosRefusal, parseBiosEvidence, type BiosReport } from "./biosEvidence.js";
import { cardRoms, EventLogError, verifyBootLog, type FirmwareItem } from "./eventLog.js";
import { parseRecoveryEvidence, RECOVERY_TEXT_MAX, recoveryQuoteNonce, type RecoveryEvidence } from "./recoveryEvidence.js";
import { releaseDigest, ReleaseProof, releaseSigned } from "./releaseKey.js";
import { checkEkCertificate, makeCredential, parsePublic, replayIma, TPM_ALG, Tpm2Error, verifyQuote, type TpmPublic } from "./tpm2.js";

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const b64 = z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(16384);

export const DevicePolicy = z.object({
  schema: z.literal("purser.device-attestation-policy/v1"),
  device: z.string().regex(/^[a-z0-9-]{1,64}$/),
  /** The AK's Name (nameAlg || H(TPMT_PUBLIC)), hex, pinned at enrolment. */
  ak_name: z.string().regex(/^000b[0-9a-f]{64}$/),
  /** The EK's Name, hex, pinned at enrolment (P05-033): the TPM itself, which a cleared TPM keeps. Optional for policies pinned before it. */
  ek_name: z.string().regex(/^000[bc][0-9a-f]{64}(?:[0-9a-f]{32})?$/).optional(),
  /** Firmware PCRs and their allowed values (more than one while a firmware update rolls out). */
  pcrs: z.record(z.string().regex(/^(0|1|2|3|4|5|6|7)$/), z.array(hex64).min(1).max(8)),
  /** PCR 11: the TPM2_PolicyPCR digests systemd-measure signed for the blessed releases' "ready" phase. */
  pcr11_policies: z.array(hex64).min(1).max(64),
  /** The release's PCR key (SHA-256 of its DER): a PCR 11 it signed is taken too, so a new release needs no new pin (./releaseKey.ts). */
  pcr11_key: hex64.optional(),
  ima: z.object({ required: z.boolean(), allow: z.record(z.string().max(4096), z.array(hex64).max(8)) }).strict().optional(),
  /**
   * P05-009, Measured Boot: the firmware's TCG event log must replay to the quoted firmware PCRs (4 and 7 at least,
   * which the pcrs above must then hold), and each boot application measured there must be one of these SHA-256
   * digests (the shim, the UKIs of the blessed releases); events of `refused_types` (e.g. 0x80000004, a driver such as
   * an option ROM) are refused. src/attest/eventLog.ts.
   */
  boot_log: z.object({ required: z.boolean(), applications: z.array(hex64).min(1).max(64), refused_types: z.array(z.number().int().min(0).max(0xffffffff)).max(16).optional() }).strict().optional(),
  /** The BIOS settings bound into the quote (biosEvidence.ts): required or not, and which must be on. */
  bios: BiosPolicy.optional(),
  max_age_seconds: z.number().int().min(60).max(86400),
}).strict();
export type DevicePolicy = z.infer<typeof DevicePolicy>;

export const Evidence = z.object({
  ak_public: b64,
  attest: b64,
  signature: b64,
  pcrs: z.record(z.string().regex(/^([0-9]|1[0-9]|2[0-3])$/), hex64),
  ima: z.string().max(4 * 1024 * 1024).optional(),
  /** The TCG event log (binary_bios_measurements), base64. */
  boot_log: z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/).max(2 * 1024 * 1024).optional(),
  /** The BIOS settings' exact JSON text; with it the quote is over biosQuoteNonce(nonce, bios), not over the nonce. */
  bios: z.string().max(BIOS_TEXT_MAX).optional(),
  /** The recovery record's exact JSON text, bound the same way after the settings (./recoveryEvidence.ts). */
  recovery: z.string().max(RECOVERY_TEXT_MAX).optional(),
  /** The release key's signature over this boot's PCR 11 (./releaseKey.ts); it proves itself. */
  pcr11_signature: ReleaseProof.optional(),
}).strict();
export type Evidence = z.infer<typeof Evidence>;

export type AttestCode = "bad_evidence" | "unknown_ak" | "quote" | "pcr_missing" | "pcr_not_allowed" | "pcr11_not_blessed" | "ima_mismatch" | "ima_not_allowed" | "ima_missing" | "boot_log_missing" | "boot_log_mismatch" | "boot_log_not_allowed" | "bios_missing" | "bios_not_allowed" | "withdrawn" | "recovery_went_back";
export type Attestation =
  | { ok: true; device: string; at: string; reset_count: number; restart_count: number; pcrs: Record<string, string>; ima_files: number; boot_applications?: string[]; firmware?: FirmwareItem[]; /** P05-014: the firmware of extra cards this boot loaded, proven by the quoted PCR 2; absent when PCR 2 or the log was not there. Also with a refusal for a changed PCR: it says which card. */ cards?: FirmwareItem[]; bios?: BiosReport | null; recovery?: RecoveryEvidence; /** What this boot is known by: its release (the PCR 11 policy digest), its PCR values and its boot applications; what an owner can withdraw. */ measured: string[] }
  | { ok: false; code: AttestCode; reason: string; cards?: FirmwareItem[] };

const refuse = (code: AttestCode, reason: string): Attestation => ({ ok: false, code, reason });

/** The PCRs a laptop under this policy quotes: no more and no fewer. */
export const quotedPcrs = (policy: DevicePolicy): number[] => [...new Set([...Object.keys(policy.pcrs).map(Number), 11, ...(policy.ima ? [10] : [])])].sort((a, b) => a - b);

/** One attestation, checked against the pinned policy for this nonce; `withdrawn`: the measurements an owner took back, refused whatever the policy says. */
export function attestDevice(raw: unknown, policy: DevicePolicy, nonce: Uint8Array, now: Date, o: { withdrawn?: ReadonlySet<string> } = {}): Attestation {
  const e = Evidence.safeParse(raw);
  if (!e.success) return refuse("bad_evidence", "the evidence is not what a Purser OS laptop sends");
  let ak: TpmPublic;
  try { ak = parsePublic(Buffer.from(e.data.ak_public, "base64")); } catch (x) { return refuse("bad_evidence", `the AK: ${(x as Error).message}`); }
  if (ak.name.toString("hex") !== policy.ak_name) return refuse("unknown_ak", "the quote is by an AK this policy did not enrol");
  const want = quotedPcrs(policy);
  const values = new Map<number, Buffer>();
  for (const [k, v] of Object.entries(e.data.pcrs)) values.set(Number(k), Buffer.from(v, "hex"));
  const bios = e.data.bios === undefined ? null : parseBiosEvidence(e.data.bios);
  if (e.data.bios !== undefined && !bios) return refuse("bad_evidence", "the BIOS settings are not what a Purser OS laptop sends");
  const recovery = e.data.recovery === undefined ? null : parseRecoveryEvidence(e.data.recovery);
  if (e.data.recovery !== undefined && !recovery) return refuse("bad_evidence", "the recovery record is not what a Purser OS laptop sends");
  // The nonce the TPM signed: the engine's, with the settings and then the record bound into it when they were sent.
  let bound: Uint8Array = nonce;
  if (e.data.bios !== undefined) bound = biosQuoteNonce(bound, e.data.bios);
  if (e.data.recovery !== undefined) bound = recoveryQuoteNonce(bound, e.data.recovery);
  let quoted: Map<number, Buffer>;
  try {
    const q = verifyQuote({ attest: Buffer.from(e.data.attest, "base64"), signature: Buffer.from(e.data.signature, "base64"), ak, nonce: bound, pcrValues: new Map([[TPM_ALG.SHA256, values]]) });
    if (q.attest.selection.length !== 1 || q.attest.selection[0]!.hash !== TPM_ALG.SHA256) return refuse("quote", "the quote is not over the SHA-256 bank alone");
    quoted = q.pcrs.get(TPM_ALG.SHA256)!;
    for (const p of want) if (!quoted.has(p)) return refuse("pcr_missing", `PCR ${p} is not in the quote`);
    for (const p of quoted.keys()) if (!want.includes(p)) return refuse("pcr_missing", `PCR ${p} is quoted but not in the policy`);
    let cards: FirmwareItem[] | undefined;
    if (e.data.boot_log !== undefined && quoted.has(2)) try { cards = cardRoms(Buffer.from(e.data.boot_log, "base64"), quoted.get(2)!); } catch (x) { if (!(x instanceof EventLogError)) throw x; /* refused below, where the policy asks for the log */ }
    for (const [p, allowed] of Object.entries(policy.pcrs)) if (!allowed.includes(quoted.get(Number(p))!.toString("hex"))) return { ok: false, code: "pcr_not_allowed", reason: `PCR ${p} is not an allowed value: firmware, its settings or Secure Boot changed`, ...(cards ? { cards } : {}) };
    const pol = releaseDigest(quoted.get(11)!);
    const signed = policy.pcr11_key !== undefined && e.data.pcr11_signature !== undefined && releaseSigned(pol, e.data.pcr11_signature, policy.pcr11_key);
    if (!policy.pcr11_policies.includes(pol) && !signed) return refuse("pcr11_not_blessed", "PCR 11 is not that of a release the owner signed (its policy digest is not in a blessed .pcrs)");
    let imaFiles = 0;
    if (policy.ima) {
      if (e.data.ima === undefined) { if (policy.ima.required) return refuse("ima_missing", "the IMA list is required"); }
      else {
        const r = replayIma(e.data.ima);
        if (!r.pcr10.equals(quoted.get(10)!)) return refuse("ima_mismatch", "the IMA list does not replay to the quoted PCR 10");
        for (const f of r.entries) {
          if (f.path === "boot_aggregate") continue;
          if (!(policy.ima.allow[f.path] ?? []).includes(f.fileHash)) return refuse("ima_not_allowed", `${f.path.slice(0, 120)} is not on the allowlist`);
        }
        imaFiles = r.entries.length;
      }
    }
    let bootApplications: string[] | undefined, firmware: FirmwareItem[] | undefined;
    if (policy.boot_log) {
      if (e.data.boot_log === undefined) { if (policy.boot_log.required) return refuse("boot_log_missing", "the boot event log is required"); }
      else {
        try {
          const firmwarePcrs = Object.keys(policy.pcrs).map(Number);
          const v = verifyBootLog({ log: Buffer.from(e.data.boot_log, "base64"), quoted, policy: { applications: policy.boot_log.applications, pcrs: firmwarePcrs, refusedTypes: policy.boot_log.refused_types ?? [] } });
          bootApplications = v.applications;
          firmware = v.firmware;
        } catch (x) {
          if (!(x instanceof EventLogError)) throw x;
          return { ok: false, code: x.code === "not_allowed" ? "boot_log_not_allowed" : "boot_log_mismatch", reason: `the boot event log: ${x.message}`, ...(cards && x.code === "not_allowed" ? { cards } : {}) };
        }
      }
    }
    const measured = [...new Set([pol, ...[...quoted.values()].map((v) => v.toString("hex")), ...(bootApplications ?? [])])];
    const gone = measured.find((m) => o.withdrawn?.has(m));
    if (gone) return refuse("withdrawn", `it runs ${gone === pol ? "a release" : "something"} an owner withdrew (${gone.slice(0, 16)}): update it`);
    // Last, so a changed boot is named as that and not as a setting.
    const no = policy.bios ? biosRefusal(bios, policy.bios) : null;
    if (no) return refuse(no.code, no.reason);
    return { ok: true, ...(bios ? { bios: bios.report } : {}), device: policy.device, at: now.toISOString(), reset_count: q.attest.resetCount, restart_count: q.attest.restartCount, pcrs: Object.fromEntries([...quoted].map(([k, v]) => [String(k), v.toString("hex")])), ima_files: imaFiles, ...(bootApplications ? { boot_applications: bootApplications } : {}), ...(firmware ? { firmware } : {}), ...(cards ? { cards } : {}), ...(recovery ? { recovery } : {}), measured };
  } catch (x) {
    if (x instanceof Tpm2Error) return refuse("quote", `${x.code}: ${x.message}`);
    return refuse("bad_evidence", "the evidence could not be read");
  }
}

/** The enrolment challenge: a secret, and the credential the laptop's TPM must activate (tpm2_activatecredential -i). */
type EnrolInput = { ekPublic: Uint8Array; ekCertDer: Uint8Array; ekChainPem: readonly string[]; ekRootSpkiSha256: readonly string[]; akPublic: Uint8Array; now: Date };
export function enrolChallenge(o: EnrolInput): { secret: Buffer; credential: Buffer; akName: string; ekName: string } {
  const ek = parsePublic(o.ekPublic);
  checkEkCertificate(ek, o.ekCertDer, o.ekChainPem, o.ekRootSpkiSha256, o.now);
  const ak = parsePublic(o.akPublic);
  const secret = randomBytes(32);
  return { secret, credential: makeCredential(ek, ak.name, secret).tpm2toolsFile, akName: ak.name.toString("hex"), ekName: ek.name.toString("hex") };
}

/**
 * The device policy an enrolment pins (P05-033): the AK and the EK names come from enrolChallenge (the verifier's own
 * parse of what the laptop sent, never the laptop's word), the rest from the owner's choice of firmware values,
 * blessed releases and max age. Parsed, so a policy that does not hold is never pinned.
 */
export function enrolledPolicy(challenge: { akName: string; ekName: string }, o: Omit<DevicePolicy, "schema" | "ak_name" | "ek_name">): DevicePolicy {
  return DevicePolicy.parse({ schema: "purser.device-attestation-policy/v1", ...o, ak_name: challenge.akName, ek_name: challenge.ekName });
}

/**
 * Why a re-enrolment of a pinned device (a new AK, after a TPM clear or a lost AK) is refused, or null (P05-033): the
 * EK must be the one pinned at its first enrolment, and a device reported lost is never re-enrolled this way. A policy
 * pinned before ek_name existed has no EK to compare: refused too (enrol afresh with the owner present).
 */
export function ekBindingRefusal(ekPublic: Uint8Array, pinned: DevicePolicy, o: { reportedLost?: boolean } = {}): string | null {
  if (o.reportedLost) return `${pinned.device} was reported lost: it is not re-enrolled`;
  if (!pinned.ek_name) return `${pinned.device}'s policy pins no EK: a re-enrolment cannot be bound to its TPM; enrol it afresh with the owner present`;
  let ek: TpmPublic;
  try { ek = parsePublic(ekPublic); } catch (x) { return `the EK: ${(x as Error).message}`; }
  if (ek.name.toString("hex") !== pinned.ek_name) return `the EK is not the TPM ${pinned.device} enrolled with: a re-enrolment comes from the same chip`;
  return null;
}

/** The re-enrolment challenge: as enrolChallenge, but only for the EK the device's pinned policy names. */
export function reenrolChallenge(o: EnrolInput & { pinned: DevicePolicy; reportedLost?: boolean }): { secret: Buffer; credential: Buffer; akName: string; ekName: string } {
  const why = ekBindingRefusal(o.ekPublic, o.pinned, { reportedLost: o.reportedLost });
  if (why) throw new Tpm2Error("ek_untrusted", why);
  return enrolChallenge(o);
}
export const checkActivation = (secret: Buffer, answer: Buffer) => answer.length === secret.length && timingSafeEqual(answer, secret);

/** The digest that identifies a policy version (logged with every decision). */
export const policyId = (p: DevicePolicy) => createHash("sha256").update(JSON.stringify(p)).digest("hex").slice(0, 16);

/**
 * N1's rule before it co-signs, and Purser Cloud's before N2's co-signature counts: the laptop's latest attestation
 * passed, under this policy, recently enough. No attestation, a failed one, or an old one: refused (fail closed).
 */
export function mayCoSign(latest: Attestation | null, policy: DevicePolicy, now: Date, o: { reportedLost?: boolean } = {}): { ok: true } | { ok: false; reason: string } {
  // A laptop the owner reported lost (src/notary/revocation.ts, refusedDevice) is refused for good, attested or not.
  if (o.reportedLost) return { ok: false, reason: `${policy.device} was reported lost: its attestation is refused from then on` };
  if (!latest) return { ok: false, reason: `${policy.device} has not attested: N1 does not co-sign for it` };
  if (!latest.ok) return { ok: false, reason: `${policy.device}'s attestation failed (${latest.code}): N1 does not co-sign for it` };
  const age = (now.getTime() - Date.parse(latest.at)) / 1000;
  if (!(age >= 0 && age <= policy.max_age_seconds)) return { ok: false, reason: `${policy.device}'s attestation is ${Math.round(age)} s old, over ${policy.max_age_seconds}: attest again` };
  return { ok: true };
}
