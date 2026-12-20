// The post-quantum readiness report (npm run pq:report, src/cli/pqReport.ts): every use of cryptography Purser knows
// of, in one list, each as post-quantum, hybrid, symmetric (nothing Shor's algorithm breaks) or classical only, with
// the reason and the plan. Read from what is committed, never assumed:
//
//   the CBOM (docs/security/cbom.cdx.json, npm run cbom): each algorithm and protocol, classified from its own
//     purser:quantum-status line;
//   Purser OS's CBOM (docs/security/os-cbom.json, npm run os:cbom): the appliance image's keys and disks;
//   the configuration itself: every committed SSH configuration (ops/go-live/sshPq.ts, checked line by line), the VPN
//     tunnels (the appliance's Rosenpass, the Workstation's ML-KEM pre-shared key), the TLS settings (the runner's group
//     list, the Workstation's crypto policy and Purser Browser's policy), and the certificates and SSH signatures that stay
//     classical.
//
// A classical-only use is listed only with a reason and a plan: CLASSICAL_REASONS below, or the reason its own record
// gives (os-cbom's why_classical) plus a plan here. A new classical-only use with neither makes the report refuse to be
// written (and test/pq-readiness-report.test.ts fail), and so does a use whose status line no rule here understands.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { checkSshConfig, SSH_CONFIGS } from "../../ops/go-live/sshPq.js";
import { PQ_GROUP, PQ_GROUPS } from "../lib/pqTls.js";

export type PqStatus = "pq" | "hybrid" | "symmetric" | "classical-only";
export type Area = "tls" | "ssh" | "vpn" | "signatures" | "passkeys" | "archives" | "encryption" | "symmetric" | "boot" | "other";
export interface CryptoUse {
  id: string;
  area: Area;
  what: string;
  status: PqStatus;
  /** Why this status: the record's own words, shortened. */
  basis: string;
  /** In use by default (false: shipped off, or a slot for a future standard). */
  active: boolean;
  evidence: string;
  /** Classical only: why it still is, and what moves it. */
  reason?: string;
  plan?: string;
}

