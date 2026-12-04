// npm run pq:worker: bundles the dedicated Web Worker of the hybrid post-quantum approval (src/passkey/pqWorker.ts, with
// src/passkey/pqClient.ts and @noble/post-quantum's ML-DSA, nothing else) into cloud/src/pqWorker.gen.ts, which Purser
// Cloud serves from its own origin at /assets/pq-approval-worker.mjs (cloud/src/console.ts). No CDN: the console's CSP
// stays script-src 'nonce-…' 'self', worker-src 'self', no 'unsafe-eval'. test/passkey-pq-hybrid.test.ts builds it
// again and fails when the committed file is not what this script writes.
import { writeFileSync } from "node:fs";
import { pqWorkerSource, pqWorkerGen } from "./pqWorkerBuild.js";

const js = await pqWorkerSource();
writeFileSync("cloud/src/pqWorker.gen.ts", pqWorkerGen(js));
console.log(`cloud/src/pqWorker.gen.ts: ${js.length} bytes of worker`);
