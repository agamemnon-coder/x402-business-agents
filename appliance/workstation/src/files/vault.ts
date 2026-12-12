/**
 * Purser Files (FILES.md): a place to keep files, each sealed on its own with the post-quantum envelope
 * (src/crypto/pqenc/envelope.ts, sealWithLocalKey: a 256-bit local key, purpose "file-vault"), inside the TPM-sealed
 * home. The names, sizes and types live in a sealed index of their own, so the folder shows only random ids.
 *
 *   - A file changed on disk does not open: the envelope's authentication refuses it, and the page says so.
 *   - A name is never a path: files are stored by random id; the name is text in the index.
 *   - Nothing is run or rendered from a file: it comes back as bytes to save, or as text to read when it is text.
 *   - Sizes are capped (25 MB a file, 2,000 files); the SHA-256 of each file's plaintext is kept and shown.
 * The key is made on the device on first use (0600) and never leaves it.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { openWithLocalKey, sealWithLocalKey } from "../../../../src/crypto/pqenc/envelope.js";

export const MAX_FILE = 25 * 1024 * 1024, MAX_FILES = 2000;
const TENANT = "purser-os.files";
const Id = z.string().regex(/^f-[0-9a-f]{24}$/);
/** A control character, a slash or a backslash: never in a name or a folder. */
const bad = (c: string) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 || c === "/" || c === "\\";
const clean = (s: string) => [...s].filter((c) => !bad(c)).join("");
const Name = z.string().trim().min(1).max(200).refine((n) => ![...n].some(bad), "a name, not a path");
const Entry = z.strictObject({ id: Id, name: Name, type: z.string().max(100), size: z.number().int().min(0).max(MAX_FILE), sha256: z.string().regex(/^[0-9a-f]{64}$/), added: z.string().max(40), folder: z.string().max(60).default("") });
export type Entry = z.infer<typeof Entry>;
const Index = z.strictObject({ files: z.array(Entry).max(MAX_FILES) });

/** Text that may be shown as text (never rendered): by type or extension. */
export const isText = (e: Pick<Entry, "name" | "type">) => /^text\/|json|csv|xml|markdown|yaml/.test(e.type) || /\.(txt|md|csv|json|log|ya?ml|ts|js|py|sh|toml|ini|conf)$/i.test(e.name);

export function fileVault(o: { dir: string | null; keyFile: string | null; now: () => Date; key?: Uint8Array }) {
  const mem = new Map<string, Uint8Array>(); let memIndex: Entry[] = [];
  const key = (): Uint8Array => {
    if (o.key) return o.key;
    if (!o.keyFile) throw new Error("no key");
    if (!existsSync(o.keyFile)) { mkdirSync(join(o.keyFile, ".."), { recursive: true, mode: 0o700 }); writeFileSync(o.keyFile, randomBytes(32), { mode: 0o600, flag: "wx" }); }
    const k = readFileSync(o.keyFile); if (k.length !== 32) throw new Error("the file key is not 32 bytes");
    return new Uint8Array(k);
  };
  const seal = (bytes: Uint8Array, type: string) => sealWithLocalKey({ plaintext: bytes, tenant: TENANT, purpose: "file-vault", contentType: type, now: o.now() }, key());
  const open = (bytes: Uint8Array) => openWithLocalKey(bytes, key(), { tenant: TENANT, purpose: "file-vault" }).plaintext;
  const put = (name: string, bytes: Uint8Array) => {
    if (!o.dir) { mem.set(name, bytes); return; }
    mkdirSync(o.dir, { recursive: true, mode: 0o700 });
    const p = join(o.dir, name), tmp = `${p}.${randomBytes(4).toString("hex")}.tmp`;
    writeFileSync(tmp, bytes, { mode: 0o600 }); renameSync(tmp, p);
  };
  const get = (name: string): Uint8Array | null => { if (!o.dir) return mem.get(name) ?? null; try { return new Uint8Array(readFileSync(join(o.dir, name))); } catch { return null; } };
  const readIndex = (): Entry[] => {
    if (!o.dir) return memIndex;
    const b = get("index.pqenc"); if (!b) return [];
    return Index.parse(JSON.parse(new TextDecoder().decode(open(b)))).files;
  };
  const writeIndex = (files: Entry[]) => { const ok = Index.parse({ files }).files; if (!o.dir) { memIndex = ok; return; } put("index.pqenc", seal(new TextEncoder().encode(JSON.stringify({ files: ok })), "application/json")); };

  return {
    list(): Entry[] { return readIndex().slice().sort((a, b) => b.added.localeCompare(a.added)); },
    add(body: unknown): Entry {
      const b = z.object({ name: Name, type: z.string().max(100).default("application/octet-stream"), data: z.string().max(Math.ceil(MAX_FILE * 4 / 3) + 8), folder: z.string().trim().max(60).default("") }).parse(body);
      const bytes = new Uint8Array(Buffer.from(b.data, "base64"));
      if (bytes.length > MAX_FILE) throw new Error("a file is at most 25 MB");
      const files = readIndex(); if (files.length >= MAX_FILES) throw new Error("at most 2,000 files");
      const e: Entry = { id: `f-${randomBytes(12).toString("hex")}`, name: b.name, type: b.type.replace(/[^\w.+/-]/g, "").slice(0, 100) || "application/octet-stream", size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), added: o.now().toISOString(), folder: clean(b.folder) };
      put(`${e.id}.pqenc`, seal(bytes, "application/octet-stream"));
      writeIndex([...files, e]);
      return e;
    },
    /** The file's bytes (base64), checked: a file changed on disk is refused, and so is one whose hash is not the index's. */
    read(body: unknown): { entry: Entry; data: string; text: string | null } {
      const { id } = z.object({ id: Id }).parse(body);
      const e = readIndex().find((x) => x.id === id); if (!e) throw new Error("no such file");
      const sealed = get(`${id}.pqenc`); if (!sealed) throw new Error("the file is missing from the folder");
      let bytes: Uint8Array;
      try { bytes = open(sealed); } catch { throw new Error("refused: the file was changed outside Purser (its seal does not hold)"); }
      if (createHash("sha256").update(bytes).digest("hex") !== e.sha256) throw new Error("refused: the file is not the one that was added");
      return { entry: e, data: Buffer.from(bytes).toString("base64"), text: isText(e) && bytes.length <= 1_000_000 ? new TextDecoder("utf-8", { fatal: false }).decode(bytes) : null };
    },
    rename(body: unknown): Entry {
      const b = z.object({ id: Id, name: Name.optional(), folder: z.string().trim().max(60).optional() }).parse(body);
      const files = readIndex(), e = files.find((x) => x.id === b.id); if (!e) throw new Error("no such file");
      if (b.name !== undefined) e.name = b.name; if (b.folder !== undefined) e.folder = clean(b.folder);
      writeIndex(files); return e;
    },
    remove(body: unknown): { removed: string } {
      const { id } = z.object({ id: Id }).parse(body);
      const files = readIndex(); if (!files.some((x) => x.id === id)) throw new Error("no such file");
      writeIndex(files.filter((x) => x.id !== id));
      if (o.dir) rmSync(join(o.dir, `${id}.pqenc`), { force: true }); else mem.delete(`${id}.pqenc`);
      return { removed: id };
    },
  };
}
