// Purser Cloud on Node: the Worker's own handlers (../src/worker.ts, unchanged) behind an HTTP server, with its engines in
// ./host.ts. A second, separate sandbox: TEST MONEY ONLY, made-up invoices, only the simulated bank. docs/node-host.md.
//
//   node main.mjs init   once, by the operator: makes the data folder's files, runs the migrations and ends (exit 0). Refused
//                        where there is anything of a host already. It serves nothing, so it cannot be left on in a deployment
//   node main.mjs check  reads the settings and the keys as it would to serve, says what is wrong with them, and ends: 0 when they
//                        are right, 2 when not. It touches no data folder and no lease, so it may run beside the server that serves
//   node main.mjs        serves. A data folder that is empty, not there, or not whole is refused: a disk that was not mounted
//                        looks like that. If init failed in a migration, this goes on with it
//
//   1. the keys that came wrapped are opened (./azure/vault.ts), and the settings are read, those of the parts of Azure's too
//      (./azure/parts.ts), or it stops here and names what is missing; exit 2
//   2. the server answers its health checks, and says that it is not ready (./server.ts)
//   3. the lease is asked for until this process has it (./lease.ts); the migrations run (./migrations.ts); then the engines
//   4. the parts start, in the order ./azure/parts.ts gives; it serves; the crons run (./crons.ts)
//   5. SIGTERM: no new request, no part begins anything, what is under way is finished, the files are closed and the lease is given back; exit 0
//      the lease lost, or anything it cannot go on from: exit 1. The supervisor starts it again.
// Built into one file by ../scripts/nodeHost.ts, with public/ and migrations/ beside it.
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { logEvent } from "../src/log.js";
import { d1Sql, type D1Like, type R2Like } from "../src/store.js";
import type { Bindings } from "../src/worker.js";
import { staticFiles } from "./assets.js";
import { azureParts, readAll } from "./azure/parts.js";
import { openVaultSettings, vaultSettings } from "./azure/vault.js";
import { blobLease } from "./blobLease.js";
import { DAILY_CRON, startCrons, type CronsOptions } from "./crons.js";
import { edgeLimit } from "./edge.js";
import { diskFiles } from "./files.js";
import { NodeHost } from "./host.js";
import type { LeaseStore } from "./lease.js";
import { localLease } from "./localLease.js";
import { managedIdentity } from "./managedIdentity.js";
import { migrate } from "./migrations.js";
import { onlyPublicAddresses } from "./outbound.js";
import { readPdfsApart } from "./pdf.js";
import { HttpHost } from "./server.js";
import { keepOnly, SettingsRefusedHere } from "./settings.js";

/** How often a host that waits asks for the lease again. */
const ASK_AGAIN_MS = 2_000;
/** Together below the 30 seconds a container is given to stop in. */
const FINISH_REQUESTS_MS = 10_000, FINISH_ENGINES_MS = 12_000;

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 500);

/** The keys that came wrapped are opened before anything is read; without a vault named, that hands on the very same settings. */
async function settingsOrExit(serves: boolean): Promise<ReturnType<typeof readAll>> {
  try { return readAll(await openVaultSettings(process.env), { serves }); } catch (e) {
    if (!(e instanceof SettingsRefusedHere)) throw e;
    logEvent("error", "settings_refused", { problems: e.problems.length });
    // In words of its own, not through the log: that cuts out what looks like a secret's name. No value is ever in it.
    process.stderr.write(`Purser does not start here:\n${e.problems.map((p) => `  - ${p}\n`).join("")}`);
    process.exit(2);
  }
}

