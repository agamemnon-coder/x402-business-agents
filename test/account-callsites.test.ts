// An account number read past src/db/sealedColumns.ts, or an account's fingerprint stored or asked for past
// src/db/accountMark.ts, works on a plain ledger and is wrong on a converted one (24 Dec 2026): sealed text parsed as if it
// were a reading, or a question that finds "no such account" and lets a payment by. So every file whose SQL touches one of
// those columns goes through them, or is named here with the reason it only ever meets a plain ledger. Text of the source
// only: whether each use is right is held by test/account-mark-paths.test.ts and test/cloud-account-marks.test.ts.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACCOUNT_COLUMNS } from "../src/db/accountConvert.js";
import { SEALED_COLUMNS } from "../src/db/sealedColumns.js";

const DRILL = "a recorded drill or a made world on its own new ledger, never a company's";
const EXEMPT: Record<string, string> = {
  "src/cli/airwallexBills.ts": DRILL, "src/cli/awxDepth.ts": DRILL, "src/cli/awxSwitchOn.ts": DRILL, "src/cli/lateFailure.ts": DRILL, "src/cli/twoLocks.ts": DRILL,
  "src/e2e/airwallexSoak.ts": DRILL, "src/e2e/governanceLive.ts": DRILL, "src/e2e/moneyLoopLive.ts": DRILL, "src/e2e/stopDrill.ts": DRILL, "src/proof/awxLostAnswer.ts": DRILL,
  "src/evals/autonomyRedteam.ts": DRILL, "src/evals/blindHoldouts.ts": DRILL, "src/evals/liveWorld.ts": DRILL, "src/evals/simWorld.ts": DRILL, "src/lab/scenarios.ts": DRILL, "src/evals/pilotSetScore.ts": DRILL,
  "src/redteam/agenticAttacks.ts": DRILL, "src/redteam/documents.ts": DRILL, "src/redteam/moreAttacks.ts": DRILL, "src/redteam/world.ts": DRILL, "src/sim/month.ts": DRILL, "src/ops/restoreRehearsal.ts": DRILL,
};
const MARKS = /\b(accountMark|storeAccount|sameAccount|markUnder)\b/, SEALS = /\b(openColumn|sealColumn|openedAdd)\b/;
const word = (w: string) => new RegExp(`\\b${w}\\b`);
/** What a file's SQL touches that it must not touch by itself. */
function past(source: string): string[] {
  const sql = [...source.matchAll(/(["`])((?:SELECT|INSERT|UPDATE)\b(?:(?!\1)[\s\S])*)\1/g)].map((m) => m[2]!);
  const names = (q: string, table: string) => new RegExp(`\\b(?:FROM|INTO|UPDATE|JOIN)\\s+${table}\\b`).test(q);
  const out = new Set<string>();
  for (const q of sql) {
    for (const [t, c] of Object.keys(SEALED_COLUMNS).map((k) => k.split(".") as [string, string])) if (names(q, t) && word(c).test(q) && !SEALS.test(source)) out.add(`${t}.${c}`);
    // Read only, a fingerprint is given on as it stands and every comparison takes either form; written or asked for, not.
    for (const [t, c] of ACCOUNT_COLUMNS) if (names(q, t) && (/^(INSERT|UPDATE)/.test(q) ? word(c) : new RegExp(`\\b${c}\\s*(?:=|<>|IN\\b)`)).test(q) && !MARKS.test(source)) out.add(`${t}.${c}`);
  }
  return [...out].sort();
}

describe("every use of an account in the source", () => {
  const files = ["src", "cloud/src"].flatMap((d) => (readdirSync(d, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => `${d}/${f.replaceAll("\\", "/")}`));
  const found = new Map(files.map((f) => [f, past(readFileSync(f, "utf8"))] as const).filter(([, p]) => p.length));

  it("goes through the ledger's own form, or is exempt with a reason", () => {
    expect([...found].filter(([f]) => !EXEMPT[f])).toEqual([]);
  });

  it("finds one that does not, and names no exemption that is not needed", () => {
    expect(past('db.prepare("SELECT reading_json FROM ap_invoices WHERE id = ?")')).toEqual(["ap_invoices.reading_json"]);
    expect(past('db.prepare("SELECT 1 FROM beneficiaries WHERE iban_sha256 = ?").get(ibanSha(iban))')).toEqual(["beneficiaries.iban_sha256"]);
    expect(past('db.prepare("SELECT 1 FROM beneficiaries WHERE iban_sha256 = ?").get(accountMark(db, ibanSha(iban)))')).toEqual([]);
    expect(Object.keys(EXEMPT).filter((f) => !found.has(f))).toEqual([]);
  });
});
