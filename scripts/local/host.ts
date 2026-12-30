// Purser Cloud on somebody's own computer (../local.ts): the Node host's parts (cloud/node-host/, docs/node-host.md) with
// one company in it. That host is the base because it runs the Worker's own code and keeps every company's ledger, bank and
// documents on the disk; the engines of the browser checks (cloud/src/engine/node.ts) forget them when they stop.
// TEST MONEY ONLY: made-up money on the simulated bank, one sandbox company, 127.0.0.1 only, and no call to anybody.
import Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { staticFiles } from "../../cloud/node-host/assets.js";
import { startCrons, DAILY_CRON, type Daily } from "../../cloud/node-host/crons.js";
import { edgeLimit } from "../../cloud/node-host/edge.js";
import { diskFiles } from "../../cloud/node-host/files.js";
import { NodeHost } from "../../cloud/node-host/host.js";
import type { LeaseStore } from "../../cloud/node-host/lease.js";
import { migrate } from "../../cloud/node-host/migrations.js";
import { HttpHost } from "../../cloud/node-host/server.js";
import { keepOnly, readSettings, SECRETS } from "../../cloud/node-host/settings.js";
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { writeEdgeAssets } from "../../cloud/src/edgeAssets.js";
import { SEED_BATCHES } from "../../cloud/src/guest/seed.gen.js";
import { DEMO_COMPANY_ASSET_PATH } from "../../cloud/src/guest/seedFile.js";
import { logEvent } from "../../cloud/src/log.js";
import { hasStarted, newStarterLink } from "../../cloud/src/starterLink.js";
import { d1Sql, r2Blobs, type D1Like, type R2Like, type Sql } from "../../cloud/src/store.js";
import type { Bindings } from "../../cloud/src/worker.js";
import { oneNameOnly } from "../../src/db/fileId.js";
import { aiRoutes } from "./ai/routes.js";
import { AI_SWITCHES, inOurWords, readable, uploads } from "./ai/wire.js";
import { LocalReader } from "./ai/reader.js";
import { LocalAi } from "./ai/turn.js";
import { shortMcp } from "./mcp.js";
import { onThisComputer } from "./words.js";

const at = (path: string): string => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const words = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 500);
/** The one company of this computer. */
export const SLUG = "my-company";
/** What this program makes in its folder: all that a fresh start removes. */
export const OURS = ["secrets.json", "place.json", "ledgers", "files", "public", "ai.json", "host.lock", "purser.log"] as const;

/**
 * One Purser at a time on a folder. The lock is the operating system's own, on a small file, and goes with the process: a
 * window that was closed leaves nothing to wait for, as the Node host's lease of a minute would.
 */
export function processLock(file: string): LeaseStore {
  let db: Database.Database | null = null;
  return {
    acquire: async () => {
      oneNameOnly(file);
      const mine = new Database(file, { timeout: 0 });
      try { mine.pragma("locking_mode = EXCLUSIVE"); mine.exec("BEGIN EXCLUSIVE"); mine.exec("COMMIT"); } catch (e) {
        mine.close();
        if ((e as { code?: unknown }).code === "SQLITE_BUSY") return null;
        throw e;
      }
      db = mine;
      return "this process";
    },
    renew: async () => db?.open === true,
    release: async () => { db?.close(); db = null; },
  };
}
/** A laptop sleeps for longer than the minute a server's lease lasts; the lock above does not run out. */
const LOCK_MS = 30 * 24 * 3_600_000;

/** The six secrets, made on the first start and kept in the folder for this person alone. */
export function secretsOf(dir: string): Record<string, string> {
  const file = join(dir, "secrets.json");
  if (!existsSync(file)) {
    // New keys beside an older company would open nothing of it.
    if (existsSync(join(dir, "ledgers"))) throw new Error(`${file} is gone, and your company's files do not open without it. Put it back, or start over with: npm run local -- --fresh`);
    writeFileSync(file, `${JSON.stringify(Object.fromEntries(Object.keys(SECRETS).map((n) => [n, randomBytes(32).toString("base64")])), null, 1)}\n`, { mode: 0o600, flag: "wx" });
  }
  // A copy that was put back may have lost its rights. Windows has none of these; there the person's own folder is private.
  chmodSync(file, 0o600);
  return JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
}

/** This process's fetch, also with a model of one's own switched on (./ai/loopback.ts has a road of its own to it): refused whatever it asks for, before a name is looked up or a byte is sent. */
export const noCalls: typeof fetch = async (input) => {
  throw new TypeError(`Purser on this computer calls nobody: ${new URL(input instanceof Request ? input.url : String(input)).hostname} was not asked`);
};

