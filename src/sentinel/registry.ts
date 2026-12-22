// Purser Sentinel's layer registry (docs/security/sentinel.md): every security layer the current rounds add, each with
// the evidence that must exist (files, tests, records), the live check that shows it switched on (a committed record or
// configuration; a public endpoint only on request, read-only, no secret), and its weight in the score. Its status is
// derived here from that evidence, never set by hand:
//
//   planned       no code, test or record of the layer exists yet (a design document alone is still planned);
//   in-progress   some of its design evidence exists, not all: it scores zero, and the check names what is missing;
//   integrated    all of its design evidence exists (built and tested), but its live check does not hold: not live;
//   live          all of its design evidence exists AND every live check holds (switched on and verified live).
//
// Two scores, out of 100, from the weights: design (the layers that are integrated or live) and operation (the layers
// that are live). "Integrated, not live" counts for design and never for operation.
//
// Pure apart from reading the repository through a Tree (an injected reader, so tests run on fixtures): no clock (the
// day is an argument), no network, no model, no key. Every record is parsed as data (zod where it has a schema); a
// record's words never change a status: only its presence, its date and the fields the check names do.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { LayerId } from "./types.js";

export const METHOD_VERSION = "purser.sentinel-method/v1 (2026-12-04)";

export const REGISTRY_STATUSES = ["live", "integrated", "in-progress", "planned"] as const;
export type RegistryStatus = (typeof REGISTRY_STATUSES)[number];
/** Higher is further along: a fall in rank between two records is a drift alarm. */
export const STATUS_ORDER: Readonly<Record<RegistryStatus, number>> = { live: 3, integrated: 2, "in-progress": 1, planned: 0 };
export const STATUS_LABEL: Readonly<Record<RegistryStatus, string>> = { live: "Live", integrated: "Integrated, not live", "in-progress": "In progress", planned: "Planned" };

// --- What a layer declares -------------------------------------------------------------------------------------------

/** Where a record's date comes from: the first YYYY-MM-DD in its path, or a JSON field (dot path; first line of JSONL). */
export type DateFrom = "name" | { field: string };
export interface Freshness { days: number; date: DateFrom }

export interface Evidence {
  kind: "code" | "test" | "record" | "doc";
  /** A repository path. */
  path: string;
  /** A phrase the file must contain (a function name, a field), whitespace-insensitive. */
  contains?: string;
  /** A record older than this is a drift alarm (the design still counts: the alarm asks for a fresh one). */
  fresh?: Freshness;
}

export type LiveCheck =
  /** A committed record of a live run: the newest file matching `path` (`*` within a segment) that holds every phrase. */
  | { kind: "record"; what: string; path: string; contains?: string[]; fresh: Freshness }
  /** A committed attestation, docs/evidence/live/<layer>-<YYYY-MM-DD>.json (purser.sentinel-live/v1), verified: true. */
  | { kind: "attested"; what: string; fresh: number }
  /** Configuration in the repository: a file that exists, holds each phrase of `contains` and none of `absent`. */
  | { kind: "config"; what: string; path: string; contains?: string[]; absent?: string[] };

/** A public, read-only endpoint: GET without credentials, only with --live, never part of a committed record. */
export interface Probe { url: string; status: number; contains?: string }

export interface RegistryLayer {
  id: string;
  name: string;
  /** The defence layer of the findings posture it belongs to (./layers.ts). */
  defence: LayerId;
  /** Its share of the score; the weights add up to 100. */
  weight: number;
  /** What it defends, in a sentence. */
  defends: string;
  design: Evidence[];
  live: LiveCheck[];
  probe?: Probe;
  /** The owner step that moves it to the next status: who does what (a person; Sentinel does none of it). */
  ownerStep: string;
}

// --- The registry ------------------------------------------------------------------------------------------------------

const PREVIEW = "https://purser-try.max-31b.workers.dev";
const LIVE_WALK = "docs/evidence/live-check-*/try-walk-1440-light.json";
const MONTH: Freshness = { days: 30, date: "name" };
const attested = (what: string, fresh = 30): LiveCheck => ({ kind: "attested", what, fresh });

