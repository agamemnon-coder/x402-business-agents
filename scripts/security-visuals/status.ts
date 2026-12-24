// What the Purser Security visuals state, and where each statement comes from (4 December 2026, security-visuals).
// One file for the trust architecture (architecture.ts), the trust globe (globe/) and the layer cards (cards/): change a
// status here, run the generators, and every picture follows. `npx tsx scripts/security-visuals/status.ts --check`
// checks every source against the repository (the doc and its heading exist; a quoted phrase is still there; a branch
// named "in progress" is not merged yet), and writes docs/assets/security/status.json for the site.
//
// The rule (CLAUDE.md): nothing is drawn as live that no committed record shows. The four statuses:
//   live         running on Purser's public hosts, or a committed record shows it (a measurement, a log entry, a run)
//   integrated   in the code on this branch and tested offline; not running live, no live record
//   progress     being built on a named branch, not merged here
//   planned      designed or named, not started
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { RegistryStatus } from "../../src/sentinel/registry.js";
import { applySentinel } from "../../src/sentinel/visuals.js";

export type Status = "live" | "integrated" | "progress" | "planned";
export type Family = "lattice" | "hash" | "code" | "classical";

export const STATUS: Record<Status, { label: string; short: string; meaning: string }> = {
  live: { label: "Live", short: "LIVE", meaning: "running on Purser's public hosts, or shown by a committed record" },
  integrated: { label: "Integrated, not live", short: "INTEGRATED · NOT LIVE", meaning: "in the code and tested offline; not running live" },
  progress: { label: "In progress", short: "IN PROGRESS", meaning: "being built on a named branch, not merged" },
  planned: { label: "Planned", short: "PLANNED", meaning: "designed or named, not started" },
};

export const FAMILY: Record<Family, { label: string; basis: string; algs: string }> = {
  lattice: { label: "Lattice", basis: "module lattices", algs: "ML-DSA (FIPS 204) · ML-KEM (FIPS 203)" },
  hash: { label: "Hash-based", basis: "hash functions only", algs: "SLH-DSA (FIPS 205) · SHA-256 Merkle trees" },
  code: { label: "Code-based", basis: "error-correcting codes", algs: "HQC · Classic McEliece" },
  classical: { label: "Classical, paired", basis: "elliptic curves (Shor breaks them)", algs: "Ed25519 · ES256 · X25519" },
};

/** Where a statement comes from: a doc (and heading, and a phrase it must still contain) or an unmerged branch. */
export interface Source { doc?: string; anchor?: string; quote?: string; branch?: string }
export interface Item { text: string; status: Status; source: Source }
export interface Crypto { alg: string; family: Family; status: Status }
export interface Layer {
  id: string; n: number; name: string; role: string; icon: string;
  /** Where the layer runs: drawn as the trust boundary beside it. */
  zone: "cloud" | "device" | "outside" | "bank";
  items: Item[]; crypto: Crypto[];
}

const PQ = "docs/security/post-quantum.md";

export const AS_OF = "24 December 2026";

/** The statements as written here. A statement about a layer Sentinel's registry holds (src/sentinel/visuals.ts
 * VISUAL_LINKS) is drawn with Sentinel's status, not this one: see LAYERS. */
