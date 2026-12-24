// The payables inbox where it says no (src/ap/inbox.ts): a file it does not take, and every way a person ends a hold when
// the word is an agent's, nameless, too short or too long, about an invoice that is not there or not held, or about
// something else than what was shown. Each refusal is asserted with nothing written: the invoice, the audit log and the
// recorded clearances stay as they were, and no transfer is made. Then a held invoice whose document stops opening, and
// the words kept about hidden text and an unproven sender. No network, test money.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { useDocStore } from "../src/ap/docStore.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import {
  bookAccrual, checkHeldAgain, clearPossibleDuplicate, clearReasons, hiddenFinding, holdClearRefusal, ingestDocument, ingestEmail, MAX_DOCUMENT_BYTES, MAX_EMAIL_ATTACHMENTS, recheck,
  releaseCloneMatch, releaseDirectDebit, releaseFlaggedWords, senderFinding, type InboxDeps,
} from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { DocUnopenable } from "../src/db/ledgerSeal.js";
import { CANARY_ACCOUNTS } from "../src/config/canaries.js";
import { openDb, type DB } from "../src/db/open.js";
import { canaryIn, tripCanary } from "../src/policy/canary.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";

const now = new Date("2026-11-04T10:00:00Z");
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const NOTE = "called the supplier on the number on file";
let dir: string, db: DB, deps: InboxDeps, awx: FakeAirwallex;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ap-branches-"));
  db = permitTypedApprovals(openDb(":memory:"));
  awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  deps = { dir, reader: parserOnly, now: () => now };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const add = async (text: string, name = "a.pdf") => {
  const out = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: name, source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return out.invoice.id;
};
const inv = (id: string) => apInvoice(db, id)!;
const codes = (id: string) => inv(id).findings.map((f) => f.code);
const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
/** All a refusal must leave alone. */
const all = () => JSON.stringify([
  db.prepare("SELECT * FROM ap_invoices ORDER BY id").all(), db.prepare("SELECT * FROM audit_log ORDER BY seq").all(), db.prepare("SELECT * FROM proposals").all(),
  db.prepare("SELECT * FROM ap_duplicate_clearances").all(), awx.transfers.length,
]);
/** Refused with these words, whether it throws at once or later, and nothing written. */
async function refused(run: () => Promise<unknown>, words: RegExp) {
  const before = all();
  await expect((async () => run())()).rejects.toThrow(words);
  expect(all()).toBe(before);
}

// The same supplier and total under another number, with no date to tell the months apart: held as a possible duplicate.
const undated = (text: string) => text.split("\n").filter((l) => !/date:/i.test(l)).join("\n");
const NUMBER = /Invoice (?:number|no\.?):?\s*(\S+)/i.exec(EN)?.[1] ?? /[A-Z]{2,}-[\w-]*\d+/.exec(EN)![0];
const numbered = (text: string, no: string) => text.replaceAll(NUMBER, no);
const DEBIT = `${EN}\nThis amount will be collected by direct debit on 16 November 2026.`;
async function twins() {
  const first = await add(undated(numbered(EN, "BTX-A-1")), "one.pdf"), second = await add(undated(numbered(EN, "BTX-B-7")), "two.pdf");
  expect(inv(second).status).toBe("needs_review");
  expect(inv(second).findings.find((f) => f.code === "possible_duplicate")).toMatchObject({ twin_of: first });
  return { first, second };
}