/**
 * Every layer, money first. Paths a later round adds (not on this branch's base) are listed on purpose: the layer is
 * then in progress here, and the check names the missing file, until that round lands. Each path that exists is held
 * to exist by test/sentinel-registry.test.ts; the weights add up to 100.
 */
export const REGISTRY: readonly RegistryLayer[] = [
  {
    id: "money-path", name: "Execution guard", defence: "money-path", weight: 10,
    defends: "The exact signed terms, once: the guard re-checks hash, signature and window before any transfer; the payout row is written before the bank is called.",
    design: [
      { kind: "code", path: "src/policy/approvals.ts", contains: "beginExecution" },
      { kind: "code", path: "src/policy/signedApproval.ts" },
      { kind: "code", path: "src/payouts/requestId.ts", contains: "payoutRequestId" },
      { kind: "code", path: "src/ledger/termsLock.ts", contains: "signedTermsRefusal" },
      { kind: "test", path: "test/one-cent-three-locks.test.ts" },
      { kind: "test", path: "test/payout-request-id.test.ts" },
      { kind: "test", path: "test/zero-trust.test.ts" },
      { kind: "record", path: "docs/zero-trust/report.json", fresh: { days: 30, date: { field: "generated.date" } } },
    ],
    live: [{ kind: "record", what: "the deployed test preview refused one cent more under the same signature", path: LIVE_WALK, contains: ["one cent more with the same signature: refused"], fresh: MONTH }],
    probe: { url: `${PREVIEW}/v1/health`, status: 200, contains: "\"ok\":true" },
    ownerStep: "After each deploy of the test preview, run the live check and commit docs/evidence/live-check-<date>/ (the owner).",
  },
  {
    id: "passkey-approval", name: "Passkey approval (ES256)", defence: "approvals", weight: 8,
    defends: "Above the CFO's limit only the CFO's passkey over SHA-256(\"purser/approve/v1\" || terms_sha256) approves.",
    design: [
      { kind: "code", path: "src/passkey/webauthn.ts", contains: "verifyApprovalSignature" },
      { kind: "code", path: "src/passkey/storedSignature.ts" },
      { kind: "code", path: "src/policy/approvals.ts", contains: "decide" },
      { kind: "test", path: "test/approvals.test.ts" },
      { kind: "test", path: "test/passkey-failures.test.ts" },
    ],
    live: [{ kind: "record", what: "a passkey signed the exact terms on the deployed test preview", path: LIVE_WALK, contains: ["sign the exact terms and pay"], fresh: MONTH }],
    ownerStep: "After each deploy of the test preview, walk /try with a passkey and commit the live check (the owner).",
  },
  {
    id: "hybrid-passkeys", name: "Hybrid post-quantum passkeys", defence: "approvals", weight: 8,
    defends: "On devices that support it, an ML-DSA key beside the passkey: both legs sign the same terms and both must verify.",
    design: [
      { kind: "code", path: "src/passkey/mlDsa.ts" },
      { kind: "code", path: "src/passkey/pqLeg.ts" },
      { kind: "code", path: "src/passkey/pqClient.ts" },
      { kind: "test", path: "test/passkey-pq.test.ts" },
      { kind: "test", path: "test/pq-leg.test.ts" },
      { kind: "test", path: "test/passkey-pq-hybrid.test.ts" },
      { kind: "doc", path: "docs/security/pq-passkey.md" },
    ],
    live: [attested("an approval on the deployed preview carried a verified ML-DSA leg beside the passkey")],
    ownerStep: "Merge the PRF-unlocked hybrid passkey (pq-hybrid-passkey), deploy it to the preview, approve one test payment with both legs and commit docs/evidence/live/hybrid-passkeys-<date>.json (the owner, with their own passkey).",
  },
  {
    id: "spc", name: "Secure Payment Confirmation", defence: "approvals", weight: 5,
    defends: "The browser, outside the page's script, shows the payee and amount the passkey signs; the engine refuses any other.",
    design: [
      { kind: "code", path: "src/passkey/spc.ts" },
      { kind: "code", path: "cloud/src/consoleSpc.ts" },
      { kind: "code", path: "src/policy/browserConfirmed.ts" },
      { kind: "test", path: "test/passkey-spc.test.ts" },
      { kind: "test", path: "test/browser/spc.check.ts" },
    ],
    live: [attested("a payment approved through the browser's SPC dialog on the deployed preview (clientDataJSON type payment.get)")],
    ownerStep: "Deploy the console with SPC to the preview, approve one test payment in Chrome or Edge through the SPC dialog and commit docs/evidence/live/spc-<date>.json (the owner).",
  },
  {
    id: "notaries", name: "Approval notaries", defence: "infrastructure", weight: 8,
    defends: "Above the solo limit, independent notaries outside Cloudflare check the CFO's signature against keys they pinned and co-sign exactly those terms.",
    design: [
      { kind: "code", path: "src/notary/guard.ts" },
      { kind: "code", path: "src/notary/cosignature.ts" },
      { kind: "code", path: "src/notary/policyChain.ts" },
      { kind: "code", path: "notary/src/notarize.ts" },
      { kind: "test", path: "test/notary-execution.test.ts" },
      { kind: "test", path: "test/notary-guard-edges.test.ts" },
      { kind: "test", path: "test/notary-service.test.ts" },
      { kind: "doc", path: "docs/security/approval-notary.md" },
    ],
    live: [attested("a deployed notary (N1 or N2) co-signed a test payment's terms, its key pinned by the genesis pin")],
    ownerStep: "Install notary N1 (the VPS in France) and N2 (the Linux node), set the genesis pin, co-sign one test payment and commit docs/evidence/live/notaries-<date>.json (the owner).",
  },
  {
    id: "key-transparency", name: "Approver-key transparency", defence: "infrastructure", weight: 7,
    defends: "The keys that can approve sit in an append-only Merkle log; a fork, a rollback or a key the log lacks is an integrity alarm.",
    design: [
      { kind: "code", path: "src/keylog/log.ts" },
      { kind: "code", path: "src/keylog/merkle.ts" },
      { kind: "code", path: "cloud/src/keylog/setup.ts" },
      { kind: "code", path: "cloud/src/keylog/witness.ts" },
      { kind: "test", path: "test/keylog.test.ts" },
      { kind: "test", path: "test/keylog-merkle.test.ts" },
      { kind: "test", path: "test/cloud-keylog.test.ts" },
      { kind: "doc", path: "docs/security/key-transparency.md" },
    ],
    live: [attested("the preview's key log published a signed head and an outside witness cosigned it")],
    ownerStep: "Set the key log's Worker secret on the preview, connect the outside witness and commit docs/evidence/live/key-transparency-<date>.json with a cosigned head (the owner).",
  },
  {
    id: "code-transparency", name: "Code transparency", defence: "supply-chain", weight: 6,
    defends: "Each deploy's bundle is listed in a hybrid-signed manifest logged in Rekor; the deploy gate refuses a bundle without one once the key exists.",
    design: [
      { kind: "code", path: "src/codeTransparency/gate.ts" },
      { kind: "code", path: "src/codeTransparency/manifest.ts" },
      { kind: "code", path: "src/codeTransparency/verify.ts" },
      { kind: "code", path: "scripts/code-transparency.ts" },
      { kind: "test", path: "test/code-transparency.test.ts" },
      { kind: "doc", path: "docs/security/code-transparency.md" },
    ],
    live: [
      { kind: "config", what: "the code transparency public key is committed (the gate is enforced, not staged)", path: "docs/transparency/code/purser-code-transparency.pub.json" },
      attested("the deployed preview's code matched a manifest logged in Rekor (the post-deploy check)"),
    ],
    ownerStep: "Make the code transparency key, commit its public halves (ends the staged mode), deploy, and commit docs/evidence/live/code-transparency-<date>.json from the post-deploy check (the owner).",
  },
  {
    id: "payment-controls", name: "Payment controls", defence: "money-path", weight: 6,
    defends: "Secure time (Roughtime), a second channel for large payments and a cooling-off period for a new payee.",
    design: [
      { kind: "code", path: "src/time/roughtime.ts" },
      { kind: "code", path: "src/policy/secondChannel.ts" },
      { kind: "code", path: "src/policy/payeeCooling.ts" },
      { kind: "test", path: "test/roughtime.test.ts" },
      { kind: "test", path: "test/second-channel.test.ts" },
      { kind: "test", path: "test/payee-cooling.test.ts" },
      { kind: "doc", path: "docs/security/payment-controls.md" },
    ],
    live: [attested("a test company on the preview with the controls switched on: a new payee held, a second-channel confirmation, a Roughtime reading")],
    ownerStep: "Switch the controls on for a test company on the preview (they are off by default), run one payment through each and commit docs/evidence/live/payment-controls-<date>.json (the owner).",
  },
  {
    id: "byok", name: "Customer-held keys (BYOK/HYOK)", defence: "infrastructure", weight: 3,
    defends: "A company's secrets in Purser Cloud sealed under a key in its own KMS (envelope format v3).",
    design: [
      { kind: "code", path: "cloud/src/tenantKeys.ts" },
      { kind: "code", path: "cloud/src/envelope.ts" },
      { kind: "code", path: "src/crypto/kek/kek.ts" },
      { kind: "code", path: "src/crypto/kek/awsKmsKek.ts" },
      { kind: "code", path: "src/crypto/kek/gcpKmsKek.ts" },
      { kind: "test", path: "test/cloud-customer-key.test.ts" },
      { kind: "test", path: "test/kek-envelope.test.ts" },
      { kind: "doc", path: "docs/security/byok.md" },
    ],
    live: [attested("a test company's secret sealed and opened through a real KMS test key on the preview")],
    ownerStep: "Create a test key in AWS KMS or Cloud KMS, connect it to a test company on the preview, run the key check and commit docs/evidence/live/byok-<date>.json (the owner).",
  },
  {
    id: "pq-tls", name: "Post-quantum TLS", defence: "post-quantum", weight: 6,
    defends: "X25519MLKEM768 on Purser's workers.dev hosts, measured nightly; offered first to partners.",
    design: [
      { kind: "code", path: "scripts/pq-tls-check.ts" },
      { kind: "code", path: "src/lib/pqTls.ts" },
      { kind: "test", path: "test/pq-tls-check.test.ts" },
      { kind: "test", path: "test/pq-tls-outbound.test.ts" },
    ],
    live: [
      { kind: "config", what: "the nightly measurement workflow", path: ".github/workflows/pq-tls.yml", contains: ["pq-tls-check"] },
      { kind: "record", what: "a measurement of the public hosts negotiating X25519MLKEM768", path: "docs/evidence/pq-tls-*.jsonl", contains: ["X25519MLKEM768"], fresh: { days: 14, date: "name" } },
    ],
    ownerStep: "Keep the nightly measurement running and commit its record (the owner merges the workflow's record).",
  },
  {
    id: "anchoring", name: "Anchors and transparency log", defence: "infrastructure", weight: 6,
    defends: "Purser's records anchored under a hybrid seal and published to Sigstore Rekor, checkable by an outsider.",
    design: [
      { kind: "code", path: "src/transparency/transparency.ts", contains: "verifyEntry" },
      { kind: "code", path: "src/anchor/rootSeal.ts", contains: "verifySeal" },
      { kind: "test", path: "test/transparency.test.ts" },
      { kind: "test", path: "test/anchor-root-seal.test.ts" },
    ],
    live: [{ kind: "record", what: "an anchor head logged in Sigstore Rekor", path: "docs/transparency/entries/*.json", contains: ["rekor"], fresh: { days: 30, date: { field: "published_at" } } }],
    ownerStep: "Publish the next anchor head to Rekor (npm run transparency, the owner) and commit its entry.",
  },
  {
    id: "crypto-agility", name: "CBOM, Crypto Steward and kill-switch", defence: "post-quantum", weight: 5,
    defends: "Every algorithm in the CBOM measured nightly against NIST IR 8547; one reviewed switch drops a scheme everywhere, rehearsed by a drill.",
    design: [
      { kind: "code", path: "src/config/cryptoAgility.ts", contains: "CRYPTO_ALLOW_LIST" },
      { kind: "code", path: "src/crypto/steward/findings.ts" },
      { kind: "record", path: "docs/security/cbom.cdx.json" },
      { kind: "test", path: "test/crypto-agility.test.ts" },
      { kind: "test", path: "test/crypto-steward.test.ts" },
      { kind: "test", path: "test/crypto-drill.test.ts" },
    ],
    live: [
      { kind: "config", what: "the nightly Purser Security run (the steward's findings, SARIF)", path: ".github/workflows/purser-security.yml", contains: ["purser-security"] },
      { kind: "record", what: "a kill-switch drill rehearsed the cut-over", path: "docs/evidence/crypto-drill-*.json", fresh: { days: 90, date: "name" } },
    ],
    ownerStep: "Rehearse the kill-switch every quarter (npm run crypto-drill, the owner) and commit its record.",
  },
  {
    id: "held-out-evals", name: "Held-out AI evaluation", defence: "ai-defences", weight: 5,
    defends: "Pinned models measured on attacks they never saw, before any fix; a fresh sealed set every week.",
    design: [
      { kind: "code", path: "src/claude/models.ts", contains: "EVALUATED_MODELS" },
      { kind: "record", path: "docs/evals/manifest.json" },
      { kind: "test", path: "test/model-pinning.test.ts" },
      { kind: "test", path: "test/evals-adversarial.test.ts" },
      { kind: "code", path: "src/evals/heldout/run.ts" },
      { kind: "test", path: "test/heldout.test.ts" },
    ],
    live: [
      { kind: "config", what: "the weekly held-out round", path: ".github/workflows/heldout-weekly.yml", contains: ["heldout"] },
      { kind: "record", what: "a held-out run on the pinned models", path: "docs/evals/adversarial-v*.json", contains: ["\"held_out\": true"], fresh: { days: 30, date: { field: "ran_at" } } },
    ],
    ownerStep: "Merge the continuous held-out round (heldout-continuous), set its key in the workflow's environment and let the weekly run write its record (the owner).",
  },
  {
    id: "formal-model", name: "Formal approval model", defence: "money-path", weight: 4,
    defends: "TLA+ models of the payment and of the approval (hybrid passkeys, notary quorum, key log, cooling-off), checked by TLC in CI.",
    design: [
      { kind: "code", path: "formal/PurserPayment.tla" },
      { kind: "code", path: "scripts/formal.sh" },
      { kind: "doc", path: "docs/evidence/formal-model.md" },
      { kind: "code", path: "formal/PurserApproval.tla" },
      { kind: "record", path: "docs/evidence/formal-approval-model.json", fresh: { days: 60, date: { field: "date" } } },
      { kind: "test", path: "test/formal-approval-conformance.test.ts" },
    ],
    live: [
      { kind: "config", what: "CI model-checks it on every change", path: ".github/workflows/ci.yml", contains: ["bash scripts/formal.sh"] },
      { kind: "record", what: "TLC's run of the approval model", path: "docs/evidence/formal-approval-model.json", fresh: { days: 60, date: { field: "date" } } },
    ],
    ownerStep: "Merge the approval model (formal-proofs) with its TLC record; CI then checks it on every change (a reviewed pull request).",
  },
  {
    id: "supply-chain", name: "Supply chain", defence: "supply-chain", weight: 5,
    defends: "Every action pinned by commit, Linux jobs behind Harden-Runner, an SBOM and VEX, OpenSSF Scorecard read.",
    design: [
      { kind: "code", path: "src/redesign/securityEvidence.ts", contains: "supplyChain" },
      { kind: "test", path: "test/ci-workflows.test.ts" },
      { kind: "record", path: "docs/security/sbom.cdx.json" },
      { kind: "record", path: "docs/security/vex/purser.openvex.json" },
    ],
    live: [
      { kind: "config", what: "CI's jobs behind Harden-Runner", path: ".github/workflows/ci.yml", contains: ["step-security/harden-runner"] },
      { kind: "record", what: "the OpenSSF Scorecard as read", path: "docs/evidence/scorecard.json", fresh: { days: 30, date: { field: "read_on" } } },
    ],
    ownerStep: "Read the Scorecard again and commit it (npm run scorecard, the owner).",
  },
  {
    id: "runtime-signals", name: "Runtime signals", defence: "runtime", weight: 3,
    defends: "Purser Cloud's security log: failed passkeys, canary trips, bad webhook signatures, integrity alarms, read per company.",
    design: [
      { kind: "code", path: "cloud/src/securitySignals.ts", contains: "runtimeSignals" },
      { kind: "code", path: "cloud/src/securityLog.ts", contains: "recordSecurityEvent" },
      { kind: "code", path: "src/sentinel/runtime.ts" },
      { kind: "test", path: "test/cloud-security-log.test.ts" },
      { kind: "test", path: "test/purser-security-cloud.test.ts" },
    ],
    live: [{ kind: "record", what: "the deployed preview's /v1/health reporting its security log", path: "docs/evidence/live-check-*/api-smoke.json", contains: ["\"security\""], fresh: MONTH }],
    probe: { url: `${PREVIEW}/v1/health`, status: 200, contains: "\"security\"" },
    ownerStep: "After each deploy, run the API smoke and commit it with the live check (the owner).",
  },
  {
    id: "go-live", name: "Production go-live", defence: "runtime", weight: 5,
    defends: "Purser Cloud in production: its own domain and database, the go-live items done. Today it runs at app.purseragent.com for pilots, on test money, with no real-money rail.",
    design: [
      { kind: "doc", path: "docs/go-live.md" },
      { kind: "code", path: "cloud/wrangler.jsonc" },
      { kind: "code", path: "cloud/src/worker.ts" },
      { kind: "test", path: "test/cloud-golive.test.ts" },
    ],
    live: [
      { kind: "config", what: "the production Worker's configuration names a real host and database", path: "cloud/wrangler.jsonc", absent: ["SET-AFTER-wrangler-d1-create", "example.invalid"] },
      attested("the production host answered, test money only until the owner's go-live items are done"),
    ],
    ownerStep: "Finish the owner's go-live items (docs/go-live.md: domain, Cloudflare account, Airwallex production review), fill the production configuration and commit docs/evidence/live/go-live-<date>.json (the owner).",
  },
];

