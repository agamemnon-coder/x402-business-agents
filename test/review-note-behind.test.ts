// The advisory note is written behind the answer (28 Dec 2026; src/ap/review.ts reviewNoteBehind, src/engine/host.ts): an
// invoice that is held, and a proposal ready to sign, answer without waiting for words that decide nothing. Held here:
// the note is no part of the terms, of a decision or of what is signed; one that fails, comes late, or is about something
// that changed is dropped; it is paid for on the same reservation; and the read model hears of it when it is there.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { parseApFallback } from "../src/ap/reading.js";
import type { Asker } from "../src/ap/read.js";
import { audit, verifyAuditChain } from "../src/audit/log.js";
import { isTestIban } from "../src/config/testIbans.js";
import { openDb, type DB } from "../src/db/open.js";
import type { ClaudeAccess } from "../src/engine/budget.js";
import { publicEvent, type EventRow } from "../src/engine/events.js";
import { EngineHost, parserOnly, type EngineDeps } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });

const RP = "engine.example.invalid", ORIGIN = `https://${RP}`, NOTE = "Look at the account before you act.";
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const open = () => { let go!: () => void; const gate = new Promise<void>((r) => { go = r; }); return { gate, go }; };

/** A company whose stand-in Claude reads at once and gives its note only when `note` lets it (a delay, a gate, a failure). */
function company(note: () => Promise<string>, o: { read?: number; over?: Partial<EngineDeps> } = {}) {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>(), seen = { notes: 0, reserved: 0, settled: [] as number[], fed: 0, told: "" };
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const claude: ClaudeAccess = {
    reserve: async () => { seen.reserved++; return { ok: true, reservation: { micros: 500_000, settle: async (m) => { seen.settled.push(m); } } }; },
    reader: (d, budget) => ({ ask: async (a: { task: string; document: string }, fallback: () => unknown) => {
      const review = a.task.startsWith("ap.review:");
      if (review) seen.notes++;
      let value: unknown;
      try { if (!review) await wait(o.read ?? 0); value = review ? { note: await note() } : a.task.startsWith("ap.read:") ? parseApFallback(a.document) : { kind: "invoice" }; } catch { return { value: fallback(), source: "fallback", model: null }; }
      budget.spend(1_000); audit(d, "treasury", "claude.read", a.task, { model: "claude-haiku-5-5", cost_usd_micros: 1_000 });
      return { value, source: "claude", model: "claude-haiku-5-5" };
    } }) as unknown as Asker,
    status: async () => ({ on: true, cap_micros: null, spent_micros: null }),
  };
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } }, bank = standInBank(store);
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), claude, rp: { rpId: RP, origin: ORIGIN }, company: { name: "Note Co", lang: "en" }, vault: null,
    feed: async (d) => { seen.fed++; seen.told = (d.prepare("SELECT review_note AS n FROM ap_invoices ORDER BY id LIMIT 1").get() as { n: string | null } | undefined)?.n ?? ""; }, ...o.over });
  return { db, host, seen, phone: new FakeAuthenticator() };
}
type Co = ReturnType<typeof company>;
const invoice = (db: DB) => db.prepare("SELECT id, status, findings_json, review_note, review_by, proposal_id FROM ap_invoices ORDER BY id LIMIT 1").get() as { id: string; status: string; findings_json: string; review_note: string; review_by: string; proposal_id: string | null };
const proposalRow = (db: DB, id: string) => db.prepare("SELECT * FROM proposals WHERE proposal_id = ?").get(id) as Record<string, unknown> & { explanation: string | null };
const noteEvents = (db: DB) => (db.prepare("SELECT seq, ts, actor, event, subject, payload_json FROM audit_log WHERE event = 'ap.review_note' ORDER BY seq").all() as EventRow[]).map((r) => publicEvent(r).fields.by);
/** A supplier nobody knows: held for a person. */
const NEW = EN.replaceAll("Bergtex Textil GmbH", "Nieuwe Leverancier GmbH");
async function ready(c: Co) {
  await c.host.seed();
  const up = await c.host.upload({ bytes: await pdfOf(EN), filename: "ready.pdf" }), start = await c.host.passkeyStart();
  await c.host.passkeyFinish({ code: start.code, credential: c.phone.register({ challenge: start.challenge, origin: ORIGIN, rpId: RP }), label: "Owner" });
  const out = await c.host.propose(up.invoice!.id);
  if (!out.ok) throw new Error(out.reason);
  return { id: up.invoice!.id, p: out.proposal };
}

