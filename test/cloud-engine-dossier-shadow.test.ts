// Purser Cloud's read routes for the CFO features of v1.7.0 (cloud/src/engine/routes.ts): a payment's authorisation
// dossier (GET /v1/engine/proposals/{id}/dossier, JSON or ?format=pdf) and shadow mode (POST /v1/engine/shadow with a
// CSV body). Both read: a read key or a viewer is enough; neither writes, proposes or asks a model; one company never
// reads another's payment. The engine is the Node one on test money; nothing reaches the network.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { verifyDossier } from "../src/dossier/verify.js";
import type { PaymentDossier } from "../src/dossier/dossier.js";
import type { ShadowReport } from "../src/shadow/replay.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";
import { listedSession, ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let fx: CheckpointFixture;
let c: TestCloud;
let A: TestTenant;
let B: TestTenant;
let reader: string;
let viewer: string;
const SAMPLE = readFileSync(new URL("../docs/shadow/sample-paid-invoices.csv", import.meta.url), "utf8");

/** A request with a body of any type (the helper sends JSON only). */
const send = (path: string, key: string, body: string, type = "text/csv") =>
  c.fetch(`${ORIGIN}${path}`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": type, origin: ORIGIN }, body });

beforeAll(async () => {
  fx = useCheckpointKey();
  c = testCloud({ engine: true });
  A = await c.tenant("northwind");
  B = await c.tenant("bravo");
  expect((await c.req("POST", "/v1/company", { key: A.session, body: { language: "en" } })).status).toBe(200);
  reader = (await c.req("POST", "/v1/keys", { key: A.session, body: { name: "read only", scopes: ["read"] } })).json.api_key as string;
  const v = await c.req("POST", "/v1/users", { key: A.session, body: { display_name: "Vera Viewer", role: "viewer" } });
  viewer = await listedSession(c, { tenantId: A.id, userId: v.json.id as string, role: "viewer" });
  const up = await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "bergtex.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } });
  expect(up.status, JSON.stringify(up.json)).toBe(200);
  const pay = await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: A.session });
  expect(pay.status, JSON.stringify(pay.json)).toBe(200);
}, 120_000);
afterAll(() => { c.close(); fx.restore(); });

describe("GET /v1/engine/proposals/{id}/dossier", () => {
  it("answers the payment's dossier to a read key, and it checks offline", async () => {
    const r = await c.req("GET", "/v1/engine/proposals/P-0001/dossier", { key: reader });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const d = r.json.dossier as PaymentDossier;
    expect(d).toMatchObject({ format: "purser.payment-dossier/v1", payment: { proposal_id: "P-0001", status: "PENDING_APPROVAL", payee: "Bergtex Textil GmbH", amount: "1850.00", currency: "EUR" } });
    expect(d.terms.match).toBe(true);
    expect(d.approvals).toEqual([]);
    expect(d.signature.verifies).toBe(false);
    expect(d.audit.rows.map((x) => x.event)).toContain("proposal.created");
    expect(d.checks.invoices[0]).toMatchObject({ id: "AP-0001", invoice_no: "BTX-2026-21" });
    // Signed whole with the engine's audit key: VALID to who pins it, never to who does not, nor once a word is changed.
    expect(verifyDossier(d, { trusted: [fx.key.publicKey] }).checks.filter((x) => !x.ok)).toEqual([]);
    expect(verifyDossier(d).verdict).toBe("not_tied");
    expect(verifyDossier({ ...d, payment: { ...d.payment, status: "EXECUTED" } }, { trusted: [fx.key.publicKey] }).verdict).toBe("not_valid");
    // The invoice's id finds it too; a viewer reads it.
    expect((await c.req("GET", "/v1/engine/proposals/AP-0001/dossier", { key: viewer })).status).toBe(200);
  }, 60_000);

  it("answers it as a PDF with ?format=pdf", async () => {
    const r = await c.req("GET", "/v1/engine/proposals/P-0001/dossier?format=pdf", { key: reader });
    expect(r.status).toBe(200);
    expect(r.res.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await r.res.arrayBuffer()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
  }, 60_000);

  it("is 404 for a payment the company does not hold, and for another company's", async () => {
    expect((await c.req("GET", "/v1/engine/proposals/P-0999/dossier", { key: reader })).status).toBe(404);
    expect((await c.req("GET", "/v1/engine/proposals/P-0001/dossier", { key: B.key })).status).toBe(404);
    expect((await c.req("GET", "/v1/engine/proposals/P-0001/dossier?format=xml", { key: reader })).status).toBe(400);
  });
});

describe("POST /v1/engine/shadow", () => {
  it("replays a CSV of paid invoices under the company's policy, for a read key, and writes nothing", async () => {
    const before = (await c.req("GET", "/v1/engine/events?limit=200", { key: A.session })).json.items as unknown[];
    const r = await send("/v1/engine/shadow", reader, SAMPLE);
    const body = await r.json() as { report: ShadowReport };
    expect(r.status, JSON.stringify(body)).toBe(200);
    expect(body.report).toMatchObject({ format: "purser.shadow/v1", mode: { agents: "off" }, summary: { rows: 23, refused: 3 } });
    // The company's own policy: no limit to pay alone, so nothing is paid alone.
    expect(body.report.summary.outcomes.paid_alone.count).toBe(0);
    expect(body.report.summary.duplicates_caught).toBe(1);
    expect(body.report.refused.map((x) => x.line)).toEqual([24, 26, 28]);
    const after = (await c.req("GET", "/v1/engine/events?limit=200", { key: A.session })).json.items as unknown[];
    expect(after.length).toBe(before.length);
  }, 60_000);

  it("takes a limit to pay alone for this replay only, and answers Markdown or HTML on ask", async () => {
    const r = await send("/v1/engine/shadow?alone_limit=2000.00", reader, SAMPLE);
    const body = await r.json() as { report: ShadowReport };
    expect(body.report.summary.outcomes.paid_alone.count).toBeGreaterThan(0);
    expect(body.report.policy.alone_limit_source).toMatch(/this replay only/);
    const md = await send("/v1/engine/shadow?format=md", viewer, SAMPLE);
    expect(md.status).toBe(200);
    expect(md.headers.get("content-type")).toMatch(/^text\/markdown/);
    expect(await md.text()).toMatch(/^# Shadow mode/);
    const html = await send("/v1/engine/shadow?format=html", reader, SAMPLE);
    expect(html.headers.get("content-type")).toMatch(/^text\/html/);
    expect(html.headers.get("content-security-policy")).toMatch(/script-src 'none'|default-src 'none'/);
  }, 60_000);

  it("refuses a file it cannot read (400, with the line), a body that is not CSV (415) and a bad limit (400)", async () => {
    const bad = await send("/v1/engine/shadow", reader, "supplier,amount\nA,1.00");
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toMatch(/line 1: the header has no column/);
    expect((await send("/v1/engine/shadow", reader, JSON.stringify({ csv: SAMPLE }), "application/json")).status).toBe(415);
    expect((await send("/v1/engine/shadow?alone_limit=lots", reader, SAMPLE)).status).toBe(400);
  }, 60_000);
});
