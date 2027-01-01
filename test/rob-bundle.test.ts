// The checks /rob runs in the browser are the product's, built (24 Dec 2026): the committed file is exactly what the
// source gives today, small enough for a phone, and has no way out of the page.
import { brotliCompressSync } from "node:zlib";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ROB_WORKER_JS, ROB_WORKER_PATH, ROB_WORKER_SHA256 } from "../src/rob/workerBundle.gen.js";
import { robWorkerSource } from "../scripts/robBuild.js";

describe("the built checks of /rob", () => {
  it("are what the source gives today: after a change to a check, run npm run rob:bundle and commit the result", async () => {
    const { js, inputs } = await robWorkerSource();
    expect(js === ROB_WORKER_JS, "src/rob/workerBundle.gen.ts is behind the checks: run npm run rob:bundle").toBe(true);
    for (const f of ["src/ap/checkerCore.ts", "src/ap/reading.ts", "src/policy/injection.ts", "src/policy/fraudCore.ts", "src/engine/composeText.ts", "docs/proof/try-paid.json"]) expect(inputs, f).toContain(f);
    expect(inputs.filter((f) => /node_modules|\/evals\/|\/claude\//.test(f))).toEqual([]);
  });
  it("carry their own SHA-256 in their address", () => {
    expect(ROB_WORKER_SHA256).toBe(createHash("sha256").update(ROB_WORKER_JS).digest("hex"));
    expect(ROB_WORKER_PATH).toBe(`/assets/purser-rob-${ROB_WORKER_SHA256.slice(0, 12)}.js`);
  });
  // 29 Dec 2026, was 125,000: orders to change an account, a reader spoken to as a language model and look-alike letters in an account (src/ap/paperWords.ts), 1,400 bytes; and the labels of a bill in the languages suppliers write in (src/ap/labels.ts), 1,600.
  // 29 December 2026, later: 131 KB, was 129. The sentences bills end with and the words before an invoice's fields in more languages (src/policy/ordinaryLines.ts, src/ap/labels.ts).
  // 29 December 2026, evening: 139 KB, was 131. The lines of honest bills that are no order to an AI (src/policy/honestLines.ts), 7,100 bytes.
  // And 141 KB: the makes and models by name that may stand after "Model:", where a list of what may not let orders by.
  // 1 January 2027: 146 KB, was 141. An amount or a line far above all before, the same lines weeks later and a series that is no copy (src/ap/patternChecks.ts), and "already paid" as
  // more suppliers write it (src/policy/paidClaim.ts): checks of the product, so this page runs them too. Left out instead: how two names on one line are told apart, and VAT that was not expected.
  it("are at most 146 KB compressed", () => { expect(brotliCompressSync(ROB_WORKER_JS).length).toBeLessThan(146_000); });
  it("make no code from text, open no connection and keep nothing", () => {
    for (const re of [/\beval\(/, /new Function/, /\bfetch\(/, /XMLHttpRequest/, /WebSocket/, /sendBeacon/, /localStorage|sessionStorage|indexedDB/, /importScripts/, /document\.cookie/]) expect(ROB_WORKER_JS).not.toMatch(re);
  });
});
