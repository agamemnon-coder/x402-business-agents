// The second copy of the audit logs, switched on by the server's own settings (cloud/node-host/main.ts): the built program in a
// process of its own, asked over HTTP, with stand-ins for Azure's storage, its PostgreSQL and the managed identity on this machine.
// With the settings of one of the two places every company's engine has the copy; half set, wrong, with both or without an identity
// nothing starts.
// Made-up invoices on the simulated bank, made-up keys, no network.
import Database from "better-sqlite3";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BLOBS_RESOURCE } from "../cloud/node-host/azure/auditCopyBlobs.js";
import { PG_RESOURCE } from "../cloud/node-host/azure/auditCopyDatabase.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP } from "./support/cloud.js";
import { FakeAuditPg } from "./support/fakeAuditPg.js";
import { COPY_URL, FakeCopyBlobs } from "./support/fakeCopyBlobs.js";
import { built, init, serve, type Ask, type Server } from "./support/nodeHttpHost.js";
import { certFor } from "./support/pgCert.js";
import { workerdPeople } from "./support/workerdPeople.js";

const HOST = "made-up.postgres.database.azure.com", IDENTITY = "00000000-0000-4000-8000-00000000c0de";
const COPY = { AZURE_AUDIT_COPY_HOST: HOST, AZURE_AUDIT_COPY_IDENTITY: IDENTITY }, FILES = { AZURE_AUDIT_COPY_BLOBS: COPY_URL, AZURE_AUDIT_COPY_IDENTITY: IDENTITY };
const root = mkdtempSync(join(tmpdir(), "purser-node-copy-")), cert = certFor(HOST), started: Server[] = [];
const phone = new FakeAuthenticator();
/** Whoever administers the server of this test: each has a database of its own. */
const someone = () => workerdPeople((method, path, o) => at.ask(path, { method, ...(o as Ask) }));
let people = someone();
const asked: (string | null)[][] = [];
const files = new FakeCopyBlobs();
let app: string, pg: FakeAuditPg, identity: HttpServer, storage: HttpServer, at: Server, session: string, company: string, counter = 0, here: Record<string, string>;

/** Serves on that folder; `copy`: with the two settings, as the deployment has them. What it asks of Azure goes to the stand-ins. */
async function up(data: string, copy: Record<string, string> = {}): Promise<Server> {
  at = await serve(app, data, { env: { ADMIN_KEYS: await people.adminKeys, ...here, ...copy }, preload: ["auditCopyHere", "azureStandIn"].map((f) => resolve(`test/support/${f}.cjs`)) });
  started.push(at);
  return at;
}
async function down(): Promise<void> { at.child.kill("SIGTERM"); expect((await at.gone).code).toBe(0); }
const post = (path: string, body: unknown = {}) => at.ask(path, { method: "POST", key: session, body });
async function invoice(): Promise<string> {
  const g = await post("/v1/sandbox/generate", { pack: "mixed", n: 1, one: "small" });
  expect(g.status, g.text).toBe(201);
  return (g.json.filed as { invoice: { id: string } }[])[0]!.invoice.id;
}
/** An invoice put forward and signed. */
async function pay(id: string): Promise<void> {
  const r = await post(`/v1/engine/invoices/${id}/pay`), p = r.json.proposal as { id: string; terms_sha256: string; challenge: string };
  expect(r.status, r.text).toBe(200);
  const paid = await post(`/v1/engine/proposals/${p.id}/approve`, { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) });
  expect(paid.json, paid.text).toMatchObject({ settled: { invoice_status: "paid", transfer_status: "PAID" } });
}
function ledger<T>(data: string, sql: string): T[] {
  const db = new Database(join(data, "ledgers/companies", `${company}.sqlite`), { readonly: true });
  try { return db.prepare(sql).all() as T[]; } finally { db.close(); }
}
const paidAt = (data: string) => (JSON.parse(ledger<{ value: string }>(data, "SELECT value FROM do_state WHERE key = 'bank'")[0]!.value) as { transfers: unknown[] }).transfers.length;

beforeAll(async () => {
  ({ app } = await built(root));
  pg = await FakeAuditPg.start(cert);
  identity = createServer((q, r) => {
    const { searchParams: s } = new URL(q.url!, "http://x");
    asked.push([q.headers["x-identity-header"] as string, s.get("resource"), s.get("client_id")]);
    r.end(JSON.stringify({ access_token: s.get("resource") === BLOBS_RESOURCE ? "test.server" : "test.token", expires_on: String(Math.floor(Date.now() / 1000) + 3_600) }));
  });
  // Azure's storage, as test/support/azureStandIn.cjs hands on what the server fetches.
  storage = createServer((q, r) => {
    const parts: Buffer[] = [];
    q.on("data", (b: Buffer) => parts.push(b));
    q.on("end", () => {
      const a = JSON.parse(Buffer.concat(parts).toString("utf8")) as { url: string; method: string; headers: Record<string, string>; body: string | null };
      void files.fetch(a.url, { method: a.method, headers: a.headers, ...(a.body === null ? {} : { body: Buffer.from(a.body, "base64").toString() }) }).then(async (x) => { r.end(JSON.stringify({ status: x.status, headers: Object.fromEntries(x.headers), body: Buffer.from(await x.arrayBuffer()).toString("base64") })); });
    });
  });
  for (const x of [identity, storage]) await new Promise<void>((ok) => { x.listen(0, "127.0.0.1", ok); });
  writeFileSync(join(root, "ca.pem"), cert.cert);
  here = { COPY_AT: String(pg.port), NODE_EXTRA_CA_CERTS: join(root, "ca.pem"), IDENTITY_ENDPOINT: `http://127.0.0.1:${(identity.address() as AddressInfo).port}/token`, IDENTITY_HEADER: "made-up", WORLD_STANDIN: `http://127.0.0.1:${(storage.address() as AddressInfo).port}/` };
}, 120_000);
afterAll(async () => { for (const s of started) s.child.kill("SIGKILL"); identity.close(); storage.close(); await pg.stop(); rmSync(root, { recursive: true, force: true }); });

