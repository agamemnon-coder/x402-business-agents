// The ledger that only grows (cloud/node-host/azure/evidence.ts) over the Node host as it is: the company's real engine, a payment
// the CFO signed with a passkey and the simulated bank paid. What is written is what that engine's own dossier says; the payment
// does not wait for the ledger; after days, and a restart, the books still say the same; and one amount, one invoice file or one row of the log changed on
// the disk is not verified. The ledger is a stand-in (./support/fakeLedger.ts). Test money only; no network.
import Database from "better-sqlite3";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { evidence, evidenceTables, startEvidence, type Evidence } from "../cloud/node-host/azure/evidence.js";
import { COLLECTION, entryOf, type Facts } from "../cloud/node-host/azure/evidenceEntry.js";
import type { LedgerFetch } from "../cloud/node-host/azure/evidenceLedger.js";
import { fingerprint } from "../cloud/node-host/azure/evidenceReceipt.js";
import { NodeHost } from "../cloud/node-host/host.js";
import { localLease } from "../cloud/node-host/localLease.js";
import { main } from "../cloud/scripts/evidenceCheck.js";
import { ROUTES } from "../cloud/src/app.js";
import { engineStubs } from "../cloud/src/engine/client.js";
import { makeSecurityCheckpoint } from "../cloud/src/securityCheckpoints.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { d1Sql } from "../cloud/src/store.js";
import type { Bindings } from "../cloud/src/worker.js";
import { canonicalTerms, sha256Hex, type Terms } from "../src/lib/terms.js";
import { FakeLedger, noToken } from "./support/fakeLedger.js";
import { CO, envOf, seedCloud, signedAndWaiting } from "./support/nodeHostWorld.js";

vi.mock("cloudflare:workers", () => import("../cloud/node-host/workers.js"));
vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: (await import("../cloud/node-host/pdfkit.js")).registerStdFonts }));

const real = () => performance.timeOrigin + performance.now();
const later = (ms: number) => { vi.setSystemTime(new Date(Date.now() + ms)); };
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const root = mkdtempSync(join(tmpdir(), "purser-evidence-walk-"));
const open: NodeHost[] = [];
let ledger: FakeLedger, signed: { proposal: { id: string; terms_sha256: string }; until: string }, n = 0;

const start = async (dir: string, create = false) => {
  const host = await NodeHost.start({ dataDir: join(dir, "data"), lease: localLease(join(dir, "host.lease"), real), leaseOptions: { clock: { wall: real, steady: () => performance.now() } }, env: envOf(null), alarmCheckMs: 10, ...(create ? { create, prepare: seedCloud } : {}) });
  open.push(host);
  return host;
};
const folder = (from: string): string => { const dir = join(root, `case-${++n}`); cpSync(join(root, from), dir, { recursive: true }); return dir; };
const on = async (host: NodeHost, fetch: LedgerFetch = ledger.fetch): Promise<Evidence> => {
  const sql = d1Sql(host.db);
  await evidenceTables(sql);
  return evidence({ settings: { ledger: ledger.name, identity: "x" }, sql, token: noToken(), engine: engineStubs(host.namespace), fetch, pause: async () => undefined });
};
const paidIn = async (host: NodeHost) => { await vi.waitFor(async () => { expect(await d1Sql(host.db).all("SELECT id FROM invoices WHERE status = 'paid'")).toHaveLength(1); }, { timeout: 30_000, interval: 100 }); };
/** Changes the company's ledger on the disk, as somebody with the whole machine could: without the rules that keep its rows. */
function change(dir: string, run: (db: Database.Database) => void): void {
  const db = new Database(join(dir, "data", "companies", `${CO}.sqlite`));
  try {
    for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all() as { name: string }[]) db.exec(`DROP TRIGGER ${t.name}`);
    run(db);
  } finally { db.close(); }
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-22T01:00:00Z"));
  for (const k of ["log", "warn"] as const) vi.spyOn(console, k).mockImplementation(() => undefined);
  ledger = new FakeLedger();
  const dir = join(root, "signed");
  mkdirSync(dir);
  const host = await start(dir, true);
  await d1Sql(host.db).run("INSERT OR IGNORE INTO engine_companies (tenant_id, first_at) VALUES (?, '2026-12-01')", [CO]);
  signed = await signedAndWaiting(engineStubs(host.namespace)(CO), later);
  await host.stop();
  // And the same company once its payment is paid and proved.
  const paid = folder("signed");
  vi.setSystemTime(new Date(Date.parse(signed.until) + 1_000));
  const next = await start(paid), ev = await on(next);
  await ev.round();
  expect(ledger.taken).toHaveLength(0);
  await paidIn(next);
  await ev.round();
  await next.stop();
  cpSync(paid, join(root, "proved"), { recursive: true });
}, 120_000);
afterEach(async () => { for (const h of open.splice(0)) await h.stop(100); });
afterAll(() => { vi.useRealTimers(); vi.restoreAllMocks(); rmSync(root, { recursive: true, force: true }); });

