// npm run crypto-steward: the Crypto Steward's report (src/crypto/steward/, docs/security/post-quantum.md#crypto-steward).
// Offline by default: it reads the CBOM, the recorded TLS measurements, key metadata, package-lock.json and the VEX
// statements, computes the findings under the pinned policy, and prints them with a proposal each. It holds no key,
// reads no secret and changes nothing; a person approves each proposal through the step it names.
//
//   npm run crypto-steward                         the report, for today (UTC)
//   npm run crypto-steward -- --record             also writes docs/evidence/crypto-steward.json (deterministic for the day)
//   npm run crypto-steward -- --check              exits 1 when that record is not what its own day gives now
//   npm run crypto-steward -- --json               the report as JSON
//   --as-of YYYY-MM-DD                             compute for another day (policy dates, key ages, staleness)
//   --checkpoints <file>                           a checkpoint chain (PURSER_CHECKPOINT_FILE): key ids and dates
//   --checkpoint-keys <file>                       a saved GET /v1/audit/checkpoint-keys answer (public keys)
//   --ledger <file>                                the runner's ledger, opened read-only: agent identity key ids and dates,
//                                                  and the rotation engine's keys (rotation_keys: class, id, status, dates)
//   --osv <file>                                   an OSV-Scanner JSON output: advisories for the crypto libraries
//   --propose                                      records each new or resolved proposal in the ledger (KIT11_DB) as
//                                                  crypto.steward_proposal
//   --brief                                        asks the agent for a plain-words briefing (needs KIT11_ANTHROPIC_API_KEY;
//                                                  the only option that uses the network); without a key, says so

import type Anthropic from "@anthropic-ai/sdk";
import Database from "better-sqlite3";
import { oneNameOnly } from "../db/fileId.js";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runAgent } from "../agents/loop.js";
import { audit } from "../audit/log.js";
import { claudeClient } from "../claude/reader.js";
import { openDb, type DB } from "../db/open.js";
import { formatBriefing, writeBriefing, type Briefing } from "../crypto/steward/briefing.js";
import { readFamilies } from "../crypto/familyStatus.js";
import { gatherFacts, type IdentityKeyRow } from "../crypto/steward/facts.js";
import { buildReport, formatReport, type StewardReport } from "../crypto/steward/findings.js";
import { latestProposals, PROPOSAL_EVENT, proposalRows } from "../crypto/steward/proposals.js";

export const RECORD = "docs/evidence/crypto-steward.json";
const ROOT = resolve(import.meta.dirname, "../..");

const opt = (argv: string[], name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

/** The day as a date at 00:00 UTC; a malformed one is refused. */
export function asOf(day: string | undefined, now = new Date()): Date {
  const d = day ?? now.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00.000Z`))) throw new Error(`--as-of wants YYYY-MM-DD, not ${d}`);
  return new Date(`${d}T00:00:00.000Z`);
}

/** The ledger's agent identity keys: ids, owner, status and dates only (never the public_key column). */
function identityKeys(path: string): { rows: IdentityKeyRow[]; source: string } {
  oneNameOnly(path);
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const has = (t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
    // Each key's suite (hybrid keys since 4 Dec: principal_identity_pq), never a public key.
    const rows = !has("principal_identity_keys") ? [] : has("principal_identity_pq")
      ? db.prepare("SELECT k.key_id, k.principal_id, k.status, k.created_at, q.suite FROM principal_identity_keys k LEFT JOIN principal_identity_pq q ON q.key_id = k.key_id ORDER BY k.created_at, k.key_id").all() as IdentityKeyRow[]
      : db.prepare("SELECT key_id, principal_id, status, created_at FROM principal_identity_keys ORDER BY created_at, key_id").all() as IdentityKeyRow[];
    return { rows, source: "the ledger's principal_identity_keys" };
  } finally { db.close(); }
}

/** The rotation engine's keys in the ledger: class, id, algorithm, status and dates only (never descriptor_json). */
function rotationKeys(path: string): { rows: unknown[]; source: string } {
  oneNameOnly(path);
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const has = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'rotation_keys'").get();
    return { rows: has ? db.prepare("SELECT key_class, key_id, algorithm, created_at, status, overlap_until FROM rotation_keys ORDER BY key_class, created_at, key_id").all() : [], source: "the ledger's rotation_keys" };
  } finally { db.close(); }
}

export function stewardReport(argv: string[], now = new Date()): StewardReport {
  const ledger = opt(argv, "--ledger");
  const facts = gatherFacts({
    root: ROOT,
    ...(opt(argv, "--checkpoints") ? { checkpoints: opt(argv, "--checkpoints")! } : {}),
    ...(opt(argv, "--checkpoint-keys") ? { checkpointKeys: opt(argv, "--checkpoint-keys")! } : {}),
    ...(opt(argv, "--osv") ? { osv: opt(argv, "--osv")! } : {}),
    ...(ledger ? { identityKeys: identityKeys(ledger), rotationKeys: rotationKeys(ledger) } : {}),
    // The families the crypto-agility switch knows and leaves off (4 Dec: FN-DSA, HQC), read here, not by the steward.
    families: readFamilies(),
  });
  return buildReport(facts, asOf(opt(argv, "--as-of"), now));
}

const recordText = (r: StewardReport) => `${JSON.stringify(r, null, 2)}\n`;

/** Appends the report's crypto.steward_proposal rows to the ledger's audit trail (new, re-graded or resolved ones). */
export function recordProposals(db: DB, r: StewardReport, now = new Date()): { proposed: string[]; resolved: string[] } {
  const payloads = (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(PROPOSAL_EVENT) as { payload_json: string }[]).map((x) => x.payload_json);
  const rows = proposalRows(latestProposals(payloads), r);
  for (const row of rows) audit(db, "crypto-steward", PROPOSAL_EVENT, row.subject, row.payload, now);
  return { proposed: rows.filter((x) => x.status === "proposed").map((x) => x.subject), resolved: rows.filter((x) => x.status === "resolved").map((x) => x.subject) };
}

/** The agent's briefing through the repository's agent loop, on this ledger; none without a client (no API key). */
export function briefWithClaude(db: DB, r: StewardReport, client: Anthropic | null = claudeClient()): Promise<Briefing> {
  return writeBriefing(r, client ? (spec) => runAgent(db, spec, client) : null);
}

async function main(argv: string[]): Promise<void> {
  if (argv.includes("--check")) {
    const committed = readFileSync(resolve(ROOT, RECORD), "utf8");
    const day = (JSON.parse(committed) as { as_of: string }).as_of;
    const now = recordText(stewardReport(["--as-of", day]));
    if (now !== committed) { console.error(`crypto-steward: ${RECORD} is not what its day (${day}) gives now; run npm run crypto-steward -- --record --as-of ${day}`); process.exit(1); }
    console.log(`crypto-steward: ${RECORD} is up to date for ${day}`);
    return;
  }
  const report = stewardReport(argv);
  console.log(argv.includes("--json") ? recordText(report).trimEnd() : formatReport(report));
  if (argv.includes("--record")) {
    writeFileSync(resolve(ROOT, RECORD), recordText(report));
    console.log(`\nwrote ${RECORD}`);
  }
  if (argv.includes("--propose") || argv.includes("--brief")) {
    const db = openDb();
    if (argv.includes("--propose")) {
      const p = recordProposals(db, report);
      console.log(`\ncrypto.steward_proposal: ${p.proposed.length} proposed, ${p.resolved.length} resolved (a person approves each; the steward executes nothing)`);
    }
    if (argv.includes("--brief")) console.log(`\n${formatBriefing(await briefWithClaude(db, report))}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
