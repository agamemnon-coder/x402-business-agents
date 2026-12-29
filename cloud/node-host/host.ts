// Runs Purser Cloud's company engines on Node, outside Cloudflare: the Worker's own object (../src/engine/object.ts
// CompanyEngine, unchanged) with its storage on this machine's disk. A second, separate sandbox: TEST MONEY ONLY.
//
//   one host      an exclusive lease is taken before any file is opened (./lease.ts); lost, the process ends
//   one file      per company, <dataDir>/companies/<id>.sqlite, opened as money needs it (./ledgerFile.ts)
//   one object    per company, made at the start or on its first call, and kept until the host stops
//   the alarm     kept in the company's file (./storage.ts); each company is looked at once when its file is opened, also
//                 without one: a process killed between two writes can leave a waiting payment and no alarm for it
//   the database  the cloud's own (D1 in the Worker), <dataDir>/cloud.sqlite (./d1.ts)
//   the namespace what ../src/engine/client.ts reaches the objects through
//
// Every file this host made is on its list, <dataDir>/host.sqlite: one that is gone or empty afterwards is refused, never
// made anew, and so is a folder without its list: only a start that says so (create) begins one. Needs ./register.ts preloaded. No HTTP here. What it does not promise: docs/node-host.md.
import type Database from "better-sqlite3";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { EngineNamespace } from "../src/engine/client.js";
import { companyState } from "../src/engine/closedCompany.js";
import type { HostEnv } from "../src/engine/hostWorker.js";
import type { CompanyEngine, EngineAnswer } from "../src/engine/object.js";
import { logEvent } from "../src/log.js";
import { d1Sql, type D1Like } from "../src/store.js";
import { fileD1 } from "./d1.js";
import { LeaseKeeper, type LeaseOptions, type LeaseStore } from "./lease.js";
import { LedgerRefused, openLedgerFile } from "./ledgerFile.js";
import { CompanyStorage } from "./storage.js";

/** A company's id, as ../src/tenant.ts has it: no dot and no slash, so it names a file in the folder and nothing else. */
const COMPANY = /^t_[A-Za-z0-9_-]{6,64}$/;
/** What failed (an alarm's ring, a file another process held) is tried again after 2 seconds, doubling, at most every 5 minutes: never given up. */
const again = (failed: number): number => Math.min(2_000 * 2 ** Math.min(failed, 20), 300_000);

export interface NodeHostOptions {
  dataDir: string;
  /**
   * The very first start, on a folder that holds nothing of a host yet: makes it. Refused on one that does, so it cannot be
   * left on. Without it a folder that is empty, or not there, is refused: a disk that was not mounted looks like that.
   */
  create?: boolean;
  lease: LeaseStore;
  leaseOptions?: LeaseOptions;
  /** The Worker's bindings and settings for its engines; the database is this host's own. */
  env: Omit<HostEnv, "DB">;
  /** What the cloud's database needs before any engine or alarm runs (its migrations). */
  prepare?: (db: D1Like) => Promise<void>;
  /** This machine and its disk are in the EU. Unset: a company placed in the EU is refused (../src/engine/client.ts). */
  inEu?: boolean;
  /** After the lease was lost and every file was closed to the engine. Default: the process ends at once. */
  onLost?: (why: string) => void;
  /** The clock is looked at this often while an alarm is waited for: a machine that slept rings late by no more. */
  alarmCheckMs?: number;
}

interface Live {
  id: string;
  storage: CompanyStorage;
  engine: CompanyEngine;
  timer: ReturnType<typeof setTimeout> | null;
  ringing: boolean;
  /** Its engine was opened here, or it is new: what a crash left without an alarm has one again (../src/engine/object.ts started()). */
  lookedAt: boolean;
  /** To be rung whatever its file says: it was not looked at yet, or its last ring failed. */
  owed: boolean;
  failed: number;
  /** Not before this time (ms since the epoch), after a ring that failed. In memory: a restart rings every company. */
  notBefore: number;
}

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A binding whose every call first has the lease confirmed where it is kept: a host that was taken over asks no bank. */
function confirmed<T extends object>(binding: T, lease: LeaseKeeper): T {
  return new Proxy(binding, {
    get: (t, k) => {
      const v: unknown = Reflect.get(t, k);
      return typeof v === "function" ? async (...a: unknown[]) => { await lease.confirm(); return (v as (...x: unknown[]) => unknown).apply(t, a); } : v;
    },
  });
}

export class NodeHost {
  readonly db: D1Like;
  readonly namespace: EngineNamespace;
  private readonly env: HostEnv;
  private readonly companies = new Map<string, Live>();
  /** The companies whose file another process held at the start: when it is tried again. */
  private readonly held = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly running = new Set<Promise<unknown>>();
  /** Why nothing more is taken in; null while the host runs. */
  private over: string | null = null;
  private readonly list: Database.Database;
  private readonly cloud: Database.Database;

