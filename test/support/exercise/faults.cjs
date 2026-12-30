/* global require, process, setTimeout, setInterval, clearInterval */
/* eslint-disable @typescript-eslint/no-require-imports -- a CommonJS preload, loaded by node --require without a transform */
// In the server's own process, for the exercise (../../../scripts/azure-exercise.ts): makes happen what cannot be asked for from
// outside, and measures what cannot be seen from there. The server's code is the built one; this stands around SQLite, the files
// and the made-up bank. It does nothing until it is told: the exercise writes EXERCISE_DIR/command.json and sends SIGUSR2; when the
// command is taken in, its number stands in EXERCISE_DIR/taken.
//   crash     { company, sha, at }   the process kills itself (SIGKILL) at the at-th step from now of that company's payment. A step
//                                    is a write of that company that reached the disk, in its own ledger or the cloud's database, or
//                                    one of the two moments at the bank: asked and nothing done yet, done and not answered yet
//   disk      "full" | "free"        (EXERCISE_DISK=full: from its first moment on) no database can grow any more (SQLite's own page limit, so its own error and rollback) and no
//                                    file can be made; or there is room again
//   refuse    { company, at }        the at-th write from now into that company's ledger fails as a broken disk's does, once
//   bank      { sha: how }           how the bank answers the transfer with those signed terms, once:
//                                    late: after some seconds. twice: the question reaches it twice, and the second answer is what
//                                    comes back. lost: it pays, and the answer is lost. unheard: the question is lost. silent: it pays
//                                    and never answers
//   measure   "start" | "read"       the longest time the process stood still, and its memory, into EXERCISE_DIR/measured.json
// The made-up bank lives in the server and forgets what it had not written down when the process dies. A real one does not. So what it
// took in is written to EXERCISE_BANK at that moment, one line each, by nobody else and never changed; and the bank reads it back.
"use strict";
const fs = require("node:fs"), { basename, dirname, join } = require("node:path"), { monitorEventLoopDelay } = require("node:perf_hooks");
const { EXERCISE_DIR: dir, EXERCISE_BANK: book } = process.env, ahead = Number(process.env.EXERCISE_AHEAD_MS ?? 0), Then = Date;
if (ahead) globalThis.Date = class extends Then { constructor(...a) { if (a.length) super(...a); else super(Then.now() + ahead); } static now() { return Then.now() + ahead; } };

const Database = require(join(dirname(process.argv[1]), "node_modules/better-sqlite3"));
const probe = new Database(":memory:"), Statement = Object.getPrototypeOf(probe.prepare("SELECT 1"));
probe.close();
const { run, all, get } = Statement, { exec, pragma } = Database.prototype;
const MOST = 4_294_967_294, WRITES = /^\s*(?:INSERT|UPDATE|DELETE|REPLACE)\b/i;

let crash = null, refuse = null, full = process.env.EXERCISE_DISK === "full", bank = {};
/** Each open database, and what was written in its transaction under way. */
const open = new Map();
const seen = (db) => {
  if (open.has(db)) return open.get(db);
  const d = { name: basename(db.name), wrote: [] };
  open.set(db, d);
  if (full && d.name) limit(db);
  return d;
};
const limit = (db) => { if (db.open && !db.memory) pragma.call(db, `max_page_count = ${full ? pragma.call(db, "page_count", { simple: true }) : MOST}`); };