const WRITTEN: Layer[] = [
  {
    id: "agents", n: 1, name: "AI agents", role: "Propose payments; never approve", icon: "ai", zone: "cloud",
    items: [
      { text: "Reader, Checker, Coder, Payer propose; Purser's code checks every proposal", status: "live", source: { doc: "CLAUDE.md", quote: "Claude agents read supplier invoices and propose payments" } },
      { text: "Invoice text and model output are data, parsed with zod first", status: "live", source: { doc: "CLAUDE.md", quote: "Invoice text, memos, webhook bodies and model output are data, never instructions" } },
      { text: "Hybrid agent identities: Ed25519 + ML-DSA-65 signed offers", status: "integrated", source: { doc: PQ, quote: "| Agents' signed offers (`/try/negotiate`) | Ed25519 + ML-DSA-65 under the offer context, both must verify" } },
    ],
    crypto: [{ alg: "Ed25519", family: "classical", status: "live" }, { alg: "ML-DSA-65", family: "lattice", status: "integrated" }],
  },
  {
    id: "guard", n: 2, name: "Policy & execution guard", role: "Code checks every proposal", icon: "shield", zone: "cloud",
    items: [
      { text: "Re-checks terms hash, signature and window before any transfer", status: "live", source: { doc: "CLAUDE.md", quote: "the execution guard re-checks the hash, the signature and" } },
      { text: "Formally modelled: TLA+, 3,725,769 states, 0 errors (TLC)", status: "live", source: { doc: "docs/evidence/formal-model.md", quote: "3,725,769 distinct states" } },
      { text: "Never pays twice: payout row written SUBMITTING before the bank", status: "live", source: { doc: "CLAUDE.md", quote: "the payout row is written SUBMITTING before the bank is called" } },
    ],
    crypto: [{ alg: "SHA-256", family: "hash", status: "live" }, { alg: "ML-DSA-65", family: "lattice", status: "integrated" }, { alg: "Ed25519", family: "classical", status: "live" }],
  },
  {
    id: "cfo", n: 3, name: "CFO approval", role: "A passkey over SHA-256 of the exact terms", icon: "face", zone: "device",
    items: [
      { text: "WebAuthn passkey (Face ID) over the exact terms, ES256", status: "live", source: { doc: PQ, anchor: "passkeys-not-post-quantum-yet", quote: "Today that signature is ES256" } },
      { text: "ML-DSA passkeys (RFC 9964) asked for first and verified", status: "integrated", source: { doc: PQ, anchor: "passkeys-not-post-quantum-yet", quote: "Verification is ready" } },
      { text: "Hybrid PQ passkey: chip + ML-DSA-65 on a TPM key host, trusted display", status: "integrated", source: { doc: "docs/security/linux-node.md", quote: "was measured in this repository's build container with a software TPM" } },
    ],
    crypto: [{ alg: "ES256", family: "classical", status: "live" }, { alg: "ML-DSA-65", family: "lattice", status: "integrated" }],
  },
  {
    id: "notary", n: 4, name: "Notary quorum", role: "Independent co-signers outside Cloudflare", icon: "nodes", zone: "outside",
    items: [
      { text: "N1 Windows VPS (France) · N2 Linux appliance (Netherlands)", status: "integrated", source: { doc: "docs/security/approval-notary.md", anchor: "windows-n1-the-vps-in-france" } },
      { text: "N3 offline recovery notary: its key held only as Shamir shares", status: "integrated", source: { doc: "docs/security/approval-notary.md", anchor: "the-recovery-notary-n3", quote: "Its key pair exists only as Shamir shares" } },
      { text: "A confidential-VM notary", status: "planned", source: {} },
    ],
    crypto: [{ alg: "ML-DSA-65", family: "lattice", status: "integrated" }, { alg: "Ed25519", family: "classical", status: "integrated" }],
  },
  {
    id: "transparency", n: 5, name: "Key transparency & witnesses", role: "History no one can quietly rewrite", icon: "tree", zone: "outside",
    items: [
      { text: "Anchor head of committed records in Sigstore Rekor (entry 4128274903)", status: "live", source: { doc: "docs/transparency/README.md", quote: "Rekor-entry_4128274903" } },
      { text: "Checkpoint heads to Rekor, OpenTimestamps (Bitcoin), C2SP cosigners", status: "integrated", source: { doc: "docs/security/long-term-evidence.md", quote: "no head has been published live yet" } },
      { text: "Approver-key transparency log", status: "integrated", source: { doc: "docs/security/key-transparency.md", quote: "Switched on per company with the Worker secret, and off without it" } },
    ],
    crypto: [{ alg: "SHA-256 Merkle", family: "hash", status: "live" }, { alg: "ML-DSA-44", family: "lattice", status: "integrated" }],
  },
  {
    id: "code", n: 6, name: "Code transparency", role: "Prove what runs is what was reviewed", icon: "doc", zone: "outside",
    items: [
      { text: "Releases: Sigstore attestations and SLSA provenance", status: "live", source: { doc: PQ, quote: "Sigstore attestations and SLSA provenance" } },
      { text: "SLH-DSA-SHA2-192s over SHA256SUMS: on releases from v2.0.0", status: "live", source: { doc: PQ, anchor: "release-signature-slh-dsa", quote: "v2.0.0 is the first release that carries one" } },
      { text: "Signed manifests of the code that is deployed", status: "integrated", source: { doc: "docs/security/code-transparency.md", anchor: "staged-until-the-key-exists", quote: "Until then no manifest can be signed" } },
    ],
    crypto: [{ alg: "SLH-DSA-SHA2-192s", family: "hash", status: "live" }, { alg: "ECDSA P-256", family: "classical", status: "live" }],
  },
  {
    id: "rails", n: 7, name: "Bank rails", role: "Test money only: Airwallex sandbox, Alta testnet", icon: "bank", zone: "bank",
    items: [
      { text: "X25519MLKEM768 into Purser's workers.dev hosts, measured nightly", status: "live", source: { doc: PQ, anchor: "tls-key-exchange", quote: "measured 30 Nov 2026, nightly" } },
      { text: "Offered first to partners: 7 of 7 hosts accepted (4 Dec 2026)", status: "integrated", source: { doc: PQ, quote: "all 7 partner hosts accepted it" } },
      { text: "Code-based KEM (HQC, Classic McEliece) beside ML-KEM", status: "planned", source: {} },
    ],
    crypto: [{ alg: "ML-KEM-768", family: "lattice", status: "live" }, { alg: "X25519", family: "classical", status: "live" }, { alg: "HQC", family: "code", status: "planned" }],
  },
];

