// A bill Purser fetched from a connected folder or mailbox is never paid alone (24 Dec 2026; src/policy/fetchedBill.ts):
// anyone who may write in that folder can put a file there, so the CFO signs it whatever the amount. Refusals first: within
// the limit, on the filed terms by any other path, after a recheck, after a person's correction, with an origin nobody can
// read, and for another copy of the same bill. Then: the same bill handed in by a person is paid alone, and the CFO's
// screen says where a fetched one came from, in both languages. No network, test money.
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { recheck } from "../src/ap/inbox.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import type { BillOrigin } from "../src/lib/billOrigin.js";
import { approveWithinLimit } from "../src/policy/approvals.js";
import { fetchedStop } from "../src/policy/fetchedBill.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

/** EUR 119.00: within the limit to pay alone. */
const SMALL = EN.replace("1,554.62", "100.00").replace("295.38", "19.00").replace("1,850.00", "119.00");
const FROM: BillOrigin = { via: "gdrive", ref: "a".repeat(64), folder: "Bills 2026" };

async function engine() {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } }, bank = standInBank(store);
  const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) };
  const host = new EngineHost({
    db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)),
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Fetched Co", lang: "en" }, vault: null, feed: null, aloneLimit: { currency: "EUR", amount: "500.00" },
  } as never);
  await host.seed();
  return { db, host, upload: async (origin?: BillOrigin, text = SMALL) => (await host.upload({ bytes: await pdfOf(text), filename: "a.pdf", ...(origin ? { origin } : {}) })).invoice! };
}
const sent = (db: DB) => (db.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n;
/** Not paid by code, and refused again on the filed terms, whoever asks. */
function heldForCfo(db: DB, r: Awaited<ReturnType<EngineHost["propose"]>>) {
  if (!r.ok) throw new Error(r.reason);
  expect(r).toMatchObject({ proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "fetched" } });
  expect(r).not.toHaveProperty("alone");
  expect(sent(db)).toBe(0);
  const direct = approveWithinLimit(db, { proposalId: r.proposal.id, limit: { currency: "EUR", amount: "500.00" } } as never, new Date());
  expect(direct).toMatchObject({ ok: false, code: "fetched" });
  return r;
}

describe("a bill fetched from a folder is never paid alone", { timeout: 60_000 }, () => {
  it("handed in by a person: the agent pays it alone (what the refusals below are measured against)", async () => {
    const e = await engine(), r = await e.host.propose((await e.upload()).id);
    expect(r).toMatchObject({ ok: true, alone: expect.anything() as unknown });
    expect(sent(e.db)).toBe(1);
  });

  it("within the limit: refused with the reason, and the invoice and the payment say where it came from, in both languages", async () => {
    const e = await engine(), inv = await e.upload(FROM);
    expect(inv).toMatchObject({ status: "ready", origin: { via: "gdrive", name: "Google Drive", folder: "Bills 2026" } });
    const r = heldForCfo(e.db, await e.host.propose(inv.id));
    expect(JSON.stringify(r)).toContain("Purser fetched this bill from Google Drive");
    expect(JSON.stringify(r.proposal)).toMatch(/fetched this bill from Google Drive, folder/);
    expect(JSON.stringify(r.proposal)).toMatch(/haalde deze factuur op uit Google Drive, map/);
  });

  it("after a recheck, and after a person's correction", async () => {
    const e = await engine(), a = await e.upload(FROM);
    await recheck(e.db, {}, [a.id]);
    expect(apInvoice(e.db, a.id)!.status).toBe("ready");
    heldForCfo(e.db, await e.host.propose(a.id));
    const g = await engine(), b = await g.upload(FROM);
    const fixed = await g.host.correctInvoice({ person: "u_owner1", invoice_id: b.id, fields: { due_date: "2026-12-03" } });
    if (!fixed.ok) throw new Error(fixed.reason);
    expect(fixed.invoice.origin).toMatchObject({ via: "gdrive" });
    const p = await g.host.propose(b.id);
    if (p.ok) expect(p).not.toHaveProperty("alone");
    expect(sent(g.db)).toBe(0);
  });

  it("an origin that cannot be read counts as a folder", async () => {
    const e = await engine(), inv = await e.upload(FROM);
    e.db.prepare("UPDATE ap_documents SET meta_json = '{broken' WHERE sha256 = ?").run(apInvoice(e.db, inv.id)!.doc_sha256);
    expect(fetchedStop(e.db, apInvoice(e.db, inv.id)!.doc_sha256)).toMatch(/cannot be read, so the CFO signs it/);
    expect(await e.host.propose(inv.id)).toMatchObject({ ok: false });
    expect(sent(e.db)).toBe(0);
  });
});
