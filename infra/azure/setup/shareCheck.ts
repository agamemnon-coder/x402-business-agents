// Is the file share good enough for ledgers with payments in them? Run once on the real share, from two containers at the
// same time, before the server is ever started on it (infra/azure/jobs.bicep, .github/workflows/azure-deploy.yml). It uses the
// server's own code: the same way to open a ledger, the same lease, and the real engine with a payment the CFO signed. Made-up
// company, a stand-in for the bank, test money.
//
//   mount     what is mounted there, and how
//   commits   a process that writes is killed at a random moment, many times: each commit it had been told of is there
//             afterwards, and nothing is damaged. That alone proves little: a process that ends closes its files, and that sends
//             to the share what was still in the machine's memory
//   sent      so a process that writes is frozen instead, and while it stands still, its files open, the other container copies
//             the ledger and its journal: each commit it had been told of is in the copy, so it had left the machine by then
//   lock      a ledger one process has open is refused to another container; once that process is killed it opens
//   lease     the holder is frozen, the other container takes the lease over; woken up, the holder ends itself after
//             at most the one write it was in. Until then its ledger stays locked
//   payment   a process stands still at the bank, before the bank took the payment in and after: the other container finds the
//             row SUBMITTING while it stands there. Then it is killed, and the other container pays, in all, once
//
// Passed: exit 0, and the server's folder is made on the share. Failed: 1, and the share is not to be used. Everything passed, but both containers were on one machine: 3.
// What it cannot show: a power cut at the share's own servers, or a machine that disappears together with its lock (docs/azure.md).
//
//   node share-check.mjs <folder on the share>           one of the two; each finds the other through the folder
//   node share-check.mjs <folder> --alone                both of them in one process (the tests, a disk of this machine)
import { spawn, type ChildProcess } from "node:child_process";
import { randomInt } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { blobLease } from "../../../cloud/node-host/blobLease.js";
import { NodeHost } from "../../../cloud/node-host/host.js";
import { LeaseKeeper, type LeaseStore } from "../../../cloud/node-host/lease.js";
import { openLedgerFile } from "../../../cloud/node-host/ledgerFile.js";
import { localLease } from "../../../cloud/node-host/localLease.js";
import { managedIdentity } from "../../../cloud/node-host/managedIdentity.js";
import { engineStubs } from "../../../cloud/src/engine/client.js";
import { giveFolder, SERVER } from "./serverFolder.js";
import { CO, envOf, KeptBank, seedCloud, signedAndWaiting } from "../../../test/support/nodeHostWorld.js";

type Said = Record<string, unknown>;
const env = process.env;
/** Fewer and shorter in the tests. */
const ROUNDS = Number(env.CHECK_ROUNDS ?? 30), FROZEN = Number(env.CHECK_FROZEN ?? 10), PATIENCE_MS = Number(env.CHECK_PATIENCE_MS ?? 300_000);
/** The shortest a blob's lease can be. */
const LEASE_MS = Number(env.CHECK_LEASE_MS ?? 15_000);
const say = (part: string, more: Said): void => { writeSync(1, `${JSON.stringify({ event: "share_check", part, ...more })}\n`); };
const words = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 300);
const must = (ok: boolean, why: string): void => { if (!ok) throw new Error(why); };

/** The lease where the server keeps its own, on a blob beside it; without a blob, in a file (the tests). */
function leaseStore(dir: string): LeaseStore {
  const url = env.PURSER_LEASE_BLOB;
  return url ? blobLease({ url, token: managedIdentity({ resource: "https://storage.azure.com/", clientId: env.PURSER_LEASE_IDENTITY ?? "" }) }) : localLease(join(dir, "lease"));
}

// ---- The processes that are killed or frozen. Each says on its output what it has been told is done.

