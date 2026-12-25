// /try's sample invoices are dated in November 2026 (src/engine/tryWorld.ts), and a bill dated more than half a year before
// it comes in is held as very old (src/ap/fraudChecks.ts old_invoice). So once they are old, a sample is the same invoice
// with later dates, and gives the same answer on any day. Until then it is the very file that is kept.
import { describe, expect, it } from "vitest";
import { SAMPLES } from "../cloud/src/engine/samples.gen.js";
import { useDocStore } from "../src/ap/docStore.js";
import { apInvoices } from "../src/ap/store.js";
import { openDb } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { SAMPLE_SOURCES } from "../src/engine/tryWorld.js";
import { sha256 } from "../src/vault/sink.js";

async function company(day: string, seedPaid = true) {
  const db = openDb(":memory:");
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  const bank = standInBank(store);
  const clock = { t: Date.parse(`${day}T10:00:00Z`) };
  const host = new EngineHost({
    db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), now: () => new Date(clock.t += 1000), samples: SAMPLES,
    ...(seedPaid ? { seedPaid: true, maxDocuments: 8 } : {}),
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Later Co", lang: "en" }, vault: null, feed: null, aloneLimit: { currency: "EUR", amount: "500.00" },
  } as never);
  await host.seed();
  const send = async (key: string) => (await host.uploadSample(key))!;
  const to = (next: string) => { clock.t = Date.parse(`${next}T10:00:00Z`); };
  return { db, host, send, to };
}

describe("the samples on a later day", { timeout: 120_000 }, () => {
  it.each(["2026-12-24", "2027-06-01", "2028-02-29"])("each gives its measured answer on %s", async (day) => {
    const c = await company(day);
    for (const s of SAMPLE_SOURCES) {
      const u = await c.send(s.key);
      expect(u.kind, s.key).toBe(s.expect.kind);
      if (s.expect.status) expect(u.invoice?.status, `${s.key} ${JSON.stringify(u.invoice?.findings)}`).toBe(s.expect.status);
      if (s.expect.finding) expect(u.invoice?.findings.map((f) => f.code), s.key).toContain(s.expect.finding);
      expect(u.invoice?.findings.map((f) => f.code), s.key).not.toContain("old_invoice");
      if (u.invoice && s.key !== "again") expect(apInvoices(c.db, {}).find((x) => x.id === u.invoice!.id)!.issue_date <= day, s.key).toBe(true);
    }
  });

  it("the tray shows the dates the file has, and nothing else of it changes", async () => {
    const was = (await company("2026-12-24")).host.samples(), now = await company("2027-06-01");
    expect(was.map((s) => s.row)).toEqual(SAMPLES.map((s) => s.row));
    const clean = await now.send("clean");
    expect(now.host.samples()[0]!.row).toEqual({ ...SAMPLES[0]!.row!, due_date: apInvoices(now.db, {}).find((x) => x.id === clean.invoice!.id)!.due_date });
    expect(now.host.samples().map(({ row, ...s }) => ({ ...s, row: { ...row!, due_date: "" } }))).toEqual(was.map(({ row, ...s }) => ({ ...s, row: { ...row!, due_date: "" } })));
  });

  it("until they are old, the file is byte for byte the one kept", async () => {
    const c = await company("2027-01-20");
    expect((await c.send("clean")).sha256).toBe(sha256(Buffer.from(SAMPLES[0]!.base64, "base64")));
  });

  it("a company from November, visited in June: still one paid original, which is the same file again; the clean one a second time is a new bill", async () => {
    const c = await company("2026-11-14");
    c.to("2027-06-01");
    await c.host.seed();
    expect(apInvoices(c.db, {}).map((x) => x.status)).toEqual(["paid"]);
    expect(await c.send("again")).toMatchObject({ kind: "duplicate_document" });
    expect((await c.send("renumbered")).invoice).toMatchObject({ status: "needs_review" });
    expect((await c.send("clean")).invoice).toMatchObject({ status: "ready", findings: [] });
    c.to("2027-06-02");
    expect((await c.send("clean")).invoice).toMatchObject({ status: "ready", findings: [] });
  });

  it("a company with no paid original", async () => {
    const c = await company("2027-06-01", false);
    expect((await c.send("clean")).invoice).toMatchObject({ status: "ready", findings: [] });
    expect((await c.send("clean")).invoice).toMatchObject({ status: "ready", findings: [] });
  });
});
