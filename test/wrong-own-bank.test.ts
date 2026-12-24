// A wrong payment from the company's own bank, and a stop by a person (24 Dec 2026, money-path review of the cases). The
// refusals first: no key reads the evidence of such a payment, which holds the company's full account number, not through
// the case and not through an export, whatever its scopes. Then: the statement's line is the bank's answer in the record,
// the mail names the account's last four, a corrected invoice names who corrected it, and a person's stop is a person's.
// Published test IBANs, test money, no network.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { reapplyKeptFreezes } from "../cloud/src/engine/freezesKept.js";
import { guardGate, guardTables } from "../cloud/src/guard.js";
import { payeeKey } from "../src/guard/types.js";
import type { DB } from "../src/db/open.js";
import type { DecisionFile } from "../src/decision/record.js";
import { verifyDossier } from "../src/dossier/verify.js";
import { dlpExportRow } from "../src/lib/dlp.js";
import { openDb } from "../src/db/open.js";
import { setPayeeFreeze } from "../src/policy/guardHold.js";
import { bankFileIds } from "../src/payouts/bankFile.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { bankDay, fill } from "./support/bankFileLedger.js";
import { boundProof, ORIGIN, RP, setOwnAccount, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const OWN_IBAN = "BE68539007547034", OWN = { name: "Northwind Outdoor B.V.", iban: "BE68 5390 0754 7034", bic: "GKCCBEBB" };
const DEBIT = readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8");
let c: TestCloud, A: TestTenant, ledger: DB, pid = "", caseId = "", adminKey = "";
const post = (path: string, body: unknown = {}, key = A.session) => c.req("POST", path, { key, body });
const get = (path: string, key = A.session) => c.req("GET", path, { key });

beforeAll(async () => {
  c = testCloud({ engine: true, tryIt: {}, onLedger: (_t, l) => { ledger = l; } });
  A = await c.tenant("northwind");
  const phone = new FakeAuthenticator("platform"), s = await post("/v1/engine/passkey/start");
  await post("/v1/engine/passkey/finish", { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) });
  await setOwnAccount(c, A, OWN);
  const inv = (await post("/v1/engine/samples/clean")).json.invoice as { id: string };
  const plan = await post(`/v1/engine/invoices/${inv.id}/pay`, { from: "own_bank" }), p = plan.json.proposal as { id: string; terms_sha256: string; challenge: string };
  expect(plan.status, JSON.stringify(plan.json)).toBe(200); pid = p.id;
  const signed = await post(`/v1/engine/proposals/${pid}/approve`, { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP }) });
  expect(signed.status, JSON.stringify(signed.json)).toBe(200);
  const made = ledger.prepare("SELECT terms_sha256, request_id FROM bank_files WHERE proposal_id = ?").get(pid) as { terms_sha256: string; request_id: string };
  const bill = JSON.parse((ledger.prepare("SELECT i.extracted_json AS j FROM invoices i JOIN proposals p ON json_extract(p.terms_json, '$.invoice_no') = i.invoice_no WHERE p.proposal_id = ?").get(pid) as { j: string }).j) as { iban: string; amount: string };
  const before = (await get(`/v1/engine/proposals/${pid}/decision`)).json.file as DecisionFile;
  expect(before.decision.bank.map((b) => b.status)).toEqual(["file_made"]);
  expect(before.decision.not_recorded).toContain("bank");
  const xml = fill(DEBIT, { E2E: bankFileIds(made.terms_sha256, made.request_id).endToEndId, ACCOUNT: OWN_IBAN, AMOUNT: bill.amount, CREDITOR_IBAN: bill.iban, MSG_ID: "STMT-1", REF: "REF-1", DAY: bankDay() });
  const st = await c.fetch(`${ORIGIN}/v1/engine/bank-statements`, { method: "POST", headers: { authorization: `Bearer ${A.session}`, "content-type": "application/xml", origin: ORIGIN }, body: xml });
  expect(st.status, await st.clone().text()).toBeLessThan(300);
  const opened = await post("/v1/cases", { payment: pid, kind: "account" });
  expect(opened.status, JSON.stringify(opened.json)).toBe(201); caseId = (opened.json.case as { id: string }).id;
  const k = await c.req("POST", "/v1/keys", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { name: "all of it", scopes: ["read", "sync", "admin"], expires_in_days: 10 } });
  adminKey = (k.json as { api_key: string }).api_key;
  expect(adminKey, JSON.stringify(k.json)).toMatch(/^pck_/);
}, 120_000);
afterAll(() => c.close());