/** The daily run as it was last started, kept in the cloud's database (./crons.ts). */
function dailyKept(db: D1Like): Pick<CronsOptions, "kept" | "keep"> {
  const made = db.exec("CREATE TABLE IF NOT EXISTS _node_daily (cron TEXT PRIMARY KEY, day TEXT NOT NULL, starts INTEGER NOT NULL, done INTEGER NOT NULL) WITHOUT ROWID");
  return {
    kept: async () => {
      await made;
      const r = await db.prepare("SELECT day, starts, done FROM _node_daily WHERE cron = ?").bind(DAILY_CRON).first<{ day: string; starts: number; done: number }>();
      return r && { day: r.day, starts: r.starts, done: r.done === 1 };
    },
    keep: async (d) => { await made; await db.prepare("INSERT INTO _node_daily (cron, day, starts, done) VALUES (?, ?, ?, ?) ON CONFLICT(cron) DO UPDATE SET day = excluded.day, starts = excluded.starts, done = excluded.done").bind(DAILY_CRON, d.day, d.starts, Number(d.done)).run(); },
  };
}

async function main(what: string[]): Promise<void> {
  const create = what[0] === "init", check = what[0] === "check";
  if (what.length > 1 || (what.length && !create && !check)) { process.stderr.write("node main.mjs serves; node main.mjs init makes the data folder, once; node main.mjs check looks at the settings\n"); process.exit(2); }
  // Before the vault is asked for the keys: that call too goes to a public address or nowhere.
  await onlyPublicAddresses();
  const { s, parts } = await settingsOrExit(!create), vault = vaultSettings(process.env) !== null, here = dirname(realpathSync(process.argv[1]!));
  // Before the environment is cleared: what the managed identity is asked with is in it.
  const blob = s.lease && blobLease({ url: s.lease.blob, token: managedIdentity({ resource: "https://storage.azure.com/", clientId: s.lease.identity }) });
  const azure = parts && azureParts(parts);
  if (check) { logEvent("info", "settings_right", {}); process.exit(0); }
  keepOnly(process.env, s);
  // One promise nobody waited for ends a Node process; in the Worker it ends nothing. Logged, and the host goes on.
  process.on("unhandledRejection", (e) => { logEvent("error", "unhandled_rejection", { error: words(e) }); });
  process.on("uncaughtException", (e) => { logEvent("error", "uncaught_exception", { error: words(e) }); process.exit(1); });

  const asked = new AbortController();
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => { asked.abort(); });
  const gone = (was: string): never => { logEvent("info", "node_host_stopped", { while: was }); process.exit(0); };

  readPdfsApart(here);
  const assets = staticFiles(join(here, "public"));
  if (create) mkdirSync(s.dataDir, { recursive: true, mode: 0o700 });
  else if (!existsSync(s.dataDir)) throw new Error("the data folder is not there; node main.mjs init makes a new one, once");
  const kept = blob ?? localLease(join(s.dataDir, "host.lease"));
  // A host that finds the lease taken waits; any other reason not to start is one to stop for.
  let taken: boolean;
  const lease: LeaseStore = { ...kept, acquire: async (ttl) => { const token = await kept.acquire(ttl); taken = token === null; return token; } };
  // Opened once this process has the lease, not before: two of them may stand here at once.
  let docs: R2Like | null = null;
  const files = (): R2Like => { if (!docs) throw new Error("the documents are not open yet"); return docs; };
  const DOCS: R2Like = { put: (...a) => files().put(...a), get: (k) => files().get(k), head: (k) => files().head(k), delete: (k) => files().delete(k), list: (o) => files().list(o) };
  const http = new HttpHost({ port: s.port, address: s.address, origin: s.origin, trusted: s.trusted });
  const start = () => NodeHost.start({
    dataDir: join(s.dataDir, "ledgers"), create, lease, inEu: s.inEu, env: { ...s.worker, DOCS, ASSETS: assets, ...(azure ? { ELSEWHERE: azure.elsewhere, ...(azure.opinion ? { TEXT_OPINION: azure.opinion } : {}), ...(azure.auditCopy ? { AUDIT_COPY: azure.auditCopy } : {}) } : {}) }, onFileFailed: () => { http.failed(); },
    prepare: async (db) => {
      docs = diskFiles(join(s.dataDir, "files"), { create });
      const ran = await migrate(db, join(here, "migrations"));
      if (ran.length) logEvent("info", "migrations_ran", { count: ran.length, last: ran.at(-1) });
    },
  });
  if (create || !azure) {
    await (await start()).stop();
    return gone("made");
  }

  // Loaded before the engines open, and after the rule above was put on fetch, which it takes hold of.
  const { default: worker } = await import("../src/worker.js");
  logEvent("info", "node_host_waiting", { port: await http.listen() });
  let host: NodeHost | null = null;
  while (!host) {
    if (asked.signal.aborted) gone("waiting");
    // It returns once every ledger was read through; until then this server is not ready.
    taken = false;
    try { host = await start(); } catch (e) {
      if (!taken) throw e;
      await wait(ASK_AGAIN_MS, undefined, { signal: asked.signal }).catch(() => undefined);
    }
  }
  const { db, namespace } = host, running = host, since = Date.now();

  /** Throws once this host does not have the lease any more: the database asks it before every statement. */
  const mayGoOn = () => db.prepare("SELECT 1").bind().first();
  const bindings: Bindings = {
    ...s.worker, DB: db, ENGINE: namespace, ASSETS: assets,
    DOCS: { ...DOCS, put: async (...a) => { await mayGoOn(); return DOCS.put(...a); }, delete: async (k) => { await mayGoOn(); return DOCS.delete(k); } },
    // As cloud/wrangler.jsonc has it.
    EDGE_LIMIT: edgeLimit({ limit: 600, periodMs: 60_000 }),
    // The very function the engines were given: two answers to who reads would be refused (../src/aiReader.ts).
    ELSEWHERE: azure.elsewhere, ...azure.bindings,
  };
  const after = new Set<Promise<unknown>>();
  const ctx = { waitUntil: (p: Promise<unknown>): void => {
    const run = p.catch((e: unknown) => { logEvent("warn", "after_answer_failed", { error: words(e) }); }).finally(() => { after.delete(run); });
    after.add(run);
  } };
  // Before the page is made and anyone can ask: some of them add to both.
  const azureRuns = await azure.start({ worker, bindings, sql: d1Sql(db), ledgers: () => running.ledgers(), times: () => running.times(), host: running, since, vault });
  // The portal is cut into its parts on the first request, by every request that comes before that is done: a second and 50 MB
  // each, with nothing else running, the renewal of the lease included. So it is asked for once before anyone can.
  await (await worker.fetch(new Request(`${s.origin}/`), { ...bindings, STATS: "off" }, ctx)).body?.cancel();
  http.serve(async (req) => (await assets.first(req)) ?? worker.fetch(req, bindings, ctx), mayGoOn);
  const crons = startCrons({ ...dailyKept(db), run: (cron) => worker.scheduled({ cron }, bindings, ctx) });
  logEvent("info", "node_host_ready", { audit_copy: azure.auditCopy !== null });

  const stop = async (): Promise<void> => {
    logEvent("info", "node_host_stopping", {});
    const by = Date.now() + FINISH_REQUESTS_MS, ended = Promise.all([crons.stop(), azureRuns.stop()]);
    await http.quiet(FINISH_REQUESTS_MS);
    await Promise.race([ended.then(() => Promise.allSettled([...after])), wait(Math.max(0, by - Date.now()))]);
    await running.stop(FINISH_ENGINES_MS);
    gone("serving");
  };
  const stopNow = (): void => { stop().catch((e: unknown) => { logEvent("error", "node_host_stop_failed", { error: words(e) }); process.exit(1); }); };
  if (asked.signal.aborted) stopNow(); else asked.signal.addEventListener("abort", stopNow);
}

main(process.argv.slice(2)).catch((e: unknown) => { logEvent("error", "node_host_not_started", { error: words(e) }); process.exit(1); });
