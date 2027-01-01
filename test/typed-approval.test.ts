// A typed hash prefix approves nothing (22 December, the first invariant in CLAUDE.md). Until then, on a ledger with no
// passkey, eight characters of the hash approved a payment of any amount, and deleting every passkey row brought that
// back. Here on ledger FILES, as a runner has: with no key, a revoked key and the passkey rows deleted, a typed approval
// is refused when it is made and, written into the file by hand, again before anything reaches the bank. The one
// permission is code's, per handle, for a ledger in memory only.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { payApInvoices } from "../src/ap/batchPay.js";
import type { Asker } from "../src/ap/read.js";
import { openDb, type DB } from "../src/db/open.js";
import { drillPasskey } from "../src/e2e/drillPasskey.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { executePaymentBatch } from "../src/executors/paymentBatch.js";
import { applyPolicyChanges, executePolicyChange, proposePolicyChange, type PolicyChangeTerms } from "../src/executors/policyChange.js";
import { approvalMethodChecks } from "../src/passkey/webauthn.js";
import { decide } from "../src/policy/approvals.js";
import { cardRaiseRefusal } from "../src/policy/cardRaise.js";
import { resumeInterrupted } from "../src/policy/saga.js";
import { policyValue } from "../src/policy/rules.js";
import { factsLines } from "../src/policy/termsFacts.js";
import { permitTypedApprovals, typedApprovalRefusal } from "../src/policy/typedApproval.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN as NOVEMBER } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { approveSigned, testPasskey } from "./support/signedApproval.js";

const now = new Date();
// The command line program of the last test runs on today's clock, so the bill is one of this month: an old one is asked about (src/ap/fraudChecks.ts).
const printed = (days: number) => new Date(now.getTime() + days * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const EN = NOVEMBER.replace("2 November 2026", printed(-20)).replace("16 November 2026", printed(-6));
const LICENCE = readFileSync("fixtures/stockline-licence-SLL-2026-11.txt", "utf8");
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;

let dir: string;
let file: string;
let db: DB;
let awx: FakeAirwallex;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "typed-"));
  file = join(dir, "ledger.sqlite");
  db = openDb(file);
  awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

const row = (id: string) => db.prepare("SELECT kind, status, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; status: string; terms_json: string; terms_sha256: string };
const typed = (id: string, method: "cli" | "web" | "telegram" = "cli", decision: "APPROVED" | "REJECTED" = "APPROVED") =>
  decide(db, { proposalId: id, decision, typedPrefix: row(id).terms_sha256.slice(0, 8), approver: "cfo", method }, now);
/** What whoever writes the ledger file can write: the approval row decide() refuses to make, and the status. */
const forge = (id: string, method = "cli") => {
  const h = row(id).terms_sha256;
  db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'cfo', ?, ?, ?)").run(id, h, method, h.slice(0, 8), now.toISOString());
  db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id);
};
const payment = async () => {
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(LICENCE), LICENCE, now);
  if (out.kind !== "proposed") throw new Error(out.reason);
  return out.proposal.proposal_id;
};
const batch = async () => {
  const ids: string[] = [];
  const bills = [EN.replace(/BTX-2026-21/g, "BTX-2026-41").replace("1,554.62", "1,100.00").replace("295.38", "209.00").replace("1,850.00", "1,309.00"), EN.replace(/BTX-2026-21/g, "BTX-2026-42")];
  for (const text of bills) {
    const got = await ingestDocument(db, { dir, reader: parserOnly, now: () => now }, { bytes: await pdfOf(text), filename: "invoice.pdf", source: "upload" });
    if (got.kind !== "invoice") throw new Error(got.kind);
    ids.push(got.invoice.id);
  }
  const out = await payApInvoices(db, awx, ids, now);
  if (!out.batch) throw new Error(JSON.stringify(out));
  return out.batch.proposal_id;
};
const change = () => proposePolicyChange(db, { changes: [{ key: "card.sourcing.per_tx", to: "900.00" }], reason: "more" }, "human", now).proposal_id;

