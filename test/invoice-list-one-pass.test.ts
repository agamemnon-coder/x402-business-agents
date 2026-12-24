// The invoice list reads the ledger once, not once per invoice (24 Dec 2026): which invoices name another in their clone
// finding is one index for the whole list (src/ap/pay.ts namingIndex). The answers are what asking for each invoice alone
// gives, on a mixed ledger; and twice the invoices is one reading of the inbox and about twice the queries, never four times.
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { useDocStore } from "../src/ap/docStore.js";
import { namingIndex, namingInvoices } from "../src/ap/pay.js";
import { apInvoices } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { ensureCloneHoldTables, holdsNaming } from "../src/policy/cloneHold.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const STATUSES = ["blocked", "needs_review", "needs_vendor", "ready", "waiting_cfo", "paid", "rejected"];
const NOW = new Date("2026-11-10T09:00:00Z");
const id = (n: number) => `AP-${String(n).padStart(4, "0")}`;

/**
 * A made-up inbox of n invoices: every status, credit notes, copies whose finding names one, two or the same invoice twice,
 * bills the supplier collects (said by the bill, or by a mail; released, or not) and their copies, one that names itself, one that names nobody on file, a finding without the other supplier, holds that stand and ended.
 */
async function ledger(n: number): Promise<{ db: DB; host: EngineHost }> {
  const db = openDb(":memory:"), kept = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { kept.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => kept.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } }, bank = standInBank(store);
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Test Co", lang: "en" }, vault: null, feed: null, sandbox: { ibanAllowed: () => true }, now: () => NOW });
  await host.seed();
  ensureCloneHoldTables(db);
  await host.upload({ bytes: await pdfOf(EN), filename: "a.pdf" });
  // One payment filed for real, then copied: each invoice that waits or is paid has its own.
  const enrol = await host.passkeyStart(), RP = { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" };
  await host.passkeyFinish({ code: enrol.code, credential: new FakeAuthenticator().register({ challenge: enrol.challenge, ...RP }), label: "Test Owner" });
  const filed = await host.propose("AP-0001");
  if (!filed.ok) throw new Error(filed.reason);
  const terms = db.prepare("SELECT terms_json FROM proposals LIMIT 1").get() as { terms_json: string };
  const copy = (table: string, key: string, set: Record<string, unknown>) => {
    const row = { ...(db.prepare(`SELECT * FROM ${table} ORDER BY ${key} LIMIT 1`).get() as Record<string, unknown>), ...set }, cols = Object.keys(row);
    db.prepare(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((c) => row[c]));
  };
  const clone = (of: string) => ({ level: "block", code: "possible_duplicate", detail: `the number and total of ${of}, from another supplier`, of, other_supplier: true });
  db.transaction(() => {
    for (let i = 2; i <= n; i++) {
      const sha = i.toString(16).padStart(64, "0"), k = i % 20, solo = k === 16, before = id(i - 1), two = id(Math.max(1, i - 2));
      const findings = k === 3 ? [clone(before)] : k === 4 ? [clone(before), clone(two)] : k === 5 ? [clone(two), clone(two)] : k === 6 ? [clone(id(i))] : k === 7 ? [clone("AP-9999")]
        : k === 8 ? [{ level: "block", code: "duplicate", detail: "a copy", of: before }] : k === 9 ? [clone(id(i + 1 > n ? 1 : i + 1))]
        : k === 12 ? [{ level: "review", code: "direct_debit", detail: "the supplier collects it" }] : [];
      // Every kind in every status: the place in the twenty and the round it is in count together.
      const turn = solo ? 0 : (i + 2 * Math.floor(i / 20)) % 7, vendor = solo ? "Bergtex Textil GmbH" : `Supplier ${k === 15 ? (i - 1) % 40 : i % 40} B.V.`, no = solo ? `SOLO-${i}` : `INV-${k === 15 ? i - 1 : i}`;
      // A blocked copy with a notice of its own, whose bill only a payment names, and no other invoice.
      if (solo) copy("proposals", "proposal_id", { proposal_id: `P-S${i}`, terms_sha256: `d${i.toString(16).padStart(63, "0")}`, terms_json: terms.terms_json.replaceAll("BTX-2026-21", no) });
      const paying = [4, 5].includes(turn);
      if (paying) copy("proposals", "proposal_id", { proposal_id: `P-L${i}`, terms_sha256: `e${i.toString(16).padStart(63, "0")}`, terms_json: terms.terms_json.replaceAll("BTX-2026-21", `INV-${i}`) });
      copy("ap_documents", "received_at, sha256", { sha256: sha, filename: `${i}.pdf`, meta_json: k === 13 || k === 14 || solo ? JSON.stringify({ collects_mail: "we collect this by direct debit" }) : "{}", received_at: NOW.toISOString() });
      copy("ap_invoices", "id", { id: id(i), doc_sha256: sha, doc_kind: k === 10 ? "credit_note" : "invoice", credits_no: k === 10 ? "BTX-2026-21" : null, vendor, invoice_no: no, total: `${100 + (i % 900)}.00`,
        status: STATUSES[turn], paid_at: turn === 5 ? NOW.toISOString() : null, findings_json: JSON.stringify(findings), proposal_id: paying ? `P-L${i}` : null, received_at: new Date(NOW.getTime() - (i % 13) * 60_000).toISOString() });
      if (k === 13) audit(db, "human", "ap.words_released", id(i), { by: "a person", note: "we pay it", findings: ["direct_debit"] }, NOW);
      if (k === 3 || k === 11) db.prepare("INSERT INTO ap_clone_holds (hold_id, invoice_id, other_invoice_id, created_at, released_at) VALUES (?, ?, ?, ?, ?)").run(`CH-${i}`, id(i), two, NOW.toISOString(), k === 11 && i % 40 > 20 ? NOW.toISOString() : null);
    }
  })();
  return { db, host };
}

