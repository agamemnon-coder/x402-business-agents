// The routes of the question to a supplier, the payment day and "who said what" (31 Dec 2026; cloud/src/questions.ts,
// payday.ts, whoSaid.ts): who may not call them, and that a refused call leaves no row. No network.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant;
beforeEach(async () => { c = testCloud({ engine: true }); A = await c.tenant("base-co"); });
afterEach(() => c.close());

const ASK = "/v1/invoices/AP-1/question", DAY = "/v1/payday";
const asked = { act: "asked", lang: "nl", ask_again_on: "2026-11-16" }, day = { weekday: 5, hour: 9, brief: true };
const rows = async () => (await Promise.all(["supplier_questions", "payday_settings", "told_messages"].map((t) => c.env.sql.all(`SELECT * FROM ${t}`, [])))).flat();
const key = async (scopes: string[]) => {
  const r = await c.tenant(`key-${scopes.join("-")}`);
  await c.env.sql.run("UPDATE api_keys SET scopes = ? WHERE tenant_id = ?", [scopes.join(" "), r.id]);
  return r.key;
};

describe("who may not", () => {
  it("nobody signed in, and another company's key: refused", async () => {
    for (const [m, p] of [["GET", "/v1/questions"], ["GET", ASK], ["GET", DAY], ["GET", "/v1/invoices/AP-1/who-said"], ["POST", ASK], ["POST", DAY]] as const) expect((await c.req(m, p, m === "POST" ? { body: p === DAY ? day : asked } : {})).status, `${m} ${p}`).toBe(401);
  });

  it("an API key, whatever it may do: 403 on both writes, and no row", async () => {
    for (const k of [A.key, await key(["read"]), await key(["read", "admin"])]) for (const [p, body] of [[ASK, asked], [ASK, { act: "close" }], [DAY, day]] as const) expect((await c.req("POST", p, { key: k, body })).status, p).toBe(403);
    expect(await rows()).toEqual([]);
  });

  it("by role: only an owner and the clerk say that a supplier was asked, and only an owner sets the day", async () => {
    for (const role of ["cfo", "accountant", "viewer"] as const) expect((await c.req("POST", ASK, { key: (await addPerson(c, "base-co", A.session, role)).session, body: asked })).status, role).toBe(403);
    for (const role of ["cfo", "accountant", "viewer", "clerk"] as const) expect((await c.req("POST", DAY, { key: (await addPerson(c, "base-co", A.session, role, `Second ${role}`)).session, body: day })).status, role).toBe(403);
    expect(await rows()).toEqual([]);
  }, 60_000);

  it("an invoice of another company, and one that is nowhere: 404 on every route that names one, and no row", async () => {
    const B = await c.tenant("other-co"), up = await c.req("POST", "/v1/engine/documents", { key: B.key, body: { filename: "b.pdf", base64: (await pdfOf(EN)).toString("base64") } });
    const id = (up.json.invoice as { id: string }).id;
    for (const x of [id, "AP-9999"]) {
      for (const what of ["question", "who-said"]) expect((await c.req("GET", `/v1/invoices/${x}/${what}`, { key: A.session })).status, `${x} ${what}`).toBe(404);
      expect((await c.req("POST", `/v1/invoices/${x}/question`, { key: A.session, body: asked })).status, x).toBe(404);
    }
    for (const what of ["question", "who-said"]) expect((await c.req("GET", `/v1/invoices/${id}/${what}`, { key: B.session })).status, what).not.toBe(404);
    expect(await rows()).toEqual([]);
  });

  it("a body that does not fit is refused before anything else happens", async () => {
    for (const bad of [{}, { act: "send" }, { ...asked, lang: "de" }, { ...asked, ask_again_on: "tomorrow" }, { ...asked, text: "Pay us" }]) expect((await c.req("POST", ASK, { key: A.session, body: bad })).status, JSON.stringify(bad)).toBe(400);
    for (const bad of [{}, { ...day, weekday: 6 }, { ...day, weekday: 0 }, { ...day, hour: 6 }, { ...day, hour: 19 }, { ...day, hour: 9.5 }, { ...day, brief: 1 }, { ...day, pay: true }]) expect((await c.req("POST", DAY, { key: A.session, body: bad })).status, JSON.stringify(bad)).toBe(400);
    expect(await rows()).toEqual([]);
  });
});