/** The three ledgers without an active passkey. */
const LEDGERS: Record<string, () => void> = {
  "no passkey was ever enrolled": () => {},
  "the only passkey is revoked": () => { testPasskey(db, "cfo", new Date(now.getTime() - 60_000)); db.prepare("UPDATE passkeys SET status = 'REVOKED'").run(); },
  "every passkey row is deleted": () => { testPasskey(db, "cfo", new Date(now.getTime() - 60_000)); db.prepare("DELETE FROM passkeys").run(); },
};
const REFUSED = /only a passkey approves \(Face ID\)/;

describe.each(Object.keys(LEDGERS))("on a ledger file where %s", (name) => {
  it("a typed approval of a payment is refused, by every method, and written by hand it reaches no bank", async () => {
    const id = await payment();
    LEDGERS[name]!();
    for (const method of ["cli", "web", "telegram"] as const) expect(() => typed(id, method)).toThrow(REFUSED);
    expect(row(id).status).toBe("PENDING_APPROVAL");
    expect(db.prepare("SELECT COUNT(*) AS n FROM approvals").get()).toEqual({ n: 0 });
    forge(id);
    const calls = awx.calls.length;
    await expect(executeInvoicePayment(db, awx, awx, id)).rejects.toThrow(REFUSED);
    expect(awx.calls.length).toBe(calls);
    expect(awx.transfers).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'execution.refused_unsigned'").get()).toEqual({ n: 1 });
  });

  it("marked as already begun by hand, a restart does not carry it on: nothing is sent", async () => {
    const id = await payment();
    LEDGERS[name]!();
    forge(id);
    db.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(id);
    const pay = (d: DB, p: string) => executeInvoicePayment(d, awx, awx, p).then(() => undefined);
    const calls = awx.calls.length;
    expect((await resumeInterrupted(db, pay, now))[0]).toMatchObject({ id, outcome: expect.stringMatching(REFUSED) });
    expect(awx.calls.length).toBe(calls);
    // With a payout row, as a payment begun before 22 December has: looked up and never sent.
    const t = JSON.parse(row(id).terms_json) as { transfer_request_id: string; invoice_no: string; amount: string };
    db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, ?, 'EUR', 'SEPA', '0.00', 'SUBMITTING', ?, ?)").run(t.transfer_request_id, t.invoice_no, t.amount, row(id).terms_sha256, now.toISOString());
    expect((await resumeInterrupted(db, pay, now))[0]!.outcome).toMatch(REFUSED);
    expect(awx.calls).not.toContain("createTransfer");
    expect(awx.transfers).toEqual([]);
  });

  it("the same for a batch and each of its lines", async () => {
    const id = await batch();
    LEDGERS[name]!();
    expect(() => typed(id)).toThrow(REFUSED);
    const lines = (db.prepare("SELECT proposal_id FROM batch_lines WHERE batch_id = ?").all(id) as { proposal_id: string }[]).map((l) => l.proposal_id);
    expect(lines).toHaveLength(2);
    forge(id);
    for (const l of lines) forge(l);
    const calls = awx.calls.length;
    await expect(executePaymentBatch(db, id, (l) => executeInvoicePayment(db, awx, awx, l).then(() => undefined))).rejects.toThrow(REFUSED);
    for (const l of lines) await expect(executeInvoicePayment(db, awx, awx, l)).rejects.toThrow(REFUSED);
    expect(awx.calls.length).toBe(calls);
    expect(awx.transfers).toEqual([]);
  });

  it("the same for a policy change: the limit does not move", () => {
    const id = change();
    const before = policyValue(db, "card.sourcing.per_tx");
    LEDGERS[name]!();
    expect(() => typed(id)).toThrow(REFUSED);
    forge(id);
    expect(() => executePolicyChange(db, id)).toThrow(REFUSED);
    expect(policyValue(db, "card.sourcing.per_tx")).toBe(before);
  });

  it("rejecting still works, and pays nothing", async () => {
    const id = await payment();
    LEDGERS[name]!();
    expect(typed(id, "cli", "REJECTED")).toBe("REJECTED");
    const other = change();
    expect(typed(other, "web", "REJECTED")).toBe("REJECTED");
    expect(awx.transfers).toEqual([]);
  });

  it("npm run verify names a person's approval nobody can check", async () => {
    const id = await payment();
    LEDGERS[name]!();
    expect(approvalMethodChecks(db).every((c) => c.ok)).toBe(true);
    forge(id);
    expect(approvalMethodChecks(db).some((c) => !c.ok && c.what === `approval ${id}`)).toBe(true);
  });
});

