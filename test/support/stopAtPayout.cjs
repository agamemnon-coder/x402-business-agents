/* global require, process */
/* eslint-disable @typescript-eslint/no-require-imports -- a CommonJS preload, loaded by node --require without a transform */
// For test/node-host-http.test.ts: a signal to this very process at the moment the payout row is on the disk as SUBMITTING,
// so just before the bank is asked. PATH_TO_APP and the signal's name come from the command line of the test
// (STOP_AT_PAYOUT is read here, before the server clears its environment). It writes AT THE PAYOUT first.
"use strict";
const fs = require("node:fs");
const { join, dirname } = require("node:path");
const signal = process.env.STOP_AT_PAYOUT;
if (signal) {
  const Database = require(join(dirname(process.argv[1]), "node_modules/better-sqlite3"));
  let written = false, done = false;
  const now = () => {
    if (!written || done) return;
    done = true;
    fs.writeSync(1, "\nAT THE PAYOUT\n");
    process.kill(process.pid, signal);
  };
  const probe = new Database(":memory:"), Statement = Object.getPrototypeOf(probe.prepare("SELECT 1"));
  probe.close();
  const { run } = Statement;
  Statement.run = function (...args) {
    const out = run.apply(this, args);
    if (/^INSERT INTO transfers\b/.test(this.source.trim()) && `${this.source} ${args.join(" ")}`.includes("SUBMITTING")) { written = true; if (!this.database.inTransaction) now(); }
    return out;
  };
  const { exec } = Database.prototype;
  Database.prototype.exec = function (sql) { const out = exec.call(this, sql); if (sql === "COMMIT") now(); return out; };
}
