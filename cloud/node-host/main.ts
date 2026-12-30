// Purser Cloud on Node: the Worker's own handlers (../src/worker.ts, unchanged) behind an HTTP server, with its engines in
// ./host.ts. A second, separate sandbox: TEST MONEY ONLY, made-up invoices, only the simulated bank. docs/node-host.md.
//
//   node main.mjs init   once, by the operator: makes the data folder's files, runs the migrations and ends (exit 0). Refused
//                        where there is anything of a host already. It serves nothing, so it cannot be left on in a deployment
//   node main.mjs        serves. A data folder that is empty, not there, or not whole is refused: a disk that was not mounted
//                        looks like that. If init failed in a migration, this goes on with it
//
//   1. the settings are read, those of the audit logs' second copy too (./azure/auditCopy.ts), or it stops here and names what
//      is missing; exit 2. With that copy named, every engine gets it, and none pays without it
//   2. the server answers its health checks, and says that it is not ready (./server.ts)
//   3. the lease is asked for until this process has it (./lease.ts); the migrations run (./migrations.ts); then the engines
//   4. it serves; the crons run (./crons.ts)
//   5. SIGTERM: no new request, what is under way is finished, the files are closed and the lease is given back; exit 0
//      the lease lost, or anything it cannot go on from: exit 1. The supervisor starts it again.
// Built into one file by ../scripts/nodeHost.ts, with public/ and migrations/ beside it.
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { logEvent } from "../src/log.js";
import type { D1Like, R2Like } from "../src/store.js";
import type { Bindings } from "../src/worker.js";
import { staticFiles } from "./assets.js";
import { auditCopyToken, azureAuditCopy, readAuditCopySettings, type AuditCopySettings } from "./azure/auditCopy.js";
import { DAILY_CRON, startCrons } from "./crons.js";
import { edgeLimit } from "./edge.js";
import { diskFiles } from "./files.js";
import { NodeHost } from "./host.js";
import type { LeaseStore } from "./lease.js";
import { localLease } from "./localLease.js";
import { migrate } from "./migrations.js";
import { onlyPublicAddresses } from "./outbound.js";
import { HttpHost } from "./server.js";
import { keepOnly, readSettings, SettingsRefusedHere, type Settings } from "./settings.js";

/** How often a host that waits asks for the lease again. */
const ASK_AGAIN_MS = 2_000;
/** Together below the 30 seconds a container is given to stop in. */
const FINISH_REQUESTS_MS = 10_000, FINISH_ENGINES_MS = 12_000;

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 500);

/** The server's settings, and those of the audit logs' copy (null: there is none). Every problem of both is said at once. */
function settingsOrExit(): { s: Settings; copied: AuditCopySettings | null } {
  const problems: string[] = [];
  const read = <T>(from: (env: NodeJS.ProcessEnv) => T): T | null => {
    try { return from(process.env); } catch (e) {
      if (!(e instanceof SettingsRefusedHere)) throw e;
      problems.push(...e.problems);
      return null;
    }
  };
  const s = read(readSettings), copied = read(readAuditCopySettings);
  if (s && !problems.length) return { s, copied };
  logEvent("error", "settings_refused", { problems: problems.length });
  // In words of its own, not through the log: that cuts out what looks like a secret's name. No value is ever in it.
  process.stderr.write(`Purser does not start here:\n${problems.map((p) => `  - ${p}\n`).join("")}`);
  process.exit(2);
}

/**
 * Told when a file of the host's failed (its disk, or the file itself): it then refuses until a restart. The host says it in
 * its log, by this event, and in no other way.
 */
function onFileFailed(told: () => void): void {
  const { error } = console;
  console.error = (...a: unknown[]) => { error(...a); if (typeof a[0] === "string" && a[0].includes("\"event\":\"node_host_file_failed\"")) told(); };
}

/** The day the last daily run was started, kept in the cloud's database. */
function dayKept(db: D1Like): { lastDay: () => Promise<string | null>; setLastDay: (day: string) => Promise<void> } {
  const made = db.exec("CREATE TABLE IF NOT EXISTS _node_crons (cron TEXT PRIMARY KEY, day TEXT NOT NULL) WITHOUT ROWID");
  return {
    lastDay: async () => { await made; return (await db.prepare("SELECT day FROM _node_crons WHERE cron = ?").bind(DAILY_CRON).first<{ day: string }>())?.day ?? null; },
    setLastDay: async (day) => { await made; await db.prepare("INSERT INTO _node_crons (cron, day) VALUES (?, ?) ON CONFLICT(cron) DO UPDATE SET day = excluded.day").bind(DAILY_CRON, day).run(); },
  };
}