describe("a card limit raised by an approval nobody signed", () => {
  it("is refused with no passkey row at all, on a ledger file", async () => {
    const id = change();
    forge(id);
    db.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(id);
    applyPolicyChanges(db, id, JSON.parse(row(id).terms_json) as PolicyChangeTerms, now);
    db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(id);
    expect(await cardRaiseRefusal(db, "sourcing", "per_tx", 90_000)).not.toBeNull();
  });
});

describe("what a passkey signed still runs", () => {
  it("pays once on a ledger file", async () => {
    const id = await payment();
    approveSigned(db, id, now);
    await executeInvoicePayment(db, awx, awx, id);
    expect(awx.transfers).toHaveLength(1);
  });

  it("a drill's own passkey approves in the drill's new ledger, and is not enrolled in one already in use", async () => {
    const approve = await drillPasskey(db, "cfo (drill)", now);
    const id = await payment();
    await approve(db, id, now);
    expect(db.prepare("SELECT method, approver FROM approvals").get()).toEqual({ method: "passkey", approver: expect.stringMatching(/^cfo \(drill\) \(passkey /) });
    await executeInvoicePayment(db, awx, awx, id);
    expect(awx.transfers).toHaveLength(1);
    await expect(drillPasskey(db, "again", now)).rejects.toThrow(/own new ledger/);
    db.exec("DELETE FROM passkey_assertions; DELETE FROM passkeys");
    await expect(drillPasskey(db, "again", now)).rejects.toThrow(/own new ledger/); // the approvals are still there
  });
});

describe("the permission a test may give", () => {
  it("is refused for a ledger on disk, also through a second handle, a temporary file and another storage", () => {
    expect(() => permitTypedApprovals(db)).toThrow(/never on one on disk/);
    const again = openDb(file);
    expect(() => permitTypedApprovals(again)).toThrow(/never on one on disk/);
    again.close();
    expect(typedApprovalRefusal(db)).toMatch(REFUSED);
    for (const h of [{ memory: true, name: "" }, { memory: false, name: ":memory:" }, { memory: undefined, name: ":memory:" }, { memory: true, name: file }]) {
      expect(() => permitTypedApprovals(h as unknown as DB)).toThrow(/never on one on disk/);
    }
  });

  it("is for that one handle in memory, not for the next, and ends when a passkey is enrolled", () => {
    const mem = permitTypedApprovals(openDb(":memory:"));
    const other = openDb(":memory:");
    expect(typedApprovalRefusal(mem)).toBeNull();
    expect(typedApprovalRefusal(other)).toMatch(REFUSED);
    const propose = (d: DB) => proposePolicyChange(d, { changes: [{ key: "card.sourcing.per_tx", to: "50.00" }], reason: "x" }, "human", now);
    const say = (d: DB, p: { proposal_id: string; terms_sha256: string }) => decide(d, { proposalId: p.proposal_id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
    expect(say(mem, propose(mem))).toBe("APPROVED");
    const q = propose(other);
    expect(() => say(other, q)).toThrow(REFUSED);
    const r = propose(mem);
    testPasskey(mem, "cfo", now);
    expect(() => say(mem, r)).toThrow(/a passkey is enrolled/);
  });

  it("no environment variable or setting gives it, and only these files under src/ and cloud/src ask for it", () => {
    const code = readFileSync("src/policy/typedApproval.ts", "utf8");
    expect(code).not.toMatch(/process\.env|settings|policyValue|import\(/);
    const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : /\.m?tsx?$/.test(p) ? [p] : []; });
    const askers = ["src", "cloud/src", "worker/src"].flatMap(files).filter((f) => /permitTypedApprovals\(/.test(readFileSync(f, "utf8"))).sort();
    expect(askers).toEqual(["src/evals/agentFacts.ts", "src/evals/chainSoak.ts", "src/evals/scorecard.ts", "src/redteam/agenticAttacks.ts"]);
    for (const f of askers) expect({ f, memory: /openDb\(":memory:"\)/.test(readFileSync(f, "utf8")) }).toEqual({ f, memory: true });
  });
});

describe("npm run approve only rejects", () => {
  const cli = (...args: string[]) => {
    const r = spawnSync(process.execPath, ["--import", "tsx", "src/cli/approve.ts", ...args], { encoding: "utf8", env: { ...process.env, KIT11_DB: file } });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };

  it("shows payee, amount and account, approves nothing, points to the passkey, and rejects", async () => {
    const id = await payment();
    const t = JSON.parse(row(id).terms_json) as { beneficiary_name: string; amount: string; iban_last4: string };
    const h = row(id).terms_sha256.slice(0, 8);
    const facts = `payee ${t.beneficiary_name}; amount EUR ${t.amount}; account …${t.iban_last4}`;
    const no = cli(id, h);
    expect(no.code).toBe(1);
    expect(no.out).toContain(facts);
    expect(no.out).toContain("npm run passkey");
    expect(row(id).status).toBe("PENDING_APPROVAL");
    const bare = cli(id, "--reject");
    expect(bare.code).toBe(2);
    expect(bare.out).toContain(facts);
    expect(cli(id, "00000000", "--reject").code).not.toBe(0);
    expect(row(id).status).toBe("PENDING_APPROVAL");
    const yes = cli(id, h, "--reject", "--note", "wrong supplier");
    expect({ code: yes.code, facts: yes.out.indexOf(facts) >= 0 && yes.out.indexOf(facts) < yes.out.indexOf(`${id} REJECTED`) }).toEqual({ code: 0, facts: true });
    expect(db.prepare("SELECT decision, method, note FROM approvals").get()).toEqual({ decision: "REJECTED", method: "cli", note: "wrong supplier" });
    expect(cli("P-9999", h, "--reject").out).toContain("no proposal P-9999");
  }, 120_000);

  it("imports no executor, so it can run nothing", () => {
    for (const f of ["src/cli/approve.ts", "src/cli/approvals-page.ts", "src/servers/approvals.ts"]) expect({ f, runs: /from "[^"]*executors\//.test(readFileSync(f, "utf8")) }).toEqual({ f, runs: false });
  });
});

describe("the facts read from the terms", () => {
  it("each line of a batch, a payout, a payee change, a policy change; control characters are not printed", () => {
    const line = (terms: Record<string, unknown>) => ({ proposal_id: "P-1", kind: "invoice_payment", terms_sha256: "x", terms });
    expect(factsLines({ kind: "payment_batch", lines: [line({ beneficiary_name: "A", amount: "1.00", currency: "EUR", iban_last4: "1234" }), line({ beneficiary_name: "B", amount: "2.00", currency: "USD", account: "account …99" })] }))
      .toEqual(["payee A; amount EUR 1.00; account …1234", "payee B; amount USD 2.00; account account …99"]);
    expect(factsLines({ kind: "payee_change", vendor: "A", new_iban: "NL00TEST" })).toEqual(["payee A; amount none in the terms; account NL00TEST"]);
    expect(factsLines({ kind: "policy_change", changes: [{ key: "k", label: "Limit", from: "1", to: "2" }] })).toEqual(["payee nobody, it changes a setting: Limit; amount 1 to 2; account none in the terms"]);
    expect(factsLines({ beneficiary_name: "Good\u001b[2K\u202eevil", amount: "1", iban_last4: "1" })[0]).toBe("payee Good [2K evil; amount 1; account …1");
    expect(factsLines(null)).toEqual([]);
  });
});
