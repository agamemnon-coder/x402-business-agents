// The built Node server with its lease on an Azure blob (PURSER_LEASE_BLOB, cloud/node-host/blobLease.ts): the first start, two
// servers of which one waits, a takeover, and a lease that goes to another. The blob store and the managed identity are
// stand-ins on this machine; no network.
import { createServer } from "node:http";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { FakeBlobStore } from "./support/fakeBlobStore.js";
import { built, serve } from "./support/nodeHttpHost.js";

const dir = mkdtempSync(join(tmpdir(), "purser-blob-server-")), store = new FakeBlobStore(Date.now, "tok");
const server = createServer((q, r) => {
  void (async () => {
    if (q.url!.startsWith("/msi/")) { r.end(JSON.stringify({ access_token: "tok", expires_on: 9_999_999_999 })); return; }
    const a = await store.fetch(`https://x${q.url}`, { method: q.method!, headers: q.headers as Record<string, string> });
    r.writeHead(a.status, Object.fromEntries(a.headers));
    r.end(await a.text());
  })();
});
afterAll(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

it("is held by one server, given back at its end, taken by the one that waited; the server that loses it ends", { timeout: 180_000 }, async () => {
  const { app } = await built(dir), data = join(dir, "data"), preload = join(dir, "blob.cjs");
  await new Promise<void>((ok) => { server.listen(0, "127.0.0.1", ok); });
  const { port } = server.address() as AddressInfo;
  // The blob's address is Azure's; in the server's process it leads to the stand-in.
  writeFileSync(preload, `const http = require("node:http"), real = globalThis.fetch;
globalThis.fetch = (u, i) => !String(u).startsWith("https://madeup.blob.core.windows.net/") ? real(u, i) : new Promise((ok, no) => {
  const at = new URL(u);
  http.request({ host: "127.0.0.1", port: ${port}, method: i.method, path: at.pathname + at.search, headers: i.headers }, (r) => { r.resume(); ok(new Response(null, { status: r.statusCode, headers: r.headers })); }).on("error", no).end();
});\n`);
  const o = { env: { PURSER_LEASE_BLOB: "https://madeup.blob.core.windows.net/lease/host", PURSER_LEASE_IDENTITY: "the-server", IDENTITY_ENDPOINT: `http://127.0.0.1:${port}/msi/token`, IDENTITY_HEADER: "h" }, preload: [preload] };

  const first = await serve(app, data, { ...o, until: null, args: ["init"] });
  expect((await first.gone).code, first.said).toBe(0);
  expect([store.exists, store.lease]).toEqual([true, null]);

  const one = await serve(app, data, o), held = store.lease!.id;
  const two = await serve(app, data, { ...o, until: "node_host_waiting" });
  expect([(await one.ask("/-/ready")).status, (await two.ask("/-/ready")).status]).toEqual([200, 503]);
  one.child.kill("SIGTERM");
  expect((await one.gone).code).toBe(0);
  await two.until("node_host_ready");
  expect(store.lease!.id).not.toBe(held);
  expect(existsSync(join(data, "host.lease"))).toBe(false);

  store.lease = { id: "of-another-host", seconds: 60, until: Date.now() + 60_000 };
  expect((await two.gone).code).toBe(1);
  expect(two.events("node_host_lease_lost")).toHaveLength(1);

  const half = await serve(app, data, { ...o, env: { ...o.env, PURSER_LEASE_IDENTITY: undefined } as never, until: null });
  expect((await half.gone).code).toBe(2);
  expect(half.said).toContain("PURSER_LEASE_BLOB and PURSER_LEASE_IDENTITY go together");
});