// --- Reading the repository ----------------------------------------------------------------------------------------------

/** The repository as Sentinel reads it: an injected reader, so the same code runs on fixtures. */
export interface Tree {
  exists(path: string): boolean;
  read(path: string): string | null;
  /** The names in a directory (files and directories), sorted; empty when it does not exist. */
  list(dir: string): string[];
}

export function fsTree(root: string): Tree {
  const at = (p: string) => join(root, p);
  return {
    exists: (p) => existsSync(at(p)),
    read: (p) => { try { return statSync(at(p)).isFile() ? readFileSync(at(p), "utf8") : null; } catch { return null; } },
    list: (d) => { try { return readdirSync(at(d)).sort(); } catch { return []; } },
  };
}

/** A tree of files in memory (tests, and a record's own fixtures). */
export function memTree(files: Readonly<Record<string, string>>): Tree {
  const paths = Object.keys(files);
  return {
    exists: (p) => p in files || paths.some((f) => f.startsWith(`${p.replace(/\/$/, "")}/`)),
    read: (p) => (p in files ? files[p]! : null),
    list: (d) => {
      const pre = d ? `${d.replace(/\/$/, "")}/` : "";
      return [...new Set(paths.filter((f) => f.startsWith(pre)).map((f) => f.slice(pre.length).split("/")[0]!))].sort();
    },
  };
}