/** The static files, as cloud/scripts/pdfjs.ts puts them beside a deployment. */
function publicFiles(dir: string): string {
  mkdirSync(join(dir, "assets"), { recursive: true });
  copyFileSync(at("cloud/public/_headers"), join(dir, "_headers"));
  copyFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")), join(dir, "assets/pdfjs.mjs"));
  for (const f of ["inter.woff2", "mona-sans.woff2"]) copyFileSync(at(`src/ui/${f}`), join(dir, "assets", f));
  copyFileSync(at("docs/evidence/sanctions/sanctions-list.json"), join(dir, "assets/sanctions-list.json"));
  writeFileSync(join(dir, DEMO_COMPANY_ASSET_PATH), JSON.stringify(SEED_BATCHES));
  writeEdgeAssets(dir);
  return dir;
}

/** The daily run as it was last started (cloud/node-host/crons.ts): a computer that is off at night does it when it is on. */
async function dailyKept(sql: Sql): Promise<{ kept: () => Promise<Daily | null>; keep: (d: Daily) => Promise<void> }> {
  await sql.exec("CREATE TABLE IF NOT EXISTS _node_daily (cron TEXT PRIMARY KEY, day TEXT NOT NULL, starts INTEGER NOT NULL, done INTEGER NOT NULL) WITHOUT ROWID");
  return {
    kept: async () => { const r = await sql.first<{ day: string; starts: number; done: number }>("SELECT day, starts, done FROM _node_daily WHERE cron = ?", [DAILY_CRON]); return r && { ...r, done: r.done === 1 }; },
    keep: async (d) => { await sql.run("INSERT INTO _node_daily (cron, day, starts, done) VALUES (?, ?, ?, ?) ON CONFLICT(cron) DO UPDATE SET day = excluded.day, starts = excluded.starts, done = excluded.done", [DAILY_CRON, d.day, d.starts, Number(d.done)]); },
  };
}

const companyId = async (sql: Sql): Promise<string | null> => (await sql.first<{ id: string }>("SELECT id FROM tenants WHERE slug = ?", [SLUG]))?.id ?? null;

/** Makes the company over the route the platform's admin uses, with a key that exists for this one call. */
async function makeCompany(env: Pick<CloudEnv, "sql" | "blobs" | "sessionSecret" | "rpId" | "origin">, nl: boolean): Promise<void> {
  const admin = await newAdminKey({ id: "this-computer", scopes: ["tenants"], days: 1, now: new Date() });
  const r = await handle(new Request(`${env.origin}/v1/admin/tenants`, { method: "POST", headers: { authorization: `Bearer ${admin.key}`, "content-type": "application/json" },
    body: JSON.stringify({ slug: SLUG, name: nl ? "Mijn bedrijf" : "My company", owner: { display_name: nl ? "Eigenaar" : "Owner" }, sandbox: true, language: nl ? "nl" : "en" }) }),
  { ...env, adminTokenSha256: "", adminKeys: admin.entry, adminPasskeys: "registered", engineJurisdiction: "global" });
  if (r.status !== 201) throw new Error(`your company could not be made: ${(await r.text()).slice(0, 300)}`);
}

export interface Local {
  origin: string;
  /** Where the person begins: the company's own start link until a passkey was made, and the log-in page after that. */
  open: string;
  stop(): Promise<void>;
}

/**
 * Starts it on `dir`, at `port`. `lock`: from processLock, not taken yet. Purser's own reader reads, or a model on this computer that the person chose (./ai/).
 * Throws, with nothing left open, when it may not run.
 */
