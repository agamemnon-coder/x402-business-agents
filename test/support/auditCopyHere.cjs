/* global require, process */
/* eslint-disable @typescript-eslint/no-require-imports -- a CommonJS preload, loaded by node --require without a transform */
// Loaded into the Node server's process by test/node-host-azure-audit-copy-server.test.ts: a connection to one of Azure's
// PostgreSQL servers goes to the stand-in on this machine instead (COPY_AT=<port>), and to nothing else. The name the server
// checks in the certificate stays the one it called. Read here, before the server clears its environment.
"use strict";
const net = require("node:net");
const at = Number(process.env.COPY_AT);
const { connect } = net;
net.connect = (o, ...rest) => {
  if (!o || typeof o !== "object" || !String(o.host).endsWith(".postgres.database.azure.com")) return connect(o, ...rest);
  if (!at || o.port !== 5432) throw new Error("no network in the test suite");
  return connect({ ...o, host: "127.0.0.1", port: at }, ...rest);
};
require("node:module").syncBuiltinESMExports();
