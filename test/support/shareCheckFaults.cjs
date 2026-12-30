/* global require, process */
/* eslint-disable @typescript-eslint/no-require-imports -- a CommonJS preload, loaded by node --require without a transform */
// Makes a disk of this machine behave as a bad file share, in the processes the share check starts (test/azure-share-check.test.ts):
//   SHARE_FAULT=lost      a commit is said to be done and is not kept
//   SHARE_FAULT=unsent    a commit is said to be done and stays in the memory of the machine; when the process ends, its files are
//                         closed and all of it is sent. An fsync that does nothing looks like this from another machine, and like
//                         nothing at all from the same one, or once the process has ended
//   SHARE_FAULT=no-lock   a ledger that is open does not stay locked
//   SHARE_FAULT=short     a file longer than a mebibyte is read by another machine only as far as that
//   SHARE_FAULT=short-call  the same, but only for the system's own call that copies a folder
"use strict";
const Database = require("better-sqlite3");
const { SHARE_FAULT: fault } = process.env, mode = process.argv[2];
if (fault === "lost" && mode === "--write") {
  const probe = new Database(":memory:"), Statement = Object.getPrototypeOf(probe.prepare("SELECT 1"));
  probe.close();
  const { run } = Statement;
  Statement.run = function (n, ...more) { return n > 3 ? undefined : run.call(this, n, ...more); };
}
if (fault === "unsent" && mode === "--write") {
  // The process writes in a folder of its own, and another one brings the files to the share when it is gone. That one keeps the
  // output open, so whoever waits for the end waits for the files too, as with a kill on a real client.
  const { mkdtempSync } = require("node:fs"), { basename, join } = require("node:path"), { spawn } = require("node:child_process"), { tmpdir } = require("node:os");
  const share = process.argv[3], own = join(mkdtempSync(join(tmpdir(), "purser-unsent-")), basename(share));
  process.argv[3] = own;
  const bring = String.raw`const fs = require("node:fs"), [pid, own, share] = process.argv.slice(1);
    const t = setInterval(() => {
      try { process.kill(Number(pid), 0); if (!/^State:\s+Z/m.test(fs.readFileSync("/proc/" + pid + "/status", "utf8"))) return; } catch {}
      clearInterval(t);
      for (const e of ["-journal", ""]) if (fs.existsSync(own + e)) fs.copyFileSync(own + e, share + e);
    }, 5);`;
  spawn(process.execPath, ["-e", bring, String(process.pid), own, share], { stdio: ["ignore", "inherit", "inherit"], env: {} }).unref();
}
if (fault === "no-lock" && mode === "--hold") {
  // Let go before the process says that it holds: a moment later, a slow machine would still find a lock that works.
  const { prepare } = Database.prototype, fs = require("node:fs"), { writeSync } = fs, open = new Set();
  Database.prototype.prepare = function (sql) { open.add(this); return prepare.call(this, sql); };
  fs.writeSync = (fd, ...said) => { if (fd === 1) { for (const db of open) db.close(); open.clear(); } return writeSync(fd, ...said); };
  require("node:module").syncBuiltinESMExports();
}
if ((fault === "short" || fault === "short-call") && !mode.startsWith("--")) {
  const fs = require("node:fs"), { join } = require("node:path"), MIB = 1_048_576, ledger = /[\\/]paid-[^\\/]+[\\/]data[\\/]companies[\\/][^\\/]+\.sqlite$/;
  if (fault === "short") { const { readFileSync } = fs; fs.readFileSync = (p, ...more) => { const b = readFileSync(p, ...more); return ledger.test(String(p)) && b.length > MIB ? b.subarray(0, MIB) : b; }; }
  else { const { cpSync } = fs; fs.cpSync = (from, to, o) => { cpSync(from, to, o); for (const e of fs.readdirSync(join(to, "data/companies"))) if (e.endsWith(".sqlite")) fs.truncateSync(join(to, "data/companies", e), MIB); }; }
  require("node:module").syncBuiltinESMExports();
}