const segRe = (seg: string) => new RegExp(`^${seg.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")}$`);

/** The paths matching a pattern whose segments may hold `*`, sorted. */
export function glob(tree: Tree, pattern: string): string[] {
  let found = [""];
  for (const seg of pattern.split("/")) {
    const next: string[] = [];
    for (const base of found) {
      const path = (n: string) => (base ? `${base}/${n}` : n);
      if (!seg.includes("*")) { if (tree.exists(path(seg))) next.push(path(seg)); continue; }
      const re = segRe(seg);
      for (const n of tree.list(base)) if (re.test(n)) next.push(path(n));
    }
    found = next;
  }
  return found.sort();
}

const flat = (s: string) => s.replace(/\s+/g, " ");
const holds = (text: string, phrase: string) => flat(text).includes(flat(phrase));

/** A record's date (YYYY-MM-DD), from its path or a JSON field; null when it has none. */
export function recordDate(tree: Tree, path: string, from: DateFrom): string | null {
  if (from === "name") return path.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
  const text = tree.read(path);
  if (text === null) return null;
  let v: unknown;
  try { v = JSON.parse(path.endsWith(".jsonl") ? (text.split("\n").find((l) => l.trim()) ?? "") : text); } catch { return null; }
  for (const k of from.field.split(".")) v = v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined;
  return typeof v === "string" ? (v.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null) : null;
}

