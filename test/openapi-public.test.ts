// The public API surface (30 Nov): the hands-on demo's routes (/v1/try*), the platform's (/v1/admin/*, the platform
// admin token) and the site's icons are marked x-internal: true in openapi/purser.yaml, and openapi/purser.public.yaml is
// the same document without them (npm run openapi writes both; this test fails when either is out of date). Both carry
// info.version from package.json, and every public operation has a hand-picked operationId (cloud/src/apiSpec.ts
// OPERATION_IDS), never one made from its path; the SDKs' own keep theirs.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openApi, ROUTES } from "../cloud/src/app.js";
import { isInternal, OPERATION_IDS, SDK_OPERATIONS, yamlOperations } from "../cloud/src/apiSpec.js";
import { openApiPublicYaml, PUBLIC_SPEC_FILE } from "../scripts/openapi.js";

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
type Op = { operationId: string; "x-internal"?: boolean; tags: string[] };
const ops = (doc: Record<string, unknown>) => Object.entries(doc.paths as Record<string, Record<string, Op>>).flatMap(([path, m]) => Object.entries(m).map(([method, op]) => ({ key: `${method.toUpperCase()} ${path}`, op })));

describe("the public API surface", () => {
  it("marks the demo's, the platform's and the site's routes x-internal, and no other", () => {
    const internal = ops(openApi("https://x.test")).filter((o) => o.op["x-internal"] === true).map((o) => o.key);
    const want = ROUTES.filter((r) => r.path.startsWith("/v1/try") || /^\/v1\/pilot\/(start|state|reader|standin|share|delete)$/.test(r.path) || r.path.startsWith("/v1/admin/") || r.need === "platform" || !(r.path.startsWith("/v1/") || r.path.startsWith("/.well-known/") || r.path.startsWith("/oauth/") || r.path.startsWith("/mcp") || r.path.startsWith("/companies/") || ["/connect-ai", "/openapi.json", "/api"].includes(r.path))).map((r) => `${r.method} ${r.path}`);
    expect(internal.sort()).toEqual(want.sort());
    expect(internal).toContain("GET /favicon.svg");
    expect(internal.some((k) => k.includes("/v1/try"))).toBe(true);
    expect(internal.some((k) => k.includes("/v1/admin/"))).toBe(true);
    for (const r of ROUTES) expect({ r: r.path, internal: isInternal(r.path, r.need) }).toEqual({ r: r.path, internal: want.includes(`${r.method} ${r.path}`) });
  });

  it("openapi/purser.public.yaml is the document without them, exactly as npm run openapi writes it", () => {
    const yaml = readFileSync(PUBLIC_SPEC_FILE, "utf8");
    expect(yaml === openApiPublicYaml(), `${PUBLIC_SPEC_FILE} is out of date: run npm run openapi`).toBe(true);
    expect(yaml.split("\n").filter((l) => !l.startsWith("#")).join("\n")).not.toMatch(/x-internal|\/v1\/try|\/v1\/admin\/|favicon|Hands-on demo|^ {2}- name: Platform/m);
    const listed = yamlOperations(yaml);
    const pub = ROUTES.filter((r) => !isInternal(r.path, r.need)).map((r) => `${r.method} ${r.path}`);
    expect(listed.sort()).toEqual(pub.sort());
  });

  it("carries package.json's version", () => {
    for (const doc of [openApi("https://x.test"), openApi("https://x.test", { readOnly: true }), openApi("https://x.test", { publicOnly: true })]) {
      expect((doc.info as { version: string }).version).toBe(pkg.version);
    }
    expect(readFileSync("openapi/purser.yaml", "utf8")).toContain(`version: "${pkg.version}"`);
  });

  it("names every public operation by hand, never from its path; the SDKs' operationIds stay", () => {
    const pub = ops(openApi("https://x.test", { publicOnly: true }));
    for (const { key, op } of pub) {
      expect({ key, id: op.operationId }).toEqual({ key, id: SDK_OPERATIONS[key]?.operationId ?? OPERATION_IDS[key] });
      expect({ key, generated: /^(get|post|delete)(V1|Mcp|Oauth|WellKnown)[A-Z]/.test(op.operationId) }).toEqual({ key, generated: false });
    }
    const ids = pub.map((o) => o.op.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    // No hand-picked name for a route that is not there, or for an internal one.
    const routes = new Set(ROUTES.filter((r) => !isInternal(r.path, r.need)).map((r) => `${r.method} ${r.path}`));
    expect(Object.keys(OPERATION_IDS).filter((k) => !routes.has(k))).toEqual([]);
    expect(Object.keys(OPERATION_IDS).filter((k) => SDK_OPERATIONS[k])).toEqual([]);
  });
});
