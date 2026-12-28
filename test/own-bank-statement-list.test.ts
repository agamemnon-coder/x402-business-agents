// After the CFO adds a bank statement, the invoice list says so (portal-bugs-8, 24 Dec 2026). The list reads the cloud's
// copy, which only a sync feeds; a sync needs an owner's right, so the import route does it for who has none, as the
// upload route does. A refused statement feeds nothing, and a sync that fails never unsays an import. Test money, published
// test IBANs, the Node engine; no network.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OWN_BANK_JS } from "../cloud/src/consoleOwnBank.js";
import type { DB } from "../src/db/open.js";
import { bankFileIds } from "../src/payouts/bankFile.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { bankDay, fill } from "./support/bankFileLedger.js";
import { addPerson, ORIGIN, RP, setOwnAccount, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const OWN = { name: "Northwind Outdoor B.V.", iban: "BE68539007547034", bic: "GKCCBEBB" };
const DEBIT = readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8");
let c: TestCloud, A: TestTenant, cfo: TestPerson, ledger: DB, id = "", line = "";
const post = (path: string, key: string, body?: object) => c.req("POST", path, { key, ...(body ? { body } : {}) });
const statement = (xml: string, key: string) => c.fetch(`${ORIGIN}/v1/engine/bank-statements`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/xml", origin: ORIGIN }, body: xml });
const listed = async () => ((await c.req("GET", "/v1/invoices", { key: cfo.session })).json.items as { id: string; own_bank?: { state: string } }[]).find((i) => i.id === id)?.own_bank?.state;

beforeAll(async () => {
  c = testCloud({ engine: true, tryIt: {}, onLedger: (_t, l) => { ledger = l; } });
  A = await c.tenant("northwind");
  const phone = new FakeAuthenticator("platform");
  const s = await post("/v1/engine/passkey/start", A.session);
  expect((await post("/v1/engine/passkey/finish", A.session, { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) })).status).toBe(200);
  await setOwnAccount(c, A, OWN);
  id = ((await post("/v1/engine/samples/clean", A.session)).json.invoice as { id: string }).id;
  const p = (await post(`/v1/engine/invoices/${id}/pay`, A.session, { from: "own_bank" })).json.proposal as { id: string; terms_sha256: string; challenge: string };
  expect((await post(`/v1/engine/proposals/${p.id}/approve`, A.session, { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP }) })).status).toBe(200);
  const f = ledger.prepare("SELECT terms_sha256, request_id FROM bank_files WHERE proposal_id = ?").get(p.id) as { terms_sha256: string; request_id: string };
  const inv = JSON.parse((ledger.prepare("SELECT i.extracted_json AS j FROM invoices i JOIN proposals p ON json_extract(p.terms_json, '$.invoice_no') = i.invoice_no WHERE p.proposal_id = ?").get(p.id) as { j: string }).j) as { iban: string; amount: string };
  line = fill(DEBIT, { E2E: bankFileIds(f.terms_sha256, f.request_id).endToEndId, ACCOUNT: OWN.iban, AMOUNT: inv.amount, CREDITOR_IBAN: inv.iban, MSG_ID: "STMT-1", REF: "REF-1", DAY: bankDay() });
  expect((await post("/v1/engine/sync", A.session)).status).toBe(200);
  cfo = await addPerson(c, "northwind", A.session, "cfo", "Cleo CFO");
}, 120_000);
afterAll(() => c.close());

describe("a bank statement the CFO adds", () => {
  it("a refused one feeds nothing, and the CFO still may not ask for a sync", async () => {
    expect((await statement(line.replaceAll(OWN.iban, "NL91ABNA0417164300"), cfo.session)).status).toBe(400);
    expect((await post("/v1/engine/sync", cfo.session)).status).toBe(403);
    expect(await listed()).toBe("filed");
  }, 60_000);

  it("shows in the invoice list at once", async () => {
    expect((await statement(line, cfo.session)).status).toBe(200);
    expect(await listed()).toBe("booked");
  }, 60_000);

  it("the page asks for a sync only for who may", () => {
    expect(OWN_BANK_JS).toContain("if((ME&&ME.scopes||[]).includes('admin'))await engineCall('/v1/engine/sync'");
  });
});
