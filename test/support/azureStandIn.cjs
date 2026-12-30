/* global require, process, Response, Headers, Buffer */
/* eslint-disable @typescript-eslint/no-require-imports -- a CommonJS preload, loaded by node --require without a transform */
// In the built server's own process, for test/azure-whole-walk.test.ts: every fetch that leaves this machine goes to WORLD_STANDIN
// instead, a server of the test's own (./azureWorld.ts), and never to a network. And its slow clocks run sixty times as fast:
// what a part does each minute it does each second. The lease, the crons and every other clock below a minute stay as they are.
// `own`: whether the call was made with a certificate of its own choice to trust (../../cloud/node-host/azure/evidenceLedger.ts).
// WORLD_AHEAD_MS: its clock is that far ahead, so what waits ten minutes is not waited for here.
"use strict";
const { request } = require("node:http");
const before = globalThis.fetch, at = process.env.WORLD_STANDIN, every = globalThis.setInterval;
globalThis.setInterval = (run, ms, ...more) => every(run, ms >= 60_000 ? ms / 60 : ms, ...more);
const ahead = Number(process.env.WORLD_AHEAD_MS ?? 0), Then = Date;
if (ahead) globalThis.Date = class extends Then { constructor(...a) { if (a.length) super(...a); else super(Then.now() + ahead); } static now() { return Then.now() + ahead; } };
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url ?? input);
  if (!/^https?:/.test(url) || /^https?:\/\/127\.0\.0\.1[:/]/.test(url)) return before(input, init);
  const body = init.body === undefined || init.body === null ? null : Buffer.from(await new Response(init.body).arrayBuffer()).toString("base64");
  return new Promise((ok, no) => {
    const lost = (why) => { no(why ?? new TypeError("fetch failed")); }, signal = init.signal ?? undefined;
    if (signal?.aborted) { lost(signal.reason); return; }
    const q = request(at, { method: "POST" }, (r) => {
      const parts = [];
      r.on("data", (b) => parts.push(b));
      r.on("error", () => { lost(); });
      r.on("end", () => {
        if (r.statusCode !== 200) { lost(); return; }
        const a = JSON.parse(Buffer.concat(parts).toString("utf8"));
        const made = new Response([101, 204, 205, 304].includes(a.status) ? null : Buffer.from(a.body, "base64"), { status: a.status, headers: a.headers });
        Object.defineProperty(made, "url", { value: url });
        ok(made);
      });
    });
    q.on("error", () => { lost(signal?.aborted ? signal.reason : undefined); });
    signal?.addEventListener("abort", () => { q.destroy(); lost(signal.reason); }, { once: true });
    q.end(JSON.stringify({ url, method: init.method ?? "GET", headers: Object.fromEntries(new Headers(init.headers)), body, redirect: init.redirect, own: init.dispatcher !== undefined }));
  });
};