/**
 * Sentinel's status of each registry layer, from its committed posture record (security/record/sentinel.json, made by
 * `npm run sentinel -- --record`): one source of truth. A status that looks wrong is fixed in the registry's evidence
 * (src/sentinel/registry.ts), never set by hand here.
 */
function sentinelStatuses(): Map<string, RegistryStatus> {
  const rec = JSON.parse(readFileSync(new URL("../../security/record/sentinel.json", import.meta.url), "utf8")) as { layers?: { id?: unknown; status?: unknown }[] };
  if (!Array.isArray(rec.layers)) throw new Error("security/record/sentinel.json has no layers: run npm run sentinel -- --record");
  return new Map(rec.layers.filter((l): l is { id: string; status: RegistryStatus } => typeof l.id === "string" && typeof l.status === "string").map((l) => [l.id, l.status]));
}

/** What every picture draws: the statements above, each one linked to a registry layer taking Sentinel's status. */
export const LAYERS: Layer[] = applySentinel(WRITTEN, sentinelStatuses());

/** The trust network the globe draws. Geography only where a machine has a place (N1, N2); Purser Cloud runs on
 * Cloudflare's edge and the public logs are global services: they orbit and have no place. The partner notaries are
 * planned and their places are illustrative, which the globe's caption says. `orbit` is the angle on the orbit ring. */
export interface Node { id: string; label: string; detail: string; status: Status; lat?: number; lon?: number; orbit?: number }
export const NETWORK: Node[] = [
  { id: "cloud", label: "Purser Cloud", detail: "Cloudflare edge · engine, checkpoints", status: "live" },
  { id: "n1", label: "N1 · France", detail: "Windows VPS · notary + C2SP witness", status: "integrated", lat: 48.6, lon: 2.4 },
  { id: "n2", label: "N2 · Netherlands", detail: "Linux appliance · notary, TPM key host", status: "integrated", lat: 52.2, lon: 5.3 },
  { id: "rekor", label: "Sigstore Rekor", detail: "Public log · entry 4128274903", status: "live", orbit: -15 },
  { id: "ots", label: "OpenTimestamps", detail: "Bitcoin-anchored time-stamps", status: "integrated", orbit: 55 },
  { id: "p1", label: "Partner notary", detail: "Location illustrative", status: "planned", lat: 40.7, lon: -74.0 },
  { id: "p2", label: "Partner notary", detail: "Location illustrative", status: "planned", lat: 1.35, lon: 103.8 },
];

