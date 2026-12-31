// An invoice a person hands in, cut off while it is filed (src/engine/host.ts upload): the engine stopped after its file was kept and
// before its invoice was. Handed in again, it is read then, once. Found by npm run azure:exercise (docs/exercise.md): the same file was
// answered as one it had already, with no invoice, and stood on no list.
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { pdfOf } from "../src/e2e/documents.js";
import { openDb } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { chaos } from "../src/policy/saga.js";

afterEach(() => { chaos.at = null; });
const BILL = ["Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", "VAT ID: DE123456789", "INVOICE CUT-1", "Invoice date: 1 December 2026", "Due date: 31 December 2026", "Subtotal EUR 200.00", "VAT 19% EUR 38.00", "Total due EUR 238.00", "IBAN: DE89 3704 0044 0532 0130 00", "BIC: COBADEFFXXX", "Payment reference: CUT-1"].join("\n");

describe("an invoice cut off while it is filed", { timeout: 30_000 }, () => {
  it.each(["ap.ingest:filed", "ap.ingest:stored"])("stopped at %s: the same file handed in again is on the list, once, and can be paid", async (point) => {
    const db = openDb(":memory:"), docs = new Map<string, Buffer>();
    useDocStore(db, { put: (sha: string, bytes: Uint8Array) => { docs.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (p: string) => docs.get(p)! } as never);
    const rail = standInBank({ load: () => null, save: () => undefined });
    const open = () => new EngineHost({ db, reader: parserOnly, rails: { rail, sim: rail }, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Test Co", lang: "en" }, vault: null, feed: null });
    const first = open(), doc = { bytes: await pdfOf(BILL), filename: "cut.pdf" };
    await first.seed?.();
    let reached = false;
    chaos.at = (p) => (p === point ? (reached = true, new Promise<void>(() => undefined)) : undefined);
    void first.upload(doc);
    await vi.waitFor(() => { expect(reached).toBe(true); }, { timeout: 20_000 });
    chaos.at = null;

    const next = open(), again = await next.upload(doc);
    expect(again.invoice).toMatchObject({ invoice_no: "CUT-1", total: "238.00" });
    // Again and again: still one.
    expect(await next.upload(doc)).toMatchObject({ kind: "duplicate_document", invoice: { id: again.invoice!.id } });
    expect((await next.invoices()).filter((i) => i.invoice_no === "CUT-1")).toHaveLength(1);
    expect(await next.propose(again.invoice!.id)).toMatchObject({ ok: true });
  });

  // What the file came with is kept with it. A mail whose sender did not pass holds its invoice for a person, whoever hands the same file in.
  it("cut off in a mail whose sender did not pass: handed in by a person it is held as it would have been, and not paid", async () => {
    const db = openDb(":memory:"), docs = new Map<string, Buffer>(), bytes = await pdfOf(BILL);
    useDocStore(db, { put: (sha: string, b: Uint8Array) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p: string) => docs.get(p)! } as never);
    const rail = standInBank({ load: () => null, save: () => undefined });
    const open = () => new EngineHost({ db, reader: parserOnly, rails: { rail, sim: rail }, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Test Co", lang: "en" }, vault: null, feed: null });
    let reached = false;
    chaos.at = (p) => (p === "ap.ingest:filed" ? (reached = true, new Promise<void>(() => undefined)) : undefined);
    void open().upload({ bytes, filename: "mailed.pdf", sender_auth: "fail: SPF fail, DKIM none, DMARC fail" });
    await vi.waitFor(() => { expect(reached).toBe(true); }, { timeout: 20_000 });
    chaos.at = null;

    // By hand, and in another mail that did pass: the first one's word stands.
    for (const more of [{}, { sender_auth: "pass" }]) {
      const again = await open().upload({ bytes, filename: "by-hand.pdf", ...more });
      expect(again.invoice!.findings.map((f) => f.code)).toContain("sender_unverified");
      expect(again.invoice!.status).not.toBe("ready");
      expect(await open().propose(again.invoice!.id)).toMatchObject({ ok: false });
    }
  });
});