/** At once and whole: a line that is out was said before the process can be killed. A full pipe is waited for. */
const line = (s: string | number): void => {
  for (let rest = Buffer.from(`${s}\n`); rest.length;) try { rest = rest.subarray(writeSync(1, rest)); } catch (e) { if ((e as { code?: string }).code !== "EAGAIN") throw e; }
};
const ledger = (path: string, known: boolean) => {
  const db = openLedgerFile(path, { name: "the ledger", known });
  db.exec("CREATE TABLE IF NOT EXISTS payouts (n INTEGER PRIMARY KEY, status TEXT NOT NULL, terms TEXT NOT NULL)");
  const put = db.prepare("INSERT INTO payouts (n, status, terms) VALUES (?, 'SUBMITTING', ?)");
  return { db, put: (n: number) => { put.run(n, "x".repeat(700)); } };
};
const highest = (path: string): { rows: number; last: number } => {
  const { db } = ledger(path, true);
  try { return db.prepare("SELECT count(*) AS rows, coalesce(max(n), 0) AS last FROM payouts").get() as { rows: number; last: number }; } finally { db.close(); }
};

const RealDate = Date;
let shift = 0;
/** The date the payment needs, running on; the lease and the lock run on the machine's own clock. */
function dateIs(at: number): void {
  shift = at - RealDate.now();
  globalThis.Date = class extends RealDate {
    constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(RealDate.now() + shift); }
    static override now(): number { return RealDate.now() + shift; }
  } as DateConstructor;
}
/** Each with a lease of its own: the lease has its own part of this check, and the killed host's would be waited for. */
const hostOn = (dir: string, bank: KeptBank, more: Partial<Parameters<typeof NodeHost.start>[0]> = {}) => NodeHost.start({
  dataDir: join(dir, "data"), lease: localLease(join(dir, `host-${process.pid}.lease`), () => RealDate.now()), env: envOf(bank), alarmCheckMs: 50,
  leaseOptions: { clock: { wall: () => RealDate.now(), steady: () => performance.now() } }, ...more,
});

const CHILD: Record<string, (path: string, arg: string) => void | Promise<void>> = {
  write: (path) => { const l = ledger(path, false); for (let n = 1; ; n++) { l.put(n); line(n); } },
  // As the server's user: may it write in the folder it is given?
  probe: (dir) => { const at = join(dir, ".probe"); writeFileSync(at, "", { flush: true }); rmSync(at); line("WRITES"); },
  // Used again and again, or the memory clean-up would close the file and let its lock go.
  hold: (path) => { const l = ledger(path, false); line("HOLDS"); setInterval(() => l.db.open, 1_000); },
  leased: async (path) => {
    const keeper = await LeaseKeeper.take(leaseStore(dirname(path)), { ttlMs: LEASE_MS }), l = ledger(path, false);
    keeper.onLost(() => { process.exit(7); });
    for (let n = 1; ; n++) { keeper.check(); l.put(n); line(n); await wait(50); }
  },
  // A company up to a payment the CFO signed, which waits in its cancel window.
  sign: async (dir) => {
    dateIs(RealDate.parse("2026-12-22T09:00:00Z"));
    const host = await hostOn(dir, new KeptBank(join(dir, "bank.json")), { create: true, prepare: seedCloud });
    const { until } = await signedAndWaiting(engineStubs(host.namespace)(CO), (ms) => { shift += ms; });
    await host.stop();
    line(RealDate.parse(until));
  },
  // The window is over: the alarm pays, and at the bank this process stands still.
  pay: async (dir, arg) => {
    const [at, due] = arg.split(",");
    dateIs(Number(due) + 1_000);
    const bank = new KeptBank(join(dir, "bank.json"));
    bank.create = async (when) => { if (when === at) { line("AT THE BANK"); await new Promise(() => undefined); } };
    await hostOn(dir, bank);
  },
  // The next host: three hours go by, a minute at a time.
  finish: async (dir, due) => {
    dateIs(Number(due) + 120_000);
    const bank = new KeptBank(join(dir, "bank.json")), host = await hostOn(dir, bank);
    for (let i = 0; i < 180; i++) { shift += 60_000; await wait(60); }
    await host.stop();
    line(`END ${JSON.stringify({ creates: bank.fake.creates, transfers: bank.fake.transfers.map((t) => ({ id: t.id, request_id: t.request_id })), payouts: payouts(dir) })}`);
  },
};
type Payout = { status: string; transfer_id: string | null; request_id: string };
function payouts(dir: string): Payout[] {
  const db = openLedgerFile(join(dir, "data", "companies", `${CO}.sqlite`), { name: "the company's ledger", known: true });
  try { return db.prepare("SELECT status, transfer_id, request_id FROM transfers").all() as Payout[]; } finally { db.close(); }
}