export async function startLocal(o: { dir: string; port: number; lock: LeaseStore; nl: boolean; onFailed: () => void }): Promise<Local> {
  const origin = `http://localhost:${o.port}`;
  const s = readSettings({ ...secretsOf(o.dir), ORIGIN: origin, RP_ID: "localhost", PORT: String(o.port), PURSER_HOST_ADDRESS: "127.0.0.1", ENGINE_JURISDICTION: "global", STATS: "off" });
  keepOnly(process.env, s);
  globalThis.fetch = noCalls;
  const ledgers = join(o.dir, "ledgers"), assets = staticFiles(publicFiles(join(o.dir, "public")));
  // The model a person chose, if any (./ai/): it reads their invoices and answers their questions, and no more than that.
  const ai = new LocalAi(join(o.dir, "ai.json")), reader = new LocalReader(ai), ELSEWHERE = onThisComputer(SLUG, { ai, reader });
  let docs: R2Like | null = null;
  const files = (): R2Like => { if (!docs) throw new Error("the documents are not open yet"); return docs; };
  const DOCS: R2Like = { put: (...a) => files().put(...a), get: (k) => files().get(k), head: (k) => files().head(k), delete: (k) => files().delete(k), list: (q) => files().list(q) };
  const shared = { ...s.worker, DOCS, ASSETS: assets, ELSEWHERE };

  const host = await NodeHost.start({
    dataDir: ledgers, create: !existsSync(join(ledgers, "host.sqlite")), lease: o.lock, leaseOptions: { ttlMs: LOCK_MS }, onFileFailed: o.onFailed,
    // One person tries it alone, without internet: one signature is enough, nothing waits ten minutes, and a sanctions list
    // that grew older than a week, since nothing here may fetch a newer one, warns and does not hold a made-up payment.
    env: { ...shared, ENGINE_TEST_DEFAULTS: "on" },
    prepare: async (db: D1Like) => {
      const ran = await migrate(db, at("cloud/migrations"));
      if (ran.length) logEvent("info", "migrations_ran", { count: ran.length, last: ran.at(-1) });
      docs = diskFiles(join(o.dir, "files"), { create: (await companyId(d1Sql(db))) === null });
    },
  });
  try {
    // Loaded after the rule on fetch, which it takes hold of.
    const { default: worker } = await import("../../cloud/src/worker.js"), sql = d1Sql(host.db);
    const bindings: Bindings = { ...shared, DB: host.db, ENGINE: host.namespace, EDGE_LIMIT: edgeLimit({ limit: 600, periodMs: 60_000 }) };
    const after = new Set<Promise<unknown>>();
    const ctx = { waitUntil: (p: Promise<unknown>): void => {
      const run = p.catch((e: unknown) => { logEvent("warn", "after_answer_failed", { error: words(e) }); }).finally(() => { after.delete(run); });
      after.add(run);
    } };
    // The page is made once before anyone asks for it; it also settles the keys the company below is made with.
    await (await worker.fetch(new Request(`${origin}/`), bindings, ctx)).body?.cancel();
    if ((await companyId(sql)) === null) await makeCompany({ sql, blobs: r2Blobs(DOCS), sessionSecret: s.worker.SESSION_SECRET, rpId: "localhost", origin }, o.nl);
    const id = (await companyId(sql))!;
    // The company's own choice whether an AI reads: off, so that no page says that one does, until a person chose a model.
    const reads = async (on: boolean): Promise<void> => { await sql.run("INSERT INTO company_claude (tenant_id, claude, set_by, set_at) VALUES (?, ?, 'purser', ?) ON CONFLICT (tenant_id) DO UPDATE SET claude = excluded.claude", [id, on ? "on" : "off", new Date().toISOString()]); };
    await reads(ai.chosen !== null);
    for (const [k, v] of Object.entries(AI_SWITCHES)) await sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [k, v, new Date().toISOString()]);
    const toWorker = (req: Request): Promise<Response> => worker.fetch(req, bindings, ctx), aiRoute = aiRoutes({ ai, worker: toWorker, onChange: reads }), upload = uploads(reader, ai, toWorker);
    // A start link is kept nowhere: until somebody has a passkey each start makes a new one, and the one before it stops.
    const open = (await hasStarted(sql, id)) ? `${origin}/#/sign-in` : await newStarterLink(sql, id, new Date()).then((k) => `${origin}/#/start?c=${SLUG}&k=${k.key}&l=${o.nl ? "nl" : "en"}`);

    const http = new HttpHost({ port: s.port, address: s.address, origin, trusted: null });
    await http.listen();
    http.serve(async (req) => (await assets.first(req)) ?? (await aiRoute(req)) ?? (await upload(req)) ?? inOurWords(req, await shortMcp(req, await toWorker(readable(req))), ELSEWHERE().named), () => host.db.prepare("SELECT 1").bind().first());
    const crons = startCrons({ ...(await dailyKept(sql)), run: (cron) => worker.scheduled({ cron }, bindings, ctx) });
    return { origin, open, stop: async () => {
      const ended = crons.stop();
      await http.quiet(2_000);
      await Promise.race([ended.then(() => Promise.allSettled([...after])), wait(5_000)]);
      await host.stop(12_000);
    } };
  } catch (e) { await host.stop(0); throw e; }
}