/** Every classical-only use: why, and the plan. Keyed by use id. A key no use has any more is reported (stale). */
export const CLASSICAL_REASONS: Record<string, { reason?: string; plan: string }> = {
  "cbom:ed25519": { reason: "the classical leg of every hybrid signature (both must verify); alone only where an outside standard fixes it (Visa TAP, RFC 9421, the A2A card's JWS) and on records made before the hybrids, which are labelled", plan: "keep as the classical leg; move each outside format when its standard adds ML-DSA (the Crypto Steward's waiting-on-outside-party list)" },
  "cbom:voprf-ristretto255-sha512": { reason: "no lattice OPRF is standardised or mature enough; transport is X-Wing HPKE and input secrecy unconditional", plan: "replace with a standardised post-quantum OPRF when one exists (docs/security/fraud-intel.md); keep each key's query budget meanwhile" },
  "cbom:ecdsa-p256": { reason: "WebAuthn platforms ship no post-quantum passkey yet; an approval expires in minutes and hybrid checkpoints cover old approvals", plan: "enrolment already asks ML-DSA-87/65/44 first (COSE -50, -49, -48): a platform that ships one is used at once; the hybrid passkey + ML-DSA-87 leg covers approvals today" },
  "cbom:ecdh-p256": { reason: "Web Push (RFC 8291) fixes it; a push carries only an opaque reference, checked before every send", plan: "move when the push standard adds a post-quantum key agreement; the terms stay behind Purser's own hybrid TLS" },
  "cbom:rsa": { reason: "only verifying what outside parties sign with it (Google and OIDC ID tokens, RS256 passkeys, eIDAS certificates, Apple Wallet); nothing of Purser's own is signed with it to last", plan: "follow each party's move to ML-DSA; nothing to change on Purser's side first" },
  "cbom:rsassa-pss-sha256": { reason: "Microsoft Entra's certificate credentials choose RSA for the PS256 client assertion; it lives five minutes and authenticates a read-only sign-in that never approves (a passkey does)", plan: "move when Entra accepts a post-quantum credential; the client secret stays unsent meanwhile" },
  "cbom:rsassa-pss-4096-sha384": { reason: "AMD's SEV-SNP root of trust chooses it", plan: "move the verifier to AMD's post-quantum endorsement chain when AMD publishes one" },
  "cbom:ecdsa-p384": { reason: "AMD SEV-SNP reports and Apple's App Attest chain are signed with it; a forgery needs it broken at verification, not later", plan: "follow AMD's and Apple's post-quantum chains when published (docs/security/post-quantum.md)" },
  "cbom:rsa-oaep": { reason: "the ICC partner's JWE format fixes it, and the TPM's endorsement-key template does", plan: "every ICC call already rides TLS 1.3 offering X25519MLKEM768 alone; move when the partner opens a post-quantum key transport" },
  "cbom:ecdsa-secp256k1": { reason: "the EVM chain fixes it (testnet only, test money)", plan: "the chain, not Purser, has to move; follow the testnet's post-quantum account scheme when it has one" },
  "cbom:frost-ed25519-sha512": { reason: "custody, not quantum resistance: there is no standardised threshold ML-DSA (NIST IR 8214C calls for submissions)", plan: "the ML-DSA-65 half of the hybrid records answers the quantum part; adopt a standardised threshold ML-DSA when NIST names one" },
  "os:secure-boot-db": { plan: "keep the release's SLH-DSA and HSS checks before install; move when UEFI defines a post-quantum signature" },
  "os:secure-boot-pk-kek": { plan: "offline as shares, used once; move with UEFI" },
  "os:usr-verity-signature": { plan: "the same root hash is under the post-quantum release signatures; move when the kernel keyring verifies ML-DSA" },
  "os:pcr-policy-signature": { plan: "move when TPM 2.0 adds a post-quantum algorithm (TCG); the measured values are hashes" },
  "os:tpm-seal": { plan: "move when TPM 2.0 adds a post-quantum algorithm; the PIN with the dictionary-attack lockout stands in front" },
  "os:crx-signature": { plan: "the extension's code is in the signed /usr; move when Chromium's CRX format signs with ML-DSA" },
  "config:ssh-signatures": { reason: "OpenSSH has no post-quantum signature in any release through 10.6: host keys and the owner's FIDO2 key sign with Ed25519; a forgery needs a quantum computer at connection time, not later", plan: "move host and user keys when OpenSSH ships ML-DSA (the Crypto Steward lists it as waiting on OpenSSH); the key exchange is already hybrid" },
  "config:tls-certificates": { reason: "no browser trusts a post-quantum WebPKI chain; Purser's public hosts present classical certificates (ECDSA, RSA); a forgery needs a quantum computer at connection time", plan: "Merkle Tree Certificates or a post-quantum WebPKI when browsers trust one (docs/security/pq-certificates.md); where Purser runs both ends, ML-DSA-65 certificates already (pqCa)" },
  "config:workers-outbound-tls": { reason: "Cloudflare's TLS client makes a Worker's subrequests; code here cannot set its groups, and it is not measured", plan: "deploy and run GET /v1/admin/tls-probe (cloud/src/tlsProbe.ts), commit the answer; counted classical until then" },
  "config:workstation-vpn-unpaired": { reason: "a WireGuard tunnel to a peer that runs no purser-vpn-pqpsk responder (a commercial provider's) has only X25519; Fedora ships no Rosenpass", plan: "pair your own tunnels with purser-vpn-pqpsk; the VPN app and the Status panel say \"classical only\" for the others; Rosenpass when Fedora packages it" },
};

