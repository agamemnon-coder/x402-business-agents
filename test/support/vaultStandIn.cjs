/* global require, process, Response */
/* eslint-disable @typescript-eslint/no-require-imports -- a CommonJS preload, loaded by node --require without a transform */
// In the built server's process: what goes to the made-up key vault goes to VAULT_STANDIN, a server of the test's own.
"use strict";
const { request } = require("node:http");
const before = globalThis.fetch, at = process.env.VAULT_STANDIN;
globalThis.fetch = (url, init) => {
  if (!String(url).startsWith("https://made-up-keys.vault.azure.net/")) return before(url, init);
  return new Promise((ok, no) => {
    const q = request(at, { method: "POST" }, (r) => { let t = ""; r.on("data", (b) => { t += b; }); r.on("end", () => { ok(new Response(t, { status: r.statusCode })); }); });
    q.on("error", () => { no(new TypeError("fetch failed")); });
    q.end(JSON.stringify({ url, method: init.method, headers: init.headers, body: init.body }));
  });
};
