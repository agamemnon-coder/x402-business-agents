// Purser Cloud's Node server as it is deployed (cloud/node-host/main.ts, built by cloud/scripts/nodeHost.ts), in a process
// of its own and over HTTP only: a company is made and its owner signs in with a passkey, one test payment is approved and
// paid, a second process waits and takes over, SIGTERM or a kill in the middle of a payment leaves it paid once, a lease
// that is lost ends the process, and a migration that fails or a secret that is missing keeps it from starting.
// Made-up invoices on the simulated bank, made-up keys, no network.
import Database from "better-sqlite3";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SECRETS } from "../cloud/node-host/settings.js";
import { sha256Hex } from "../src/lib/terms.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP } from "./support/cloud.js";
import { built, init, serve, SETTINGS, withMigrations, type Ask, type Server } from "./support/nodeHttpHost.js";
import { workerdPeople } from "./support/workerdPeople.js";

type Proposal = { id: string; terms_sha256: string; challenge: string };

const root = mkdtempSync(join(tmpdir(), "purser-node-http-"));
const started: Server[] = [];
let app: string, inputs: string[], n = 0, adminKeys: string;
let at: Server;
const people = workerdPeople((method, path, o) => at.ask(path, { method, ...(o as Ask) }));
const phone = new FakeAuthenticator();
let session: string, company: string, counter = 0;

const up = async (data: string, o: Parameters<typeof serve>[2] = {}): Promise<Server> => {
  const s = await serve(app, data, { ...o, env: { ADMIN_KEYS: adminKeys, ...o.env } });
  started.push(s);
  return s;
};
const post = (path: string, body?: unknown, more: Ask = {}) => at.ask(path, { method: "POST", key: session, body: body ?? {}, ...more });
const items = async (path: string) => (await at.ask(path, { key: session })).json.items as Record<string, unknown>[];
/** One practice invoice, put forward to be paid. */
async function proposed(): Promise<{ invoice: string; p: Proposal }> {
  const g = await post("/v1/sandbox/generate", { pack: "mixed", n: 1, one: "small" });
  expect(g.status, g.text).toBe(201);
  const invoice = (g.json.filed as { invoice: { id: string } }[])[0]!.invoice.id;
  const r = await post(`/v1/engine/invoices/${invoice}/pay`);
  expect(r.status, r.text).toBe(200);
  return { invoice, p: r.json.proposal as Proposal };
}
const approve = (p: Proposal, over = p.challenge) => post(`/v1/engine/proposals/${p.id}/approve`, { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: over, origin: ORIGIN, rpId: RP, counter: ++counter }) });
const files = (data: string, name: string) => join(data, "ledgers", name);
/** The company's payouts and the simulated bank's own transfers, from its file once the host let go of it. */
function money(data: string): { payouts: { status: string; request_id: string; transfer_id: string | null }[]; bank: string[] } {
  const db = new Database(files(data, `companies/${company}.sqlite`), { readonly: true });
  try {
    const bank = db.prepare("SELECT value FROM do_state WHERE key = 'bank'").get() as { value: string };
    return { payouts: db.prepare("SELECT status, request_id, transfer_id FROM transfers ORDER BY updated_at").all() as never, bank: (JSON.parse(bank.value) as { transfers: { requestId: string }[] }).transfers.map((t) => t.requestId) };
  } finally { db.close(); }
}
/**
 * Two minutes later, without the wait: a killed host's lease is over (./cloud/node-host/lease.ts, a minute), and the engine
 * may look at the payment it left (cloud/src/engine/object.ts WATCH_MS, two).
 */
function twoMinutesOn(data: string): void {
  const lease = new Database(join(data, "host.lease")), ledger = new Database(files(data, `companies/${company}.sqlite`));
  expect(lease.prepare("UPDATE lease SET until_ms = until_ms - 120000").run().changes).toBe(1);
  expect(ledger.prepare("UPDATE do_resume SET due = due - 120000").run().changes).toBe(1);
  expect(ledger.prepare("UPDATE _cf_node_alarm SET at = at - 120000").run().changes).toBe(1);
  lease.close(); ledger.close();
}

