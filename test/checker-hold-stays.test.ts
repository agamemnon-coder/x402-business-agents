// 24 Dec 2026, the 19th hole of the pilot review: the Checker (Claude) held an invoice for a person, and the next check,
// made by code alone, made it ready to pay. What Claude said stands on every later check, until its supplier is added and
// Claude is asked because of that (test/checker-word-ends.test.ts), or a person ends exactly that reason with their passkey.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { CHECKER_REJECT, CHECKER_RUNNER_MODEL, lastChecked, standingWords } from "../src/ap/checkerAgent.js";
import { checkHeldAgain, clearReasons, correctReading, ingestDocument, recheck, type InboxDeps } from "../src/ap/inbox.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { CHECKER_HOLD } from "../src/lib/holdClear.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const now = new Date("2026-11-08T10:00:00Z");
const IBAN = "DE89370400440532013000";
const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;
/** Claude, deciding the same on every call. */
const says = (action: string, findings: string[] = ["other"], reason = "This bill does not fit what this supplier normally sells; a person looks first."): Anthropic => ({ beta: { messages: { create: async () => ({
  content: [{ type: "tool_use", id: "t1", name: "decide", input: { action, reason, findings } }], stop_reason: "tool_use", model: CHECKER_RUNNER_MODEL, usage: { input_tokens: 1, output_tokens: 1 }, _request_id: "req_1",
}) } } }) as unknown as Anthropic;

