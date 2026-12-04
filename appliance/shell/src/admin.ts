// Purser OS for an organisation: roles, signed exports, signed policy bundles, backup and restore, the SIEM's line
// format. Everything that signs signs twice (hybrid): Ed25519 and ML-DSA-65 (FIPS 204), and a verifier requires both,
// so a break of either scheme alone forges nothing.
//
//   Roles      operator (Settings: PIN + FIDO2 key), approver (the kiosk's login; approves in Purser Cloud with the
//              CFO's passkey, never here), auditor (read-only: exports; its own PIN + FIDO2 key). Each its own credential.
//   Exports    the audit log (settings, guard and egress events from the journal, the guard's state, the Defense runs)
//              and the compliance evidence (the self-test, the settings, the firewall, the pins, mapped to ISO/IEC
//              27001:2022 Annex A and DORA articles: the owner's mapping, not an auditor's), signed by the device key.
//   Bundles    purser.policy-bundle/v1: settings an admin pushes, signed (hybrid) by an enrolled admin key. Applied only
//              when both signatures verify, the sequence number is new, and every change tightens; a bundle that
//              loosens anything needs the local operator's PIN and key on this machine (settingsd), or is refused.
//   Backup     the non-secret configuration (settings.json), signed by the device key; restored like a bundle (tighten
//              at once, loosen with PIN and key). Secrets are never in a backup: the sealed key's backup is the owner's
//              split recovery key (KEYS.md); the screen reminds when it was last confirmed.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as edSign, verify as edVerify } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { z } from "zod";
import { canonical } from "./settings.js";

