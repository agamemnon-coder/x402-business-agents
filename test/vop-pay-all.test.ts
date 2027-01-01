// "Pay all" asks the payee's bank as a single Pay does (an outside reading, 24 Dec 2026): with payee.vop on, each payment's
// payee is checked before the batch is filed. One whose bank says the account is another's stays out with the reason, and
// the rest of the list goes on. Offline: the payees' bank is a table.
import "./support/fixedDay.js";
import { describe, expect, it } from "vitest";
import type { NameCheck } from "../src/airwallex/payeeName.js";
import { LICENSOR } from "../src/config/payees.js";
import { useDocStore } from "../src/ap/docStore.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { batchLinesOf } from "../src/policy/batchLines.js";
import { VOP_KEY } from "../src/policy/vop.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { withTestDefaults } from "./support/testDefaults.js";

/** The other supplier on file, at the licence fee code expects of it. */
const OTHER = EN.replace("Bergtex Textil GmbH", LICENSOR.name).replaceAll("BTX-2026-21", "SL-2026-07").replace("DE89 3704 0044 0532 0130 00", LICENSOR.iban).replace("COBADEFFXXX", LICENSOR.bic).replace("DE123456789", "DE987654321").replace("1,554.62", "201.68").replace("295.38", "38.32").replace("1,850.00", "240.00");

async function company(vop: "on" | "", holder: (name: string) => Pick<NameCheck, "code" | "match">) {
  const db: DB = withTestDefaults(openDb(":memory:"));
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, bytes) => { docs.set(sha, Buffer.from(bytes)); return `mem:${sha}`; }, get: (path) => docs.get(path.replace("mem:", "")) ?? Buffer.alloc(0) });
  const bank = standInBank({ load: () => null, save: () => {} });
  const asked: string[] = [];
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: "x.invalid", origin: "https://x.invalid" }, company: { name: "Pay All Co", lang: "en" }, vault: null, feed: null,
    payeeVerifier: () => ({ source: "airwallex", verifyAccount: async (q) => { asked.push(q.name); return { resolvedName: null, resolvedBank: null, ...holder(q.name) }; } }) });
  await host.seed();
  if (vop) db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(VOP_KEY, vop, new Date().toISOString());
  const ids: string[] = [];
  for (const text of [EN, OTHER]) {
    const out = await ingestDocument(db, { dir: "/nonexistent", reader: parserOnly, now: () => new Date() }, { bytes: await pdfOf(text), filename: "invoice.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    ids.push(out.invoice.id);
  }
  asked.length = 0;
  return { db, host, asked, ids };
}
const sent = (db: DB) => (db.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n;

describe("Pay all with payee.vop on", () => {
  it("refused: the payment whose payee's bank answers no match stays out of the batch, with the reason; the rest goes on", async () => {
    const { db, host, asked, ids } = await company("on", (name) => ({ code: "VERIFIED", match: name === "Bergtex Textil GmbH" ? "NOT_MATCHED" : "FULL_MATCH" }));
    const out = await host.proposeBatch(ids);
    expect(asked).toHaveLength(2);
    if (!out.ok) throw new Error(JSON.stringify(out));
    expect(out.not_planned).toEqual([{ id: ids[0], reason: expect.stringMatching(/Verification of Payee: the payee's bank answered no match/) }]);
    expect(out.planned.map((p) => p.id)).toEqual([ids[1]]);
    expect(batchLinesOf(db, out.proposal.id).map((l) => l.proposal_id)).toEqual(out.planned.map((p) => p.proposal_id));
    expect(sent(db)).toBe(0);
  });

  it("refused: no batch at all when every payee's bank says no", async () => {
    const { db, host, ids } = await company("on", () => ({ code: "VERIFIED", match: "NOT_MATCHED" }));
    const out = await host.proposeBatch(ids);
    expect(out).toMatchObject({ ok: false, not_planned: [{ id: ids[0] }, { id: ids[1] }] });
    expect(sent(db)).toBe(0);
  });

  it("off (the default), nobody is asked and both are in the batch, as before", async () => {
    const { host, asked, ids } = await company("", () => ({ code: "VERIFIED", match: "NOT_MATCHED" }));
    expect(await host.proposeBatch(ids)).toMatchObject({ ok: true, not_planned: [] });
    expect(asked).toEqual([]);
  });
});