async function main(what: string[]): Promise<void> {
  const create = what[0] === "init";
  if (what.length > 1 || (what.length && !create)) { process.stderr.write("node main.mjs serves; node main.mjs init makes the data folder, once\n"); process.exit(2); }
  const { s, copied } = settingsOrExit(), here = dirname(realpathSync(process.argv[1]!));
  // Before the environment is cleared: what the managed identity is asked with is in it. Without an identity nothing starts.
  const copy = copied && azureAuditCopy({ host: copied.host, token: auditCopyToken(copied) });
  keepOnly(process.env, s);
  await onlyPublicAddresses();
  // One promise nobody waited for ends a Node process; in the Worker it ends nothing. Logged, and the host goes on.
  process.on("unhandledRejection", (e) => { logEvent("error", "unhandled_rejection", { error: words(e) }); });
  process.on("uncaughtException", (e) => { logEvent("error", "uncaught_exception", { error: words(e) }); process.exit(1); });

  const asked = new AbortController();
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => { asked.abort(); });
  const gone = (was: string): never => { logEvent("info", "node_host_stopped", { while: was }); process.exit(0); };

  const assets = staticFiles(join(here, "public"));
  if (create) mkdirSync(s.dataDir, { recursive: true, mode: 0o700 });
  else if (!existsSync(s.dataDir)) throw new Error("the data folder is not there; node main.mjs init makes a new one, once");
  const kept = localLease(join(s.dataDir, "host.lease"));
  // A host that finds the lease taken waits; any other reason not to start is one to stop for.
  let taken = false;
  const lease: LeaseStore = { ...kept, acquire: async (ttl) => { const token = await kept.acquire(ttl); taken = token === null; return token; } };
  // Opened once this process has the lease, not before: two of them may stand here at once.
  let docs: R2Like | null = null;
  const files = (): R2Like => { if (!docs) throw new Error("the documents are not open yet"); return docs; };
  const DOCS: R2Like = { put: (...a) => files().put(...a), get: (k) => files().get(k), head: (k) => files().head(k), delete: (k) => files().delete(k), list: (o) => files().list(o) };
  const start = () => NodeHost.start({
    dataDir: join(s.dataDir, "ledgers"), create, lease, inEu: s.inEu, env: { ...s.worker, DOCS, ASSETS: assets, ...(copy ? { AUDIT_COPY: copy } : {}) },
    prepare: async (db) => {
      docs = diskFiles(join(s.dataDir, "files"), { create });
      const ran = await migrate(db, join(here, "migrations"));
      if (ran.length) logEvent("info", "migrations_ran", { count: ran.length, last: ran.at(-1) });
    },
  });
  if (create) {
    await (await start()).stop();
    gone("made");
  }

  // Loaded before the engines open, and after the rule above was put on fetch, which it takes hold of.
  const { default: worker } = await import("../src/worker.js");
  const http = new HttpHost({ port: s.port, address: s.address, origin: s.origin, trusted: s.trusted });
  onFileFailed(() => { http.failed(); });
  logEvent("info", "node_host_waiting", { port: await http.listen() });
  let host: NodeHost | null = null;
  while (!host) {
    if (asked.signal.aborted) gone("waiting");
    // It returns once every ledger was read through; until then this server is not ready.
    try { host = await start(); } catch (e) {
      if (!taken) throw e;
      await wait(ASK_AGAIN_MS, undefined, { signal: asked.signal }).catch(() => undefined);
    }
  }
  const { db, namespace } = host, running = host;

  /** Throws once this host does not have the lease any more: the database asks it before every statement. */
  const mayGoOn = () => db.prepare("SELECT 1").bind().first();
  const bindings: Bindings = {
    ...s.worker, DB: db, ENGINE: namespace, ASSETS: assets,
    DOCS: { ...DOCS, put: async (...a) => { await mayGoOn(); return DOCS.put(...a); }, delete: async (k) => { await mayGoOn(); return DOCS.delete(k); } },
    // As cloud/wrangler.jsonc has it.
    EDGE_LIMIT: edgeLimit({ limit: 600, periodMs: 60_000 }),
  };
  const after = new Set<Promise<unknown>>();
  const ctx = { waitUntil: (p: Promise<unknown>): void => {
    const run = p.catch((e: unknown) => { logEvent("warn", "after_answer_failed", { error: words(e) }); }).finally(() => { after.delete(run); });
    after.add(run);
  } };
  http.serve(async (req) => (await assets.first(req)) ?? worker.fetch(req, bindings, ctx), mayGoOn);
  const crons = startCrons({ ...dayKept(db), run: (cron) => worker.scheduled({ cron }, bindings, ctx) });
  logEvent("info", "node_host_ready", { audit_copy: copy !== null });

  const stop = async (): Promise<void> => {
    logEvent("info", "node_host_stopping", {});
    crons.stop();
    const by = Date.now() + FINISH_REQUESTS_MS;
    await http.quiet(FINISH_REQUESTS_MS);
    await Promise.race([Promise.allSettled([...after]), wait(Math.max(0, by - Date.now()))]);
    await running.stop(FINISH_ENGINES_MS);
    gone("serving");
  };
  const stopNow = (): void => { stop().catch((e: unknown) => { logEvent("error", "node_host_stop_failed", { error: words(e) }); process.exit(1); }); };
  if (asked.signal.aborted) stopNow(); else asked.signal.addEventListener("abort", stopNow);
}

main(process.argv.slice(2)).catch((e: unknown) => { logEvent("error", "node_host_not_started", { error: words(e) }); process.exit(1); });