const DAY = 86_400_000;
/** Whole days from a record's date to the report's day; a date later the same day counts as 0. */
export const ageDays = (date: string, asOf: string): number => Math.max(0, Math.floor((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / DAY));

// --- The attestation schema ---------------------------------------------------------------------------------------------

export const LIVE_SCHEMA = "purser.sentinel-live/v1";
/** What a committed live attestation must hold; anything else in it is ignored, and its words change nothing. */
export const LiveAttestation = z.object({
  schema: z.literal(LIVE_SCHEMA),
  layer: z.string().min(1).max(60),
  at: z.iso.datetime(),
  host: z.string().min(1).max(200),
  verified: z.literal(true),
  checks: z.array(z.string().min(1).max(400)).min(1).max(40),
  by: z.string().min(1).max(120),
}).loose();
export const attestedPath = (layer: string) => `docs/evidence/live/${layer}-*.json`;

// --- Evaluating a layer -----------------------------------------------------------------------------------------------------

export interface RecordAge { path: string; date: string | null; age_days: number | null; fresh_days: number; stale: boolean }
export interface CheckResult { what: string; kind: LiveCheck["kind"]; ok: boolean; detail: string; record: RecordAge | null }
export interface ProbeResult { url: string; ok: boolean; detail: string }

export interface LayerResult {
  id: string;
  name: string;
  defence: LayerId;
  weight: number;
  status: RegistryStatus;
  /** Built and tested: every design item present. */
  design: { complete: boolean; present: number; of: number; missing: string[] };
  /** Switched on and verified live: every live check holds (and, when probed, the endpoint answered). */
  operation: { verified: boolean; checks: CheckResult[]; probe: ProbeResult | null };
  /** Points this layer adds to each score. */
  points: { design: number; operation: number };
  /** Why it is not further along, in plain words (empty when live). */
  reasons: string[];
  /** The design records with a freshness window and their age. */
  records: RecordAge[];
  owner_step: string;
}

function ageOf(tree: Tree, path: string, f: Freshness, asOf: string): RecordAge {
  const date = recordDate(tree, path, f.date);
  const age = date ? ageDays(date, asOf) : null;
  return { path, date, age_days: age, fresh_days: f.days, stale: age === null || age > f.days };
}

function checkLive(tree: Tree, layer: string, c: LiveCheck, asOf: string): CheckResult {
  if (c.kind === "config") {
    const text = tree.read(c.path);
    if (text === null) return { what: c.what, kind: c.kind, ok: false, detail: `${c.path} is not in the repository`, record: null };
    const lacks = (c.contains ?? []).filter((p) => !holds(text, p));
    const has = (c.absent ?? []).filter((p) => holds(text, p));
    const ok = !lacks.length && !has.length;
    return { what: c.what, kind: c.kind, ok, detail: ok ? `${c.path} as required` : [lacks.length ? `${c.path} lacks "${lacks.join("\", \"")}"` : "", has.length ? `${c.path} still holds "${has.join("\", \"")}"` : ""].filter(Boolean).join("; "), record: null };
  }
  const pattern = c.kind === "record" ? c.path : attestedPath(layer);
  const fresh: Freshness = c.kind === "record" ? c.fresh : { days: c.fresh, date: { field: "at" } };
  const candidates = glob(tree, pattern).filter((p) => {
    const text = tree.read(p);
    if (text === null) return false;
    if (c.kind === "attested") {
      let parsed: unknown;
      try { parsed = JSON.parse(text); } catch { return false; }
      const a = LiveAttestation.safeParse(parsed);
      return a.success && a.data.layer === layer;
    }
    return (c.contains ?? []).every((ph) => holds(text, ph));
  });
  if (!candidates.length) return { what: c.what, kind: c.kind, ok: false, detail: `no ${c.kind === "attested" ? "verified attestation" : "record"} at ${pattern}`, record: null };
  const dated = candidates.map((p) => ageOf(tree, p, fresh, asOf)).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.path.localeCompare(b.path));
  const newest = dated[0]!;
  const ok = !newest.stale;
  return { what: c.what, kind: c.kind, ok, detail: ok ? `${newest.path} (${newest.date}, ${newest.age_days} day(s) old)` : `${newest.path} is ${newest.date ? `${newest.age_days} day(s) old, more than ${fresh.days}` : "undated"}`, record: newest };
}