const SELF = resolve(process.argv[1]!);
const children = new Set<ChildProcess>();
interface Child { p: ChildProcess; lines: string[]; gone: Promise<{ code: number | null; signal: string | null }>; until(what: RegExp): Promise<string> }
function child(mode: string, path: string, arg = "", user?: { uid: number; gid: number }): Child {
  const p = spawn(process.execPath, [...process.execArgv, SELF, `--${mode}`, path, arg], { stdio: ["ignore", "pipe", "pipe"], ...user });
  children.add(p);
  let text = "", errors = "";
  const lines: string[] = [];
  p.stdout.on("data", (b: Buffer) => { const all = (text + b.toString()).split("\n"); text = all.pop()!; lines.push(...all); });
  p.stderr.on("data", (b: Buffer) => { errors = (errors + b.toString()).slice(-600); });
  const gone = new Promise<{ code: number | null; signal: string | null }>((ok) => { p.on("close", (code, signal) => { children.delete(p); ok({ code, signal }); }); });
  return {
    p, lines, gone,
    until: async (what) => {
      for (const by = Date.now() + PATIENCE_MS; Date.now() < by && p.exitCode === null; await wait(20)) { const l = lines.find((x) => what.test(x)); if (l !== undefined) return l; }
      const l = lines.find((x) => what.test(x));
      if (l !== undefined) return l;
      throw new Error(`the process ${mode} did not get there: ${errors}`);
    },
  };
}
async function kill(c: Child): Promise<void> { c.p.kill("SIGKILL"); must((await c.gone).signal === "SIGKILL", "a process ended before it was killed"); }

// ---- What the two containers tell each other, through files on the share.

class Talk {
  constructor(private readonly dir: string, readonly me: "first" | "second") {}
  tell(name: string, what: Said = {}): void {
    const at = join(this.dir, `${this.me}-${name}.json`);
    writeFileSync(`${at}.part`, JSON.stringify(what), { flush: true });
    renameSync(`${at}.part`, at);
  }
  async hear(name: string): Promise<Said> {
    const other = this.me === "first" ? "second" : "first", at = `${other}-${name}.json`, beat = join(this.dir, `.${this.me}`);
    for (const by = Date.now() + PATIENCE_MS; Date.now() < by; await wait(200)) {
      // A client of a share remembers a folder for up to a minute, unless it changes something in it itself.
      writeFileSync(beat, ""); rmSync(beat);
      const names = readdirSync(this.dir);
      if (names.includes(at)) return JSON.parse(readFileSync(join(this.dir, at), "utf8")) as Said;
      if (names.includes(`${other}-failed.json`)) throw new Error("the other container failed; its own lines say at what");
    }
    throw new Error(`the other container did not say "${name}" in time`);
  }
}

// ---- The first container: what is written, held and killed.

function mount(folder: string): Said {
  // "<device> <folder> <type> <options> 0 0"; the longest folder that this one lies in. The device names the account: left out.
  const at = readFileSync(env.CHECK_MOUNTS ?? "/proc/self/mounts", "utf8").split("\n").map((l) => l.split(" ")).filter((m) => m[1] === "/" || folder === m[1] || folder.startsWith(`${m[1]}/`)).sort((a, b) => b[1]!.length - a[1]!.length)[0]!;
  const options = at[3]!.split(",").filter((o) => !/addr=/.test(o));
  if (env.CHECK_EXPECTS_NFS === "yes") {
    // With how it is mounted behind it: without that nobody knows which option to ask Azure for.
    const how = ` (${options.join(",")})`;
    must(at[2] === "nfs4", `it is mounted as ${at[2]}, not as nfs4`);
    must(!options.includes("soft") && !options.includes("softerr"), `it is mounted soft: a write that is not answered in time is given up${how}`);
    must(!options.some((o) => /^local_lock=(?!none)/.test(o)), `its locks are kept on this machine only${how}`);
  }
  return { type: at[2], options: options.join(",") };
}