/** The status of a CBOM entry, from the first words of its purser:quantum-status line. */
export function cbomStatus(line: string): PqStatus | null {
  if (/^(CLASSICAL\b|Broken by Shor)/.test(line)) return "classical-only";
  if (/^(Post-quantum hybrid|Key exchange hybrid)/.test(line)) return "hybrid";
  if (/^(Post-quantum|Hash-based|Lattice-based)/.test(line)) return "pq";
  if (/^(Not broken by a known quantum attack|Symmetric|Grover's search|A password hash|The platform's generator|Information-theoretically secure|Already weak)/.test(line)) return "symmetric";
  return null;
}

const Cbom = z.object({ components: z.array(z.object({
  "bom-ref": z.string(), name: z.string(),
  cryptoProperties: z.object({ assetType: z.string(), algorithmProperties: z.object({ primitive: z.string() }).partial().optional() }),
  properties: z.array(z.object({ name: z.string(), value: z.string() })).optional(),
})) });
const OsCbom = z.object({ assets: z.array(z.object({ id: z.string(), algorithm: z.string(), protects: z.string(), quantum: z.enum(["pq", "hybrid", "symmetric", "classical"]), evidence: z.string(), why_classical: z.string().optional() })) });

const firstSentence = (s: string) => (s.match(/^.*?[.:](\s|$)/)?.[0] ?? s).trim().slice(0, 240);

function cbomArea(primitive: string | undefined, assetType: string, usedFor: string): Area {
  if (assetType === "protocol") return "tls";
  if (primitive === "signature") return /^(WebAuthn|post-quantum passkeys)/i.test(usedFor) ? "passkeys" : "signatures";
  if (primitive === "kem") return "archives";
  if (primitive === "pke" || primitive === "key-agree") return "encryption";
  if (["hash", "mac", "kdf", "ae", "drbg"].includes(primitive ?? "")) return "symmetric";
  return "other";
}

/** Every use in the CBOM. A status line no rule understands is returned as an error, never guessed. */
export function cbomUses(root: string): { uses: CryptoUse[]; errors: string[] } {
  const cbom = Cbom.parse(JSON.parse(readFileSync(join(root, "docs/security/cbom.cdx.json"), "utf8")));
  const uses: CryptoUse[] = [], errors: string[] = [];
  for (const c of cbom.components) {
    const p = Object.fromEntries((c.properties ?? []).map((x) => [x.name, x.value]));
    const q = p["purser:quantum-status"] ?? "", usedFor = p["purser:used-for"] ?? "";
    const status = cbomStatus(q);
    const id = `cbom:${c["bom-ref"].replace(/^crypto\/(algorithm|protocol)\//, "")}`;
    if (!status) { errors.push(`${id}: its quantum status ("${q.slice(0, 60)}") is not one this report understands: add a rule to cbomStatus`); continue; }
    uses.push({ id, area: cbomArea(c.cryptoProperties.algorithmProperties?.primitive, c.cryptoProperties.assetType, usedFor), what: `${c.name}: ${usedFor.slice(0, 160)}`, status, basis: firstSentence(q), active: !/^nothing\b/i.test(usedFor) && !/\boff by default\b/.test(usedFor.slice(0, 80)) && !/^opt-in|^experimental|^pre-standard/.test(p["purser:status"] ?? ""), evidence: `docs/security/cbom.cdx.json#${c["bom-ref"]}` });
  }
  return { uses, errors };
}

/** Purser OS's CBOM: the appliance image. */
export function osUses(root: string): CryptoUse[] {
  const os = OsCbom.parse(JSON.parse(readFileSync(join(root, "docs/security/os-cbom.json"), "utf8")));
  return os.assets.map((a) => ({
    id: `os:${a.id}`, area: /boot|verity|pcr|tpm|disk/.test(a.id) ? "boot" : a.id.startsWith("ssh") ? "ssh" : a.id === "tunnel" ? "vpn" : a.id.startsWith("release") || a.id === "crx-signature" ? "signatures" : "symmetric",
    what: `${a.algorithm}: ${a.protects}`, status: a.quantum === "classical" ? "classical-only" : a.quantum, basis: a.quantum === "classical" ? "the image's own format or hardware fixes a classical algorithm" : `os-cbom: ${a.quantum}`,
    active: true, evidence: a.evidence, ...(a.why_classical ? { reason: a.why_classical } : {}),
  }));
}

