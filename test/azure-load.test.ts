// The load of Azure Load Testing (infra/azure/services/load/invoices.py), the real file run by Python with a small stand-in for Locust (./support/locust), against Purser
// Cloud with its real engine in this process. The server goes away in the middle: it takes no connection, or it takes an invoice in and its answer never arrives. At the
// end each invoice is there once. What it refuses to do comes first: another address, another company, a pilot, a key that is refused. No network but this machine.
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const PY = "infra/azure/services/load/invoices.py", KEY = `pck_${"a1".repeat(20)}`;
let c: TestCloud, t: TestTenant, server: Server, port: number, asked: string[], mood: (n: number) => "answers" | "gone" | "answer lost" | "busy";
beforeEach(async () => {
  for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation(() => undefined);
  c = testCloud({ engine: true }); asked = []; mood = () => "answers";
  let n = 0;
  server = createServer((q, r) => {
    const parts: Buffer[] = [];
    q.on("data", (b: Buffer) => parts.push(b)); q.on("error", () => undefined);
    q.on("end", () => void (async () => {
      const now = mood(++n), body = Buffer.concat(parts).toString();
      asked.push(`${q.method} ${q.url}`);
      if (now === "gone") { q.socket.destroy(); return; }
      if (now === "busy") { r.writeHead(503).end("upstream connect error"); return; }
      const a = await c.req(q.method!, q.url!, { key: String(q.headers.authorization ?? "").slice(7), ...(body ? { body: JSON.parse(body) as unknown } : {}) });
      if (now === "answer lost") { q.socket.destroy(); return; }
      r.writeHead(a.status, { "content-type": "application/json" }).end(JSON.stringify(a.json));
    })());
  });
  await new Promise<void>((ok) => { server.listen(0, "127.0.0.1", ok); });
  port = (server.address() as AddressInfo).port;
});
afterEach(async () => { server.closeAllConnections(); await new Promise((ok) => { server.close(ok); }); c.close(); vi.restoreAllMocks(); });

/** Runs the file. `here`: this machine counts as the address; without it the file's own rule holds. The waits between two tries are cut short. */
function run(o: { key?: string; many?: number; id?: string; host?: string; here?: boolean; users?: number; print?: number } = {}): Promise<{ code: number | null; said: string }> {
  const code = `import re, sys\nsys.path[:0] = [${JSON.stringify(resolve("test/support/locust"))}, ${JSON.stringify(resolve("infra/azure/services/load"))}]\nimport invoices, locust\n`
    + (o.print ? `import base64\nprint(base64.b64encode(invoices.pdf(invoices.lines(${o.print}))).decode())\n`
      : `${o.here === false ? "" : "invoices.ADDRESS = re.compile(r'^http://127\\.0\\.0\\.1:')\n"}invoices.WAITS = (0.05, 0.1)\nsys.exit(locust.run(invoices.HandsIn, ${JSON.stringify(o.host ?? `http://127.0.0.1:${port}`)}, ${o.users ?? 6}, 60))\n`);
  const p = spawn("python3", ["-B", "-u", "-c", code], { env: { PATH: process.env.PATH, LOAD_RUN: o.id ?? "abc123", LOAD_INVOICES: String(o.many ?? 12), PURSER_LOAD_KEY: o.key ?? t.key } });
  let said = "";
  for (const s of [p.stdout, p.stderr]) s.on("data", (b: Buffer) => { said += b.toString(); });
  return new Promise((ok) => { p.on("close", (exit) => { ok({ code: exit, said }); }); });
}
const there = async () => (await c.req("GET", "/v1/engine/invoices", { key: t.key })).json.items as { invoice_no: string; total: string; status: string }[];

describe("the load that Azure Load Testing brings", { timeout: 90_000 }, () => {
  it("sends nothing to another address, without a key or a run, or for more than 500", async () => {
    t = await c.tenant("load-test", { sandbox: true });
    for (const host of ["https://purser.example.com", "http://purser.made-up.swedencentral.azurecontainerapps.io", "https://other.made-up.swedencentral.azurecontainerapps.io", "https://purser.made-up.swedencentral.azurecontainerapps.io.example.com", `http://127.0.0.1:${port}`])
      expect(await run({ host, here: false }), host).toMatchObject({ code: 2, said: expect.stringContaining("Nothing was sent") as string });
    for (const o of [{ key: "" }, { key: `pak_${"a1".repeat(20)}` }, { id: "" }, { id: "../x" }, { many: 0 }, { many: 501 }]) expect(await run(o), JSON.stringify(o)).toMatchObject({ code: 2, said: expect.stringContaining("Nothing was sent") as string });
    expect(asked).toEqual([]);
  });

  it("hands nothing in at another company, at a pilot, or with a key that is refused", async () => {
    t = await c.tenant("somebody", { sandbox: true });
    expect(await run({ users: 1 })).toMatchObject({ code: 2, said: expect.stringContaining("not that of the made-up company load-test") as string });
    t = await c.tenant("load-test", { pilot: true });
    expect((await run({ users: 1 })).code).toBe(2);
    expect(await run({ users: 1, key: KEY })).toMatchObject({ code: 2, said: expect.stringContaining("refused /v1/me with 401") as string });
    expect(asked.filter((a) => a.startsWith("POST"))).toEqual([]);
  });

  it("each paper is another one, and Purser reads it", async () => {
    t = await c.tenant("load-test", { sandbox: true });
    for (const [n, total] of [[1, "129.92"], [500, "4579.85"]] as const) {
      const base64 = (await run({ print: n })).said.trim(), r = await c.req("POST", "/v1/engine/documents", { key: t.key, body: { filename: "x.pdf", mime: "application/pdf", base64 } });
      expect(r.json.invoice, JSON.stringify(r.json)).toMatchObject({ invoice_no: `LOAD-abc123-${String(n).padStart(4, "0")}`, total, vendor: "Made-Up Load Supplies B.V." });
    }
  });

  it("the server goes away in the middle, and answers get lost: at the end each is there once, nothing is paid, and it stops by itself", async () => {
    t = await c.tenant("load-test", { sandbox: true });
    mood = (n) => (n > 16 && n < 40 ? (["gone", "answer lost", "busy"] as const)[n % 3]! : n % 9 === 0 ? "answer lost" : "answers");
    const r = await run({ many: 24 });
    expect(r, r.said).toMatchObject({ code: 0, said: expect.stringContaining("all 24 handed in") as string });
    expect(asked.filter((a) => a.startsWith("POST")).length).toBeGreaterThan(24);
    const items = await there();
    expect(items.map((i) => i.invoice_no).sort()).toEqual(Array.from({ length: 24 }, (_x, i) => `LOAD-abc123-${String(i + 1).padStart(4, "0")}`));
    expect(items.filter((i) => i.status === "paid")).toEqual([]);
    expect(r.said).not.toContain("NOT AS EXPECTED"); expect(r.said).not.toContain(t.key);
  });

  it("it asks for four things and no other: who it is, what company that is, and to take a paper in", () => {
    expect([...readFileSync(PY, "utf8").matchAll(/"(\/v1\/[^"]+)"/g)].map((m) => m[1]).sort()).toEqual(["/v1/engine/documents", "/v1/me", "/v1/sandbox"]);
  });
});