  private constructor(private readonly o: NodeHostOptions, private readonly lease: LeaseKeeper, private readonly Engine: typeof CompanyEngine) {
    const at = (name: string) => join(o.dataDir, name), companies = at("companies");
    const kept = ["host.sqlite", "cloud.sqlite", "companies"].filter((name) => existsSync(at(name)));
    if (o.create && kept.length) throw new LedgerRefused("the data folder", `it was to be made new, and it holds ${kept.join(", ")} already (start it without create)`);
    if (!o.create && !kept.includes("host.sqlite")) throw new LedgerRefused("the data folder", kept.length ? `it holds ${kept.join(", ")} and not the host's own list, so a part of it was lost` : "it is empty, or its disk is not mounted (create makes a new one)");
    mkdirSync(companies, { recursive: true, mode: 0o700 });
    this.list = openLedgerFile(at("host.sqlite"), { name: "the host's own list", known: !o.create });
    let cloud: Database.Database | null = null;
    try {
      this.list.exec("CREATE TABLE IF NOT EXISTS files (name TEXT PRIMARY KEY, made_at TEXT NOT NULL) WITHOUT ROWID");
      cloud = openLedgerFile(at("cloud.sqlite"), { name: "the cloud's database", known: !o.create });
      this.enlist("cloud");
      this.cloud = cloud;
    } catch (e) { cloud?.close(); this.list.close(); throw e; }
    this.db = fileD1(this.cloud, () => { lease.check(); });
    const bindings = Object.entries(o.env).map(([k, v]: [string, unknown]) => [k, typeof v === "object" && v !== null ? confirmed(v, lease) : v]);
    this.env = { ...(Object.fromEntries(bindings) as Omit<HostEnv, "DB">), DB: this.db };
    // One file per company wherever it was placed: this host is in one place.
    const idFromName = (name: string): unknown => name;
    this.namespace = {
      idFromName, ...(o.inEu ? { jurisdiction: () => ({ idFromName }) } : {}),
      get: (id) => ({ call: (tenantId, method, args) => this.call(id, tenantId, method, args) }),
    };
    lease.onLost((why) => {
      logEvent("error", "node_host_lease_lost", { why });
      this.end("this host lost its lease");
      (o.onLost ?? (() => process.exit(1)))(why);
    });
  }

  /** Takes the lease, opens the files and sets every company's alarm; throws, with nothing left open, when it may not run. */
  static async start(o: NodeHostOptions): Promise<NodeHost> {
    // Loaded first: it takes seconds, which are not the lease's.
    const { CompanyEngine } = await import("../src/engine/object.js");
    const lease = await LeaseKeeper.take(o.lease, o.leaseOptions);
    let host: NodeHost | null = null;
    try {
      host = new NodeHost(o, lease, CompanyEngine);
      await o.prepare?.(host.db);
      await host.wake();
      lease.check();
      return host;
    } catch (e) {
      host?.end("this host did not start");
      await lease.release().catch(() => undefined);
      throw e;
    }
  }