beforeAll(async () => {
  ({ app, inputs } = await built(root));
  adminKeys = await people.adminKeys;
  expect(await init(app, join(root, "data"))).toMatchObject({ code: 0, said: expect.stringContaining("migrations_ran") as string });
  at = await up(join(root, "data"), { preload: [resolve("test/support/spawn-log.cjs")] });
}, 120_000);
afterAll(() => { for (const s of started) s.child.kill("SIGKILL"); rmSync(root, { recursive: true, force: true }); });

describe("a company on the server", { timeout: 120_000 }, () => {
  it("is made by the platform's admin, its owner signs in with a passkey, and the health check says the keys are whole", async () => {
    const made = await at.ask("/v1/admin/tenants", { method: "POST", ...(await people.admin()), body: { slug: "node-co", name: "Node Co", sandbox: true, language: "en", owner: { display_name: "Owner" } } });
    expect(made.status, made.text).toBe(201);
    company = (made.json.tenant as { id: string }).id;
    session = await people.owner("node-co", (made.json.owner as { id: string }).id, made.json.api_key as string);
    const health = await at.ask("/v1/health");
    expect(health.json).toMatchObject({ ok: true, d1: "ok", r2: "ok", integrity: { ok: true } });
    expect((await at.ask("/v1/engine", { key: session })).json).toMatchObject({ mode: "test_money", chains: { audit: true, ledger: true }, audit_checkpoints: { state: "ok" }, reader: "parser" });
  });

  it("one approved test payment goes through: refused on another signature, paid on the right one, once", async () => {
    const start = await post("/v1/engine/passkey/start");
    expect((await post("/v1/engine/passkey/finish", { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) })).status).toBe(200);
    const { invoice, p } = await proposed();
    expect((await approve(p, challengeFor(sha256Hex("other terms")))).json).toMatchObject({ status: "refused" });
    expect(await items("/v1/payments")).toEqual([]);
    const paid = await approve(p);
    expect(paid.json, paid.text).toMatchObject({ status: "approved", settled: { invoice_status: "paid", transfer_status: "PAID", error: null } });
    expect((await approve(p)).json.status).not.toBe("approved");
    expect((await items("/v1/payments")).map((x) => x.status)).toEqual(["PAID"]);
    const doc = await at.ask(`/v1/invoices/${invoice}/document`, { key: session });
    expect([doc.status, doc.text.slice(0, 5)]).toEqual([200, "%PDF-"]);
  });

  it("each PDF was read in a process of its own: no setting handed on, nothing to read but the library, nothing to write or start", () => {
    const pdfs = at.events("test_spawned");
    expect(pdfs.length).toBeGreaterThan(0);
    for (const p of pdfs) expect(p).toMatchObject({ env: 0, args: expect.arrayContaining(["--permission", `--allow-fs-read=${realpathSync(join(app, "node_modules/unpdf"))}`, "--max-old-space-size=256", "--disallow-code-generation-from-strings"]) as unknown });
    expect(JSON.stringify(pdfs)).not.toMatch(/--allow-(?:fs-write|child|worker|addons|wasi)/);
  });

  it("its documents are on the disk encrypted, in folders and files of their owner alone", () => {
    const all = readdirSync(join(root, "data"), { recursive: true, withFileTypes: true });
    const docs = all.filter((f) => f.isFile() && f.parentPath.includes("/files/objects/"));
    expect(docs.length).toBeGreaterThan(0);
    for (const f of docs) expect(readFileSync(join(f.parentPath, f.name)).includes("%PDF-"), f.name).toBe(false);
    for (const f of all) { const full = join(f.parentPath, f.name); if (f.isDirectory() || f.parentPath.includes("/files/")) expect([full, statSync(full).mode & 0o077]).toEqual([full, 0]); }
  });

  it("a spoofed address, scheme, login and Host change nothing: the same answers, and the log names the connection's own address", async () => {
    const spoof = { host: "evil.test", "cf-connecting-ip": "6.6.6.6", "x-forwarded-for": "6.6.6.6", "x-forwarded-host": "evil.test", "x-forwarded-proto": "http", "cf-visitor": "{\"scheme\":\"http\"}", "cf-ray": "aaaaaaaaaaaaaaaa", "cf-ipcountry": "KP" };
    const plain = await at.ask("/"), spoofed = await at.ask("/", { headers: spoof });
    expect([spoofed.status, spoofed.headers.location]).toEqual([200, undefined]);
    const same = (t: string) => t.replace(/nonce[-=]["']?[\w+/=-]+/g, "nonce").replace(/[\w-]{16}/g, (m) => (/\d/.test(m) && /[A-Z]/.test(m) ? "" : m));
    expect(same(spoofed.text).length).toBe(same(plain.text).length);
    expect(spoofed.text).not.toContain("evil.test");
    // A page's own post is held to ORIGIN, whatever Host it claims.
    expect((await post("/v1/sandbox/generate", {}, { headers: { ...spoof, origin: "https://evil.test" } })).status).toBe(403);
    expect((await at.ask("/v1/engine", { key: "wrong", headers: spoof })).status).toBe(401);
    await new Promise((ok) => setTimeout(ok, 100));
    expect(at.events("request").at(-1)).toMatchObject({ status: 401, ip: "127.0.0.0/24" });
    expect(at.said).not.toMatch(/6\.6\.6\.|aaaaaaaaaaaaaaaa/);
  });

  it("the static files come from the server and the never-served ones do not", async () => {
    expect((await at.ask("/favicon.svg")).headers).toMatchObject({ "content-type": "image/svg+xml", "x-frame-options": "DENY" });
    expect((await at.ask("/assets/pdfjs.mjs")).status).toBe(200);
    for (const p of ["/assets/sanctions-list.json", "/assets/demo-company.json", "/_headers", "/..%2f..%2fmain.mjs", "/%2e%2e%2fmain.mjs", "/../main.mjs", "/main.mjs", "/migrations/0001_init.sql"]) expect([p, (await at.ask(p)).status]).toEqual([p, 404]);
  });
});

describe("one host at a time", { timeout: 120_000 }, () => {
  it("a second process waits, alive and not ready, and opens nothing; it takes over once the first has stopped, with the company as it was", async () => {
    const data = join(root, "data"), first = at, second = await up(data, { until: "node_host_waiting" });
    await new Promise((ok) => setTimeout(ok, 3_000));
    expect((await second.ask("/-/live")).json).toEqual({ state: "waiting" });
    expect([(await second.ask("/-/ready")).status, (await second.ask("/v1/health")).status, (await second.ask("/")).status]).toEqual([503, 503, 503]);
    expect((await first.ask("/-/ready")).json).toEqual({ state: "ready" });
    expect(second.events("node_host_ready")).toEqual([]);
    first.child.kill("SIGTERM");
    expect(await first.gone).toEqual({ code: 0, signal: null });
    expect(first.events("node_host_stopped")).toMatchObject([{ while: "serving" }]);
    await second.until("node_host_ready", 10_000);
    at = second;
    expect((await at.ask("/-/ready")).json).toEqual({ state: "ready" });
    // The same session, company and payment; no migration ran again.
    expect((await items("/v1/payments")).map((x) => x.status)).toEqual(["PAID"]);
    expect(second.events("migrations_ran")).toEqual([]);
  });

  it("the portal is cut into its parts once, before anyone asks: many first visitors at once cost nothing more", async () => {
    // Cut again for each of them, it takes a second and 50 MB a visitor, and nothing else runs meanwhile: the lease included.
    at.child.kill("SIGTERM");
    await at.gone;
    const cuts = async (visitors: number): Promise<number> => {
      const s = await up(join(root, "data"), { env: { COUNT_PAGES: "1" }, preload: [resolve("test/support/nodeHostFaults.cjs")] });
      expect((await Promise.all(Array.from({ length: visitors }, () => s.ask("/")))).every((r) => r.status === 200 && r.text.includes("</html>"))).toBe(true);
      s.child.kill("SIGTERM");
      await s.gone;
      return Number(/^CUTS (\d+)$/m.exec(s.said)?.[1]);
    };
    const before = await cuts(0);
    expect(before).toBeGreaterThan(10);
    expect(await cuts(20)).toBe(before);
    at = await up(join(root, "data"));
  });

  it("a stop waits for the daily run under way, which is kept as done only then", async () => {
    const data = join(root, `case-${++n}`), daily = () => { const db = new Database(files(data, "cloud.sqlite")); return { db, row: () => db.prepare("SELECT day, starts, done FROM _node_daily").all() as { day: string; starts: number; done: number }[] }; };
    at.child.kill("SIGTERM");
    await at.gone;
    cpSync(join(root, "data"), data, { recursive: true });
    const before = daily();
    expect(before.row()).toEqual([{ day: expect.any(String) as string, starts: 0, done: 1 }]);
    before.db.exec("UPDATE _node_daily SET day = '2026-01-01'");
    before.db.close();
    // Down at 03:17 since then: it starts as soon as the server is up.
    at = await up(data);
    at.child.kill("SIGTERM");
    expect((await at.gone).code).toBe(0);
    expect(at.events("retention_run")).toHaveLength(1);
    const after = daily();
    expect(after.row()).toEqual([{ day: expect.not.stringMatching("2026-01-01") as string, starts: 1, done: 1 }]);
    after.db.close();
    at = await up(join(root, "data"));
  });

  it("one that only waits stops at SIGTERM at once, with 0", async () => {
    const waiting = await up(join(root, "data"), { until: "node_host_waiting" });
    waiting.child.kill("SIGTERM");
    expect(await waiting.gone).toEqual({ code: 0, signal: null });
    expect((await at.ask("/-/ready")).status).toBe(200);
  });
});

describe("a payment under way", { timeout: 180_000 }, () => {
  it.each(["SIGTERM", "SIGKILL"] as const)("%s when the payout row is written and the bank is not asked yet: after the restart it is paid, exactly once", async (signal) => {
    const data = join(root, `case-${++n}`);
    at.child.kill("SIGTERM");
    await at.gone;
    cpSync(join(root, "data"), data, { recursive: true });
    at = await up(data, { env: { STOP_AT_PAYOUT: signal }, preload: [resolve("test/support/nodeHostFaults.cjs")] });
    const { p } = await proposed();
    const answered = await approve(p).catch(() => null);
    expect((await at.gone)).toEqual(signal === "SIGTERM" ? { code: 0, signal: null } : { code: null, signal: "SIGKILL" });
    expect(at.said).toContain("AT THE PAYOUT");
    if (signal === "SIGTERM") {
      // It was finished before the process ended, and the one who signed was told so.
      expect(answered?.json, answered?.text).toMatchObject({ status: "approved", settled: { invoice_status: "paid" } });
    } else {
      expect(answered).toBeNull();
      // A copy: opening the file here would roll back what the killed process left in its journal.
      const left = `${data}-left`;
      cpSync(data, left, { recursive: true });
      const { payouts, bank } = money(left);
      expect(payouts.map((x) => x.status)).toEqual(["PAID", "SUBMITTING"]);
      expect(bank).toHaveLength(1);
      twoMinutesOn(data);
    }

    at = await up(data);
    const by = Date.now() + 30_000;
    // Nobody asks for anything of the engine: its alarm, found again at the start, does it.
    while (Date.now() < by && (await items("/v1/payments")).filter((x) => x.status === "PAID").length < 2) await new Promise((ok) => setTimeout(ok, 250));
    // Asked for once more by hand, it is not paid again.
    expect((await approve(p)).json.status).not.toBe("approved");
    at.child.kill("SIGTERM");
    await at.gone;
    const { payouts, bank } = money(data);
    expect(payouts.map((x) => x.status)).toEqual(["PAID", "PAID"]);
    expect(bank).toEqual(payouts.map((x) => x.request_id));
    expect(new Set(bank).size).toBe(2);
    at = await up(join(root, "data"));
  });
});

describe("what ends it, and what keeps it from starting", { timeout: 120_000 }, () => {
  it("a lease that is lost ends the process with an error, and the next host takes the files", async () => {
    const data = join(root, "data"), db = new Database(join(data, "host.lease"));
    // Another host has it: what a store would say after a takeover.
    db.prepare("UPDATE lease SET token = 'another-host', until_ms = ?").run(Date.now() + 3_000);
    db.close();
    expect((await at.gone).code).toBe(1);
    expect(at.events("node_host_lease_lost")).toHaveLength(1);
    at = await up(data);
    expect((await items("/v1/payments")).map((x) => x.status)).toEqual(["PAID"]);
  });

  it("a migration that fails refuses the start and leaves the database as it was; the right program then starts on it", async () => {
    const data = join(root, "data"), bad = withMigrations(app, join(root, "bad"), (dir) => { writeFileSync(join(dir, "9998_half.sql"), "CREATE TABLE half_run (x);\nINSERT INTO no_such_table VALUES (1);"); });
    at.child.kill("SIGTERM");
    await at.gone;
    const s = await serve(bad, data, { until: null });
    started.push(s);
    expect((await s.gone).code).toBe(1);
    expect(s.events("node_host_ready")).toEqual([]);
    expect(String(s.events("node_host_not_started")[0]?.error)).toContain("the migration 9998_half.sql failed, and nothing of it was written");
    const db = new Database(files(data, "cloud.sqlite"), { readonly: true });
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'half_run'").all()).toEqual([]);
    db.close();
    at = await up(data);
    expect((await at.ask("/-/ready")).status).toBe(200);
  });

  it("the first start is one act of the operator: serving makes no folder and fills no empty one, and init is refused where there is anything", async () => {
    const none = join(root, "not-there"), empty = join(root, "not-mounted");
    mkdirSync(empty);
    for (const [data, why] of [[none, "the data folder is not there"], [empty, "it is empty, or its disk is not mounted"]] as const) {
      const s = await serve(app, data, { until: null });
      started.push(s);
      expect((await s.gone).code).toBe(1);
      expect(s.said).toContain(why);
      expect(s.events("node_host_ready")).toEqual([]);
    }
    expect(existsSync(none)).toBe(false);
    expect(readdirSync(empty).filter((f) => !f.startsWith("host.lease"))).toEqual([]);
    // Init on the live folder, while its host runs and after it stopped; the company is there afterwards.
    const data = join(root, "data");
    expect(await init(app, data)).toMatchObject({ code: 1, said: expect.stringContaining("another host holds the lease") as string });
    at.child.kill("SIGTERM");
    await at.gone;
    expect(await init(app, data)).toMatchObject({ code: 1, said: expect.stringContaining("it was to be made new, and it holds host.sqlite, cloud.sqlite, companies already") as string });
    at = await up(data);
    expect((await items("/v1/payments")).map((x) => x.status)).toEqual(["PAID"]);
  });

  it("an init that failed in a migration is gone on with by the server, not by a second init", async () => {
    const data = join(root, "half-made"), bad = withMigrations(app, join(root, "bad-first"), (dir) => { writeFileSync(join(dir, "0100_bad.sql"), "CREATE TABLE half_run (x); INSERT INTO no_such_table VALUES (1);"); });
    expect(await init(bad, data)).toMatchObject({ code: 1, said: expect.stringContaining("the migration 0100_bad.sql failed") as string });
    expect((await init(app, data)).code).toBe(1);
    const s = await up(data);
    expect(s.events("migrations_ran")).toMatchObject([{ last: readdirSync("cloud/migrations").sort().at(-1) }]);
    s.child.kill("SIGTERM");
    expect((await s.gone).code).toBe(0);
  });

  it("the documents' folder lost: it does not start and makes no new one", async () => {
    const data = join(root, "no-files");
    expect((await init(app, data)).code).toBe(0);
    rmSync(join(data, "files"), { recursive: true });
    const s = await serve(app, data, { until: null });
    started.push(s);
    expect((await s.gone).code).toBe(1);
    expect(s.said).toContain("the documents' folder is gone");
    expect(existsSync(join(data, "files"))).toBe(false);
  });

  it("a disk that fails under a company's ledger: both health checks say so until a restart, and then all is as it was", async () => {
    const data = join(root, `case-${++n}`);
    at.child.kill("SIGTERM");
    await at.gone;
    cpSync(join(root, "data"), data, { recursive: true });
    at = await up(data, { env: { FAIL_A_WRITE: company }, preload: [resolve("test/support/nodeHostFaults.cjs")] });
    expect((await at.ask("/-/live")).json).toEqual({ state: "ready" });
    await post("/v1/sandbox/generate", { pack: "mixed", n: 1, one: "small" });
    await at.until("node_host_file_failed", 5_000);
    expect((await at.ask("/v1/engine", { key: session })).status).toBeGreaterThanOrEqual(500);
    expect([await at.ask("/-/live"), await at.ask("/-/ready")]).toMatchObject([{ status: 503, json: { state: "failed" } }, { status: 503, json: { state: "failed" } }]);
    at.child.kill("SIGTERM");
    expect((await at.gone).code).toBe(0);
    at = await up(data);
    expect((await at.ask("/-/live")).status).toBe(200);
    expect((await items("/v1/payments")).map((x) => x.status)).toEqual(["PAID"]);
    at.child.kill("SIGTERM");
    await at.gone;
    at = await up(join(root, "data"));
  });

  it.each([...Object.keys(SECRETS), "ORIGIN", "RP_ID"])("without %s it does not start: exit 2, that name and no value on the way out, and no file is made", async (name) => {
    const data = join(root, `none-${name}`);
    const s = await serve(app, data, { env: { [name]: undefined }, until: null });
    started.push(s);
    expect((await s.gone).code).toBe(2);
    const said = s.said.split("\n").filter((l) => l.startsWith("  - "));
    expect(said).toEqual([expect.stringMatching(new RegExp(`^  - ${name} is not set`))]);
    for (const v of Object.keys(SECRETS)) expect(s.said).not.toContain(SETTINGS[v]);
    expect(existsSync(data)).toBe(false);
  });

  it("with a live address of Purser's it does not start either", async () => {
    const s = await serve(app, join(root, "live"), { env: { ORIGIN: "https://app.purseragent.com", RP_ID: "app.purseragent.com" }, until: null });
    started.push(s);
    expect((await s.gone).code).toBe(2);
    expect(s.said).toMatch(/ORIGIN is one of Purser's live addresses[\s\S]*RP_ID is one of Purser's live addresses/);
  });
});

describe("the image", () => {
  const dockerfile = readFileSync("cloud/node-host/Dockerfile", "utf8"), lets = readFileSync("cloud/node-host/Dockerfile.dockerignore", "utf8").split("\n").filter((l) => l.startsWith("!")).map((l) => l.slice(1));

  it("is given every file the program is made of, and no folder of keys or ledgers", () => {
    const through = (f: string) => lets.some((l) => (l.includes("*") ? new RegExp(`^${l.replaceAll(".", "\\.").replace("**/", "(?:.+/)?").replace(/(?<!\.)\*(?!\))/g, "[^/]*")}$`).test(f) : f === l || f.startsWith(`${l}/`)));
    expect(inputs.length).toBeGreaterThan(500);
    expect(inputs.filter((f) => !through(f))).toEqual([]);
    for (const f of [".env", ".git/config", "data/cloud.sqlite", "docs/security/README.md", "worker/.dev.vars"]) expect([f, through(f)]).toEqual([f, false]);
  });

  it("starts from images pinned by digest, runs without rights, and names no secret", () => {
    const from = [...dockerfile.matchAll(/^FROM (\S+)/gm)].map((m) => m[1]!);
    expect(from).toHaveLength(2);
    for (const f of from) expect(f).toMatch(/@sha256:[0-9a-f]{64}$/);
    expect(dockerfile).toMatch(/^USER 65532:65532$/m);
    for (const name of Object.keys(SECRETS)) expect(dockerfile).not.toContain(name);
    // The first start is asked for by a person, not by the image.
    expect(/^CMD (.*)$/m.exec(dockerfile)?.[1]).toBe("[\"main.mjs\"]");
  });
});
