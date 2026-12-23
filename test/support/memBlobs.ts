// A document store in memory for the tests of the files' encryption (cloud/src/sealedFiles.ts): it hands out copies, keeps a
// log of its writes, and can be told to fail at the nth write or delete from now.
import { createHash } from "node:crypto";
import type { Blobs } from "../../cloud/src/store.js";

export function memBlobs() {
  const kept = new Map<string, Uint8Array>();
  const log: string[] = [];
  let dieIn = -1;
  const step = (what: string) => { if (dieIn === 0) { dieIn = -1; throw new Error("the Worker died here"); } if (dieIn > 0) dieIn--; log.push(what); };
  const store: Blobs = {
    put: async (k, b) => { step(`put ${k}`); kept.set(k, b.slice()); },
    get: async (k) => kept.get(k)?.slice() ?? null,
    delete: async (k) => { step(`delete ${k}`); kept.delete(k); },
    list: async (p) => [...kept.keys()].filter((k) => k.startsWith(p)).sort(),
    has: async (k) => kept.has(k),
    swap: async (from, to, was) => {
      step(`swap ${to}`);
      const now = kept.get(to), copy = kept.get(from);
      if (!copy || (now ? createHash("sha256").update(now).digest("hex") : null) !== was) return false;
      kept.set(to, copy.slice());
      return true;
    },
  };
  return { store, kept, log, dieIn: (n: number) => { dieIn = n; } };
}