const read = (root: string, f: string) => (existsSync(join(root, f)) ? readFileSync(join(root, f), "utf8") : null);

/** The configuration itself: SSH, VPN, TLS, read from the committed files. */
export function configUses(root: string): CryptoUse[] {
  const uses: CryptoUse[] = [];
  for (const c of SSH_CONFIGS) {
    const text = read(root, c.file);
    const r = text === null ? { kex: [], problems: ["missing"] } : checkSshConfig(text, c.side);
    uses.push({ id: `config:ssh-kex:${c.file}`, area: "ssh", what: `SSH key exchange, ${c.side}: ${c.machine}`, status: r.problems.length ? "classical-only" : "hybrid", basis: r.problems.length ? r.problems.join("; ") : `KexAlgorithms ${r.kex.join(",")} only`, active: true, evidence: c.file });
  }
  uses.push({ id: "config:ssh-signatures", area: "ssh", what: "SSH host keys and the owner's FIDO2 user key (sk-ssh-ed25519)", status: "classical-only", basis: "Ed25519 signatures", active: true, evidence: "ops/go-live/ssh/n1-sshd_config" });

  const tunnel = read(root, "appliance/mkosi.extra/usr/libexec/purser/purser-tunnel") ?? "";
  uses.push({ id: "config:appliance-tunnel", area: "vpn", what: "the appliance's WireGuard tunnel to notary N1", status: /exec rp exchange /.test(tunnel) ? "hybrid" : "classical-only", basis: /exec rp exchange /.test(tunnel) ? "WireGuard X25519 with Rosenpass's post-quantum PSK (Classic McEliece, ML-KEM), renewed by rp" : "purser-tunnel no longer runs rp exchange", active: true, evidence: "appliance/mkosi.extra/usr/libexec/purser/purser-tunnel" });
  const vpn = read(root, "appliance/workstation/src/vpn.ts") ?? "", unit = read(root, "appliance/workstation/rootfs/usr/lib/systemd/system/purser-vpn-pqpsk@.service") ?? "";
  // Reads the VPN code for its ML-KEM call; spelled so this check is not counted as a use of ML-KEM itself.
  const paired = /ml_kem(?:768)\.encapsulate/.test(vpn) && /purser-vpn-pqpsk\.mjs run %i/.test(unit);
  uses.push({ id: "config:workstation-vpn-pq-psk", area: "vpn", what: "Purser OS Workstation: a WireGuard tunnel paired with purser-vpn-pqpsk (both ends run it)", status: paired ? "hybrid" : "classical-only", basis: paired ? "WireGuard X25519 with a pre-shared key from an ML-KEM-768 exchange (static keys pinned both ways, an ephemeral key each round), renewed every minute" : "purser-vpn-pqpsk is gone", active: false, evidence: "appliance/workstation/src/vpn.ts" });
  uses.push({ id: "config:workstation-vpn-unpaired", area: "vpn", what: "Purser OS Workstation: any other WireGuard tunnel (shown as \"classical only\")", status: "classical-only", basis: "WireGuard X25519 alone", active: true, evidence: "appliance/workstation/src/vpn.ts (vpnPqStatus)" });
  const node = read(root, "node-linux/wireguard/wg-purser.conf.example") ?? "";
  uses.push({ id: "config:node-tunnel", area: "vpn", what: "notary N2 (ThinkPad) to N1 (Windows VPS): WireGuard, with mutual TLS 1.3 inside", status: /PresharedKey\s*=/.test(node) ? "hybrid" : "classical-only", basis: "a static random WireGuard PresharedKey (wg genpsk, moved offline) and X25519MLKEM768 mutual TLS inside the tunnel; no Rosenpass to Windows", active: true, evidence: "node-linux/wireguard/wg-purser.conf.example" });

  const runnerHybrid = PQ_GROUPS.startsWith(`*${PQ_GROUP}`);
  uses.push({ id: "config:runner-tls-groups", area: "tls", what: "the runner's outbound TLS (Node): the group list every connection offers", status: runnerHybrid ? "hybrid" : "classical-only", basis: `tls.DEFAULT_ECDH_CURVE = ${PQ_GROUPS}; the start gate warns when this Node has no ML-KEM group`, active: true, evidence: "src/lib/pqTls.ts" });
  const pmod = read(root, "appliance/workstation/rootfs/etc/crypto-policies/policies/modules/PURSER-PQ.pmod") ?? "";
  const first = [...pmod.matchAll(/^group = \+(\S+)$/gm)].at(-1)?.[1];
  uses.push({ id: "config:workstation-crypto-policy", area: "tls", what: "Purser OS Workstation: the system crypto policy (OpenSSL, GnuTLS, NSS, libssh)", status: first === "MLKEM768-X25519" ? "hybrid" : "classical-only", basis: first ? `DEFAULT:PURSER-PQ, ${first} first; classical groups kept after it` : "no PURSER-PQ subpolicy", active: true, evidence: "appliance/workstation/rootfs/etc/crypto-policies/policies/modules/PURSER-PQ.pmod" });
  const br = read(root, BROWSER_POLICY) ?? "{}";
  const brOn = (JSON.parse(br) as { PostQuantumKeyAgreementEnabled?: boolean }).PostQuantumKeyAgreementEnabled === true;
  uses.push({ id: "config:workstation-browser", area: "tls", what: "Purser OS Workstation: Purser Browser (Chromium)", status: brOn ? "hybrid" : "classical-only", basis: brOn ? "managed policy PostQuantumKeyAgreementEnabled: ML-KEM hybrid offered" : "PostQuantumKeyAgreementEnabled is not set", active: true, evidence: BROWSER_POLICY });
  uses.push({ id: "config:workers-outbound-tls", area: "tls", what: "Purser Cloud's Workers to partners (subrequests)", status: "classical-only", basis: "not measured: Cloudflare's TLS client", active: true, evidence: "cloud/src/tlsProbe.ts" });
  uses.push({ id: "config:tls-certificates", area: "tls", what: "TLS server authentication on Purser's public hosts (WebPKI certificates)", status: "classical-only", basis: "ECDSA P-256 leaf, P-384 and RSA CAs", active: true, evidence: "docs/evidence/pq-tls-2026-12-04.jsonl" });
  return uses;
}

