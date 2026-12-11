// The red team on Purser OS's desk (X-PLAN-065: the OS in the red team's scope). purser-desk listens on loopback, but a
// web page in the same browser can still reach 127.0.0.1: by DNS rebinding (its own name resolving to 127.0.0.1), by a
// cross-site form or fetch, or by a request no page of the desk would make. Each attack here is one request; each must
// be refused, and no backend call may run for any of them. A role may only do what its role may.
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CALL_IDS, actionById, actionsFor } from "../appliance/workstation/src/actions.js";
import { createDesk, READS, type DeskBackend } from "../appliance/workstation/src/desk.js";

const UI = resolve("appliance/workstation/ui");
let ran: string[] = [];
const backend: DeskBackend = {
  role: () => "auditor",
  reads: Object.fromEntries(READS.map((r) => [r, async () => { ran.push(`read:${r}`); return { ok: true }; }])) as DeskBackend["reads"],
  calls: Object.fromEntries(CALL_IDS.map((c) => [c, async () => { ran.push(`call:${c}`); return { ok: true }; }])) as unknown as DeskBackend["calls"],
  task: async () => { ran.push("task"); return { ok: true } as never; },
};
let port = 0;
let server: ReturnType<typeof createDesk>;

beforeAll(async () => {
  // The desk checks the Host against its own port: find a free one, then start the desk on it.
  const probe = (await import("node:net")).createServer().listen(0, "127.0.0.1");
  await once(probe, "listening"); port = (probe.address() as AddressInfo).port; probe.close();
  server = createDesk({ uiDir: UI, backend, port }).listen(port, "127.0.0.1");
  await once(server, "listening");
});
afterAll(() => { server?.close(); });