describe("what is not taken in", () => {
  it("a file over the most is refused before it is looked at: no row, no file kept", async () => {
    await refused(() => ingestDocument(db, deps, { bytes: Buffer.alloc(MAX_DOCUMENT_BYTES + 1), filename: "big.pdf", source: "upload" }), /big\.pdf is larger than 15 MB; nothing was filed/);
    expect(count("ap_documents")).toBe(0);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("an e-mail inside an e-mail is not opened, whatever type it is sent as", async () => {
    const inner = emlWith(await pdfOf(EN), "a.pdf");
    await refused(() => ingestDocument(db, deps, { bytes: inner, filename: "note.txt", mime: "message/rfc822", source: "email" }, 1), /an e-mail inside an e-mail; it is not opened/);
    expect(count("ap_invoices")).toBe(0);
  });

  it("an e-mail with more files than the most: the first ones are looked at, and the log says how many were left", async () => {
    const part = (i: number) => `--b\r\nContent-Type: application/pdf; name="f${i}.pdf"\r\nContent-Disposition: attachment; filename="f${i}.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(`not a pdf ${i}`).toString("base64")}\r\n`;
    const n = MAX_EMAIL_ATTACHMENTS + 2;
    const raw = Buffer.from(`From: Sender <billing@example.com>\r\nSubject: many\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="b"\r\n\r\n${Array.from({ length: n }, (_, i) => part(i)).join("")}--b--\r\n`);
    expect(await ingestEmail(db, deps, raw)).toEqual([]);
    const of = (event: string) => (db.prepare("SELECT payload_json AS p FROM audit_log WHERE event = ?").all(event) as { p: string }[]).map((r) => JSON.parse(r.p) as Record<string, unknown>);
    expect(of("ap.email_attachments_capped")).toEqual([expect.objectContaining({ attached: n, filed: MAX_EMAIL_ATTACHMENTS, from: "@example.com" })]);
    expect(of("ap.attachment_refused")).toHaveLength(MAX_EMAIL_ATTACHMENTS);
    expect(of("ap.email_without_pdf")).toHaveLength(1);
    // The log names the sender by its domain only.
    expect(JSON.stringify(of("ap.attachment_refused"))).not.toContain("billing@");
    expect(count("ap_invoices")).toBe(0);
  });

  it("a document filed and never read is a duplicate to everyone but the one who resumes it, and then gets one invoice", async () => {
    const doc = { bytes: await pdfOf(EN), filename: "a.pdf", source: "folder" as const };
    await ingestDocument(db, deps, doc);
    db.pragma("foreign_keys = OFF");
    db.prepare("DELETE FROM ap_invoices").run();
    expect(await ingestDocument(db, deps, doc)).toMatchObject({ kind: "duplicate_document", invoice_id: null });
    expect(count("ap_invoices")).toBe(0);
    expect(await ingestDocument(db, deps, doc, 0, { resumeUnread: true })).toMatchObject({ kind: "invoice" });
    expect(await ingestDocument(db, deps, doc, 0, { resumeUnread: true })).toMatchObject({ kind: "duplicate_document", invoice_id: expect.any(String) as string });
    expect(count("ap_invoices")).toBe(1);
  });
});

describe("a person's word that ends a hold", () => {
  type By = { by: string; note: string; actor: string };
  const ok: By = { by: "the owner", note: NOTE, actor: "human" };
  /** Each way, on an invoice it applies to: only what is wrong in `by` can refuse it. */
  const ways: [string, () => Promise<(by: By, id?: string) => Promise<unknown>>, number][] = [
    ["not a duplicate", async () => { const t = await twins(); return (by, id = t.second) => clearPossibleDuplicate(db, deps, id, { ...by, twins: [t.first] }); }, 500],
    ["the supplier no longer collects it", async () => { const d = await add(DEBIT); expect(codes(d)).toContain("direct_debit"); return (by, id = d) => releaseDirectDebit(db, deps, id, { ...by, notice: 0 }); }, 500],
    ["I checked it", async () => { const t = await twins(); const sha = holdAsked(inv(t.second)).hold_sha256; return (by, id = t.second) => clearReasons(db, deps, id, { ...by, hold_sha256: sha }); }, 300],
  ];
  it.each(ways)("%s: never an agent's, never without a name and a reason, never for an invoice that is not there", async (_what, start, most) => {
    const say = await start();
    for (const actor of ["agent", "system", "Human", ""]) await refused(() => say({ ...ok, actor }), /only a person can/);
    for (const by of ["", "   ", "x".repeat(101)]) await refused(() => say({ ...ok, by }), /at most 100 characters/);
    for (const note of ["", "looked ok", `${" ".repeat(20)}ok`, "x".repeat(most + 1)]) await refused(() => say({ ...ok, note }), new RegExp(`10 to ${most} characters`));
    await refused(() => say(ok, "AP-9999"), /no invoice AP-9999/);
    // What was refused above is accepted once it is right.
    await say(ok);
    expect(awx.transfers).toHaveLength(0);
  });

  it("two invoices held as copies of each other: an agent's try is refused and put on record; the rest writes nothing", async () => {
    const id = await add(EN), other = "AP-0002";
    await expect(releaseCloneMatch(db, deps, id, other, { ...ok, actor: "agent".repeat(20) })).rejects.toThrow(/only a person can release/);
    const row = db.prepare("SELECT actor, payload_json FROM audit_log WHERE event = 'ap.clone_release_refused'").get() as { actor: string; payload_json: string };
    expect(row.actor).toBe("system");
    expect((JSON.parse(row.payload_json) as { actor: string }).actor).toHaveLength(40);
    await refused(() => releaseCloneMatch(db, deps, id, other, { ...ok, by: " " }), /say who checked it/);
    await refused(() => releaseCloneMatch(db, deps, id, other, { ...ok, note: "fine" }), /10 to 500 characters/);
    await refused(() => releaseCloneMatch(db, deps, "AP-9999", other, ok), /no invoice AP-9999/);
    await refused(() => releaseCloneMatch(db, deps, id, other, ok), new RegExp(`${id} is not held as a possible copy of AP-0002`));
  });

  it("an invoice that is not held for that reason is not released", async () => {
    const id = await add(EN);
    expect(inv(id).status).toBe("ready");
    await refused(() => clearPossibleDuplicate(db, deps, id, { ...ok, twins: ["AP-0002"] }), /is ready, not waiting for a person/);
    await refused(() => releaseFlaggedWords(db, deps, id, ok), /is not held for its words/);
    await refused(() => releaseDirectDebit(db, deps, id, { ...ok, notice: 0 }), /is not held for a collection by its supplier/);
    await refused(() => clearReasons(db, deps, id, { ...ok, hold_sha256: holdAsked(inv(id)).hold_sha256 }), /is ready, not held/);
    const debit = await add(numbered(DEBIT, "BTX-D-3").replace("1,554.62", "100.00").replace("295.38", "19.00").replace("1,850.00", "119.00"), "d.pdf");
    expect(inv(debit).status).toBe("needs_review");
    await refused(() => clearPossibleDuplicate(db, deps, debit, { ...ok, twins: [id] }), /is not waiting as a possible duplicate/);
    // Released as words, a bill its supplier collects stays held: it has its own question.
    await refused(() => releaseFlaggedWords(db, deps, debit, ok), /is not held for its words/);
  });

  it("only for what was on the screen: another notice, another pair or an invoice changed since is refused", async () => {
    const { first, second } = await twins();
    await refused(() => clearPossibleDuplicate(db, deps, second, { ...ok, twins: [] }), new RegExp(`say which invoices .* it waits on ${first}`));
    await refused(() => clearPossibleDuplicate(db, deps, second, { ...ok, twins: [first, "AP-0077"] }), /does not wait on AP-0077/);
    await refused(() => releaseDirectDebit(db, deps, second, { ...ok, notice: 3 }), /another mail says the supplier collects/);
    const sha = holdAsked(inv(second)).hold_sha256;
    db.prepare("UPDATE ap_invoices SET total = '1850.01', reading_json = json_set(reading_json, '$.total', '1850.01') WHERE id = ?").run(second);
    await refused(() => clearReasons(db, deps, second, { ...ok, hold_sha256: sha }), /changed since you were asked/);
    expect(codes(second)).toContain("possible_duplicate");
  });

  it("a hold is not a person's to end on a document that is no invoice to pay, nor once money of it went out", async () => {
    const { second } = await twins();
    const it0 = inv(second);
    expect(holdClearRefusal(db, it0)).toBeNull();
    for (const status of ["paid", "rejected", "waiting_cfo"] as const) expect(holdClearRefusal(db, { ...it0, status }), status).toMatch(/not held$/);
    expect(holdClearRefusal(db, { ...it0, doc_kind: "credit_note" })).toMatch(/is a credit note, not an invoice to pay/);
    expect(holdClearRefusal(db, { ...it0, findings: [] })).toMatch(/waits for a person's look/);
    // A payment of it that began.
    const paid = await add(numbered(EN, "BTX-C-9").replace("1,554.62", "200.00").replace("295.38", "38.00").replace("1,850.00", "238.00"), "c.pdf");
    const out = await payApInvoice(db, awx, paid, now);
    if (out.kind !== "proposed") throw new Error(out.reason);
    for (const status of ["EXECUTING", "EXECUTED", "FAILED"]) {
      db.prepare("UPDATE proposals SET status = ? WHERE proposal_id = ?").run(status, out.proposal.proposal_id);
      expect(holdClearRefusal(db, { ...it0, proposal_id: out.proposal.proposal_id }), status).toMatch(/went out before/);
    }
  });
});

describe("a held invoice whose document stops opening", () => {
  /** A ledger with its own document store, which can lose its key or hand back something else than the PDF. */
  function store() {
    const docs = new Map<string, Buffer>(), s = { mode: "ok" as "ok" | "no_key" | "broken" };
    useDocStore(db, {
      put: (sha: string, b: Buffer) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; },
      get: (p: string) => { if (s.mode === "no_key") throw new DocUnopenable("the store has no key now"); return s.mode === "broken" ? Buffer.from("no pdf at all") : docs.get(p)!; },
    } as never);
    return s;
  }

  it("without the key it is not checked on an empty text: it stays exactly as it was", async () => {
    const s = store();
    const { second } = await twins();
    const debit = await add(numbered(DEBIT, "BTX-D-3"), "d.pdf");
    s.mode = "no_key";
    const before = [inv(second), inv(debit)];
    expect(await recheck(db, deps, [second, debit])).toEqual(before);
    expect([inv(second), inv(debit)]).toEqual(before);
  });

  it("one that does not read keeps what held it, and is tried again by itself three times, each put on record before it is opened", async () => {
    const s = store();
    const id = await add(DEBIT);
    s.mode = "broken";
    await recheck(db, deps, [id]);
    expect(inv(id).status).toBe("needs_review");
    expect(codes(id)).toContain("direct_debit");
    const waits = () => inv(id).findings.find((f) => f.check_again)?.check_again;
    expect(waits()).toEqual({ tries: 0, at: "2026-11-04T10:02:00.000Z" });
    const kept: unknown[] = [];
    for (const [tries, at] of [[1, "2026-11-04T10:10:00.000Z"], [2, "2026-11-04T11:00:00.000Z"], [3, null]] as const) {
      await checkHeldAgain(db, deps, id, async () => { kept.push(waits()); });
      expect(waits()).toEqual({ tries, at });
      expect(kept.at(-1)).toEqual({ tries, at });
    }
    expect(inv(id).status).toBe("needs_review");
    // Readable again, one more check is in full and nothing waits any more; the reason still holds it.
    s.mode = "ok";
    await checkHeldAgain(db, deps, id);
    expect(waits()).toBeUndefined();
    expect(codes(id)).toContain("direct_debit");
    // With nothing waiting, or no such invoice, nothing is done and nothing is written.
    const before = all();
    await checkHeldAgain(db, deps, id);
    await checkHeldAgain(db, deps, "AP-9999");
    expect(all()).toBe(before);
  });
});

describe("what was found once keeps holding", () => {
  it("a mail that says the supplier collects the bill, when the bill was filed but never read: it is held once it is read", async () => {
    const pdf = await pdfOf(EN);
    await ingestDocument(db, deps, { bytes: pdf, filename: "a.pdf", source: "folder" });
    db.pragma("foreign_keys = OFF");
    db.prepare("DELETE FROM ap_invoices").run();
    const [again] = await ingestEmail(db, deps, emlWith(pdf, "a.pdf", "This invoice will be collected from your bank account by direct debit on 16 November."), { sender_auth: "pass" });
    expect(again).toMatchObject({ kind: "duplicate_document", invoice_id: null });
    const out = await ingestDocument(db, deps, { bytes: pdf, filename: "a.pdf", source: "folder" }, 0, { resumeUnread: true });
    if (out.kind !== "invoice") throw new Error(out.kind);
    expect(out.invoice.status).toBe("needs_review");
    expect(codes(out.invoice.id)).toContain("direct_debit");
  });

  it("an agent that carried a canary account while deciding on the document: blocked on the next check and on every one after", async () => {
    const id = await add(EN);
    expect(inv(id).status).toBe("ready");
    const hit = canaryIn({ iban: CANARY_ACCOUNTS.find((c) => c.id === "canary-de-1")!.value })!;
    tripCanary(db, { agent: "checker", where: "tool_input", documentSha256: inv(id).doc_sha256, hit, subject: id }, now);
    for (let i = 0; i < 2; i++) {
      const [next] = await recheck(db, deps, [id]);
      expect(next).toMatchObject({ status: "blocked" });
      expect(next!.findings.filter((f) => f.code === "canary_account")).toHaveLength(1);
    }
    await expect(payApInvoice(db, awx, id, now)).rejects.toThrow();
    expect([count("proposals"), awx.transfers.length]).toEqual([0, 0]);
  });

  it("an e-invoice's broken rule is found again on a second check, once", async () => {
    const xml = readFileSync(new URL("../fixtures/peppol/handcrafted-bergtex-invoice.xml", import.meta.url), "utf8");
    const wrong = xml.replace(/(<cbc:PayableAmount[^>]*>)[^<]*/, "$11.00");
    expect(wrong).not.toBe(xml);
    const out = await ingestDocument(db, deps, { bytes: Buffer.from(wrong), filename: "i.xml", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    const first = out.invoice;
    expect(["ready", "waiting_cfo", "paid"]).not.toContain(first.status);
    const [next] = await recheck(db, deps, [first.id]);
    expect(next!.status).toBe(first.status);
    expect(next!.findings.map((f) => f.code).sort()).toEqual(first.findings.map((f) => f.code).sort());
  });

  it("a receipt, or an invoice that was rejected, is not checked again", async () => {
    const id = await add(DEBIT);
    for (const [col, value] of [["doc_kind", "receipt"], ["status", "rejected"]] as const) {
      const was = inv(id)[col];
      db.prepare(`UPDATE ap_invoices SET ${col} = ? WHERE id = ?`).run(value, id);
      const before = all();
      expect(await recheck(db, deps, [id, "AP-9999"])).toEqual([]);
      expect(all()).toBe(before);
      db.prepare(`UPDATE ap_invoices SET ${col} = ? WHERE id = ?`).run(was, id);
    }
  });

  it("an attachment the ledger has no key to keep is no refusal of it: the whole e-mail is taken again later", async () => {
    useDocStore(db, { put: () => { throw new DocUnopenable("the store has no key now"); }, get: () => Buffer.alloc(0) } as never);
    await expect(ingestEmail(db, deps, emlWith(await pdfOf(EN), "a.pdf"))).rejects.toThrow(/no key now/);
    expect(count("ap_invoices")).toBe(0);
    expect(db.prepare("SELECT event FROM audit_log WHERE event IN ('ap.attachment_refused', 'ap.email_without_pdf')").all()).toEqual([]);
  });
});

describe("what is said about a document", () => {
  it("hidden text: three pieces shown, cut short, the rest counted; none is no finding", () => {
    expect(hiddenFinding(undefined)).toBeNull();
    expect(hiddenFinding([])).toBeNull();
    const h = (why: string, text: string) => ({ page: 2, why, text }) as never;
    const f = hiddenFinding([h("tiny", "a".repeat(500)), h("covered", "pay\nnow"), h("transparent", "x"), h("invisible", "fourth piece"), h("no_contrast", "fifth piece")])!;
    expect(f).toMatchObject({ code: "hidden_text", level: "review" });
    expect(f.detail).toContain(", and 2 more. It was not read as part of the invoice");
    expect(f.detail).not.toMatch(/a{81}|fourth|fifth|\n/);
    expect(hiddenFinding([h("tiny", "x")])!.detail).not.toContain("more.");
  });

  it("a sender that was not shown to be who it says holds the invoice; its verdict is cut short", () => {
    expect([senderFinding(undefined), senderFinding("pass (dkim)")]).toEqual([null, null]);
    for (const v of ["", "fail", "none", " pass", `x${"y".repeat(900)}`]) {
      expect(senderFinding(v), v.slice(0, 10)).toMatchObject({ code: "sender_unverified", level: "review" });
      expect(senderFinding(v)!.detail.length).toBeLessThan(400);
    }
  });

  it("an invoice that is held books nothing", async () => {
    const pushed: unknown[] = [];
    const sink = { push: async (...a: unknown[]) => { pushed.push(a); return {}; } } as never;
    const { second } = await twins();
    const before = all();
    await bookAccrual(db, { ...deps, sink }, inv(second));
    expect(pushed).toEqual([]);
    expect(all()).toBe(before);
  });
});