describe("a payment the CFO signed", { timeout: 120_000 }, () => {
  it("is in the ledger once it is paid, and not before, by hashes alone; its receipt holds and the check says verified", async () => {
    const host = await start(folder("proved")), ev = await on(host), api = engineStubs(host.namespace)(CO), d = (await api.dossier(signed.proposal.id))!;
    expect(ledger.taken).toHaveLength(1);
    const text = ledger.taken[0]!.contents, sent = ledger.asked.map((a) => `${a.url} ${a.body ?? ""}`).join("\n");
    expect(text).toMatch(/^\{"v":"purser\.evidence\/v1","id":"[0-9a-f]{64}","sha256":"[0-9a-f]{64}"\}$/);
    for (const w of [CO, d.payment.payee, d.payment.amount, d.payment.reference!, d.payment.account, d.payment.proposal_id, d.terms.sha256, d.rail.transfers[0]!.request_id, "NL91"]) expect(sent, w).not.toContain(w);
    const r = (await ev.check(CO, signed.proposal.id, CO))!;
    expect(r.steps.map((s) => [s.what, s.ok])).toEqual([["named", true], ["facts", true], ["books", true], ["receipt", true], ["ledger_certificate", true], ["ledger_now", true]]);
    expect(r.verdict).toBe("verified");
    const kept = JSON.parse((await d1Sql(host.db).first<{ facts_json: string }>("SELECT facts_json FROM evidence_entries"))!.facts_json) as Record<string, unknown>;
    expect(kept).toMatchObject({ terms_sha256: signed.proposal.terms_sha256, approval: { by: "passkey", signatures: [expect.any(String)] }, payouts: [{ request_id: d.rail.transfers[0]!.request_id, status: "PAID" }], invoices: [expect.any(String)] });
    // And on a computer of one's own, with the dossier as the engine makes it, alone and as the API gives it.
    const row = (await d1Sql(host.db).first<{ certificate: string; receipt_json: string }>("SELECT certificate, receipt_json FROM evidence_entries"))!;
    const proof = { format: "purser.evidence-proof/v1", ledger: ledger.name, certificate: row.certificate, collection: COLLECTION, facts: kept, entry: entryOf(kept as unknown as Facts), receipt: JSON.parse(row.receipt_json) as unknown };
    for (const file of [d, { dossier: d }]) {
      const said: string[] = [];
      const code = await main(["proof", "--fingerprint", fingerprint(row.certificate)!, "--company", CO, "--payment", signed.proposal.id, "--dossier", "dossier"], { fetch: ledger.fetch, read: (f) => JSON.stringify(f === "proof" ? proof : file, null, 1), say: (x) => { said.push(x); }, env: { PURSER_EVIDENCE_TOKEN: "t" } });
      expect([code, said.at(-1)]).toEqual([0, expect.stringMatching(/^verified: the dossier has the same exact terms/)]);
    }
  });

  it("does not wait for a ledger that never answers", async () => {
    const dir = folder("signed");
    vi.setSystemTime(new Date(Date.parse(signed.until) + 1_000));
    const host = await start(dir);
    let hangs = 0;
    const never: LedgerFetch = () => { hangs++; return new Promise(() => undefined); };
    // Something waits already, so the part stands at the ledger while the payment falls due.
    await evidenceTables(d1Sql(host.db));
    await d1Sql(host.db).run("INSERT INTO evidence_entries (tenant_id, ref, kind, id, sha256, facts_json, noted_at, state) VALUES (?, 'P-0', 'payment', 'x', 'x', '{}', '2026-12-01', 'waiting')", [CO]);
    void (await on(host, never)).round();
    await vi.waitFor(() => { expect(hangs).toBe(1); }, { timeout: 10_000 });
    await paidIn(host);
    expect((await engineStubs(host.namespace)(CO).dossier(signed.proposal.id))!.rail.transfers).toMatchObject([{ status: "PAID" }]);
  });

  it("a week and a restart later: still verified, and a day's entry for the logs, that later rows do not break", async () => {
    const dir = folder("proved");
    vi.setSystemTime(new Date("2026-12-29T05:00:00Z"));
    const first = await start(dir), sql = d1Sql(first.db);
    useCloudPqSecret("test-only-cloud-checkpoint-secret-node-host-0123456789");
    try {
      await sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, 'se_1', '2026-12-29T01:00:00Z', 'session.signed_in', 'u_owner', '{}')", [CO]);
      expect((await makeSecurityCheckpoint(sql, CO, new Date())).made).toBe(true);
    } finally { useCloudPqSecret(undefined); }
    const ev = await on(first);
    await ev.round();
    const { ref } = (await sql.first<{ ref: string }>("SELECT ref FROM evidence_entries WHERE kind = 'logs' AND state = 'proved'"))!;
    expect(ref).toMatch(/^log-\d+\.checkpoint-[1-9]\d*\.security-1$/);
    const before = ledger.taken.length;
    expect([(await ev.check(CO, signed.proposal.id, CO))?.verdict, (await ev.check(CO, ref, CO))?.verdict]).toEqual(["verified", "verified"]);
    // The log goes on: an invoice more.
    await engineStubs(first.namespace)(CO).uploadSample("dutch");
    await first.stop();
    const next = await start(dir), again = await on(next);
    expect([(await again.check(CO, signed.proposal.id, CO))?.verdict, (await again.check(CO, ref, CO))?.verdict]).toEqual(["verified", "verified"]);
    await again.round();
    expect(ledger.taken).toHaveLength(before);
    await next.stop();

    // One old row of the log rewritten, with the hash of every row after it left as it was, or the log cut short.
    const cut = join(root, `case-${++n}`);
    cpSync(dir, cut, { recursive: true });
    change(dir, (db) => { db.prepare("UPDATE audit_log SET actor = 'somebody' WHERE seq = 3").run(); });
    change(cut, (db) => { db.prepare("DELETE FROM audit_log WHERE seq > 5").run(); });
    for (const d of [dir, cut]) { const h = await start(d); expect((await (await on(h)).check(CO, ref, CO))!.steps.filter((s) => s.ok === false).map((s) => s.what), d).toEqual(["books"]); await h.stop(); }
  });

  it.each([
    ["the amount in its terms, with their hash made right again", (db: Database.Database, id: string) => {
      const t = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string }).terms_json) as Terms & { amount: string };
      const text = canonicalTerms({ ...t, amount: "484.01" } as Terms);
      db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ? WHERE proposal_id = ?").run(text, sha256Hex(text), id);
    }],
    ["the invoice file it was read from", (db: Database.Database, id: string) => { db.pragma("foreign_keys = OFF"); db.prepare("UPDATE ap_invoices SET doc_sha256 = ? WHERE proposal_id = ?").run("a".repeat(64), id); }],
    ["the id of its payout", (db: Database.Database) => { db.pragma("foreign_keys = OFF"); db.prepare("UPDATE transfers SET transfer_id = 'tr_other'").run(); }],
    ["the amount of its payout", (db: Database.Database) => { db.prepare("UPDATE transfers SET amount = '9850.00'").run(); }],
    ["the currency of its payout", (db: Database.Database) => { db.prepare("UPDATE transfers SET currency = 'USD'").run(); }],
    ...["9850.00", "484.00"].map((amount): [string, (db: Database.Database) => void] => [`a payout of ${amount} more, beside the paid one`, (db) => {
      db.exec("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status) SELECT 'X-2', vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status FROM invoices LIMIT 1");
      db.prepare("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, replaces_request_id, approval_sha256, updated_at) SELECT 'tr_second', 'req_second', 'X-2', ?, currency, method, fee_estimate, 'PAID', request_id, approval_sha256, updated_at FROM transfers").run(amount);
    }]),
    ["what became of its payout", (db: Database.Database) => { db.prepare("UPDATE transfers SET status = 'RETURNED'").run(); }],
  ])("changed on the disk afterwards, %s: not verified", async (_what, how) => {
    const dir = folder("proved");
    change(dir, (db) => { how(db, signed.proposal.id); });
    const r = (await (await on(await start(dir))).check(CO, signed.proposal.id, CO))!;
    expect(r.steps.filter((s) => s.ok !== true).map((s) => `${s.what} ${s.ok}`)).toEqual(["books false"]);
    expect(r.verdict).toBe("not_verified");
  });

  it.each([
    ["of another invoice, with this payment's own approval", (db: Database.Database) => {
      db.exec("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status) SELECT 'X-2', vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status FROM invoices LIMIT 1");
      db.exec("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) SELECT 'tr_second', 'req_second', 'X-2', '9850.00', currency, method, fee_estimate, 'PAID', approval_sha256, updated_at FROM transfers");
    }],
    ["of the very same invoice, cancelled", (db: Database.Database) => { db.exec("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) SELECT 'tr_second', 'req_second', invoice_no, '9850.00', currency, method, fee_estimate, 'CANCELLED', approval_sha256, updated_at FROM transfers"); }],
  ])("a payout put on the disk that does not name this payment's, %s: the check does not see it, and the answer and the page say so", async (_what, how) => {
    const dir = folder("proved");
    change(dir, how);
    const host = await start(dir), r = (await (await on(host)).check(CO, signed.proposal.id, CO))!;
    expect((await engineStubs(host.namespace)(CO).dossier(signed.proposal.id))!.rail.transfers.map((t) => t.request_id)).not.toContain("req_second");
    expect([r.verdict, r.says]).toEqual(["verified", expect.stringContaining(", payouts as far as the payment's dossier lists them (the ids, amount, currency and status of each)")]);
    const page = readFileSync("infra/azure/services/evidence.md", "utf8").replace(/\s+/g, " ");
    expect(page).toContain("A payout in the books that names neither is seen by neither check, also when it carries this payment's approval or its invoice number");
    expect(page).not.toMatch(/every payout|payouts? the books have/i);
  });

  it("in the server: its routes are there until it stops, and a stop waits for the round under way", async () => {
    const host = await start(folder("proved")), had = ROUTES.length;
    let begun = false, let_go = (): void => undefined, over = false;
    const gate = new Promise<void>((ok) => { let_go = ok; });
    // The round's first statement takes its time.
    const DB = { ...host.db, batch: host.db.batch.bind(host.db), exec: host.db.exec.bind(host.db), prepare: (q: string) => (q.startsWith("DELETE FROM evidence_looked WHERE tenant_id NOT IN") ? { bind: () => ({ run: async () => { begun = true; await gate; return { meta: { changes: 0 } }; } }) } : host.db.prepare(q)) };
    const part = await startEvidence({ settings: { ledger: ledger.name, identity: "x" }, bindings: { DB, ENGINE: host.namespace } as unknown as Bindings, token: noToken(), everyMs: 20 });
    expect(ROUTES.slice(had).map((r) => `${r.method} ${r.path} ${r.need}`)).toEqual(["GET /v1/evidence-ledger read", "GET /v1/evidence-ledger/{id} read", "GET /v1/evidence-ledger/{id}/proof read"]);
    ROUTES.splice(had);
    await vi.waitFor(() => { expect(begun).toBe(true); });
    const stopped = part.stop().then(() => { over = true; });
    await pause(60);
    expect(over).toBe(false);
    let_go();
    await stopped;
  });
});
