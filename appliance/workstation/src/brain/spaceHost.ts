// The brain's vector space off the desk's one thread. Building it (./embed.ts space(): hashed TF-IDF, PCA, k-means,
// neighbours) takes seconds over a large vault; run on the desk's thread it held every other app until it was done.
// Here it runs in a node:worker_threads worker (./spaceWorker.ts), started on first use and kept, one job at a time.
// The worker is given only what it needs (the notes' ids and texts: the service leaves private notes out before this),
// an empty environment (no credential directory, no key), and nothing to hold the process open.
//
// Where the worker's file is: beside this module when it runs from source (tsx, vitest: spaceWorker.ts, with tsx's
// loader), or beside the bundled program in the image (scripts/bundle.ts writes it as SPACE_WORKER next to
// purser-desk.mjs, and names it in manifest.json, which ../bundleCheck.ts checks at start).
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import type { Space } from "./embed.js";

/** The worker's file in the bundle (/usr/lib/purser/workstation), beside the programs. */
export const SPACE_WORKER = "brain-space-worker.mjs";

export interface SpaceDoc { id: string; text: string }
type Job = { op: "space"; docs: SpaceDoc[] } | { op: "closest"; docs: SpaceDoc[]; path: string; limit: number };
export type SpaceJob = Job & { id: number };
export type SpaceReply = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };

/** What builds the space for the service: the worker on the desk, or (a test) anything that answers the same. */
export interface SpaceEngine {
  space(docs: SpaceDoc[]): Promise<Space>;
  closest(docs: SpaceDoc[], path: string, limit: number): Promise<{ id: string; similarity: number }[]>;
}

/** The worker's file and how to start it, from where this module runs. */
export function workerEntry(moduleUrl: string = import.meta.url): { file: string; execArgv: string[] } {
  const here = fileURLToPath(moduleUrl), dir = dirname(here);
  if (!here.endsWith(".ts")) return { file: join(dir, SPACE_WORKER), execArgv: [] };
  // From source: the worker is TypeScript too, so it starts with tsx's loader (a dev dependency, never in the image).
  const tsx = pathToFileURL(createRequire(moduleUrl).resolve("tsx")).href;
  return { file: join(dir, "spaceWorker.ts"), execArgv: ["--import", tsx] };
}

/** One worker, started on first use, its jobs answered in order; a worker that fails is replaced on the next job. */
export function spaceWorker(entry: { file: string; execArgv: string[] } = workerEntry()): SpaceEngine & { close(): Promise<void> } {
  let w: Worker | null = null, next = 1;
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const fail = (e: Error) => { const all = [...waiting.values()]; waiting.clear(); w = null; for (const p of all) p.reject(e); };
  const start = (): Worker => {
    const x = new Worker(entry.file, { execArgv: entry.execArgv, env: {}, stdin: false, name: "purser-brain-space" });
    x.unref(); // the desk's process ends when it would have ended without the worker
    x.on("message", (r: SpaceReply) => { const p = waiting.get(r.id); if (!p) return; waiting.delete(r.id); if (r.ok) p.resolve(r.value); else p.reject(new Error(`the brain's space: ${r.error}`)); });
    x.on("error", (e) => { if (w === x) fail(e instanceof Error ? e : new Error(String(e))); });
    x.on("exit", (code) => { if (w === x) fail(new Error(`the brain's space worker stopped (exit ${code})`)); });
    return x;
  };
  const run = <T>(job: Job): Promise<T> => new Promise<T>((resolve, reject) => {
    const id = next++;
    w ??= start();
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    w.postMessage({ ...job, id });
  });
  return {
    space: (docs) => run<Space>({ op: "space", docs }),
    closest: (docs, path, limit) => run<{ id: string; similarity: number }[]>({ op: "closest", docs, path, limit }),
    async close() { const x = w; fail(new Error("the brain's space worker was closed")); if (x) await x.terminate(); },
  };
}
