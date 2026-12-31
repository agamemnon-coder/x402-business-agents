// One backup of the server's data folder, a "set" (./backup.ts makes it, ./backupDrill.ts tries it out):
//   <set>/ledgers/...              each SQLite file, as it stood at the one moment the set is of (../snapshot.ts)
//   <set>/files/objects/...        each document, encrypted as Purser keeps it (../files.ts)
//   <set>/manifest.json            last of all: every file with its size and SHA-256, and the end of every audit log
// Under <set>/ everything has the place it has in the data folder. A set without its manifest is no backup, whatever is in it.
import { createHash, randomBytes } from "node:crypto";
import { setImmediate as nextTurn } from "node:timers/promises";
import { z } from "zod";
import { GENESIS } from "../../../src/audit/log.js";
import type { R2Like } from "../../src/store.js";
import { documentPath } from "../files.js";
import type { NodeHost } from "../host.js";
import type { Snapshot } from "../snapshot.js";
import type { BackupStore } from "./backupStore.js";

const MIB = 1024 * 1024;
/**
 * The most that one set may be. `databases`: they stand in the server's memory together, and it stands still while they are
 * copied. `bytes` and `files`: what the drill's job has room and time for, and what a month of sets may cost.
 */
export const MOST = { databases: 128 * MIB, bytes: 1024 * MIB, files: 5_000 } as const;
export type Most = Record<keyof typeof MOST, number>;
export const MANIFEST = "manifest.json", MAX_MANIFEST = 8 * MIB;

/** Its moment, and a word of its own: two tries never write under one name. The names sort as the moments do. */
export const SET = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z-[0-9a-f]{8}$/;
export const setName = (at: Date): string => `${at.toISOString().replace(/[:.]/g, "-")}-${randomBytes(4).toString("hex")}`;

const Sha = z.string().regex(/^[0-9a-f]{64}$/), Whole = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
/** A place in the data folder and nothing beside it: no dots alone, no empty part. */
const Place = z.string().max(1_000).refine((s) => /^(?:ledgers|files\/objects)\//.test(s) && s.split("/").every((p) => /^=?[A-Za-z0-9._-]{1,201}$/.test(p) && !/^=?\.+$/.test(p)), "not a place in the data folder");
export const Manifest = z.object({
  v: z.literal(1), set: z.string().regex(SET), taken_at: z.string().datetime(),
  /** The version of the program that made it, and so of the tables in it. */
  commit: z.string().max(80).nullable(),
  /** The databases first, then the documents. */
  files: z.array(z.object({ name: Place, bytes: Whole, sha256: Sha }).strict()).min(2).max(200_000),
  /** Counted once more, so a manifest that lost some of its lines does not pass for a whole one. */
  file_count: Whole, byte_count: Whole,
  logs: z.array(z.object({ file: Place, company: z.string().min(1).max(200), seq: Whole, hash: Sha }).strict()),
  log_count: Whole,
  /** Documents that were on the list and were deleted before they were read. */
  deleted_meanwhile: Whole,
}).strict()
  .refine((m) => m.file_count === m.files.length && m.log_count === m.logs.length && m.byte_count === m.files.reduce((n, f) => n + f.bytes, 0), "its counts are not what it holds")
  .refine((m) => new Set(m.files.map((f) => f.name)).size === m.files.length, "a file stands in it twice")
  .refine((m) => m.logs.every((l) => (l.seq === 0) === (l.hash === GENESIS)), "a log's end is none");
export type Manifest = z.infer<typeof Manifest>;

/** The SHA-256, a piece at a time: of a large file it takes longer than a request should wait. */
export async function shaOf(bytes: Uint8Array): Promise<string> {
  const h = createHash("sha256");
  for (let at = 0; at < bytes.byteLength; at += 4 * MIB) { h.update(bytes.subarray(at, at + 4 * MIB)); if (at + 4 * MIB < bytes.byteLength) await nextTurn(); }
  return h.digest("hex");
}

/** The set would be larger than one may be: trying again in an hour changes nothing. */
export class SetTooLarge extends Error {}

export interface Made { set: string; at: string; files: number; bytes: number; /** Of those, the databases. */ databases: number; seconds: number }
export interface MakeOptions {
  host: Pick<NodeHost, "snapshot" | "confirm">;
  docs: Pick<R2Like, "get" | "list">;
  store: BackupStore;
  commit: string | null;
  now: () => Date;
  /** Between two looks for a moment in which no company's engine is at work. Throws when the server stops. */
  pause: () => Promise<void>;
  /** How many looks. */
  looks: number;
  most?: Most;
}

/** Makes one set, and answers once its manifest is there. Whatever goes wrong is a throw, and then there is no manifest. */
export async function makeSet(o: MakeOptions): Promise<Made> {
  const most = o.most ?? MOST, begun = performance.now();
  const looked = async (): Promise<{ at: Date; then: Snapshot }> => {
    for (let n = 1; ; n++) {
      const at = o.now(), then = o.host.snapshot(most.databases);
      if (then) return { at, then };
      if (n >= o.looks) throw new Error("a company's engine was at work each time, so nothing was copied");
      await o.pause();
    }
  };
  const { at, then } = await looked();
  const set = setName(at), { logs } = then, databases = then.files.reduce((n, f) => n + f.bytes.byteLength, 0), files: Manifest["files"] = [];
  let bytes = 0;
  const keep = async (name: string, b: Uint8Array): Promise<void> => {
    bytes += b.byteLength;
    if (bytes > most.bytes || files.length >= most.files) throw new SetTooLarge(`the backup is over ${bytes > most.bytes ? `${most.bytes} bytes` : `${most.files} files`}, which is the most that one may be`);
    const sha256 = await shaOf(b);
    await o.store.put(`${set}/${name}`, b, sha256);
    files.push({ name, bytes: b.byteLength, sha256 });
  };
  // Nothing of a server that was taken over goes out, and above all no manifest.
  await o.host.confirm();
  // Each is let go of once it is there.
  for (let f = then.files.shift(); f; f = then.files.shift()) await keep(f.name, f.bytes);
  // A document is written before the row that names it, so every row of that moment finds its own on this list, unless it was deleted since.
  let gone = 0;
  for (let cursor: string | undefined; ;) {
    const page = await o.docs.list({ prefix: "", ...(cursor ? { cursor } : {}) });
    if (files.length + page.objects.length > most.files) throw new SetTooLarge(`the backup is over ${most.files} files, which is the most that one may be`);
    for (const { key } of page.objects) {
      const doc = await o.docs.get(key);
      if (doc) await keep(["files", ...documentPath(key)].join("/"), new Uint8Array(await doc.arrayBuffer())); else gone++;
    }
    cursor = page.truncated ? page.cursor : undefined;
    if (!cursor) break;
  }
  const manifest = Manifest.parse({ v: 1, set, taken_at: at.toISOString(), commit: o.commit, files, file_count: files.length, byte_count: bytes, logs, log_count: logs.length, deleted_meanwhile: gone } satisfies Manifest);
  const text = Buffer.from(JSON.stringify(manifest));
  if (text.byteLength > MAX_MANIFEST) throw new SetTooLarge("the backup's manifest is larger than one may be");
  await o.host.confirm();
  await o.store.put(`${set}/${MANIFEST}`, text, await shaOf(text));
  return { set, at: at.toISOString(), files: files.length, bytes, databases, seconds: Math.round((performance.now() - begun) / 100) / 10 };
}