/** As it was before the index, word for word: the whole inbox read again for each invoice asked about. */
const before = (db: DB, of: string) => apInvoices(db, {}).filter((x) => x.id !== of && x.status !== "rejected" && x.findings.some((f) => f.other_supplier && f.of === of)).map((x) => x.id);

describe("one reading for the whole list", () => {
  it("gives the same answer for every invoice, one by one, in the index and in the list", async () => {
    const { db, host } = await ledger(140), all = apInvoices(db), index = namingIndex(all), ids = [...all.map((x) => x.id), "AP-9999", "AP-none", ""];
    for (const x of ids) { expect(namingInvoices(db, x), x).toEqual(before(db, x)); expect(index.get(x) ?? [], x).toEqual(before(db, x)); }
    // The mix is really there: named by none, one and more, named by a rejected one only, and held.
    const sizes = new Set(all.map((x) => before(db, x.id).length));
    expect([...sizes].sort()).toEqual([0, 1, 2]);
    expect(new Set(all.map((x) => x.status)).size).toBe(7);
    expect(all.some((x) => !before(db, x.id).length && all.some((y) => y.status === "rejected" && y.findings.some((f) => f.other_supplier && f.of === x.id)))).toBe(true);
    expect(all.some((x) => x.doc_kind === "credit_note") && all.some((x) => holdsNaming(db, x.id).length > 0)).toBe(true);
    // The list is what asking for each invoice alone gives, field by field.
    const list = host.invoices();
    expect(list.map((x) => x.id)).toEqual(all.map((x) => x.id));
    expect(list.filter((x) => x.same_invoice).length).toBeGreaterThan(10);
    expect(new Set(list.map((x) => (x.debit_hold ? (x.debit_hold.of ? "copy" : "own") : "none")))).toEqual(new Set(["none", "own", "copy"]));
    for (const x of list) expect(x, x.id).toEqual(host.invoice(x.id));
    // The kinds this is about are really in it: a mail's notice on a bill that waits, a blocked one that only a payment names, a self-named one that stands.
    const kind = (k: number) => list.filter((x) => Number(x.id.slice(3)) % 20 === k);
    expect(kind(14).filter((x) => ["needs_review", "waiting_cfo"].includes(x.status) && x.debit_hold && !x.debit_hold.of).length).toBeGreaterThan(0);
    expect(kind(16).length > 0 && kind(16).every((x) => x.debit_hold && !x.debit_hold.of)).toBe(true);
    expect(kind(6).some((x) => x.status !== "rejected")).toBe(true);
    // Read again after something new was found, a notice came and one was rejected: nothing is kept from the list before.
    const free = all.filter((x) => x.status === "ready" && !x.findings.length && !before(db, x.id).length), [a, b, d] = free as [typeof all[0], typeof all[0], typeof all[0]];
    db.prepare("UPDATE ap_invoices SET findings_json = ? WHERE id = ?").run(JSON.stringify([{ level: "block", code: "possible_duplicate", detail: "found later", of: b.id, other_supplier: true }]), a.id);
    db.prepare("UPDATE ap_documents SET meta_json = ? WHERE sha256 = ?").run(JSON.stringify({ collects_mail: "we collect this by direct debit" }), d.doc_sha256);
    db.prepare("UPDATE ap_invoices SET status = 'needs_review' WHERE id = ?").run(d.id);
    const later = host.invoices(), of = (x: string) => later.find((y) => y.id === x)!;
    expect(of(b.id).same_invoice?.others.map((x) => x.id)).toEqual([a.id]);
    expect(of(d.id).debit_hold).toBeTruthy();
    for (const x of later) expect(x, x.id).toEqual(host.invoice(x.id));
    const named = all.find((x) => before(db, x.id).length === 1)!, one = before(db, named.id)[0]!;
    db.prepare("UPDATE ap_invoices SET status = 'rejected' WHERE id = ?").run(one);
    for (const x of host.invoices()) expect(x, x.id).toEqual(host.invoice(x.id));
    expect(namingIndex(apInvoices(db)).get(named.id)).toBeUndefined();
  }, 60_000);

  it("asks about twice as much for twice the invoices, and reads the inbox as often for 400 as for 200", async () => {
    const cost = async (n: number) => {
      const { db, host } = await ledger(n), real = db.prepare.bind(db), seen = { queries: 0, whole: 0, collected: 0 };
      db.prepare = ((sql: string) => { seen.queries++; if (/^SELECT \* FROM ap_invoices ORDER BY/.test(sql)) seen.whole++; if (/instr\(a\.findings_json, 'direct_debit'\)/.test(sql)) seen.collected++; return real(sql); }) as typeof db.prepare;
      expect(host.invoices()).toHaveLength(n);
      return seen;
    };
    const small = await cost(200), large = await cost(400);
    expect([small.whole, large.whole, small.collected, large.collected]).toEqual([1, 1, 1, 1]);
    // Not exactly twice: a blocked copy the supplier collects still looks through the open payments (paymentsHeldBy). Once per invoice over all would be four times.
    expect(large.queries / small.queries).toBeLessThan(3);
  }, 60_000);
});
