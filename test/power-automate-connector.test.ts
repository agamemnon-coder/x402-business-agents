// The connector for Microsoft Power Automate (integrations/power-automate/, made by scripts/power-automate.ts; the guide:
// docs/integrations/power-automate.md): that the two files are the ones the code makes, that nothing but the four listed
// operations is in them and never one that approves, pays, releases or changes something, that each is there and answers
// the connector's own key in the shape the file promises, and that a caller who does with the files what Microsoft's pages
// say a polling trigger does, gets each piece of news once. Microsoft is played here, from those files alone; no network.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Ajv } from "ajv";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import { FLOW_KEY_ROUTES } from "../cloud/src/auth.js";
import { CONNECTOR_DIR, connectorFiles, ConnectorRefused, definition, DEFINITION_FILE, HOST, MAX_BYTES, OPERATIONS, PROPERTIES_FILE } from "../scripts/power-automate.js";
import { stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { invoice } from "./support/fakeTeams.js";

interface Param { name: string; in: string; required: boolean; "x-ms-visibility"?: string; schema?: { properties: Record<string, Record<string, unknown>> } }
interface Op { operationId: string; summary: string; description: string; "x-ms-trigger"?: string; "x-ms-trigger-metadata"?: object; parameters: Param[]; responses: { 200: { schema: { type: string; properties: Record<string, { type: string; "x-ms-visibility"?: string }> } } } }
interface Swagger { swagger: string; host: string; schemes: string[]; securityDefinitions: Record<string, { type: string; in: string; name: string }>; security: Record<string, unknown>[]; paths: Record<string, Record<string, Op>> }
interface Policy { templateId: string; parameters: Record<string, unknown> }
interface Properties { properties: { connectionParameters: Record<string, { type: string }>; policyTemplateInstances: Policy[] } }

const read = (name: string) => readFileSync(`${CONNECTOR_DIR}/${name}`, "utf8");
const SWAGGER = JSON.parse(read(DEFINITION_FILE)) as Swagger, PROPERTIES = JSON.parse(read(PROPERTIES_FILE)) as Properties;
const ops = (d: Swagger = SWAGGER) => Object.entries(d.paths).flatMap(([path, m]) => Object.entries(m).map(([method, op]) => ({ key: `${method.toUpperCase()} ${path}`, method: method.toUpperCase(), path, op })));

/** What a flow may never have, as Purser's routes name it, whatever is added later. */
const NEVER = /approv|sign|\/pay\b|\/pay\/|paid|release|clear|reject|do-not-pay|cancel|retry|propos|passkey|step-up|\/keys|security|settings|webhook|alerts|hooks|users|people|company|supplier|payee|contact|callback|account|policy|limit|export|documents\/|\/books|\/mcp|oauth|admin|sandbox|connect|stop|freeze/i;

describe("the two files", () => {
  it("are the ones npm run power-automate writes", () => {
    for (const [name, text] of Object.entries(connectorFiles())) expect(read(name) === text, `${CONNECTOR_DIR}/${name} is out of date: run npm run power-automate`).toBe(true);
  });

  it("hold the four listed operations, each a route of Purser that the connector's key opens, and no other", () => {
    expect(ops().map((o) => `${o.key} ${o.op.operationId}`)).toEqual(["GET /v1/flow/waiting WhenPaymentWaits", "GET /v1/flow/held WhenInvoiceHeld", "GET /v1/flow/open ListOpenInvoices", "POST /v1/flow/documents HandInFile"]);
    expect(ops().map((o) => o.key).sort()).toEqual([...FLOW_KEY_ROUTES].sort());
    for (const o of ops()) expect(ROUTES.filter((r) => r.method === o.method && r.path === o.path)).toHaveLength(1);
  });

  it("never one that approves, signs, pays, proposes, releases, or reads or changes a setting, an account or a key", () => {
    for (const o of ops()) expect({ op: o.key, never: NEVER.exec(o.path)?.[0] }).toEqual({ op: o.key, never: undefined });
    // The list knows them: each of these is a route of Purser, and none may ever be in the files.
    const forbidden = ["POST /v1/engine/proposals/{id}/approve", "POST /v1/engine/proposals/{id}/release", "POST /v1/engine/proposals/{id}/cancel", "POST /v1/engine/proposals/{id}/retry", "POST /v1/engine/invoices/{id}/pay", "POST /v1/engine/invoices/{id}/hold-cleared", "POST /v1/engine/invoices/{id}/release-copy", "POST /v1/engine/invoices/{id}/release-debit",
      "POST /v1/engine/invoices/{id}/rejection", "POST /v1/engine/invoices/{id}/do-not-pay", "POST /v1/engine/invoices/{id}/supplier", "POST /v1/engine/own-account", "POST /v1/engine/passkey/start", "POST /v1/security/settings", "POST /v1/keys", "POST /v1/webhook", "GET /v1/webhook", "POST /v1/alerts/targets", "POST /v1/chat-hooks/{product}", "POST /v1/users", "POST /v1/company", "GET /v1/export", "POST /mcp"];
    for (const f of forbidden) expect({ f, route: ROUTES.some((r) => `${r.method} ${r.path}` === f), never: NEVER.test(f.split(" ")[1]!), listed: ops().some((o) => o.key === f) }).toEqual({ f, route: true, never: true, listed: false });
    // And of everything Purser can change, a flow has one: handing in a file.
    expect(ops().filter((o) => o.method !== "GET").map((o) => o.key)).toEqual(["POST /v1/flow/documents"]);
  });

  it("are what Microsoft takes: OpenAPI 2.0 under its size, https, one key in a header, nothing that 2.0 does not know", () => {
    expect(SWAGGER).toMatchObject({ swagger: "2.0", schemes: ["https"], host: HOST, security: [{ api_key: [] }], securityDefinitions: { api_key: { type: "apiKey", in: "header", name: "Authorization" } } });
    expect(Buffer.byteLength(read(DEFINITION_FILE))).toBeLessThan(MAX_BYTES);
    expect(read(DEFINITION_FILE)).not.toMatch(/"(?:\$ref|anyOf|oneOf|allOf|nullable|requestBody|components|openapi|const|pattern|format": "(?!byte))"/);
    expect(PROPERTIES.properties.connectionParameters).toEqual({ api_key: expect.objectContaining({ type: "securestring" }) });
    const said = [read(DEFINITION_FILE), read(PROPERTIES_FILE)].join("");
    for (const o of ops()) for (const text of [o.op.summary, o.op.description]) expect(text.length).toBeGreaterThan(5);
    expect(said).not.toMatch(/pck_|purseragent|partner|certified|endorsed|\bbanking\b|Purser(?: is|'s) (?:a |own )?bank/i);
    // A place in the log is the connector's own business: nobody fills it in and nobody sees it.
    for (const o of ops().filter((x) => x.op["x-ms-trigger"])) {
      expect(o.op["x-ms-trigger-metadata"]).toEqual({ mode: "polling", kind: "query" });
      expect(o.op.parameters).toEqual([expect.objectContaining({ name: "after", in: "query", required: false, "x-ms-visibility": "internal" })]);
      expect(o.op.responses[200].schema.properties.cursor!["x-ms-visibility"]).toBe("internal");
    }
    expect(ops().find((o) => o.op.operationId === "HandInFile")!.op.parameters[0]!.schema!.properties.content).toMatchObject({ type: "string", format: "byte" });
  });

  it("are made for another address on request, and for nothing that is no plain name", () => {
    expect(definition("purser.garage-example.nl")).toMatchObject({ host: "purser.garage-example.nl", schemes: ["https"] });
    for (const bad of ["https://purser.example.com", "purser.example.com/v1", "purser.example.com:8080", "localhost", "10.0.0.1", "Purser.example.com", "a b.example", ""]) expect(() => definition(bad)).toThrow(ConnectorRefused);
  });
});

describe("the files at work", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant, key: string;
  beforeEach(async () => {
    c = testCloud(); A = await c.tenant("alpha"); B = await c.tenant("bravo");
    key = (await c.req("POST", "/v1/security/flow-keys", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { name: "Power Automate" } })).json.api_key as string;
  });
  afterEach(() => c.close());
  let n = 0;
  /** An invoice that comes into a state: its row and the log's. */
  const at = async (t: TestTenant, id: string, status: string) => {
    await invoice(c, t.id, id, { status });
    await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'x', 'ap.status', ?, ?, 'x', ?)", [t.id, ++n, c.clock.now.toISOString(), id, JSON.stringify({ from: "x", to: status }), createHash("sha256").update(`${n}`).digest("hex")]);
  };
  /** A connection: what the person pasted goes into the header the definition names. */
  const call = async (path: string, method: string, o: { pasted?: string; query?: Record<string, string>; body?: unknown } = {}) => {
    const q = new URLSearchParams(o.query).toString(), scheme = SWAGGER.securityDefinitions.api_key!;
    const r = await c.fetch(`${SWAGGER.schemes[0]}://cloud.test${path}${q ? `?${q}` : ""}`, { method, headers: { [scheme.name]: o.pasted ?? `Bearer ${key}`, ...(o.body ? { "content-type": "application/json" } : {}) }, ...(o.body ? { body: JSON.stringify(o.body) } : {}) });
    return { status: r.status, body: await r.json() as Record<string, unknown> };
  };

  it("each operation answers the connector's key, in the very shape the definition promises, and nobody without it", async () => {
    await at(A, "AP-1", "waiting_cfo"); await at(A, "AP-2", "blocked"); await at(B, "AP-9", "waiting_cfo");
    const ajv = new Ajv({ strict: false, formats: { byte: true } });
    for (const o of ops().filter((x) => x.method === "GET")) {
      const r = await call(o.path, "GET"), fits = ajv.compile(o.op.responses[200].schema);
      expect({ op: o.key, status: r.status, items: (r.body.items as unknown[]).length > 0, fits: fits(r.body), why: fits.errors }).toEqual({ op: o.key, status: 200, items: true, fits: true, why: null });
      expect(JSON.stringify(r.body)).not.toContain("AP-9");
      for (const pasted of [key, "Bearer nothing", `Bearer ${A.key}`]) expect([401, 403]).toContain((await call(o.path, "GET", { pasted })).status);
    }
    const file = ops().find((x) => x.method === "POST")!;
    // Without an engine behind it here: past the key and the shape, and refused for what is in it (what it does: test/flow-key.test.ts).
    expect((await call(file.path, "POST", { body: { filename: "a.eml", content: "JVBERi0=" } })).body.code).toBe("email_file");
    expect(Object.keys(file.op.parameters[0]!.schema!.properties)).toEqual(["filename", "content"]);
  });

  /**
   * A polling trigger as Microsoft's pages describe it, built from apiProperties.json alone: the first answer only sets the
   * place; after that the flow starts for the items at triggerDataPath, and the place moves to what triggerConfig points at.
   * `stays`: on an empty list the place stays where it was, which is how one of those pages puts it.
   */
  const trigger = (operationId: string, stays: boolean) => {
    const o = ops().find((x) => x.op.operationId === operationId)!, p = PROPERTIES.properties.policyTemplateInstances.filter((x) => (x.parameters["x-ms-apimTemplate-operationName"] as string[]).includes(operationId));
    expect(p).toHaveLength(1); expect(p[0]!.templateId).toBe("pollingtrigger");
    const config = Object.entries(p[0]!.parameters["x-ms-apimTemplateParameter.triggerConfig"] as Record<string, string>);
    const at = (expression: string, body: Record<string, unknown>): unknown => body[/^@\{?triggerBody\(\)\.(\w+)\}?$/.exec(expression)![1]!];
    let place: Record<string, string> | null = null;
    return async (lost = false): Promise<string[]> => {
      const r = await call(o.path, o.method, { query: place ?? {} });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const items = at(p[0]!.parameters["x-ms-apimTemplateParameter.triggerDataPath"] as string, r.body) as { id: string }[], next = Object.fromEntries(config.map(([k, x]) => [k, String(at(x, r.body))]));
      expect(config.map(([k]) => k)).toEqual(o.op.parameters.map((x) => x.name));
      if (lost) return [];
      const first = place === null;
      if (first || items.length || !stays) place = next;
      return first ? [] : items.map((i) => i.id);
    };
  };

  it.each([[false], [true]])("a flow starts once for each, whatever comes when, also when an answer got lost (keeps its place on an empty list: %s)", async (stays) => {
    await at(A, "AP-0", "waiting_cfo");
    const waits = trigger("WhenPaymentWaits", stays), held = trigger("WhenInvoiceHeld", stays), told: string[] = [];
    expect([...await waits(), ...await held()]).toEqual([]);
    for (let i = 1; i <= 12; i++) {
      await at(A, `AP-${i}`, i % 3 ? "waiting_cfo" : "needs_review"); await at(B, `AP-9${i}`, "waiting_cfo");
      if (i % 4 === 0) { await waits(true); told.push(...await waits(), ...await held(), ...await waits()); }
      if (i === 5) told.push(...await held(), ...await waits());
    }
    told.push(...await waits(), ...await held());
    expect(told.sort()).toEqual(Array.from({ length: 12 }, (_x, i) => `AP-${i + 1}`).sort());
  });

  it("the guide gives by hand what apiProperties.json gives by file, and names each operation as Power Automate shows it", () => {
    const guide = readFileSync("docs/integrations/power-automate.md", "utf8");
    for (const o of OPERATIONS) expect(guide).toContain(`**${o.summary}**`);
    for (const p of PROPERTIES.properties.policyTemplateInstances) for (const v of [...Object.entries(p.parameters["x-ms-apimTemplateParameter.triggerConfig"] as Record<string, string>).flat(), p.parameters["x-ms-apimTemplateParameter.triggerDataPath"] as string]) expect(guide).toContain(`\`${v}\``);
    expect(guide).toMatch(/It has not been tried in a real Power Automate/);
  });
});
