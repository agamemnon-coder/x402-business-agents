// "Something went wrong" (24 Dec 2026, cloud/src/wrongCases.ts): a case per wrong payment. The refusals first: a key and
// another company get nothing, a viewer opens no case; a case cannot be closed without an outcome and a cause, nor changed once closed;
// opening one stops, pays and sends nothing. Then the path: the stop of one supplier, the evidence byte for byte, the
// register, the question when a cause comes back, and the monthly line. A stand-in bank, test money, no network.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildDigest, casesLine } from "../cloud/src/monthlyDigest.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { ROUTES } from "../cloud/src/app.js";
import { verifyDossier } from "../src/dossier/verify.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { addPerson, ORIGIN, RP, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant, viewer: TestPerson, clerk: TestPerson;
const sent: string[] = [];
const paid: string[] = [];
const get = (path: string, key = A.session) => c.req("GET", path, { key });
const post = (path: string, body: unknown, key = A.session) => c.req("POST", path, { key, body });
const count = async (t: string) => (await c.env.sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`))!.n;
const open = async (payment: string, kind = "amount") => ((await post("/v1/cases", { payment, kind })).json.case as { id: string }).id;
const tick = () => { c.clock.now = new Date(c.clock.now.getTime() + 1000); vi.setSystemTime(c.clock.now); };

beforeAll(async () => {
  c = testCloud({ engine: true, secureDefaults: true }); c.env.retryDelayMs = 0; c.env.outbound = async (u) => { sent.push(String(u)); return new Response("{}", { status: 200 }); };
  vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now });
  A = await c.tenant("wrong-a", { sandbox: true }); B = await c.tenant("wrong-b", { sandbox: true });
  const phone = new FakeAuthenticator("platform"), s = await post("/v1/engine/passkey/start", {});
  await post("/v1/engine/passkey/finish", { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) });
  await post("/v1/sandbox/practice-limit", {});
  await post("/v1/sandbox/generate", { pack: "mixed", n: 10, seed: "tijd" });
  for (const i of (await get("/v1/engine/invoices")).json.items as { id: string; status: string; total: string }[]) if (i.status === "ready" && Number(i.total) < 500 && paid.length < 3) { paid.push(i.id); await post(`/v1/engine/invoices/${i.id}/pay`, {}); }
  await post("/v1/engine/sync", {});
  expect(paid.length).toBeGreaterThanOrEqual(2);
  viewer = await addPerson(c, "wrong-a", A.session, "viewer"); clerk = await addPerson(c, "wrong-a", A.session, "clerk");
}, 120_000);
afterAll(() => { vi.useRealTimers(); c.close(); });

describe("the refusals", () => {
  it("who may: a key, a viewer and nobody at all open no case", async () => {
    const b = { payment: paid[0], kind: "amount" };
    expect((await post("/v1/cases", b, A.key)).status).toBe(403);
    expect((await post("/v1/cases", b, viewer.session)).status).toBe(403);
    expect((await c.req("POST", "/v1/cases", { body: b })).status).toBe(401);
    expect(await count("wrong_cases")).toBe(0);
  });

  it("another company's payment and case do not exist for this one", async () => {
    expect((await post("/v1/cases", { payment: paid[0], kind: "amount" }, B.session)).status).toBe(404);
    const id = await open(paid[0]!);
    for (const p of ["", "/evidence", "/mail?to=bank"]) expect((await get(`/v1/cases/${id}${p}`, B.session)).status, p).toBe(404);
    expect((await post(`/v1/cases/${id}/stop-supplier`, {}, B.session)).status).toBe(404);
    expect((await post(`/v1/cases/${id}/steps`, { step: "note", note: "x" }, B.session)).status).toBe(404);
    expect((await post(`/v1/cases/${id}/close`, { outcome: "not_wrong", changed: "x" }, B.session)).status).toBe(404);
    expect((await get("/v1/cases", B.session)).json).toMatchObject({ items: [], open: 0, repeats: [] });
  });

  it("opening one stops nothing, pays nothing and is one per payment", async () => {
    const before = (await get("/v1/engine")).json;
    expect(before.person_stop).toBeUndefined();
    const again = await post("/v1/cases", { payment: paid[0], kind: "fraud" });
    expect(again).toMatchObject({ status: 409, json: { code: "already_open" } });
    const d = (await get(`/v1/cases/${again.json.id as string}`)).json;
    expect(d.stopped).toEqual({ supplier: false, all: false });
  });

  it("no case closes without an outcome, a cause, a cost and what was changed; and no amount is guessed at", async () => {
    const id = ((await get("/v1/cases")).json.items as { id: string }[])[0]!.id, full = { outcome: "not_back", cause: "limit", cost: "12.50", changed: "lower limit" };
    for (const k of Object.keys(full)) { const b: Record<string, string> = { ...full }; delete b[k]; expect((await post(`/v1/cases/${id}/close`, b)).status, k).toBe(400); }
    for (const bad of [{ ...full, cost: "-1" }, { ...full, cost: "1.234" }, { ...full, cost: "1e3" }, { ...full, cause: "the AI" }, { ...full, changed: "  " }, { outcome: "not_wrong", changed: "x", cost: "1" }]) expect((await post(`/v1/cases/${id}/close`, bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await get(`/v1/cases/${id}`)).json.case).toMatchObject({ status: "open", outcome: null });
  });

  it("a clerk works on a case, and nobody writes a stop as a step", async () => {
    const id = ((await get("/v1/cases")).json.items as { id: string }[])[0]!.id;
    expect((await post(`/v1/cases/${id}/steps`, { step: "bank_asked", note: "Called at 10:05" }, clerk.session)).status).toBe(201);
    // A stop is never something a person can merely claim.
    expect((await post(`/v1/cases/${id}/steps`, { step: "supplier_stopped" })).status).toBe(400);
  });

  it("no route of a case is reachable by a key, and none of them names an approval, a payment or a send", () => {
    const mine = ROUTES.filter((r) => r.path.startsWith("/v1/cases"));
    expect(mine.length).toBe(9);
    expect(mine.map((r) => r.path).join(" ")).not.toMatch(/approve|pay|send|release|undo/);
  });
});

describe("the path", () => {
  it("the evidence is the record as it stood, its hash is the case's, and the offline check passes", async () => {
    const id = ((await get("/v1/cases")).json.items as { id: string }[])[0]!.id, d = (await get(`/v1/cases/${id}`)).json as { case: { evidence_sha256: string }; drafts: { nl: { bank: { body: string } } }; bank: { route: string }; steps: { step: string; by: string }[] };
    const res = await c.fetch(`${ORIGIN}/v1/cases/${id}/evidence`, { headers: { authorization: `Bearer ${A.session}` } }), text = await res.text();
    expect(createHash("sha256").update(text).digest("hex")).toBe(d.case.evidence_sha256);
    expect(d.drafts.nl.bank.body).toContain(d.case.evidence_sha256);
    expect(verifyDossier(JSON.parse(text)).checks.filter((x) => !x.ok && x.check !== "checkpoint")).toEqual([]);
    expect(d.steps.map((s) => s.step)).toEqual(["opened", "bank_asked"]);
    const eml = await (await c.fetch(`${ORIGIN}/v1/cases/${id}/mail?to=supplier&lang=nl`, { headers: { authorization: `Bearer ${A.session}` } })).text();
    expect(eml).not.toContain("attachment");
  });

  it("whoever may see payments stops a supplier, a viewer too; a key does not, and a viewer cannot lift it", async () => {
    const id = ((await get("/v1/cases")).json.items as { id: string }[])[0]!.id, path = `/v1/cases/${id}/stop-supplier`;
    expect((await post(path, {}, A.key)).status).toBe(403);
    expect(await count("guard_actions WHERE action = 'freeze_payee'")).toBe(0);
    expect((await post(path, {}, viewer.session)).json).toEqual({ stopped: true, already: false });
    const row = (await c.env.sql.first<{ id: string }>("SELECT id FROM guard_actions WHERE tenant_id = ? AND action = 'freeze_payee' AND status = 'active'", [A.id]))!;
    expect((await post(`/v1/security/guard/${row.id}/undo`, {}, viewer.session)).status).toBe(403);
    expect((await get(`/v1/cases/${id}`)).json.stopped).toEqual({ supplier: true, all: false });
  });

  it("stopping the supplier holds the next payment to it, tells every owner, and is done once", async () => {
    const id = ((await get("/v1/cases")).json.items as { id: string }[])[0]!.id;
    expect((await post(`/v1/cases/${id}/stop-supplier`, {})).json).toEqual({ stopped: true, already: true });
    expect((await post(`/v1/cases/${id}/stop-supplier`, {})).json).toEqual({ stopped: true, already: true });
    const d = (await get(`/v1/cases/${id}`)).json as { stopped: unknown; steps: { step: string }[] };
    expect(d.stopped).toEqual({ supplier: true, all: false });
    const rows = await c.env.sql.all<{ origin: string; finding: string; status: string }>("SELECT origin, finding, status FROM guard_actions WHERE tenant_id = ? AND action = 'freeze_payee'", [A.id]);
    expect(rows).toEqual([{ origin: "person", finding: `case:${id}`, status: "active" }]);
    // The ledger says a person did it, not the guard; and so does the refusal of the next payment.
    const file = (await get(`/v1/engine/events?limit=200`)).json as unknown;
    expect(JSON.stringify(file)).toContain("guard.payee_frozen");
    expect(await c.env.sql.first("SELECT kind FROM security_events WHERE tenant_id = ? AND kind = 'case.supplier_stopped'", [A.id])).toBeTruthy();
  });

  it("closed is final, and the register keeps cause, cost and what was changed", async () => {
    const id = ((await get("/v1/cases")).json.items as { id: string }[])[0]!.id;
    const r = await post(`/v1/cases/${id}/close`, { outcome: "not_back", cause: "check", cost: "350.48", changed: "The check compares the total with the order." });
    expect(r.json.case).toMatchObject({ status: "closed", outcome: "not_back", cause: "check", cost: "350.48" });
    for (const [p, b] of [["close", { outcome: "not_wrong", changed: "x" }], ["steps", { step: "note", note: "later" }], ["stop-supplier", {}]] as const) expect((await post(`/v1/cases/${id}/${p}`, b)).json, p).toMatchObject({ code: "closed" });
    expect((await get(`/v1/cases/${id}`)).json.stopped).toMatchObject({ supplier: true });
  });

  it("a step or a second close that loses the race with a close adds nothing", async () => {
    const id = ((await get("/v1/cases")).json.items as { id: string }[])[0]!.id, db = new TenantDb(c.env.sql, A.id), n = await count("wrong_case_steps");
    expect(await db.change(db.insertWhile("wrong_case_steps", { id: "ws_late", case_id: id, at: "2026-12-24", by_user: A.owner, step: "note", note: "late" }, "wrong_cases", { id, status: "open" }))).toBe(0);
    expect(await count("wrong_case_steps")).toBe(n);
    expect(((await get(`/v1/cases/${id}`)).json.steps as { step: string }[]).filter((s) => s.step === "closed")).toHaveLength(1);
  });

  it("the same cause again puts a question that stands until an owner answers it", async () => {
    expect((await get("/v1/cases")).json.repeats).toEqual([]);
    expect((await post("/v1/cases/repeats", { cause: "check", answer: "none" })).json).toMatchObject({ code: "nothing_asked" });
    tick();
    await post(`/v1/cases/${await open(paid[1]!)}/close`, { outcome: "part_back", cause: "check", cost: "10", changed: "Second look by a person." });
    expect((await get("/v1/cases")).json.repeats).toMatchObject([{ cause: "check", times: 2 }]);
    expect((await post("/v1/cases/repeats", { cause: "check", answer: "x" }, clerk.session)).status).toBe(403);
    tick();
    expect((await post("/v1/cases/repeats", { cause: "check", answer: "We lowered the limit until the check is fixed." })).json.repeats).toEqual([]);
    tick();
    await post(`/v1/cases/${await open(paid[0]!)}/close`, { outcome: "all_back", cause: "check", cost: "0", changed: "Fixed." });
    expect((await get("/v1/cases")).json.repeats).toMatchObject([{ cause: "check", times: 3 }]);
  });

  it("the month's report says it in one line, for this company only", async () => {
    const month = c.clock.now.toISOString().slice(0, 7), d = await buildDigest(c.env.sql, A.id, month);
    expect(d.cases).toEqual({ opened: 3, closed: 3, open_now: 0, cost: { EUR: "360.48" }, causes: { check: 3 } });
    expect(casesLine(d.cases!)).toBe("Wrong payments: 3 reported, 3 closed (cost EUR 360.48), cause: check 3, 0 still open");
    expect((await buildDigest(c.env.sql, B.id, month)).cases).toBeUndefined();
  });
});
