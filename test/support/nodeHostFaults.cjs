/* global require, process, crypto */
/* eslint-disable @typescript-eslint/no-require-imports -- a CommonJS preload, loaded by node --require without a transform */
// Loaded into the Node server's process by test/node-host-http.test.ts, to make happen what cannot be asked for from outside.
// Read here, before the server clears its environment:
//   STOP_AT_PAYOUT=<signal>   that signal to this very process, once, at the moment a payout row is on the disk as SUBMITTING,
//                             so just before the bank is asked. It writes AT THE PAYOUT first
//   FAIL_A_WRITE=<company>    the insert of an invoice into that company's ledger fails as a full or broken disk does
//   COUNT_PAGES=1             at the end, how often the portal's parts were hashed: CUTS <n>
"use strict";
const fs = require("node:fs");
const { join, dirname } = require("node:path");
const { STOP_AT_PAYOUT: signal, FAIL_A_WRITE: company, COUNT_PAGES: count } = process.env;
if (count) {
  let n = 0;
  const { digest } = crypto.subtle;
  crypto.subtle.digest = function (how, ...a) { if ((how.name ?? how) === "SHA-384") n++; return digest.call(this, how, ...a); };
  process.on("exit", () => { fs.writeSync(1, `\nCUTS ${n}\n`); });
}
if (signal || company) {
  const Database = require(join(dirname(process.argv[1]), "node_modules/better-sqlite3"));
  const probe = new Database(":memory:"), Statement = Object.getPrototypeOf(probe.prepare("SELECT 1"));
  probe.close();
  let written = false, done = false;
  const now = () => {
    if (!written || done) return;
    done = true;
    fs.writeSync(1, "\nAT THE PAYOUT\n");
    process.kill(process.pid, signal);
  };
  const { run } = Statement, { exec } = Database.prototype;
  Statement.run = function (...args) {
    const sql = this.source.trim();
    if (company && this.database.name.endsWith(`${company}.sqlite`) && /^INSERT INTO ap_invoices\b/i.test(sql)) throw new Database.SqliteError("disk I/O error", "SQLITE_IOERR_WRITE");
    const out = run.apply(this, args);
    if (signal && /^INSERT INTO transfers\b/.test(sql) && `${sql} ${args.join(" ")}`.includes("SUBMITTING")) { written = true; if (!this.database.inTransaction) now(); }
    return out;
  };
  Database.prototype.exec = function (sql) { const out = exec.call(this, sql); if (sql === "COMMIT") now(); return out; };
}
