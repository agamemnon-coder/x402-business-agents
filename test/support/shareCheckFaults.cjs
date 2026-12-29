/* global require, process, setImmediate */
/* eslint-disable @typescript-eslint/no-require-imports -- a CommonJS preload, loaded by node --require without a transform */
// Makes a disk of this machine behave as a bad file share, in the processes the share check starts (test/azure-share-check.test.ts):
//   SHARE_FAULT=lost      a commit is said to be done and is not kept
//   SHARE_FAULT=no-lock   a ledger that is open does not stay locked
"use strict";
const Database = require("better-sqlite3");
const { SHARE_FAULT: fault } = process.env, mode = process.argv[2];
if (fault === "lost" && mode === "--write") {
  const probe = new Database(":memory:"), Statement = Object.getPrototypeOf(probe.prepare("SELECT 1"));
  probe.close();
  const { run } = Statement;
  Statement.run = function (n, ...more) { return n > 3 ? undefined : run.call(this, n, ...more); };
}
if (fault === "no-lock" && mode === "--hold") {
  const { prepare } = Database.prototype;
  Database.prototype.prepare = function (sql) { const s = prepare.call(this, sql); if (sql.startsWith("INSERT")) setImmediate(() => { this.close(); }); return s; };
}