async function first(dir: string, t: Talk, folder: string): Promise<void> {
  say("mount", { ok: true, ...mount(folder) });

  let commits = 0;
  for (let i = 1; i <= ROUNDS; i++) {
    const path = join(dir, `commits-${i}.sqlite`), c = child("write", path);
    await c.until(/^1$/);
    await wait(randomInt(1, 120));
    await kill(c);
    commits += c.lines.length;
    survived(path, Number(c.lines.at(-1)));
  }
  say("commits", { ok: true, killed: ROUNDS, commits });

  for (let i = 1; i <= FROZEN; i++) {
    // Shorter than the seconds after which a machine sends what is in its memory by itself.
    const c = child("write", join(dir, `sent-${i}.sqlite`));
    await c.until(/^1$/);
    await wait(randomInt(50, 1_000));
    c.p.kill("SIGSTOP");
    await wait(200);
    t.tell(`frozen-${i}`, { last: Number(c.lines.at(-1)) });
    await t.hear(`copied-${i}`);
    await kill(c);
  }

  const holder = child("hold", join(dir, "held.sqlite"));
  await holder.until(/HOLDS/);
  t.tell("holds");
  await t.hear("refused");
  await kill(holder);
  t.tell("let-go");
  await t.hear("opened");

  const leased = child("leased", join(dir, "leased.sqlite"));
  await leased.until(/^10$/);
  t.tell("leased");
  await wait(LEASE_MS / 10);
  leased.p.kill("SIGSTOP");
  await wait(200);
  const written = Number(leased.lines.at(-1));
  t.tell("frozen");
  await t.hear("took-over");
  leased.p.kill("SIGCONT");
  const { code } = await leased.gone;
  must(code === 7, `the holder that was woken up did not end itself (exit ${code})`);
  // It can be frozen between its look at the lease and its write: that one write is let through, and the lock on the file is
  // why it does no harm. A second one is not.
  const last = Number(leased.lines.at(-1));
  must(last <= written + 1, "the holder wrote on after another had the lease");
  t.tell("ended", { last });
  await t.hear("read-leased");

  const signed = join(dir, "signed");
  mkdirSync(signed);
  const due = await child("sign", signed).until(/^\d+$/);
  for (const at of ["before", "after"]) {
    const of = join(dir, `paid-${at}`);
    bring(signed, of);
    const c = child("pay", of, `${at},${due}`);
    await c.until(/AT THE BANK/);
    t.tell(`at-the-bank-${at}`, { due });
    await t.hear(`seen-${at}`);
    await kill(c);
    t.tell(`killed-${at}`);
    await t.hear(`paid-${at}`);
  }
}

/** Every commit the process was told of is there, no number is missing, and at most the one it was writing came after. */
function survived(path: string, last: number, when = " after a kill"): void {
  const now = highest(path);
  must(now.last >= last, `${last - now.last} commits are gone${when}`);
  must(now.rows === now.last && now.last <= last + 1, `the rows${when} are not the ones that were written`);
}

// ---- The second container: what it finds, with nothing of it in memory.

async function opens(path: string, known: boolean): Promise<number> {
  const from = Date.now();
  for (;;) {
    try { ledger(path, known).db.close(); return Date.now() - from; } catch (e) {
      if (!/another process holds it/.test(words(e)) || Date.now() - from > PATIENCE_MS) throw e;
      await wait(250);
    }
  }
}
function refused(path: string, when: string): void {
  let why = "";
  try { ledger(path, true).db.close(); } catch (e) { why = words(e); }
  must(/another process holds it/.test(why), `${when}, the ledger was not refused as held by another${why ? `: ${why}` : ": it opened"}`);
}

