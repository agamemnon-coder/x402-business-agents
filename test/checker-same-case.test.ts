// 24 Dec 2026: an invoice checked again asked Claude again, also when nothing had changed: a cost each time, and a hold that
// could turn into "fine" by asking often enough. The Checker's decision is kept with a hash of the case it was made on; the
// same case gets the same decision with no call. Code's own checks run every time, and code's stand-in is never reused.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { CHECKER_DECISION, CHECKER_RUNNER_MODEL } from "../src/ap/checkerAgent.js";
import { clearReasons, correctReading, ingestDocument, recheck, type InboxDeps } from "../src/ap/inbox.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const IBAN = "DE89370400440532013000";
const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;
let calls = 0;
const says = (action: string): Anthropic => ({ beta: { messages: { create: async () => {
  calls++;
  return { content: [{ type: "tool_use", id: "t1", name: "decide", input: { action, reason: "One plain reason about this bill for the CFO.", findings: action === "hold" ? ["other"] : [] } }], stop_reason: "tool_use", model: CHECKER_RUNNER_MODEL, usage: { input_tokens: 1, output_tokens: 1 }, _request_id: "req_1" };
} } } }) as unknown as Anthropic;

let dir: string, db: DB, now = new Date("2026-11-08T10:00:00Z");
const deps = (claude: Anthropic | null): InboxDeps => ({ dir, reader, now: () => now, agents: true, claude, coder: null });
const add = async (claude: Anthropic | null, text = EN) => {
  const out = await ingestDocument(db, deps(claude), { bytes: await pdfOf(text), filename: "a.pdf", source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return out.invoice;
};
const rows = () => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(CHECKER_DECISION) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);

beforeEach(() => {
  calls = 0; now = new Date("2026-11-08T10:00:00Z");
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "same-case-")); db = openDb(":memory:");
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_b', 'Bergtex Textil GmbH', ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(IBAN.slice(-4), ibanSha(IBAN));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the Checker is asked once about one case", () => {
  it("nothing changed: no call, the same decision, labelled as the earlier one; also on another day", async () => {
    const inv = await add(says("hold"));
    expect(calls).toBe(1);
    for (const day of ["2026-11-08T12:00:00Z", "2026-11-09T12:00:00Z"]) {
      now = new Date(day);
      // It would say pay this time: asking again and again must not turn a hold into a payment.
      const [next] = await recheck(db, deps(says("pay")), [inv.id]);
      expect(next!.status).toBe("needs_review");
    }
    expect(calls).toBe(1);
    expect(rows().map((r) => [r.source, r.action, r.reused])).toEqual([["claude", "hold", undefined], ["claude", "hold", true], ["claude", "hold", true]]);
    expect(rows()[1]!.run_id).toBe(rows()[0]!.run_id);
  });

  it("one cent changed is another case: Claude is asked again", async () => {
    const inv = await add(says("hold"));
    await correctReading(db, deps(says("ask_cfo")), inv.id, { by: "Anna", actor: "human", fields: { total: "1850.01", tax: "295.39" } });
    await recheck(db, deps(says("ask_cfo")), [inv.id]);
    expect(calls).toBe(2);
    expect(rows().at(-1)).toMatchObject({ source: "claude", action: "ask_cfo" });
    expect(rows().at(-1)!.case_sha256).not.toBe(rows()[0]!.case_sha256);
  });

  it("a person ended the hold with their passkey: the earlier decision, used again, does not bring it back", async () => {
    const inv = await add(says("hold"));
    await clearReasons(db, { now: () => now, agents: false }, inv.id, { by: "Vera", note: "I called the supplier and it is right", actor: "human", hold_sha256: holdAsked(inv).hold_sha256 });
    const [next] = await recheck(db, deps(says("hold")), [inv.id]);
    expect(calls).toBe(1);
    expect(next!.status).toBe("ready");
  });

  it("another bill from the same supplier is another case too: it can make this one a copy", async () => {
    const inv = await add(says("ask_cfo"));
    await add(says("ask_cfo"), EN.replace(/BTX-2026-\d+/g, "BTX-2026-99"));
    calls = 0;
    await recheck(db, deps(says("ask_cfo")), [inv.id]);
    expect(calls).toBe(1);
  });

  it("code's stand-in is never kept as Claude's: Claude is asked at the next check", async () => {
    const inv = await add(null);
    expect(rows()[0]).toMatchObject({ source: "fallback" });
    await recheck(db, deps(says("hold")), [inv.id]);
    expect(calls).toBe(1);
    expect(apInvoice(db, inv.id)!.status).toBe("needs_review");
  });

  it("code's own checks still run on a case it knows: a supplier taken off the file stops the bill", async () => {
    const inv = await add(says("pay"));
    expect(inv.status).toBe("ready");
    db.prepare("DELETE FROM beneficiaries").run();
    expect((await recheck(db, deps(says("pay")), [inv.id]))[0]!.status).toBe("needs_vendor");
  });
});