describe("the refusals", () => {
  it("an admin key gets the company's full account number from neither the case nor the export", async () => {
    expect((await get(`/v1/cases/${caseId}/evidence`, adminKey)).status).toBe(403);
    expect((await get(`/v1/cases/${caseId}/mail?to=bank`, adminKey)).status).toBe(403);
    const out = await get("/v1/export", adminKey);
    expect(out.status).toBe(200);
    expect(out.json.wrong_case_evidence).toMatchObject([{ case_id: caseId, evidence_json: null, withheld: expect.stringContaining("signed-in person") }]);
    expect(JSON.stringify([out.json.wrong_cases, out.json.wrong_case_steps, out.json.wrong_case_evidence])).not.toContain(OWN_IBAN);
    // The approver's own copy does hold it: that is why it is kept from the rest.
    const own = await c.fetch(`${ORIGIN}/v1/cases/${caseId}/evidence`, { headers: { authorization: `Bearer ${A.session}` } });
    expect(await own.text()).toContain(OWN_IBAN);
  });

  it("evidence that cannot be read, or whose two kinds differ, stays out of an export too; another payment's stays in", () => {
    const row = (evidence_json: string) => dlpExportRow("wrong_case_evidence", { case_id: "x", evidence_json }).evidence_json;
    expect(row("{")).toBeNull();
    expect(row(JSON.stringify({ payment: { kind: "invoice_payment" }, terms: { terms: { kind: "bank_file_payment" } } }))).toBeNull();
    const plain = JSON.stringify({ payment: { kind: "invoice_payment" }, terms: { terms: { kind: "invoice_payment" } } });
    expect(row(plain)).toBe(plain);
  });

  it("a person's stop is a person's in the ledger, the guard's own is the guard's", () => {
    for (const [person, actor] of [[true, "human"], [false, "purser-guard"]] as const) {
      const db = openDb(":memory:");
      expect(setPayeeFreeze(db, { payee: "bergtex", on: true, by: "u_1", person }, new Date())).toBe(true);
      expect(db.prepare("SELECT actor FROM audit_log WHERE event = 'guard.payee_frozen'").get()).toEqual({ actor });
    }
  });
});

describe("a person's stop is called a person's", () => {
  it("in the gate's refusal, and when it is put back after a restore, and only for its own company", async () => {
    await guardTables(c.env.sql);
    const add = (tenant: string, id: string, target: string, origin: string) => c.env.sql.run("INSERT INTO guard_actions (tenant_id, id, at, action, target, finding, why, origin, status) VALUES (?, ?, '2026-12-24', 'freeze_payee', ?, 'f', 'w', ?, 'active')", [tenant, id, target, origin]);
    await add("t_person", "a1", payeeKey("Zeeland Verpakkingen B.V.")!, "person");
    await add("t_person", "a2", payeeKey("Lagerhaus Nord GmbH")!, "detector");
    const gate = async (payee: string, tenant = "t_person") => (await guardGate(c.env.sql, tenant, { route: "approve", proposal: { id: "P-1", kind: "invoice_payment", payees: [payee], payee_frozen: false } as never, fresh: () => Promise.resolve(true) }))?.error ?? null;
    expect(await gate("Zeeland Verpakkingen B.V.")).toMatch(/^A person stopped payments to this supplier; /);
    expect(await gate("Lagerhaus Nord GmbH")).toMatch(/^Sentinel Guard froze this payee; /);
    expect(await gate("Zeeland Verpakkingen B.V.", "t_other")).toBeNull();
    const db = openDb(":memory:");
    expect(await reapplyKeptFreezes({ db, sql: c.env.sql, tenantId: "t_person" })).toHaveLength(2);
    expect((db.prepare("SELECT actor FROM audit_log WHERE event = 'guard.payee_frozen' ORDER BY actor").all() as { actor: string }[]).map((r) => r.actor)).toEqual(["human", "purser-guard"]);
  });
});

describe("the record", () => {
  it("the bank statement's line is the bank's answer, and the file still checks", async () => {
    const f = (await get(`/v1/engine/proposals/${pid}/decision`)).json.file as DecisionFile;
    expect(f.decision.bank.map((b) => [b.from, b.status])).toEqual([["own_bank", "file_made"], ["own_bank", "booked"]]);
    expect(f.decision.not_recorded).not.toContain("bank");
    expect(verifyDossier(f).checks.filter((x) => !x.ok && x.check !== "checkpoint")).toEqual([]);
  });

  it("the mail to the bank names the last four of the account that was paid, never a full number", async () => {
    const d = (await get(`/v1/cases/${caseId}`)).json as { bank: { where: string }; payment: { account_last4: string }; drafts: { en: { bank: { body: string } } } };
    expect(d.bank.where).toBe("own_bank");
    expect(d.payment.account_last4).toMatch(/^[A-Z0-9]{4}$/);
    expect(d.drafts.en.bank.body).toContain(`last four: ${d.payment.account_last4}`);
    expect(d.drafts.en.bank.body).not.toMatch(/[A-Z]{2}\d{2}[A-Z0-9]{11,}/);
  });

  it("a payment whose invoice a person corrected and let through names that person for both, with what was read before and after", async () => {
    const inv = (await post("/v1/engine/samples/clean")).json.invoice as { id: string };
    const fixed = await post(`/v1/engine/invoices/${inv.id}/correction`, { invoice_no: "FIXED-77" });
    expect(fixed.status, JSON.stringify(fixed.json)).toBe(200);
    const note = "Called the supplier, this is the number";
    const cleared = await post(`/v1/engine/invoices/${inv.id}/hold-cleared`, { note, ...(await boundProof(c, A.session, A.ownerPasskey, { action: "clear_hold", target: inv.id, text: note })) });
    expect(cleared.status, JSON.stringify(cleared.json)).toBe(200);
    const filed = await post(`/v1/engine/invoices/${inv.id}/pay`, { from: "own_bank" });
    expect(filed.status, JSON.stringify(filed.json)).toBe(200);
    const f = (await get(`/v1/engine/proposals/${(filed.json.proposal as { id: string }).id}/decision`)).json.file as DecisionFile;
    const p = f.decision.people.find((x) => x.what === "ap.corrected")!;
    expect(p.by).toBeTruthy();
    expect(p.fields[0]).toEqual({ field: "invoice_no", from: "BTX-2026-31", to: "FIXED-77" });
    expect(f.decision.people.find((x) => x.what === "ap.hold_cleared")).toMatchObject({ by: A.owner, note });
  });
});
