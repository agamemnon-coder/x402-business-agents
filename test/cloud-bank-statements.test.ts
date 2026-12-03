// POST /v1/engine/bank-statements in Purser Cloud: a camt.053 statement handed to the caller's own company's engine
// (src/payouts/statementRecon.ts; the matching and its refusals are test/camt053.test.ts). Only an owner (admin, an
// owner's session or an admin key) or the approver (the CFO) may import one; a viewer, an accountant, the AP clerk and
// a read-only key get 403 before the body is read. The body is XML only (415 otherwise) and capped (400 past the cap).
// A DOCTYPE is refused with the engine's reason, and a statement of an account the company does not pay bank files from
// is refused: nothing is recorded. The engine is the Node one on test money; nothing reaches the network.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BANK_STATEMENT_BODY_MAX_BYTES } from "../cloud/src/engine/routes.js";
import { CAMT053_MAX_BYTES } from "../src/payouts/camt053.js";
import { addPerson, ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud;
let A: TestTenant;
const PATH = "/v1/engine/bank-statements";
const STATEMENT = readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8")
  .replace(/\{\{([A-Z_0-9]+)\}\}/g, (_w, k: string) => ({ MSG_ID: "STMT-CLOUD-1", ACCOUNT: "NL91ABNA0417164300", CCY: "EUR", AMOUNT: "1850.00", STATUS: "BOOK", REF: "BANKREF-1", E2E: "0123456789abcdef0123456789abcdef012", CREDITOR_IBAN: "DE89370400440532013000" } as Record<string, string>)[k]!);
const XXE = readFileSync(new URL("./fixtures/camt053/statement-xxe.xml", import.meta.url), "utf8");

/** A request with an XML body (the helper sends JSON only). */
const send = async (key: string | null, body: string, type = "application/xml") => {
  const res = await c.fetch(`${ORIGIN}${PATH}`, { method: "POST", headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": type, origin: ORIGIN }, body });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
  return { status: res.status, json };
};

beforeAll(async () => {
  c = testCloud({ engine: true });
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