const step = (what) => {
  if (!crash || --crash.at > 0) return;
  fs.writeFileSync(join(dir, "died.json"), JSON.stringify({ after: what }));
  process.kill(process.pid, "SIGKILL");
};
const tableOf = (sql) => /^\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|UPDATE|DELETE\s+FROM|REPLACE\s+INTO)\s+["`]?(\w+)/i.exec(sql)?.[1] ?? "?";
/** One statement that wrote: a step at once, or with its transaction when that is kept. */
const wrote = (db, sql, args) => {
  const d = seen(db);
  if (crash && (d.name === `${crash.company}.sqlite` || (d.name === "cloud.sqlite" && args.flat().includes(crash.company)))) d.wrote.push(`${d.name === "cloud.sqlite" ? "cloud: " : ""}${tableOf(sql)}`);
  if (!db.inTransaction) kept(d);
};
const kept = (d) => { const what = [...new Set(d.wrote)]; d.wrote = []; if (what.length) step(what.join(", ")); };
const before = (db, sql) => {
  if (!refuse || seen(db).name !== `${refuse.company}.sqlite` || !WRITES.test(sql) || --refuse.at > 0) return;
  refuse = null;
  fs.writeFileSync(join(dir, "refused.json"), JSON.stringify({ at: tableOf(sql) }));
  throw new Database.SqliteError("disk I/O error", "SQLITE_IOERR_WRITE");
};
const ended = (db, sql) => { if (/^\s*COMMIT\b/i.test(sql)) kept(seen(db)); else if (/^\s*ROLLBACK\s*$/i.test(sql)) seen(db).wrote = []; };
Statement.run = function (...a) { before(this.database, this.source); const out = run.apply(this, a); if (WRITES.test(this.source)) { if (out.changes) wrote(this.database, this.source, a); } else ended(this.database, this.source); return out; };
Statement.all = function (...a) { before(this.database, this.source); const out = all.apply(this, a); if (out.length && WRITES.test(this.source)) wrote(this.database, this.source, a); return out; };
Statement.get = function (...a) { before(this.database, this.source); const out = get.apply(this, a); if (out !== undefined && WRITES.test(this.source)) wrote(this.database, this.source, a); return out; };
Database.prototype.exec = function (sql) { seen(this); const out = exec.call(this, sql); ended(this, sql); return out; };
Database.prototype.pragma = function (...a) { seen(this); return pragma.apply(this, a); };

const files = fs.promises.open;
fs.promises.open = async (path, flags, ...more) => {
  if (full && /[wa]/.test(String(flags))) throw Object.assign(new Error("ENOSPC: no space left on device, open"), { code: "ENOSPC", errno: -28 });
  return files(path, flags, ...more);
};
require("node:module").syncBuiltinESMExports();

const took = () => (fs.existsSync(book) ? fs.readFileSync(book, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
/** The error Purser's code knows a real bank's answers by. */
let BankError = null;
/** Called by the built server with two of its classes as they are made: its made-up bank, and that error (./lane.ts puts the calls there). */
globalThis.exerciseClass = (Class) => {
  if (Class.name === "AirwallexError") { BankError = Class; return; }
  const own = Class.prototype;
  /** A transfer it took in and forgot when the process died: a bank outside would know it. */
  const remember = (it, requestId) => {
    if (it.transfers.some((t) => t.requestId === requestId)) return;
    const line = took().find((l) => l.transfer.requestId === requestId);
    if (!line) return;
    const t = line.transfer, b = it.balOf(t.currency), cents = t.amountCents + (t.fee?.cents ?? 0);
    b.availableCents -= cents; b.reservedCents += cents;
    it.n = Math.max(it.n, Number(/\d+$/.exec(t.id)?.[0] ?? 0));
    it.transfers.push({ ...t });
  };
  for (const name of ["createTransfer", "createPayoutTransfer"]) {
    const make = own[name];
    own[name] = async function (t) {
      const mine = crash && crash.sha === t.approvalSha256, how = bank[t.approvalSha256];
      delete bank[t.approvalSha256];
      remember(this, t.requestId);
      if (this.transfers.some((x) => x.requestId === t.requestId)) fs.appendFileSync(`${book}.again`, `${t.requestId}\n`);
      if (mine) step("the bank is asked, and has done nothing yet");
      // The bank's own way to lose an answer, so the error is the one Purser's code knows from a real line that broke.
      if (how === "lost" || how === "unheard") this.loseNextTransferAnswer = true;
      const had = this.transfers.length;
      let made, lost = null;
      try { made = await make.call(this, t); } catch (e) { if (this.transfers.length === had) throw e; lost = e; made = this.transfers.at(-1); }
      if (how === "unheard") {
        const b = this.balOf(made.currency), cents = made.amountCents + (made.fee?.cents ?? 0);
        this.transfers.pop(); b.availableCents += cents; b.reservedCents -= cents;
        throw lost;
      }
      fs.appendFileSync(book, `${JSON.stringify({ at: new Date().toISOString(), pid: process.pid, transfer: made })}\n`);
      if (mine) step("the bank has paid, and has not answered yet");
      if (lost) throw lost;
      if (how === "late") await wait(3_000);
      if (how === "silent") await new Promise(() => undefined);
      // In the words of the bank it stands for, as recorded on 20 November 2026 (src/airwallex/routedRail.ts).
      if (how === "twice") throw new BankError(400, "duplicate_request_id", { code: "duplicate_request_id", details: { id: made.id } }, "/transfers/create");
      return made;
    };
  }
  for (const name of ["findTransferByRequestId", "findTransferByRequestIdStrict"]) {
    const find = own[name];
    own[name] = async function (requestId) { remember(this, requestId); return find.call(this, requestId); };
  }
};

let still = null, most = 0, sampler = null;
const orders = {
  crash: (c) => { crash = c; for (const d of open.values()) d.wrote = []; },
  refuse: (c) => { refuse = c; },
  disk: (c) => { full = c === "full"; for (const db of open.keys()) if (db.open) limit(db); else open.delete(db); },
  bank: (c) => { bank = { ...bank, ...c }; },
  measure: (c) => {
    if (c === "start") {
      still?.disable(); clearInterval(sampler);
      still = monitorEventLoopDelay({ resolution: 10 }); still.enable(); most = 0;
      sampler = setInterval(() => { most = Math.max(most, process.memoryUsage.rss()); }, 100); sampler.unref();
    } else fs.writeFileSync(join(dir, "measured.json"), JSON.stringify({ still_ms: Math.round(still.max / 1e6), still_p99_ms: Math.round(still.percentile(99) / 1e6), memory_mb: Math.round(Math.max(most, process.memoryUsage.rss()) / 1e6) }));
  },
};
process.on("SIGUSR2", () => {
  const { n, ...what } = JSON.parse(fs.readFileSync(join(dir, "command.json"), "utf8"));
  for (const [k, v] of Object.entries(what)) orders[k](v);
  fs.writeFileSync(join(dir, "taken"), String(n));
});