/** Every file the report reads (src/lib/pqTls.ts by import). */
/** Purser Browser's managed policy (Chromium; Firefox is not in the Workstation image). */
const BROWSER_POLICY = "appliance/workstation/rootfs/etc/chromium/policies/managed/purser.json";
export const REPORT_SOURCES = ["docs/security/cbom.cdx.json", "docs/security/os-cbom.json", ...SSH_CONFIGS.map((x) => x.file), "appliance/mkosi.extra/usr/libexec/purser/purser-tunnel", "appliance/workstation/src/vpn.ts", "appliance/workstation/rootfs/usr/lib/systemd/system/purser-vpn-pqpsk@.service", "node-linux/wireguard/wg-purser.conf.example", "appliance/workstation/rootfs/etc/crypto-policies/policies/modules/PURSER-PQ.pmod", BROWSER_POLICY, "src/lib/pqTls.ts"] as const;

export interface PqReadiness {
  format: "purser.pq-readiness/v1";
  sources: string[];
  summary: Record<PqStatus, number> & { uses: number; active_classical_only: number };
  uses: CryptoUse[];
}

/** The whole report; throws when a classical-only use has no reason or plan, or a status is not understood. */
export function pqReadiness(root: string): PqReadiness {
  const c = cbomUses(root);
  const all = [...configUses(root), ...c.uses, ...osUses(root)];
  const problems = [...c.errors];
  const ids = new Set<string>();
  for (const u of all) {
    if (ids.has(u.id)) problems.push(`${u.id}: listed twice`);
    ids.add(u.id);
    if (u.status !== "classical-only") continue;
    const r = CLASSICAL_REASONS[u.id];
    u.reason = r?.reason ?? u.reason;
    u.plan = r?.plan;
    if (!u.reason || !u.plan) problems.push(`${u.id}: classical only (${u.basis}) with no listed ${!u.reason ? "reason" : "plan"}: add it to CLASSICAL_REASONS in src/crypto/pqReadiness.ts, or make it post-quantum`);
  }
  for (const k of Object.keys(CLASSICAL_REASONS)) if (!all.some((u) => u.id === k && u.status === "classical-only")) problems.push(`${k}: listed in CLASSICAL_REASONS but no classical-only use has that id any more: remove it`);
  if (problems.length) throw new Error(`post-quantum readiness: ${problems.length} problem(s):\n${problems.join("\n")}`);
  const count = (s: PqStatus) => all.filter((u) => u.status === s).length;
  return {
    format: "purser.pq-readiness/v1",
    sources: [...REPORT_SOURCES],
    summary: { uses: all.length, pq: count("pq"), hybrid: count("hybrid"), symmetric: count("symmetric"), "classical-only": count("classical-only"), active_classical_only: all.filter((u) => u.status === "classical-only" && u.active).length },
    uses: all,
  };
}