describe("the server with the copy's settings", { timeout: 120_000 }, () => {
  it.each(["file", "database"] as const)("kept in a %s: each engine has the copy, by the identity's token; the folder put back pays nothing, and without the settings it pays again", async (store) => {
    const data = join(root, `${store}-data`), before = join(root, `${store}-before`), again = join(root, `${store}-again`), copy = store === "file" ? FILES : COPY, slug = `copy-${store}`, kept = store === "file" ? files : pg;
    expect((await init(app, data)).code).toBe(0);
    asked.length = 0;
    people = someone();
    expect((await up(data, copy)).events("node_host_ready")).toMatchObject([{ audit_copy: true }]);
    const made = await at.ask("/v1/admin/tenants", { method: "POST", ...(await people.admin()), body: { slug, name: "Copy Co", sandbox: true, language: "en", owner: { display_name: "Owner" } } });
    expect(made.status, made.text).toBe(201);
    company = (made.json.tenant as { id: string }).id;
    session = await people.owner(slug, (made.json.owner as { id: string }).id, made.json.api_key as string);
    const start = await post("/v1/engine/passkey/start");
    expect((await post("/v1/engine/passkey/finish", { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) })).status).toBe(200);
    const id = await invoice();
    await down();
    for (const to of [before, again]) cpSync(data, to, { recursive: true });

    await up(data, copy);
    await pay(id);
    await down();
    expect(paidAt(data)).toBe(1);
    expect(kept.newest(company)).toEqual({ restart: 0, ...ledger<object>(data, "SELECT seq, row_hash AS hash FROM audit_log ORDER BY seq DESC LIMIT 1")[0] });
    expect(asked[0]).toEqual(["made-up", store === "file" ? BLOBS_RESOURCE : PG_RESOURCE, IDENTITY]);
    if (store === "database") expect(new Set(pg.tokens)).toEqual(new Set(["test.token"]));

    await up(before, copy);
    const no = await post(`/v1/engine/invoices/${id}/pay`);
    expect(no.text).toContain("older than the copy of their log that is kept outside this server");
    expect(at.events("audit_copy_refused")).toMatchObject([{ tenant: company, why: "older" }]);
    await down();
    expect(paidAt(before)).toBe(0);

    // This is what a server that drops the settings would do.
    expect((await up(again)).events("node_host_ready")).toMatchObject([{ audit_copy: false }]);
    await pay(id);
    await down();
    expect(paidAt(again)).toBe(1);
  });

  it.each<[string, Record<string, string>, number, string]>([
    ["the server's name alone", { AZURE_AUDIT_COPY_HOST: HOST }, 2, "  - AZURE_AUDIT_COPY_IDENTITY is not set"],
    ["the identity alone", { AZURE_AUDIT_COPY_IDENTITY: IDENTITY }, 2, "  - AZURE_AUDIT_COPY_HOST is not set"],
    ["another server than one of Azure's", { ...COPY, AZURE_AUDIT_COPY_HOST: "db.example.test" }, 2, "  - AZURE_AUDIT_COPY_HOST is not the server's name"],
    ["a name that only starts the same", { ...COPY, AZURE_AUDIT_COPY_PORT: "5432" }, 2, "  - AZURE_AUDIT_COPY_PORT is no setting of this server"],
    ["the container alone", { AZURE_AUDIT_COPY_BLOBS: COPY_URL }, 2, "  - AZURE_AUDIT_COPY_IDENTITY is not set"],
    ["another container than the copy's", { ...FILES, AZURE_AUDIT_COPY_BLOBS: "https://db.example.test/audit-copy" }, 2, "  - AZURE_AUDIT_COPY_BLOBS is not the container of its files"],
    ["both places at once", { ...COPY, ...FILES }, 2, "  - AZURE_AUDIT_COPY_BLOBS and AZURE_AUDIT_COPY_HOST are both set"],
    ["files, in a container without an identity", FILES, 1, "this container has no managed identity"],
    ["and one of the server's own missing: both are said", { AZURE_AUDIT_COPY_HOST: HOST, RP_ID: "" }, 2, "  - RP_ID is not set"],
    ["both, in a container without an identity", COPY, 1, "this container has no managed identity"],
  ])("%s: it does not start, and says why; no file is touched", async (_, env, code, words) => {
    const data = join(root, "none"), s = await serve(app, data, { env, until: null });
    started.push(s);
    expect((await s.gone).code).toBe(code);
    expect(s.said).toContain(words);
    if (env.RP_ID === "") expect(s.said).toContain("  - AZURE_AUDIT_COPY_IDENTITY is not set");
    expect(s.said).not.toContain("db.example.test");
    expect(s.events("node_host_waiting")).toEqual([]);
    expect(existsSync(data)).toBe(false);
  });

  it("the job's program is in the setup image under the name the job starts, and answers what it was not given", () => {
    const out = join(root, "setup"), run = (...a: string[]) => spawnSync(process.execPath, a, { encoding: "utf8", env: { PATH: process.env.PATH! } });
    expect(run("--import", "tsx", "infra/azure/setup/build.ts", out)).toMatchObject({ status: 0 });
    expect(run(join(out, "audit-copy.mjs"), "set-up")).toMatchObject({ status: 1, stdout: expect.stringContaining("AZURE_AUDIT_COPY_OWNER is not") as string });
  });
});