let dir: string;
let db: DB;
const deps = (claude: Anthropic | null, agents = true): InboxDeps => ({ dir, reader, now: () => now, agents, claude, coder: null });
const onFile = () => db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_b', 'Bergtex Textil GmbH', ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(IBAN.slice(-4), ibanSha(IBAN));
const add = async (claude: Anthropic | null) => {
  const out = await ingestDocument(db, deps(claude), { bytes: await pdfOf(EN), filename: "a.pdf", source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return out.invoice;
};
/** Another bill of the same supplier: the invoice's case is then a new one, so Claude is asked again (test/checker-same-case.test.ts). */
const another = async () => void await ingestDocument(db, deps(null, false), { bytes: await pdfOf(EN.replaceAll("BTX-2026-21", "BTX-2026-77")), filename: "b.pdf", source: "upload" });
const levels = (id: string) => apInvoice(db, id)!.findings.filter((f) => f.level !== "warn").map((f) => `${f.code}:${f.level}`);

beforeEach(() => { dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "checker-hold-")); db = openDb(":memory:"); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("what the Checker said stands on a later check", () => {
  it("held, then checked again by code alone: still held, for the same reason", async () => {
    onFile();
    const inv = await add(says("hold"));
    expect(inv.status).toBe("needs_review");
    const [next] = await recheck(db, deps(null, false), [inv.id]);
    expect(next!.status).toBe("needs_review");
    expect(next!.findings.find((f) => f.code === CHECKER_HOLD)?.detail).toBe(inv.findings.find((f) => f.code === CHECKER_HOLD)!.detail);
  });

  it("held, then checked again with the agents on and no answer from Claude: code's own stand-in does not end it", async () => {
    onFile();
    const inv = await add(says("hold"));
    for (let i = 0; i < 2; i++) {
      const [next] = await recheck(db, deps(null), [inv.id]);
      expect(next!.status).toBe("needs_review");
    }
    expect(levels(inv.id)).toEqual([`${CHECKER_HOLD}:review`]);
  });

  it("refused, then checked again: still blocked", async () => {
    onFile();
    const inv = await add(says("reject"));
    expect(inv.status).toBe("blocked");
    const [next] = await recheck(db, deps(null, false), [inv.id]);
    expect(next!.status).toBe("blocked");
    expect(levels(inv.id)).toEqual([`${CHECKER_REJECT}:block`]);
  });

  it("held by the alarm's check too", async () => {
    onFile();
    const inv = await add(says("hold"));
    await checkHeldAgain(db, deps(null, false), inv.id);
    await recheck(db, deps(null, false), [inv.id], { byAlarm: true });
    expect(apInvoice(db, inv.id)!.status).toBe("needs_review");
  });

  it("a new supplier: the word is shown beside it, the supplier can still be added, and after that it is held", async () => {
    const inv = await add(says("hold"));
    expect(inv.status).toBe("needs_vendor");
    expect(inv.findings.find((f) => f.code === CHECKER_HOLD)).toMatchObject({ level: "warn" });
    onFile();
    await recheck(db, deps(null, false));
    expect(apInvoice(db, inv.id)!.status).toBe("needs_review");
    expect(levels(inv.id)).toEqual([`${CHECKER_HOLD}:review`]);
  });

  it("a new supplier and nothing else: Claude only repeated code's own reason, which ends when a person added the supplier", async () => {
    const inv = await add(says("hold", ["new_supplier"], "This supplier is not on file yet."));
    expect(inv.status).toBe("needs_vendor");
    expect(inv.findings.some((f) => f.code === CHECKER_HOLD)).toBe(false);
    onFile();
    await recheck(db, deps(null, false));
    expect(apInvoice(db, inv.id)!.status).toBe("ready");
  });

  it("a reason beside code's own is not an echo of it", async () => {
    const inv = await add(says("hold", ["new_supplier", "other"]));
    onFile();
    await recheck(db, deps(null, false));
    expect(apInvoice(db, inv.id)!.status).toBe("needs_review");
  });

  it("held while the invoice stands blocked for a copy, and still held when that ends", async () => {
    onFile();
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('counterparty:Bergtex Textil GmbH', 'blocked', ?)").run(now.toISOString());
    const inv = await add(says("hold"));
    expect(inv.status).toBe("blocked");
    db.prepare("DELETE FROM settings WHERE key LIKE 'counterparty:%'").run();
    await recheck(db, deps(null, false), [inv.id]);
    expect(apInvoice(db, inv.id)!.status).toBe("needs_review");
    expect(levels(inv.id)).toEqual([`${CHECKER_HOLD}:review`]);
  });
});

describe("paid without a person (src/ap/pay.ts payAlone reads lastChecked)", () => {
  it("code standing in for Claude after a hold does not count as the Checker saying pay", async () => {
    onFile();
    const inv = await add(says("hold"));
    await recheck(db, deps(null), [inv.id]);
    expect(lastChecked(db, inv.id)).toMatchObject({ source: "claude", outcome: "hold" });
    await another();
    await recheck(db, deps(says("ask_cfo", [])), [inv.id]);
    expect(lastChecked(db, inv.id)).toMatchObject({ source: "claude", outcome: "ask_cfo" });
  });
});

describe("what ends it", () => {
  it("not Claude's own second answer after another bill came in (test/checker-asked-again.test.ts): a person looks", async () => {
    onFile();
    const inv = await add(says("hold"));
    await another();
    const [next] = await recheck(db, deps(says("ask_cfo", [])), [inv.id]);
    expect(next!.status).toBe("needs_review");
    const [after] = await recheck(db, deps(null, false), [inv.id]);
    expect(after!.status).toBe("needs_review");
  });

  it("a person's passkey on exactly that reason: ready, and it stays so on the next check", async () => {
    onFile();
    const inv = await add(says("hold"));
    await clearReasons(db, deps(null, false), inv.id, { by: "Vera", note: "I called the supplier and it is right", actor: "human", hold_sha256: holdAsked(inv).hold_sha256 });
    expect(apInvoice(db, inv.id)!.status).toBe("ready");
    await recheck(db, deps(null, false), [inv.id]);
    expect(apInvoice(db, inv.id)!.status).toBe("ready");
    expect(apInvoice(db, inv.id)!.findings.some((f) => f.code === "cleared_by_person")).toBe(true);
  });

  it("a person corrects a refused invoice: the refusal was about the old values, so it becomes a hold a person can end", async () => {
    onFile();
    const inv = await add(says("reject"));
    await correctReading(db, deps(null, false), inv.id, { by: "Vera", actor: "human", fields: { reference: "BTX 2026" } as never });
    const next = apInvoice(db, inv.id)!;
    expect(next.status).toBe("needs_review");
    expect(next.findings.filter((f) => f.level === "review").map((f) => f.code).sort()).toEqual(["checker_hold", "corrected"]);
  });

  it("an invoice Claude never held has no such word", async () => {
    onFile();
    const inv = await add(says("ask_cfo", []));
    expect(standingWords(db, inv.id)).toEqual({ words: [], ended: [] });
    const [next] = await recheck(db, deps(null), [inv.id]);
    expect(next!.status).toBe("ready");
  });
});