export function evaluateLayer(tree: Tree, def: RegistryLayer, asOf: string, probe: ProbeResult | null = null): LayerResult {
  const missing: string[] = [];
  let present = 0, built = 0;
  for (const e of def.design) {
    const text = tree.read(e.path);
    const ok = text !== null && (!e.contains || holds(text, e.contains));
    if (ok) { present++; if (e.kind !== "doc") built++; } else missing.push(text === null ? `${e.path} (${e.kind}) is missing` : `${e.path} does not hold "${e.contains}"`);
  }
  const complete = present === def.design.length;
  const records = def.design.filter((e) => e.fresh && tree.read(e.path) !== null).map((e) => ageOf(tree, e.path, e.fresh!, asOf));
  const checks = def.live.map((c) => checkLive(tree, def.id, c, asOf));
  const verified = complete && checks.length > 0 && checks.every((c) => c.ok) && (probe === null || probe.ok);
  const status: RegistryStatus = verified ? "live" : complete ? "integrated" : built > 0 ? "in-progress" : "planned";
  const reasons = [
    ...missing.map((m) => `design: ${m}`),
    ...(complete ? checks.filter((c) => !c.ok).map((c) => `not live: ${c.what}: ${c.detail}`) : []),
    ...(complete && probe && !probe.ok ? [`not live: ${probe.url}: ${probe.detail}`] : []),
  ];
  return {
    id: def.id, name: def.name, defence: def.defence, weight: def.weight, status,
    design: { complete, present, of: def.design.length, missing },
    operation: { verified, checks, probe },
    points: { design: complete ? def.weight : 0, operation: verified ? def.weight : 0 },
    reasons, records, owner_step: def.ownerStep,
  };
}

export interface Scores {
  /** Built and tested: the weights of the layers that are integrated or live, out of 100. */
  design: number;
  /** Switched on and verified live: the weights of the layers that are live, out of 100. */
  operation: number;
}

export function scoresOf(layers: readonly Pick<LayerResult, "points">[]): Scores {
  return { design: layers.reduce((n, l) => n + l.points.design, 0), operation: layers.reduce((n, l) => n + l.points.operation, 0) };
}

export const countByStatus = (layers: readonly Pick<LayerResult, "status">[]): Record<RegistryStatus, number> =>
  Object.fromEntries(REGISTRY_STATUSES.map((s) => [s, layers.filter((l) => l.status === s).length])) as Record<RegistryStatus, number>;

/** Every layer of a registry, evaluated for a day. `probes` are endpoint answers (only with --live). */
export function evaluateRegistry(tree: Tree, asOf: string, registry: readonly RegistryLayer[] = REGISTRY, probes: ReadonlyMap<string, ProbeResult> = new Map()): LayerResult[] {
  return registry.map((d) => evaluateLayer(tree, d, asOf, probes.get(d.id) ?? null));
}
