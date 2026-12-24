// What is inside a sealed export (./seal.ts): the files and one index that names each with its size and SHA-256 (a
// fingerprint, not encryption). Not a zip: no compression (so nothing can unpack to more than its own size), one index
// (a zip names each file twice, and two readers can disagree), and every byte of the pack belongs to exactly one file.
//
//   "purser.sealed-export-pack/v1\n" || u32 length of the index || index (JSON) || the files' bytes, in the index's order
//
// A path is made of plain characters only: no "..", no leading "/", no backslash, no name Windows keeps for itself, no kind of
// file Purser does not write (nothing that runs), and no two paths that differ only in case. A pack with any of these is refused whole; so is one whose bytes do not hash
// to its index, or that is a byte longer or shorter than its index says.

import * as z from "zod/mini";
import { concat, json, readU32, same, SealedOutError, sha256Hex, u32, utf8, type Bytes } from "./bytes.js";

const MAGIC = utf8("purser.sealed-export-pack/v1\n");
export const MAX_FILES = 20_000;
const MAX_INDEX = 8 * 1024 * 1024;

const SEGMENT = /^(?!\.)[A-Za-z0-9._-]{1,120}(?<!\.)$/;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;
const KIND = /\.(json|txt|pdf|png|jpg|xml|eml|csv|bin)$/;
export const safePath = (p: string): boolean => p.length <= 240 && KIND.test(p) && p.split("/").every((s) => SEGMENT.test(s) && !RESERVED.test(s));

/** A moment as toISOString writes it, and one that exists. */
export const isMoment = (s: string): boolean => { const t = Date.parse(s); return /^\d{4}-/.test(s) && !Number.isNaN(t) && new Date(t).toISOString() === s; };
const Index = z.strictObject({
  format: z.literal("purser.sealed-export-pack/v1"),
  company: z.strictObject({ id: z.string().check(z.regex(/^t_[A-Za-z0-9_-]{6,64}$/)), name: z.string().check(z.maxLength(300)) }),
  export_id: z.string().check(z.regex(/^x_[A-Za-z0-9]{6,40}$/)),
  made_at: z.string().check(z.refine(isMoment)),
  files: z.array(z.strictObject({
    path: z.string().check(z.refine(safePath)),
    bytes: z.int().check(z.nonnegative()),
    sha256: z.string().check(z.regex(/^[0-9a-f]{64}$/)),
  })).check(z.maxLength(MAX_FILES)),
});
export type PackIndex = z.infer<typeof Index>;
export interface PackFile { path: string; content: Uint8Array }
export interface OpenedPack { index: PackIndex; files: PackFile[] }

const bad = (why: string) => new SealedOutError("bad_pack", `${why}: refused whole, nothing was taken out`);

function checkPaths(files: readonly { path: string }[]): void {
  const seen = new Set<string>();
  for (const f of files) {
    const k = f.path.toLowerCase();
    if (!safePath(f.path)) throw bad("a file in it has a name that is not safe to save");
    if (seen.has(k)) throw bad("two files in it have the same name");
    seen.add(k);
  }
  for (const k of seen) for (let i = k.indexOf("/"); i > 0; i = k.indexOf("/", i + 1)) if (seen.has(k.slice(0, i))) throw bad("a file in it is named as a folder in it");
}

export async function buildPack(about: Pick<PackIndex, "company" | "export_id" | "made_at">, files: readonly PackFile[]): Promise<Bytes> {
  if (files.length > MAX_FILES) throw new SealedOutError("too_large", `the export has more than ${MAX_FILES} files, too many for one sealed file: nothing was saved`);
  checkPaths(files);
  const listed = [];
  for (const f of files) listed.push({ path: f.path, bytes: f.content.byteLength, sha256: await sha256Hex(f.content) });
  const index = Index.safeParse({ format: "purser.sealed-export-pack/v1", ...about, files: listed });
  if (!index.success) throw bad("the export's own description is not well formed");
  const head = utf8(JSON.stringify(index.data));
  if (head.byteLength > MAX_INDEX) throw new SealedOutError("too_large", "the export lists too many files for one sealed file");
  return concat(MAGIC, u32(head.byteLength), head, ...files.map((f) => f.content));
}

/** Every file, each checked against its SHA-256, or a refusal of the whole pack. */
export async function readPack(pack: Uint8Array): Promise<OpenedPack> {
  const at = MAGIC.byteLength + 4;
  if (pack.byteLength < at || !MAGIC.every((x, i) => pack[i] === x)) throw bad("it does not hold a Purser export");
  const len = readU32(pack, MAGIC.byteLength);
  if (len > MAX_INDEX || pack.byteLength < at + len) throw bad("its list of files does not fit it");
  const raw = json(pack.subarray(at, at + len)), listed = (raw as { files?: unknown } | null | undefined)?.files;
  if (!Array.isArray(listed) || listed.length > MAX_FILES) throw bad("its list of files is not well formed");
  const r = Index.safeParse(raw);
  if (!r.success || !same(utf8(JSON.stringify(r.data)), pack.subarray(at, at + len))) throw bad("its list of files is not well formed");
  checkPaths(r.data.files);
  if (r.data.files.reduce((n, f) => n + f.bytes, at + len) !== pack.byteLength) throw bad("its size is not the size of the files it lists");
  const files: PackFile[] = [];
  let from = at + len;
  for (const f of r.data.files) {
    const content = pack.subarray(from, from + f.bytes);
    from += f.bytes;
    if ((await sha256Hex(content)) !== f.sha256) throw bad(`${f.path} does not have the SHA-256 it is listed with`);
    files.push({ path: f.path, content });
  }
  return { index: r.data, files };
}
