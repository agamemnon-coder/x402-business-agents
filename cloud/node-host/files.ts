// The documents' files on this host's disk, behind the part of R2's interface the cloud uses (cloud/src/store.ts R2Like):
// the binding DOCS. What is written here is already encrypted: that layer is above this one and unchanged
// (cloud/src/sealedFiles.ts). A blob store of Azure's can take this file's place later.
//   - a file is written beside its place, synced, then renamed into it, and the folder is synced: whole or not there;
//   - writes and deletes go one at a time, so a write that asks for a version (onlyIf) sees the one it replaces. One host
//     has the folder (./lease.ts), so nothing else writes in it. The version is the SHA-256 of the bytes;
//   - a key is the cloud's own path (<company>/docs/<sha256>); one with a part of dots, or a character outside the list, is
//     refused, so it names nothing outside the folder. A file's own name starts with "=", which no key has: a key that is
//     another one's folder is not in its way.
// customMetadata is not kept: nothing reads it back.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { R2Like } from "../src/store.js";

const PART = /^[A-Za-z0-9._-]{1,200}$/;
const gone = (e: unknown): boolean => ["ENOENT", "ENOTDIR"].includes(String((e as { code?: unknown } | null)?.code));
const etagOf = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");

async function syncFolder(dir: string): Promise<void> {
  // Windows refuses this for a folder (EPERM); NTFS keeps its own journal of names.
  if (process.platform === "win32") return;
  const h = await open(dir, "r");
  try { await h.sync(); } finally { await h.close(); }
}

/** Where a document stands under its folder, by its key: the parts of its path. */
export function documentPath(key: string): string[] {
  const parts = key.split("/");
  if (key.length > 900 || !parts.every((p) => PART.test(p) && !/^\.+$/.test(p))) throw new Error("not a key of this store; nothing was read or written");
  return ["objects", ...parts.slice(0, -1), `=${parts.at(-1)!}`];
}

/** `create`: this deployment's first start (./main.ts init). Without it a folder that is gone is refused, never made anew: documents were in it. */
export function diskFiles(root: string, o: { create?: boolean } = {}): R2Like {
  const objects = join(root, "objects"), fresh = join(root, "unfinished");
  if (o.create) mkdirSync(objects, { recursive: true, mode: 0o700 });
  else if (!existsSync(objects)) throw new Error("the documents' folder is gone, and it was here before; nothing was started");
  // What a process that died was writing: none of it was ever in its place.
  rmSync(fresh, { recursive: true, force: true });
  mkdirSync(fresh, { mode: 0o700 });

  const place = (key: string): string => join(root, ...documentPath(key));
  const read = async (key: string): Promise<Buffer | null> => { try { return await readFile(place(key)); } catch (e) { if (gone(e)) return null; throw e; } };

  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => { const mine = last.then(run); last = mine.catch(() => undefined); return mine; };

  /** Makes the folders on the way to a file, each one synced into its parent. */
  const makeFolder = async (dir: string): Promise<void> => {
    const first = await mkdir(dir, { recursive: true, mode: 0o700 });
    if (!first) return;
    for (let d = dir; ; d = dirname(d)) { await syncFolder(dirname(d)); if (d === first) return; }
  };

  const walk = async (dir: string, key: string): Promise<string[]> => {
    let names;
    try { names = await readdir(dir, { withFileTypes: true }); } catch (e) { if (gone(e)) return []; throw e; }
    const out: string[] = [];
    for (const n of names) {
      if (n.isDirectory()) out.push(...await walk(join(dir, n.name), `${key}${n.name}/`));
      else if (n.isFile() && n.name.startsWith("=")) out.push(`${key}${n.name.slice(1)}`);
    }
    return out;
  };

  return {
    put: (key, value, opts) => inTurn(async () => {
      const to = place(key);
      if (opts?.onlyIf) {
        const there = await read(key);
        if (!there || etagOf(there) !== opts.onlyIf.etagMatches) return null;
      }
      const half = join(fresh, randomUUID());
      try {
        const h = await open(half, "wx", 0o600);
        try { await h.writeFile(value); await h.sync(); } finally { await h.close(); }
        await makeFolder(dirname(to));
        await rename(half, to);
        await syncFolder(dirname(to));
      } catch (e) { await rm(half, { force: true }); throw e; }
      return { key };
    }),
    get: async (key) => {
      const b = await read(key);
      return b && { etag: etagOf(b), arrayBuffer: async () => new Uint8Array(b).buffer };
    },
    head: async (key) => { try { return (await stat(place(key))).isFile() ? { key } : null; } catch (e) { if (gone(e)) return null; throw e; } },
    delete: (key) => inTurn(async () => {
      const at = place(key);
      try { await rm(at); } catch (e) { if (gone(e)) return; throw e; }
      await syncFolder(dirname(at));
    }),
    list: async ({ prefix }) => {
      // Only the folder the prefix names is walked; the rest of it is held against each key.
      const folder = prefix.includes("/") ? prefix.slice(0, prefix.lastIndexOf("/") + 1) : "";
      const dir = folder ? dirname(place(`${folder}x`)) : objects;
      return { objects: (await walk(dir, folder)).filter((k) => k.startsWith(prefix)).sort().map((key) => ({ key })), truncated: false };
    },
  };
}