describe("an invoice that is held", () => {
  it("answers while the note is still being written; the note then stands on it, is an event, is paid for once, and is told", async () => {
    const g = open(), c = company(async () => { await g.gate; return NOTE; });
    await c.host.seed();
    const out = await c.host.upload({ bytes: await pdfOf(NEW), filename: "new.pdf" }), first = invoice(c.db);
    expect(out.invoice).toMatchObject({ status: "needs_vendor", payable: false });
    expect(first.review_by).toBe("code"); expect(first.review_note).toMatch(/^Waits for a new supplier/);
    expect([c.seen.notes, c.seen.settled.length, noteEvents(c.db)]).toEqual([1, 0, ["code"]]);
    // The engine's queue is free meanwhile: the read model is fed, and another action runs.
    await c.host.sync(); expect(c.seen.told).toBe(first.review_note);
    const fed = c.seen.fed;
    g.go(); await c.host.notesSettled();
    const then = invoice(c.db);
    expect(then).toMatchObject({ review_note: NOTE, review_by: "claude:claude-haiku-5-5" }); expect(noteEvents(c.db)).toEqual(["code", "claude"]);
    // Nothing that decides has moved.
    expect([then.status, then.findings_json]).toEqual([first.status, first.findings_json]);
    // One reservation, settled once, the note's call in it; the read model fed once with it.
    expect([c.seen.reserved, c.seen.settled]).toEqual([1, [3_000]]); expect([c.seen.fed, c.seen.told]).toEqual([fed + 1, NOTE]);
    expect(verifyAuditChain(c.db).ok).toBe(true);
  }, 30_000);

  it("a note that fails changes nothing: code's stands, and the reservation is settled", async () => {
    const c = company(async () => { throw new Error("down"); });
    await c.host.seed(); await c.host.upload({ bytes: await pdfOf(NEW), filename: "new.pdf" });
    const first = invoice(c.db); await c.host.notesSettled();
    expect(invoice(c.db)).toEqual(first); expect(first.review_by).toBe("code"); expect(noteEvents(c.db)).toEqual(["code"]); expect(c.seen.settled).toEqual([2_000]);
  }, 30_000);

  it("a note of what the invoice was, before a person rejected or corrected it, is dropped", async () => {
    const g = open(), c = company(async () => { await g.gate; return NOTE; });
    await c.host.seed(); await c.host.upload({ bytes: await pdfOf(NEW), filename: "new.pdf" });
    const { id } = invoice(c.db), no = await c.host.rejectInvoice({ person: "p", invoice_id: id, reason: "not ours", frees: [] });
    expect(no, JSON.stringify(no)).toMatchObject({ ok: true });
    g.go(); await c.host.notesSettled();
    expect(invoice(c.db).status).toBe("rejected"); expect(invoice(c.db).review_note).not.toBe(NOTE); expect(noteEvents(c.db)).not.toContain("claude");
  }, 30_000);

  it("a company's own bill blocked for its real account right after its checks still gets the note about the rest of it", async () => {
    const c = company(async () => { await wait(50); return NOTE; }, { over: { sandbox: { ibanAllowed: () => false } } });
    await c.host.seed(); await c.host.upload({ bytes: await pdfOf(NEW), filename: "own.pdf" });
    await c.host.notesSettled();
    expect(invoice(c.db)).toMatchObject({ status: "blocked", review_note: NOTE }); expect(isTestIban("NL91ABNA0417164300")).toBe(true);
  }, 30_000);
});

describe("a proposal ready to sign", () => {
  it("answers with its terms before the note; the note moves no byte of what is signed, and a signature made before it pays after it", async () => {
    const g = open(), c = company(async () => { await g.gate; return NOTE; }), { p } = await ready(c), before = proposalRow(c.db, p.id);
    expect(p).toMatchObject({ status: "PENDING_APPROVAL" }); expect(before.explanation).toMatch(/^\[no model\] NOTE: Waits for the CFO/);
    const signature = c.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 });
    g.go(); await c.host.notesSettled();
    const after = proposalRow(c.db, p.id);
    expect(after.explanation).toBe(`[claude-haiku-5-5] NOTE: ${NOTE}`);
    expect({ ...after, explanation: null }).toEqual({ ...before, explanation: null });
    const now = c.host.proposal(p.id)!;
    expect([now.terms_sha256, now.challenge]).toEqual([p.terms_sha256, p.challenge]);
    expect(String(after.terms_json)).not.toContain(NOTE);
    expect(await c.host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: signature })).toMatchObject({ status: "approved", settled: { invoice_status: "paid" } });
    expect(invoice(c.db).status).toBe("paid");
  }, 30_000);

  it("signed, or cancelled, before the note came: it gets none, and the payment is what it was", async () => {
    const g = open(), c = company(async () => { await g.gate; return NOTE; }), { p } = await ready(c), code = proposalRow(c.db, p.id).explanation;
    expect(await c.host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: c.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) })).toMatchObject({ status: "approved" });
    const paid = proposalRow(c.db, p.id);
    g.go(); await c.host.notesSettled();
    expect(proposalRow(c.db, p.id)).toEqual(paid); expect(paid.explanation).toBe(code); expect(invoice(c.db).review_note ?? "").not.toContain(NOTE);
    const h = open(), d = company(async () => { await h.gate; return NOTE; }), of = await ready(d);
    d.db.prepare("UPDATE proposals SET status = 'REJECTED' WHERE proposal_id = ?").run(of.p.id);
    h.go(); await d.host.notesSettled();
    expect(proposalRow(d.db, of.p.id).explanation).not.toContain(NOTE);
  }, 30_000);

  it("terms that changed meanwhile get no note of the old ones, and a changed cent is still refused", async () => {
    const g = open(), c = company(async () => { await g.gate; return NOTE; }), { p } = await ready(c), signature = c.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 });
    c.db.prepare("UPDATE proposals SET terms_json = replace(terms_json, '1850.00', '1850.01'), terms_sha256 = ? WHERE proposal_id = ?").run("0".repeat(64), p.id);
    g.go(); await c.host.notesSettled();
    expect(proposalRow(c.db, p.id).explanation).not.toContain(NOTE);
    expect((await c.host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: signature })).status).not.toBe("approved");
    expect(invoice(c.db).status).not.toBe("paid");
  }, 30_000);
});

describe("how much sooner", () => {
  it("the answer waits for the reading only, not for the note", async () => {
    // The stand-in times, a twentieth of them: a reading of 6 s, a note of 6 s.
    const c = company(async () => { await wait(300); return NOTE; }, { read: 300 });
    await c.host.seed();
    const from = performance.now(); await c.host.upload({ bytes: await pdfOf(NEW), filename: "new.pdf" });
    const answered = performance.now() - from; await c.host.notesSettled();
    const written = performance.now() - from;
    expect(answered).toBeGreaterThanOrEqual(290); expect(written - answered).toBeGreaterThan(150);
    expect(invoice(c.db).review_note).toBe(NOTE);
  }, 30_000);
});
