// The build of the hybrid post-quantum approval's Web Worker (scripts/pq-approval-worker.ts writes it; the test checks it).
import { createHash } from "node:crypto";
import { build } from "esbuild";

/** The worker as one ES module: src/passkey/pqWorker.ts and what it imports, minified, for browsers. */
export async function pqWorkerSource(): Promise<string> {
  const r = await build({
    entryPoints: ["src/passkey/pqWorker.ts"], bundle: true, format: "esm", platform: "browser", target: "es2022", minify: true,
    write: false, logLevel: "silent", legalComments: "none", charset: "utf8",
  });
  return r.outputFiles[0]!.text;
}

/** The generated module's text. */
export function pqWorkerGen(js: string): string {
  const sha = createHash("sha256").update(js).digest("hex");
  return `// Written by npm run pq:worker (scripts/pq-approval-worker.ts) from src/passkey/pqWorker.ts. Do not edit.\n`
    + `// The hybrid post-quantum approval's dedicated Web Worker, served at /assets/pq-approval-worker.mjs from this origin.\n`
    + `export const PQ_WORKER_SHA256 = ${JSON.stringify(sha)};\n`
    + `export const PQ_WORKER_JS = ${JSON.stringify(js)};\n`;
}