/** A folder as this machine reads it from the share: each file opened anew and read to its end, as SQLite reads it. */
function bring(from: string, to: string): void {
  for (const e of readdirSync(from, { recursive: true, withFileTypes: true })) {
    const at = join(e.parentPath, e.name), there = join(to, relative(from, at));
    if (e.isDirectory()) mkdirSync(there, { recursive: true });
    else { mkdirSync(dirname(there), { recursive: true }); writeFileSync(there, readFileSync(at), { flush: true }); }
  }
}
/** What this machine finds in a ledger the other one has open: whether it opens, and if not, what is wrong with its bytes. */
function found(of: string, copy: string): { rows: Payout[] | null; more: Said } {
  const file = join("data", "companies", `${CO}.sqlite`);
  try { return { rows: payouts(copy), more: {} }; } catch (e) {
    const b = readFileSync(join(copy, file)), pages = b.length >= 32 ? b.readUInt32BE(28) : 0;
    let zero = 0;
    for (let at = 0; at < b.length; at += 4096) if (b.subarray(at, at + 4096).every((x) => x === 0)) zero++;
    return { rows: null, more: { why: words(e), code: String((e as { cause?: { code?: unknown } }).cause?.code ?? "none"), bytes: b.length, bytes_on_share: statSync(join(of, file)).size, bytes_by_header: pages * 4096, empty_pages: zero } };
  }
}

async function second(dir: string, t: Talk): Promise<void> {
  for (let i = 1; i <= FROZEN; i++) {
    const last = Number((await t.hear(`frozen-${i}`)).last), from = join(dir, `sent-${i}.sqlite`), copy = join(dir, `copied-${i}.sqlite`);
    must(existsSync(from), "nothing of a ledger had left the machine that wrote it, though it was told that its commits are done");
    copyFileSync(from, copy);
    // The journal of a write that was under way belongs to it: without it the copy is no ledger.
    if (existsSync(`${from}-journal`)) copyFileSync(`${from}-journal`, `${copy}-journal`);
    survived(copy, last, " that had not left the machine that wrote them");
    t.tell(`copied-${i}`);
  }
  say("sent", { ok: true, frozen: FROZEN });

  await t.hear("holds");
  refused(join(dir, "held.sqlite"), "while another container has it open");
  t.tell("refused");
  await t.hear("let-go");
  say("lock", { ok: true, opened_after_ms: await opens(join(dir, "held.sqlite"), true) });
  t.tell("opened");

  await t.hear("leased");
  const store = leaseStore(dir);
  must(await store.acquire(LEASE_MS) === null, "the lease was given to a second host while the first had it");
  await t.hear("frozen");
  const from = Date.now();
  let mine = await store.acquire(LEASE_MS);
  for (; mine === null; mine = await store.acquire(LEASE_MS)) { must(Date.now() - from < PATIENCE_MS, "the lease of a frozen host was never over"); await wait(250); }
  refused(join(dir, "leased.sqlite"), "while the frozen host has it open");
  const after = Date.now() - from;
  t.tell("took-over");
  const { last } = await t.hear("ended");
  await store.release(mine);
  await opens(join(dir, "leased.sqlite"), true);
  must(highest(join(dir, "leased.sqlite")).last === Number(last), "the ledger of the frozen host holds something else than it wrote before");
  say("lease", { ok: true, taken_over_after_ms: after });
  t.tell("read-leased");

  for (const at of ["before", "after"]) {
    const of = join(dir, `paid-${at}`), copy = join(dir, `left-${at}`), { due } = await t.hear(`at-the-bank-${at}`);
    // A copy, while the process still stands at the bank: opening the file itself would be refused, and later prove less.
    bring(of, copy);
    const first = found(of, copy);
    if (!first.rows) {
      // It failed; whether it is right a while later tells a file that is broken from one that this machine saw too early.
      say("read", { ok: false, at, ...first.more });
      for (const after of [1_000, 10_000]) { await wait(after); rmSync(copy, { recursive: true, force: true }); bring(of, copy); const again = found(of, copy); say("read_again", { ok: again.rows !== null, at, waited_ms: after, ...again.more }); }
      throw new Error(String(first.more.why));
    }
    // The system's own way to copy a folder in one call, which gave a damaged ledger here on 30 Dec 2026. Told, and no part of the verdict: the server never copies a ledger so.
    cpSync(of, `${copy}-by-call`, { recursive: true });
    const call = found(of, `${copy}-by-call`);
    say("copy_call", { ok: call.rows !== null, at, ...call.more });
    const [left, ...others] = first.rows;
    must(others.length === 0 && left?.status === "SUBMITTING" && left.transfer_id === null, `at the bank, ${at} it took the payment in: the payout row was not on the share as SUBMITTING`);
    t.tell(`seen-${at}`);
    await t.hear(`killed-${at}`);
    const end = JSON.parse((await child("finish", of, String(due)).until(/^END /)).slice(4)) as { creates: number; transfers: { id: string; request_id: string }[]; payouts: Payout[] };
    const [made] = end.transfers, [row] = end.payouts;
    must(end.creates === 1 && end.transfers.length === 1, `killed ${at} the bank took it in: the bank was asked ${end.creates} times`);
    must(end.payouts.length === 1 && row!.transfer_id === made!.id && row!.request_id === made!.request_id && !/SUBMITTING|FAILED|CANCELLED/.test(row!.status), `killed ${at} the bank took it in: the ledger does not say what the bank did`);
    t.tell(`paid-${at}`);
  }
  say("payment", { ok: true, killed_at_the_bank: 2, paid_each: 1 });
}

