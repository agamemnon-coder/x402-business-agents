// POST /v1/engine/bank-statements in Purser Cloud: a camt.053 statement handed to the caller's own company's engine
// (src/payouts/statementRecon.ts; the matching and its refusals are test/camt053.test.ts). Only an owner (admin, an
// owner's session or an admin key) or the approver (the CFO) may import one; a viewer, an accountant, the AP clerk and
// a read-only key get 403 before the body is read. The body is XML or plain text (CSV, MT940; 415 otherwise) and capped
// (400 past the cap); what it is, its content says, and one that is no statement is refused with the reason.
// A DOCTYPE is refused with the engine's reason, and a statement of an account the company does not pay bank files from
// is refused: nothing is recorded. A company whose engine ledger holds a FILED bank file payout (laid down through the
// engine's own ledger, as no route makes one) imports its statement and the line is booked, the importer named on the
// audit rows; another company's key reaches only its own ledger. The engine is the Node one on test money; nothing
// reaches the network.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BANK_STATEMENT_BODY_MAX_BYTES } from "../cloud/src/engine/routes.js";
import type { DB } from "../src/db/open.js";
import { CAMT053_MAX_BYTES } from "../src/payouts/camt053.js";
import type { StatementImport } from "../src/payouts/statementRecon.js";
import { bankDay, bankFileCompany, COMPANY_IBAN, fill, filedBankPayout, OTHER_COMPANY_IBAN } from "./support/bankFileLedger.js";
import { FORMATS } from "./support/statementFiles.js";
import { addPerson, ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { recordTestAgreement } from "./support/pilotAgreement.js";

let c: TestCloud;
let A: TestTenant;
/** Each company's engine ledger, as its engine starts (cloud/src/engine/node.ts onLedger, tests only). */
const ledgers = new Map<string, DB>();
const DEBIT = readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8");
const PATH = "/v1/engine/bank-statements";
const STATEMENT = readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8")
  .replace(/\{\{([A-Z_0-9]+)\}\}/g, (_w, k: string) => ({ MSG_ID: "STMT-CLOUD-1", ACCOUNT: "NL91ABNA0417164300", CCY: "EUR", AMOUNT: "1850.00", STATUS: "BOOK", REF: "BANKREF-1", DAY: "2026-12-03", E2E: "0123456789abcdef0123456789abcdef012", CREDITOR_IBAN: "DE89370400440532013000" } as Record<string, string>)[k]!);
const XXE = readFileSync(new URL("./fixtures/camt053/statement-xxe.xml", import.meta.url), "utf8");

/** A request with an XML body (the helper sends JSON only). */
const send = async (key: string | null, body: string | Uint8Array<ArrayBuffer>, type = "application/xml") => {
  const res = await c.fetch(`${ORIGIN}${PATH}`, { method: "POST", headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": type, origin: ORIGIN }, body });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
  return { status: res.status, json };
};

beforeAll(async () => {
  c = testCloud({ engine: true, onLedger: (tenantId, db) => { ledgers.set(tenantId, db); } });
  A = await c.tenant("northwind");
}, 120_000);
afterAll(() => c.close());

describe("POST /v1/engine/bank-statements", () => {
  it("caps the body at the engine's own cap", () => {
    expect(BANK_STATEMENT_BODY_MAX_BYTES).toBe(CAMT053_MAX_BYTES);
  });

  it("hands an owner's statement to the company's own engine, which refuses it while the company pays no bank files from that account", async () => {
    const r = await send(A.session, STATEMENT);
    expect(r.status, JSON.stringify(r.json)).toBe(400);
    expect(r.json.error).toMatch(/^no_account: the company's own account for bank files is not set/);
    // text/xml is XML too; an admin key (the owner's) may import.
    expect((await send(A.key, STATEMENT, "text/xml")).json.error).toMatch(/^no_account:/);
  }, 60_000);

  it("refuses a DOCTYPE with an external entity, with the engine's reason", async () => {
    const r = await send(A.session, XXE);
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/^xml_dtd: not read: .*DOCTYPE/);
  });

  it("refuses a body past the cap, and a body that is not XML", async () => {
    const big = STATEMENT.replace("</Document>", `<!--${"a".repeat(BANK_STATEMENT_BODY_MAX_BYTES)}--></Document>`);
    const r = await send(A.session, big);
    expect(r.status).toBe(400);
    expect(r.json.error).toContain(`larger than ${BANK_STATEMENT_BODY_MAX_BYTES} bytes`);
    expect((await send(A.session, JSON.stringify({ xml: STATEMENT }), "application/json")).status).toBe(415);
  });

  it("the content says what a file is: text that is no statement, a zip, a NUL and a mixed encoding are refused with the reason, octet-stream unread", async () => {
    for (const [body, type, code] of [["hello", "text/plain", "unknown_format"], ["a,b\n1,2\n", "text/csv", "unknown_format"], [Uint8Array.of(0x50, 0x4b, 3, 4), "text/plain", "zip"], ["a\u0000b", "text/plain", "encoding"],
      [Uint8Array.of(0xe9, 0xc3, 0xa9), "text/csv", "encoding"], [XXE, "text/plain", "xml_dtd"]] as const) {
      const r = await send(A.session, body, type);
      expect([r.status, String(r.json.error).split(":")[0]], type).toEqual([400, code]);
    }
    expect((await send(A.session, "hello", "application/octet-stream")).status).toBe(415);
  });

  it("is an owner's or the approver's only: the CFO may; a viewer, an accountant, the AP clerk and a read-only key get 403", async () => {
    const cfo = await addPerson(c, "northwind", A.session, "cfo");
    expect((await send(cfo.session, STATEMENT)).json.error).toMatch(/^no_account:/);
    // With a CFO the owner no longer approves, but still manages the company: still allowed.
    expect((await send(A.session, STATEMENT)).json.error).toMatch(/^no_account:/);
    for (const role of ["viewer", "accountant", "clerk"] as const) {
      const p = await addPerson(c, "northwind", A.session, role);
      const r = await send(p.session, STATEMENT);
      expect(r.status, role).toBe(403);
      expect(r.json.error).toBe("only an owner or the approver imports a bank statement");
    }
    const reader = (await c.req("POST", "/v1/keys", { key: A.session, body: { name: "read only", scopes: ["read"] } })).json.api_key as string;
    expect((await send(reader, STATEMENT)).status).toBe(403);
  }, 120_000);

  it("needs a caller", async () => {
    expect((await send(null, STATEMENT)).status).toBe(401);
  });
});

describe("POST /v1/engine/bank-statements on a company with a filed bank file payout", () => {
  let P: TestTenant;
  let Q: TestTenant;
  let payout: { e2e: string; requestId: string; proposalId: string };
  const count = (db: DB, t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;

  beforeAll(async () => {
    P = await c.tenant("pinewood");
    Q = await c.tenant("quarry");
    for (const t of [P, Q]) expect((await c.req("GET", "/v1/engine", { key: t.session })).status).toBe(200);
    const now = new Date();
    const phone = await bankFileCompany(ledgers.get(P.id)!, now, COMPANY_IBAN);
    payout = await filedBankPayout(ledgers.get(P.id)!, phone, now);
    // The second company pays bank files from its own account.
    await bankFileCompany(ledgers.get(Q.id)!, now, OTHER_COMPANY_IBAN);
  }, 120_000);

  it("imports the company's own statement: the payout is booked, the owner named on the audit rows; again, nothing more", async () => {
    const db = ledgers.get(P.id)!;
    const state = JSON.stringify(db.prepare("SELECT * FROM transfers").all());
    const xml = fill(DEBIT, { E2E: payout.e2e, DAY: bankDay() });
    const r = await send(P.session, xml);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const s = r.json.statement as StatementImport;
    expect(s.again).toBe(false);
    expect(s.lines).toHaveLength(1);
    expect(s.lines[0]).toMatchObject({ outcome: "booked", request_id: payout.requestId, proposal_id: payout.proposalId, amount_cents: 185000 });
    expect(JSON.stringify(db.prepare("SELECT * FROM transfers").all())).toBe(state);
    const rows = db.prepare("SELECT actor, event, payload_json FROM audit_log WHERE event LIKE 'bank_statement.%' ORDER BY seq").all() as { actor: string; event: string; payload_json: string }[];
    expect(rows.map((x) => [x.actor, x.event])).toEqual([["human", "bank_statement.booked"], ["human", "bank_statement.imported"]]);
    expect((JSON.parse(rows[1]!.payload_json) as { by: string }).by).toMatch(/^session:\S+$/);
    // The same statement again, by the owner's admin key: nothing more recorded.
    const again = await send(P.key, xml);
    expect(again.status).toBe(200);
    expect((again.json.statement as StatementImport).again).toBe(true);
    expect(count(db, "bank_statement_entries")).toBe(1);
  }, 60_000);

  it("reads a bank's own text export the same way, in windows-1252 too, and only for the company whose account it is", async () => {
    const R = await c.tenant("riverbank");
    expect((await c.req("GET", "/v1/engine", { key: R.session })).status).toBe(200);
    const db = ledgers.get(R.id)!, now = new Date(), paid = await filedBankPayout(db, await bankFileCompany(db, now, COMPANY_IBAN), now);
    const file = FORMATS["TXT (ABN AMRO)"]!.build([{ cents: -185_000, day: bankDay(), e2e: paid.e2e, text: "Café" }]), bytes = Uint8Array.from([...file].map((ch) => ch.charCodeAt(0)));
    const state = JSON.stringify(db.prepare("SELECT * FROM transfers").all());
    const theirs = await send(Q.key, bytes, "text/plain");
    expect([theirs.status, theirs.json.error], JSON.stringify(theirs.json)).toEqual([400, expect.stringMatching(/^not_our_account:/) as string]);
    const r = await send(R.session, bytes, "text/plain");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect((r.json.statement as StatementImport).lines[0]).toMatchObject({ outcome: "booked", request_id: paid.requestId, remittance: expect.stringMatching(/^Café/) as string });
    expect(JSON.stringify(db.prepare("SELECT * FROM transfers").all())).toBe(state);
    expect((await send(R.key, file, "text/csv")).json.statement).toMatchObject({ again: true });
  }, 60_000);

  it("names an admin key that imports by its own id", async () => {
    const r = await send(P.key, fill(DEBIT, { E2E: payout.e2e, STATUS: "PDNG", REF: "BANKREF-PDNG", MSG_ID: "STMT-CLOUD-KEY" }));
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const row = ledgers.get(P.id)!.prepare("SELECT actor, payload_json FROM audit_log WHERE event = 'bank_statement.imported' ORDER BY seq DESC LIMIT 1").get() as { actor: string; payload_json: string };
    expect(row.actor).toBe("system");
    expect((JSON.parse(row.payload_json) as { by: string }).by).toMatch(/^key:\S+$/);
  });

  it("never reaches another company's ledger: the second company's key imports only into its own", async () => {
    const pBefore = [count(ledgers.get(P.id)!, "bank_statements"), count(ledgers.get(P.id)!, "bank_statement_entries"), count(ledgers.get(P.id)!, "audit_log")];
    // The first company's statement, sent with the second company's admin key: not the second company's account, refused.
    const theirs = await send(Q.key, fill(DEBIT, { E2E: payout.e2e, MSG_ID: "STMT-CLOUD-CROSS" }));
    expect(theirs.status).toBe(400);
    expect(theirs.json.error).toMatch(/^not_our_account:/);
    // Its own account's statement naming the first company's EndToEndId: nothing of its own carries it.
    const own = await send(Q.key, fill(DEBIT, { E2E: payout.e2e, ACCOUNT: OTHER_COMPANY_IBAN, MSG_ID: "STMT-CLOUD-Q" }));
    expect(own.status, JSON.stringify(own.json)).toBe(200);
    expect((own.json.statement as StatementImport).lines[0]).toMatchObject({ outcome: "unknown_end_to_end_id", request_id: null });
    // The first company's ledger did not change.
    expect([count(ledgers.get(P.id)!, "bank_statements"), count(ledgers.get(P.id)!, "bank_statement_entries"), count(ledgers.get(P.id)!, "audit_log")]).toEqual(pBefore);
  });

  it("without a recorded agreement a payment already filed can still be finished; a company with no bank file is refused, and nothing is recorded", async () => {
    for (const t of [P, Q]) await c.env.sql.run("DELETE FROM pilot_agreement WHERE tenant_id = ?", [t.id]);
    try {
      const db = ledgers.get(P.id)!, was = count(db, "bank_statements");
      const r = await send(P.session, fill(DEBIT, { E2E: payout.e2e, REF: "BANKREF-NO-AGREEMENT", MSG_ID: "STMT-NO-AGREEMENT" }));
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect((r.json.statement as StatementImport).lines[0]).toMatchObject({ request_id: payout.requestId, proposal_id: payout.proposalId });
      expect(count(db, "bank_statements")).toBe(was + 1);
      // Q pays from its own account too, but Purser made no file for it: its statement waits for its agreement.
      const q = ledgers.get(Q.id)!, before = [count(q, "bank_statements"), count(q, "bank_statement_entries"), count(q, "audit_log")];
      const no = await send(Q.session, fill(DEBIT, { E2E: payout.e2e, ACCOUNT: OTHER_COMPANY_IBAN, REF: "BANKREF-Q2", MSG_ID: "STMT-Q-NO-AGREEMENT" }));
      expect([no.status, no.json.code], JSON.stringify(no.json)).toEqual([403, "agreement_missing"]);
      expect([count(q, "bank_statements"), count(q, "bank_statement_entries"), count(q, "audit_log")]).toEqual(before);
    } finally { for (const t of [P, Q]) await recordTestAgreement(c.env.sql, t.id, new Date()); }
  }, 60_000);
});