export const ROLES = ["operator", "approver", "auditor"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_FILES: Readonly<Record<"operator" | "auditor", { pin: string; key: string }>> = {
  operator: { pin: "/etc/purser/settings/operator-pin", key: "/etc/purser/settings/operator-key.json" },
  auditor: { pin: "/etc/purser/settings/auditor-pin", key: "/etc/purser/settings/auditor-key.json" },
};
/** What each role may do here. The approver approves payments only in Purser Cloud, with the CFO's passkey. */
export const ROLE_CAN: Readonly<Record<Role, readonly string[]>> = {
  operator: ["loosen a setting", "confirm a guard proposal", "install an update", "set a sealed key", "apply a loosening bundle", "export"],
  approver: ["use the kiosk", "open Purser Cloud"],
  auditor: ["export the signed audit log", "export the compliance evidence"],
};

const CONTEXT = new TextEncoder().encode("purser-os/hybrid/v1");
export interface HybridKeys { ed25519: { publicPem: string; privatePem: string }; mlDsa65: { publicKey: string; secretKey: string } }
export interface PublicHybrid { ed25519: string; ml_dsa_65: string; key_id: string }
export const HybridSignature = z.strictObject({ schema: z.literal("purser.hybrid-signature/v1"), key_id: z.string().regex(/^[0-9a-f]{16}$/), signed_sha256: z.string().regex(/^[0-9a-f]{64}$/), ed25519: z.string().max(200), ml_dsa_65: z.string().max(8000) });
export type HybridSignature = z.infer<typeof HybridSignature>;

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
export const keyIdOf = (p: { ed25519: string; ml_dsa_65: string }) => sha256(`${p.ed25519}\n${p.ml_dsa_65}`).slice(0, 16);

export function newHybridKeys(): HybridKeys {
  const ed = generateKeyPairSync("ed25519");
  const pq = ml_dsa65.keygen();
  return { ed25519: { publicPem: ed.publicKey.export({ type: "spki", format: "pem" }).toString(), privatePem: ed.privateKey.export({ type: "pkcs8", format: "pem" }).toString() }, mlDsa65: { publicKey: Buffer.from(pq.publicKey).toString("base64"), secretKey: Buffer.from(pq.secretKey).toString("base64") } };
}
export const publicOf = (k: HybridKeys): PublicHybrid => { const p = { ed25519: k.ed25519.publicPem, ml_dsa_65: k.mlDsa65.publicKey }; return { ...p, key_id: keyIdOf(p) }; };

export function hybridSign(bytes: Uint8Array, k: HybridKeys): HybridSignature {
  const pub = publicOf(k);
  return {
    schema: "purser.hybrid-signature/v1", key_id: pub.key_id, signed_sha256: sha256(bytes),
    ed25519: edSign(null, bytes, createPrivateKey(k.ed25519.privatePem)).toString("base64"),
    ml_dsa_65: Buffer.from(ml_dsa65.sign(bytes, Buffer.from(k.mlDsa65.secretKey, "base64"), { context: CONTEXT })).toString("base64"),
  };
}

/** Both signatures must verify, under a key in `trusted`, over exactly these bytes. */
export function hybridVerify(bytes: Uint8Array, sig: unknown, trusted: readonly PublicHybrid[]): { ok: true; key_id: string } | { ok: false; reason: string } {
  const s = HybridSignature.safeParse(sig);
  if (!s.success) return { ok: false, reason: "not a hybrid signature" };
  const key = trusted.find((k) => k.key_id === s.data.key_id && keyIdOf(k) === k.key_id);
  if (!key) return { ok: false, reason: `signed by ${s.data.key_id}, not an enrolled key` };
  if (s.data.signed_sha256 !== sha256(bytes)) return { ok: false, reason: "the signed content differs" };
  let ed: boolean, pq: boolean;
  try { ed = edVerify(null, bytes, createPublicKey(key.ed25519), Buffer.from(s.data.ed25519, "base64")); } catch { ed = false; }
  try { pq = ml_dsa65.verify(Buffer.from(s.data.ml_dsa_65, "base64"), bytes, Buffer.from(key.ml_dsa_65, "base64"), { context: CONTEXT }); } catch { pq = false; }
  if (!ed || !pq) return { ok: false, reason: `${!ed ? "Ed25519" : ""}${!ed && !pq ? " and " : ""}${!pq ? "ML-DSA-65" : ""} does not verify: both are required` };
  return { ok: true, key_id: key.key_id };
}

// --- Policy bundles ---------------------------------------------------------------------------------------------
export const PolicyBundle = z.strictObject({
  schema: z.literal("purser.policy-bundle/v1"),
  seq: z.number().int().min(1).max(2 ** 40),
  issued_at: z.string().max(40),
  issuer: z.string().max(80),
  note: z.string().max(400).default(""),
  settings: z.record(z.string().regex(/^[a-z_]+\.[a-z_]+$/), z.unknown()).refine((o) => Object.keys(o).length > 0 && Object.keys(o).length <= 40, "one to forty settings"),
});
export type PolicyBundle = z.infer<typeof PolicyBundle>;
export const SignedBundle = z.strictObject({ bundle: PolicyBundle, signature: HybridSignature });
export const bundleBytes = (b: PolicyBundle) => new TextEncoder().encode(canonical(b));

export type BundleCheck = { ok: true; bundle: PolicyBundle; key_id: string } | { ok: false; reason: string };
/** A bundle as text: parsed, signed by an enrolled admin key (both schemes), and newer than the last one applied. */
export function checkBundle(text: string, admins: readonly PublicHybrid[], lastSeq: number): BundleCheck {
  let sb: z.infer<typeof SignedBundle>;
  try { sb = SignedBundle.parse(JSON.parse(text)); } catch { return { ok: false, reason: "not a signed policy bundle" }; }
  const v = hybridVerify(bundleBytes(sb.bundle), sb.signature, admins);
  if (!v.ok) return { ok: false, reason: v.reason };
  if (sb.bundle.seq <= lastSeq) return { ok: false, reason: `bundle ${sb.bundle.seq} is not newer than the last one applied (${lastSeq}): a replay` };
  return { ok: true, bundle: sb.bundle, key_id: v.key_id };
}

// --- Exports ----------------------------------------------------------------------------------------------------
/** Anything that looks like a credential is cut out of exported text (and out of the SIEM's lines, and the assistant's context). */
export const REDACT = /(sk-ant-[A-Za-z0-9_-]{8,}|github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|pc[ks][._][A-Za-z0-9._-]{16,}|Bearer\s+[A-Za-z0-9._~+/=-]{12,}|"pin"\s*:\s*"[^"]*")/g;
export const redact = (s: string, extra: readonly string[] = []) => { let out = s.replace(REDACT, "[redacted]"); for (const x of extra) if (x && x.length >= 8) out = out.split(x).join("[redacted]"); return out; };

export interface Signed { body: string; signature: HybridSignature }
export function signedExport(kind: "audit" | "compliance" | "backup", payload: unknown, keys: HybridKeys, at: string): Signed {
  const body = `${canonical({ schema: `purser.${kind}-export/v1`, at, payload })}\n`;
  return { body, signature: hybridSign(new TextEncoder().encode(body), keys) };
}

/** ISO/IEC 27001:2022 Annex A and DORA (Regulation (EU) 2022/2554) references for the self-test's checks: the owner's mapping. */
export const COMPLIANCE_MAP: Readonly<Record<string, { iso27001: string[]; dora: string[] }>> = {
  secure_boot: { iso27001: ["A.8.9"], dora: ["Art. 9(2)"] },
  pcr11_policy: { iso27001: ["A.8.9", "A.8.24"], dora: ["Art. 9(2)"] },
  boot_integrity: { iso27001: ["A.8.9"], dora: ["Art. 9(2)", "Art. 10(1)"] },
  lockdown: { iso27001: ["A.8.9"], dora: ["Art. 9(4)(c)"] },
  kernel_cmdline: { iso27001: ["A.8.9"], dora: ["Art. 9(4)(c)"] },
  sysctl: { iso27001: ["A.8.9"], dora: ["Art. 9(4)(c)"] },
  firewall: { iso27001: ["A.8.20", "A.8.22"], dora: ["Art. 9(4)(c)"] },
  usbguard: { iso27001: ["A.7.10", "A.8.1"], dora: ["Art. 9(4)(c)"] },
  kiosk: { iso27001: ["A.8.1", "A.8.5"], dora: ["Art. 9(4)(d)"] },
  time: { iso27001: ["A.8.17"], dora: ["Art. 10(1)"] },
  notary_key: { iso27001: ["A.8.24"], dora: ["Art. 9(4)(d)"] },
  thunderbolt: { iso27001: ["A.8.1"], dora: ["Art. 9(4)(c)"] },
  ssh: { iso27001: ["A.8.2", "A.8.20"], dora: ["Art. 9(4)(c)"] },
  audit: { iso27001: ["A.8.15"], dora: ["Art. 10(1)"] },
  journal_seal: { iso27001: ["A.8.15"], dora: ["Art. 10(1)", "Art. 12(1)"] },
};

// --- SIEM -------------------------------------------------------------------------------------------------------
export interface LogEvent { ts: number; unit: string; priority: number; message: string }
/** RFC 5424 syslog, framed by octet counting for TLS transport (RFC 5425). Redacted. */
export function syslogFrame(e: LogEvent, host: string): string {
  const pri = 8 * 4 + Math.min(7, Math.max(0, e.priority)); // facility 4: security/authorization
  const msg = redact(e.message).replace(/[\r\n]+/g, " ").slice(0, 2000);
  const line = `<${pri}>1 ${new Date(e.ts).toISOString()} ${host} ${e.unit.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 48) || "-"} - - - ${msg}`;
  return `${Buffer.byteLength(line)} ${line}`;
}
/** OTLP/HTTP JSON logs (opentelemetry-proto logs/v1). Redacted. */
export function otlpBody(events: readonly LogEvent[], host: string): string {
  const sev = (p: number) => (p <= 2 ? 21 : p === 3 ? 17 : p === 4 ? 13 : p <= 6 ? 9 : 5);
  return JSON.stringify({ resourceLogs: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "purser-os" } }, { key: "host.name", value: { stringValue: host } }] },
    scopeLogs: [{ scope: { name: "purser-os.journal" }, logRecords: events.map((e) => ({ timeUnixNano: String(Math.round(e.ts) * 1_000_000), severityNumber: sev(e.priority), body: { stringValue: redact(e.message).slice(0, 2000) }, attributes: [{ key: "unit", value: { stringValue: e.unit.slice(0, 80) } }] })) }] }] });
}