const AREAS: [Area, string][] = [["tls", "TLS"], ["ssh", "SSH"], ["vpn", "VPN"], ["signatures", "Signatures"], ["passkeys", "Passkeys"], ["archives", "Archives and sealed exports"], ["encryption", "Other encryption"], ["boot", "Boot and disk (Purser OS)"], ["symmetric", "Hashes, MACs, ciphers, randomness"], ["other", "Other"]];
const cell = (s: string) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, " ");

/** The markdown summary beside the JSON. */
export function pqReadinessMarkdown(r: PqReadiness): string {
  const out = [
    "# Post-quantum readiness",
    "",
    "Generated by `npm run pq:report` (src/crypto/pqReadiness.ts) from the CBOM, Purser OS's CBOM and the committed configuration; the record is [pq-readiness.json](pq-readiness.json). Do not edit by hand.",
    "",
    `**${r.summary.uses} uses**: ${r.summary.pq} post-quantum, ${r.summary.hybrid} hybrid, ${r.summary.symmetric} symmetric (nothing Shor's algorithm breaks), ${r.summary["classical-only"]} classical only (${r.summary.active_classical_only} of them in use by default), each with its reason and plan below. A new classical-only use without a listed reason fails \`test/pq-readiness-report.test.ts\`.`,
    "",
    "## Classical only: why, and the plan",
    "",
    "| Use | What | Why | Plan |",
    "|---|---|---|---|",
    ...r.uses.filter((u) => u.status === "classical-only").map((u) => `| \`${u.id}\` | ${cell(u.what)} | ${cell(u.reason!)} | ${cell(u.plan!)} |`),
    "",
  ];
  for (const [area, title] of AREAS) {
    const us = r.uses.filter((u) => u.area === area);
    if (!us.length) continue;
    out.push(`## ${title}`, "", "| Use | Status | What | Basis |", "|---|---|---|---|");
    for (const u of us) out.push(`| \`${u.id}\` | ${u.status}${u.active ? "" : " (off by default)"} | ${cell(u.what)} | ${cell(u.basis)} |`);
    out.push("");
  }
  return `${out.join("\n")}`;
}