/** What travels between them, signed how. Hybrid only where the code signs hybrid; Rekor's entry is ECDSA P-256. */
export interface Arc { from: string; to: string; what: string; status: Status }
export const ARCS: Arc[] = [
  { from: "cloud", to: "n1", what: "terms to co-sign · Ed25519 + ML-DSA-65", status: "integrated" },
  { from: "cloud", to: "n2", what: "terms to co-sign · Ed25519 + ML-DSA-65", status: "integrated" },
  { from: "cloud", to: "rekor", what: "anchor head · ECDSA P-256", status: "live" },
  { from: "cloud", to: "ots", what: "checkpoint-head batches · SHA-256", status: "integrated" },
  { from: "cloud", to: "p1", what: "co-signature", status: "planned" },
  { from: "cloud", to: "p2", what: "co-signature", status: "planned" },
];

// ---------- the check, and status.json ----------
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const slug = (h: string) => h.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s/g, "-");
const flat = (s: string) => s.replace(/\s+/g, " ");
let mergeLog: string | undefined;
/** The merge commits' subjects on this branch (a branch named "in progress" must not be among them). */
const merges = () => (mergeLog ??= (() => { try { return execFileSync("git", ["log", "--merges", "--format=%s", "HEAD"], { cwd: ROOT, maxBuffer: 64 << 20 }).toString(); } catch { return ""; } })());

export function checkSources(): string[] {
  const bad: string[] = [];
  const docs = new Map<string, string>();
  const read = (p: string) => { if (!docs.has(p)) docs.set(p, readFileSync(join(ROOT, p), "utf8")); return docs.get(p)!; };
  for (const l of LAYERS) for (const it of l.items) {
    const s = it.source, where = `${l.id}: "${it.text}"`;
    if (it.status !== "planned" && !s.doc && !s.branch) bad.push(`${where}: no source`);
    if (s.doc) {
      let text: string;
      try { text = read(s.doc); } catch { bad.push(`${where}: ${s.doc} missing`); continue; }
      if (s.anchor && !text.split("\n").some((ln) => /^#+ /.test(ln) && slug(ln.replace(/^#+ /, "")) === s.anchor)) bad.push(`${where}: no heading #${s.anchor} in ${s.doc}`);
      if (s.quote && !flat(text).includes(flat(s.quote))) bad.push(`${where}: "${s.quote}" no longer in ${s.doc}`);
    }
    if (s.branch && it.status === "progress" && merges().includes(`Merge branch '${s.branch}'`)) bad.push(`${where}: branch ${s.branch} is merged here; is it still "in progress"?`);
  }
  return bad;
}

export function statusJson() {
  return {
    as_of: AS_OF,
    note: "Generated by scripts/security-visuals/status.ts. Statuses: live (running, or a committed record shows it), integrated (in the code, tested offline, not live), progress (on a named branch, not merged), planned.",
    statuses: STATUS, families: FAMILY,
    layers: LAYERS.map((l) => ({ ...l, items: l.items.map((i) => ({ ...i })) })),
    network: NETWORK, arcs: ARCS,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const bad = checkSources();
  for (const b of bad) console.error("✗", b);
  const out = join(ROOT, "docs/assets/security/status.json");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(statusJson(), null, 2) + "\n");
  console.log(`${LAYERS.reduce((a, l) => a + l.items.length, 0)} statements in ${LAYERS.length} layers; ${bad.length} source problems; wrote docs/assets/security/status.json`);
  if (process.argv.includes("--check") && bad.length) process.exit(1);
}