  /** Takes in nothing more, waits for what is under way (not longer than graceMs), closes every file, gives the lease back. */
  async stop(graceMs = 20_000): Promise<void> {
    if (this.over) return;
    this.over = "this host is stopping";
    this.quiet();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.allSettled([...this.running]), new Promise((ok) => { timer = setTimeout(ok, graceMs); })]);
    clearTimeout(timer);
    this.end("this host has stopped");
    await this.lease.release();
  }

  /**
   * Every company this host has a file for is opened and looked at. One whose file is refused is said; it stays
   * refused, unless another process only held it: then it is tried again, whether or not anyone calls.
   * Reading a file through takes as long as the file is large, and nothing else runs meanwhile: so the lease is renewed
   * between two of them, and all of them together cannot use it up.
   */
  private async wake(): Promise<void> {
    const names = this.list.prepare("SELECT name FROM files WHERE name <> 'cloud' ORDER BY name").all() as { name: string }[];
    for (const { name } of names) {
      // A store that does not answer for a moment ends nothing yet: the lease runs out by itself.
      try { await this.lease.confirm(); } catch { this.lease.check(); }
      this.openAtStart(name, 0);
    }
  }

  private openAtStart(id: string, failed: number): void {
    try { this.live(id); } catch (e) {
      if (this.over) return;
      const wait = e instanceof LedgerRefused && e.held ? again(failed) : null;
      logEvent("error", "node_host_ledger_refused", { company: id, error: e, again_ms: wait });
      if (wait !== null) this.held.set(id, setTimeout(() => { this.held.delete(id); this.openAtStart(id, failed + 1); }, wait));
    }
  }

  private async call(id: unknown, tenantId: string, method: Parameters<CompanyEngine["call"]>[1], args: unknown[]): Promise<EngineAnswer> {
    if (this.over) return { ok: false, error: `${this.over}; nothing was done` };
    // The object refuses another company too, from its first call on (its pin); here also before that first call.
    if (id !== tenantId) return { ok: false, error: "this engine is another company's" };
    let run: Promise<EngineAnswer> | null = null;
    try {
      // Copied both ways, as across a Durable Object's stub: neither side can change what the other holds.
      run = this.live(tenantId).engine.call(tenantId, method, structuredClone(args));
      this.running.add(run);
      return structuredClone(await run);
    } catch (e) {
      return { ok: false, error: words(e) };
    } finally { if (run) this.running.delete(run); }
  }

  /** The company's one object, its file opened on first use. A file that is refused is looked at again on the next call. */
  private live(id: string): Live {
    const had = this.companies.get(id);
    if (had) return had;
    if (typeof id !== "string" || !COMPANY.test(id)) throw new Error("not a company's id; nothing was opened");
    this.lease.check();
    const name = `the ledger of ${id}`;
    const db = openLedgerFile(join(this.o.dataDir, "companies", `${id}.sqlite`), { name, known: this.isListed(id) });
    let storage: CompanyStorage, isNew: boolean;
    try {
      const pinned = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'do_state'").get() ? db.prepare("SELECT value FROM do_state WHERE key = 'tenant'").pluck().get() : undefined;
      if (pinned !== undefined && pinned !== id) throw new LedgerRefused(name, "it is another company's");
      // Nobody's yet, or wiped: there is nothing in it to look at.
      isNew = pinned === undefined;
      this.enlist(id);
      storage = new CompanyStorage(db, () => { this.lease.check(); }, name);
    } catch (e) { db.close(); throw e; }
    const live: Live = { id, storage, engine: new this.Engine({ storage }, this.env), timer: null, ringing: false, lookedAt: isNew, owed: !isNew, failed: 0, notBefore: 0 };
    storage.onAlarm = () => { this.arm(live); };
    this.companies.set(id, live);
    this.arm(live);
    return live;
  }

  private isListed(name: string): boolean { return this.list.prepare("SELECT 1 FROM files WHERE name = ?").get(name) !== undefined; }
  private enlist(name: string): void { this.list.prepare("INSERT INTO files (name, made_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING").run(name, new Date().toISOString()); }

  /** Waits for the company's alarm as its file has it now, or for the ring it is owed. Never throws. */
  private arm(live: Live): void {
    if (live.timer) clearTimeout(live.timer);
    live.timer = null;
    if (this.over || live.ringing) return;
    let at: number | null;
    try { at = live.storage.alarmAt(); } catch (e) {
      // Closed, or its file failed: the next start looks at it. Anything else passes.
      if (!live.storage.open) return;
      this.failed(live, "node_host_alarm_not_read", e);
      at = null;
    }
    // Sooner than owed only where the object asked for that itself, and not at once, over and over.
    const due = live.owed ? (at !== null && at > Date.now() ? Math.min(at, live.notBefore) : live.notBefore) : at;
    if (due === null) return;
    const wait = Math.min(Math.max(0, due - Date.now()), this.o.alarmCheckMs ?? 30_000);
    live.timer = setTimeout(() => { if (Date.now() < due) this.arm(live); else void this.ring(live); }, wait);
  }

  /** Rings it, one at a time per company. Its row goes only when the object answered: a host that dies during it rings again. */
  private async ring(live: Live): Promise<void> {
    live.ringing = true;
    const run = (async () => {
      try {
        const at = live.storage.alarmAt(), sets = live.storage.alarmSets, now = Date.now();
        await this.lookAt(live);
        await live.engine.alarm();
        // One the object set meanwhile stands, and so does one that was not due yet.
        if (live.storage.alarmSets === sets && at !== null && at <= now) await live.storage.deleteAlarm();
        live.owed = false; live.failed = 0; live.notBefore = 0;
      } catch (e) { this.failed(live, "node_host_alarm_failed", e); }
    })();
    this.running.add(run);
    await run;
    this.running.delete(run);
    live.ringing = false;
    this.arm(live);
  }

  /** It is rung again, later each time, for as long as the host runs and its file answers; nothing has to be written for that. */
  private failed(live: Live, event: string, error: unknown): void {
    if (this.over) return;
    logEvent("error", event, { company: live.id, error });
    live.owed = true;
    live.notBefore = Date.now() + again(live.failed++);
  }

  /**
   * Opens the company's engine once. Its object then keeps a time again for every payment that waits, is stuck or is open
   * at the bank (started()), also where a kill came between the write that took the alarm away and the one that kept the
   * time: a Durable Object writes both at once, this host one after the other. A closed company's own alarm() opens it.
   */
  private async lookAt(live: Live): Promise<void> {
    if (live.lookedAt) return;
    const state = await companyState(d1Sql(this.db), live.id);
    if (state === "unreadable") throw new Error("whether this company is open could not be read");
    if (state === "open") {
      const answer = await live.engine.call(live.id, "status", []);
      if (!answer.ok) throw new Error(answer.error);
    }
    live.lookedAt = true;
  }

  private quiet(): void {
    for (const timer of this.held.values()) clearTimeout(timer);
    this.held.clear();
    for (const live of this.companies.values()) if (live.timer) { clearTimeout(live.timer); live.timer = null; }
  }

  private end(why: string): void {
    this.over = why;
    this.quiet();
    for (const live of this.companies.values()) live.storage.close(why);
    this.cloud.close();
    this.list.close();
  }
}