/**
 * Only a share that passed gets the server's folder on it, empty and the server's own (./serverFolder.ts). Without
 * it the server's first start has no place to write, so a share that was not checked cannot be started on by mistake.
 */
async function handOver(folder: string, run: string): Promise<void> {
  const to = join(folder, "purser");
  giveFolder(to);
  await child("probe", to, "", SERVER).until(/WRITES/);
  rmSync(run, { recursive: true, force: true });
  say("server_folder", { ok: true });
}

async function check(folder: string, alone: boolean): Promise<number> {
  const run = `run-${(env.CONTAINER_APP_JOB_EXECUTION_NAME ?? "alone").replace(/[^A-Za-z0-9-]/g, "")}`, dir = join(folder, run), talk = join(dir, "said");
  mkdirSync(talk, { recursive: true });
  const role = async (me: "first" | "second"): Promise<number> => {
    const t = new Talk(talk, me);
    try {
      const boot = alone ? me : readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
      t.tell("hello", { boot });
      const sameMachine = alone || (await t.hear("hello")).boot === boot;
      if (me === "first") await first(dir, t, folder); else await second(dir, t);
      t.tell("done");
      await t.hear("done");
      say("verdict", { passed: true, by: me, machines: sameMachine ? 1 : 2 });
      if (alone) return 0;
      if (sameMachine) return 3;
      if (me === "first") await handOver(folder, dir);
      return 0;
    } catch (e) {
      t.tell("failed");
      say("verdict", { passed: false, by: me, why: words(e) });
      return 1;
    } finally { for (const c of children) if (!alone) c.kill("SIGKILL"); }
  };
  if (alone) {
    const codes = await Promise.all([role("first"), role("second")]);
    for (const c of children) c.kill("SIGKILL");
    return Math.max(...codes);
  }
  // Of the two, the one that makes this folder is the first.
  let me: "first" | "second" = "first";
  try { mkdirSync(join(dir, "first")); } catch (e) { if ((e as { code?: string }).code !== "EEXIST") throw e; me = "second"; }
  return role(me);
}

const [what, path, arg] = process.argv.slice(2);
const mode = what?.startsWith("--") ? CHILD[what.slice(2)] : undefined;
// The migrations lie beside the program, by the path they have in the repository.
if (existsSync(join(dirname(SELF), "cloud/migrations"))) process.chdir(dirname(SELF));
if (mode && path) await mode(path, arg ?? "");
else if (what && !what.startsWith("--")) process.exit(await check(what, path === "--alone"));
else { process.stderr.write("node share-check.mjs <folder on the share> [--alone]\n"); process.exit(2); }