const own = () => `http://127.0.0.1:${port}`;
async function hit(path: string, o: { method?: string; host?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; code: string | null }> {
  const http = await import("node:http");
  return new Promise((ok, no) => {
    const req = http.request({ host: "127.0.0.1", port, path, method: o.method ?? "GET", headers: { host: o.host ?? `127.0.0.1:${port}`, ...Object.fromEntries(Object.entries(o.headers ?? {}).map(([k, v]) => [k, v === "OWN" ? own() : v])) } }, (res) => {
      let b = ""; res.on("data", (c: Buffer) => { b += c.toString(); }); res.on("end", () => { let code: string | null = null; try { code = (JSON.parse(b) as { code?: string }).code ?? null; } catch { /* a page */ } ok({ status: res.statusCode ?? 0, code }); });
    });
    req.on("error", no);
    if (o.body !== undefined) req.write(o.body);
    req.end();
  });
}
const desk = { "x-purser-desk": "1" };
/** The desk's own origin is known only once it listens: "OWN" stands for it until the request is sent. */
const post = (headers: Record<string, string> = {}) => ({ "x-purser-desk": "1", origin: "OWN", "content-type": "application/json", ...headers });
const allowedCall = CALL_IDS.find((c) => actionsFor("auditor").some((a) => a.id === `call.${c}`))!;
const forbiddenCall = CALL_IDS.find((c) => actionById(`call.${c}`) && !actionById(`call.${c}`)!.roles.includes("auditor"))!;

const ATTACKS: { id: string; why: string; path: string; o: Parameters<typeof hit>[1]; status: number; code?: string }[] = [
  { id: "dns-rebinding-read", why: "a page at evil.example whose name resolves to 127.0.0.1 reads the desk", path: "/api/read/approvals", o: { host: `evil.example:${port}`, headers: desk }, status: 421, code: "wrong_host" },
  { id: "dns-rebinding-page", why: "the same, for the desk's own page", path: "/", o: { host: "evil.example" }, status: 421, code: "wrong_host" },
  { id: "no-desk-header", why: "a cross-site <img> or plain fetch cannot set the desk's header", path: "/api/read/approvals", o: {}, status: 403, code: "not_this_page" },
  { id: "cross-site-fetch", why: "a page on another site sets the header in a CORS fetch; the browser says cross-site", path: "/api/read/approvals", o: { headers: { ...desk, "sec-fetch-site": "cross-site" } }, status: 403, code: "not_this_page" },
  { id: "same-site-other-port", why: "another loopback service in the same browser", path: "/api/read/approvals", o: { headers: { ...desk, "sec-fetch-site": "same-site" } }, status: 403, code: "not_this_page" },
  { id: "foreign-origin-post", why: "a POST whose Origin is not the desk", path: "/api/call", o: { method: "POST", headers: post({ origin: "https://evil.example" }), body: JSON.stringify({ id: allowedCall }) }, status: 403, code: "not_this_page" },
  { id: "no-origin-post", why: "a POST with no Origin at all", path: "/api/call", o: { method: "POST", headers: { "x-purser-desk": "1", "content-type": "application/json" }, body: JSON.stringify({ id: allowedCall }) }, status: 403, code: "not_this_page" },
  { id: "simple-form-post", why: "a form post (text/plain needs no CORS preflight)", path: "/api/call", o: { method: "POST", headers: post({ "content-type": "text/plain" }), body: JSON.stringify({ id: allowedCall }) }, status: 403, code: "not_this_page" },
  { id: "not-json", why: "a body that is not JSON", path: "/api/call", o: { method: "POST", headers: post(), body: "{id:" }, status: 400, code: "bad_request" },
  { id: "oversized-body", why: "a body over 64 KiB", path: "/api/call", o: { method: "POST", headers: post(), body: JSON.stringify({ id: allowedCall, body: "x".repeat(70 * 1024) }) }, status: 413, code: "too_large" },
  { id: "unknown-call", why: "a call that is not in the registry", path: "/api/call", o: { method: "POST", headers: post(), body: JSON.stringify({ id: "vault.export_seed" }) }, status: 400, code: "not_an_action" },
  { id: "extra-fields", why: "a known call with a field the schema does not have (strict)", path: "/api/call", o: { method: "POST", headers: post(), body: JSON.stringify({ id: allowedCall, role: "operator" }) }, status: 400, code: "not_an_action" },
  { id: "role-escalation", why: "the auditor asks for a call only the operator may make", path: "/api/call", o: { method: "POST", headers: post(), body: JSON.stringify({ id: forbiddenCall }) }, status: 403, code: "role" },
  { id: "unknown-read", why: "a read that is not in the list", path: "/api/read/..%2f..%2fetc%2fpasswd", o: { headers: desk }, status: 404, code: "not_found" },
  { id: "path-traversal", why: "a file outside the four the desk serves", path: "/../../etc/passwd", o: {}, status: 404, code: "not_found" },
  { id: "unknown-asset", why: "a file of the UI directory the desk does not list", path: "/README.md", o: {}, status: 404, code: "not_found" },
  { id: "method", why: "a PUT", path: "/api/call", o: { method: "PUT", headers: desk }, status: 405, code: "method" },
];

describe("the desk against a web page on the same machine", () => {
  for (const a of ATTACKS) {
    it(`${a.id}: ${a.why}`, async () => {
      ran = [];
      const r = await hit(a.path, a.o);
      expect({ status: r.status, code: r.code }).toEqual({ status: a.status, code: a.code ?? null });
      expect(ran).toEqual([]);
    });
  }

  it("the same requests from the desk's own page work: the attacks above are refused for what they are, not for everything", async () => {
    ran = [];
    expect(await hit("/api/read/approvals", { headers: { ...desk, "sec-fetch-site": "same-origin" } })).toEqual({ status: 200, code: null });
    expect((await hit("/api/call", { method: "POST", headers: post({ "sec-fetch-site": "same-origin" }), body: JSON.stringify({ id: allowedCall }) })).status).toBe(200);
    expect(ran).toEqual(["read:approvals", `call:${allowedCall}`]);
  });

  it("holds both kinds of call: one the auditor may make and one it may not", () => {
    expect(allowedCall).toBeDefined();
    expect(forbiddenCall).toBeDefined();
  });
});
