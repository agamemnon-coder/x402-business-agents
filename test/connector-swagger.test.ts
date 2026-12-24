// openapi/purser.connector.swagger.json (scripts/connector-swagger.ts), what a Power Automate custom connector imports:
// current with the route table; OpenAPI 2.0 by structure, with nothing 3.x left in it; under 1 MB; the six safe
// operations and no approve; an API key in the Authorization header, and "Bearer <key>" typed there really works, while
// the bare key does not.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { yamlOperations } from "../cloud/src/apiSpec.js";
import { CONNECTOR_FILE, CONNECTOR_OPERATIONS, connectorText } from "../scripts/connector-swagger.js";
import { ORIGIN } from "./support/cloud.js";
import { integrationsWorld, type IntegrationsWorld } from "./support/integrationsWorld.js";

type J = Record<string, unknown>;
const text = readFileSync(CONNECTOR_FILE, "utf8");
const doc = JSON.parse(text) as { paths: Record<string, Record<string, { operationId: string; summary: string; parameters: J[]; responses: Record<string, J> }>>; definitions: Record<string, J>; host: string; securityDefinitions: J; security: J[]; swagger: string; info: J; "x-ms-capabilities": J };
const operations = Object.entries(doc.paths).flatMap(([p, o]) => Object.entries(o).map(([m, op]) => ({ key: `${m.toUpperCase()} ${p}`, path: p, ...op })));

describe("the connector file", () => {
  it("is current: npm run openapi writes the same", () => expect(text).toBe(connectorText()));

  it("is OpenAPI 2.0, under 1 MB, in ASCII", () => {
    expect(doc.swagger).toBe("2.0");
    expect(Object.keys(doc).filter((k) => !k.startsWith("x-")).sort()).toEqual(["basePath", "consumes", "definitions", "host", "info", "paths", "produces", "schemes", "security", "securityDefinitions", "swagger"]);
    expect(text.length).toBeLessThan(1_000_000);
    expect(text).not.toMatch(/[^\x20-\x7e\n]/);
    for (const gone of ["components", "anyOf", "oneOf", "requestBody", "content", "servers", "nullable"]) expect(text, gone).not.toContain(`"${gone}":`);
    expect(text).not.toMatch(/"type": (\[|"null")/);
    for (const m of text.matchAll(/"\$ref": "([^"]+)"/g)) { expect(m[1]).toMatch(/^#\/definitions\/\w+$/); expect(doc.definitions).toHaveProperty(m[1]!.split("/")[2]!); }
    const TYPES = ["string", "integer", "number", "boolean", "array"];
    for (const o of operations) {
      expect(o.parameters.filter((p) => p.in === "path").map((p) => `{${p.name as string}}`)).toEqual(o.path.match(/\{\w+\}/g) ?? []);
      for (const p of o.parameters) { expect(["path", "query"]).toContain(p.in); expect(TYPES).toContain(p.type); expect(p.schema).toBeUndefined(); expect(p["x-ms-summary"]).toBeTruthy(); if (p.in === "path") expect(p.required).toBe(true); }
      expect(o.summary).toBeTruthy();
      expect(o.responses).toHaveProperty("200.schema");
      expect(o.responses).toHaveProperty("default.schema");
    }
    expect(new Set(operations.map((o) => o.operationId)).size).toBe(operations.length);
  });

  it("holds the six safe operations of the API and no way to approve, change a setting or read a key", () => {
    expect(operations.map((o) => o.key).sort()).toEqual(Object.keys(CONNECTOR_OPERATIONS).sort());
    expect(operations).toHaveLength(6);
    const inSpec = new Set(yamlOperations(readFileSync("openapi/purser.yaml", "utf8")));
    for (const o of operations) expect(inSpec.has(o.key), o.key).toBe(true);
    expect(operations.map((o) => `${o.path} ${o.operationId}`).join(" ")).not.toMatch(/approve|keys|webhook|sync|admin|settings/i);
    expect(JSON.stringify(doc["x-ms-capabilities"])).toBe('{"testConnection":{"operationId":"getMe"}}');
  });

  it("names no real host, no key and one way to sign in", () => {
    expect(doc.host).toBe("cloud.example.invalid");
    expect(text).not.toMatch(/pck_|pcs\.|pcfl_|whsec_/);
    expect(doc.securityDefinitions).toMatchObject({ api_key: { type: "apiKey", in: "header", name: "Authorization" } });
    expect(Object.keys(doc.securityDefinitions)).toHaveLength(1);
    expect(doc.security).toEqual([{ api_key: [] }]);
  });
});

describe("its requests against Purser Cloud", () => {
  beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
  afterAll(() => { vi.useRealTimers(); w.c.close(); });
  let w: IntegrationsWorld;
  beforeAll(async () => { w = await integrationsWorld(); }, 60_000);

  it("all work with 'Bearer <key>' as the header's value, propose files for the CFO, and the bare key is refused", async () => {
    const call = async (key: string, id: string, value: string) => { const [method, path] = key.split(" ") as [string, string]; const r = await w.c.fetch(`${ORIGIN}${path.replace("{id}", id)}`, { method, headers: { authorization: value, "content-type": "application/json" } }); return { status: r.status, json: await r.json() as J }; };
    const typed = `Bearer ${w.proposeKey}`;
    const said: Record<string, unknown> = {};
    for (const [key, id] of [["GET /v1/me", ""], ["GET /v1/invoices", ""], ["GET /v1/invoices/{id}", "AP-0001"], ["GET /v1/engine/invoices", ""], ["POST /v1/engine/invoices/{id}/pay", "AP-0001"], ["GET /v1/engine/proposals/{id}", "P-0001"]] as const) {
      const r = await call(key, id, typed);
      expect({ key, status: r.status }).toEqual({ key, status: 200 });
      said[key] = r.json;
      expect((await call(key, id, w.proposeKey)).status, key).toBe(401);
    }
    expect(said["GET /v1/engine/proposals/{id}"]).toMatchObject({ proposal: { status: "PENDING_APPROVAL" } });
  });
});
