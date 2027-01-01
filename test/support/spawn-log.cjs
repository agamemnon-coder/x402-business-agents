/* global require */
/* eslint-disable @typescript-eslint/no-require-imports -- a CommonJS preload, loaded by node --require without a transform */
// Every program a process starts, as one line on its stdout: how many settings it is given, and its arguments without the code in them (test/node-host-http.test.ts).
"use strict";
const cp = require("node:child_process"), real = cp.spawn;
cp.spawn = function spawn(file, args, o) {
  globalThis.console.log(JSON.stringify({ event: "test_spawned", env: Object.keys(o?.env ?? { inherited: 1 }).length, args: args.filter((a) => a.length < 300) }));
  return real.call(this, file, args, o);
};
require("node:module").syncBuiltinESMExports();
