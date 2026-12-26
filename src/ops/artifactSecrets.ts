// Secret scanning beyond the repository (master checklist P04-018): release archives, container images, logs and
// backups. gitleaks scans the source and its history (.github/workflows/ci.yml) and test/bundle-secrets.test.ts the
// built bundles; this scans what leaves the build or the runner as a file: a release tarball or zip, a container image
// saved with `docker save` or as an OCI layout (a tar of layer tars, gzipped or not), a log file, a ledger backup (a
// SQLite file) or anything else. Archives are opened in memory, nested ones too (an image's layers), with the same
// credential patterns as the bundle scan (src/ops/bundleSecrets.ts). Fail closed: what cannot be opened or is too
// large to scan is a finding of its own, never a silent pass. A finding never carries the matched value.
//
// npm run secret-scan:artifacts -- <file or directory>... exits 1 on any finding. A sealed backup (src/crypto/pqenc) is
// ciphertext: scanning it proves nothing either way, so it is scanned before it is sealed, or its opened copy is.

import Database from "better-sqlite3";
import { gunzipSync, inflateRawSync } from "node:zlib";
import { scanForSecrets } from "./bundleSecrets.js";

export interface ArtifactFinding {
  /** The file, and inside an archive the entry: "release.tgz!/package/dist/x.js". */
  where: string;
  /** The pattern that matched, or "unscannable: why". */
  kind: string;
  /** A redacted excerpt (never the matched value), or the reason. */
  excerpt: string;
  /** The SHA-256 of each archive entry the finding lies in, innermost first; only when the stream scan is asked to. */
  digests?: string[];
}

export const LIMITS = { maxDepth: 4, maxEntryBytes: 256 * 1024 * 1024, maxTotalBytes: 1024 * 1024 * 1024 } as const;

type Kind = "gzip" | "zip" | "tar" | "sqlite" | "plain";

/** What a file's bytes are, by their magic numbers (not their name, which can lie). */
export function kindOf(b: Buffer): Kind {
  if (b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b) return "gzip";
  if (b.length >= 4 && b.readUInt32LE(0) === 0x04034b50) return "zip";
  if (b.length >= 512 && b.toString("latin1", 257, 262) === "ustar") return "tar";
  if (b.length >= 100 && b.toString("latin1", 0, 16) === "SQLite format 3\0") return "sqlite";
  return "plain";
}

const octal = (b: Buffer, at: number, len: number): number => {
  const s = b.toString("latin1", at, at + len).replace(/\0.*$/s, "").trim();
  if (!/^[0-7]*$/.test(s)) throw new Error("a tar header's size is not octal");
  return s === "" ? 0 : parseInt(s, 8);
};
const cstr = (b: Buffer, at: number, len: number) => b.toString("utf8", at, at + len).replace(/\0.*$/s, "");

/** A tar's regular files (ustar, with GNU long names), in order. */
export function tarEntries(b: Buffer): { path: string; content: Buffer }[] {
  const out: { path: string; content: Buffer }[] = [];
  let at = 0, longName: string | null = null;
  while (at + 512 <= b.length) {
    const h = b.subarray(at, at + 512);
    if (h.every((x) => x === 0)) break;
    const size = octal(h, 124, 12), type = String.fromCharCode(h[156]!);
    const start = at + 512, end = start + size;
    if (end > b.length) throw new Error("a tar entry runs past the end of the archive");
    const prefix = cstr(h, 345, 155), name = cstr(h, 0, 100);
    const path = longName ?? (prefix ? `${prefix}/${name}` : name);
    if (type === "L") longName = cstr(b, start, size);
    else {
      if (type === "0" || type === "\0" || type === "7") out.push({ path, content: b.subarray(start, end) });
      longName = null;
    }
    at = start + Math.ceil(size / 512) * 512;
  }
  return out;
}

/** A zip's files, stored or deflated, read from its central directory. */
export function zipEntries(b: Buffer, maxEntryBytes: number = LIMITS.maxEntryBytes): { path: string; content: Buffer }[] {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65_535); i--) if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("no zip end-of-central-directory record");
  const count = b.readUInt16LE(eocd + 10);
  let at = b.readUInt32LE(eocd + 16);
  const out: { path: string; content: Buffer }[] = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > b.length || b.readUInt32LE(at) !== 0x02014b50) throw new Error("a zip central directory entry is malformed");
    const method = b.readUInt16LE(at + 10), csize = b.readUInt32LE(at + 20), usize = b.readUInt32LE(at + 24);
    const nlen = b.readUInt16LE(at + 28), xlen = b.readUInt16LE(at + 30), clen = b.readUInt16LE(at + 32), local = b.readUInt32LE(at + 42);
    const path = b.toString("utf8", at + 46, at + 46 + nlen);
    at += 46 + nlen + xlen + clen;
    if (path.endsWith("/")) continue;
    if (local + 30 > b.length || b.readUInt32LE(local) !== 0x04034b50) throw new Error(`the zip entry ${path} has no local header`);
    const data = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const raw = b.subarray(data, data + csize);
    if (usize > maxEntryBytes) throw new Error(`the zip entry ${path} is ${usize} bytes, more than the ${maxEntryBytes} this scan opens`);
    if (method === 0) out.push({ path, content: raw });
    else if (method === 8) out.push({ path, content: inflateRawSync(raw, { maxOutputLength: maxEntryBytes }) });
    else throw new Error(`the zip entry ${path} uses compression method ${method}, which this scan cannot open`);
  }
  return out;
}

/**
 * An accepted finding: a test value or a placeholder that is no secret, by the path inside the artifact (a regular
 * expression over the entry's path without the archive's top folder, as `git archive --prefix` adds one) and the kind
 * (exactly one kind: no wildcard, so a new kind of credential in a listed file stays open).
 * An unscannable finding is never accepted.
 */
export interface AllowRule { path: string; kind: string; reason: string }

/** The findings no rule accepts. */
export function unaccepted(findings: readonly ArtifactFinding[], rules: readonly AllowRule[]): ArtifactFinding[] {
  const compiled = rules.map((r) => ({ ...r, re: new RegExp(r.path) }));
  return findings.filter((f) => {
    if (f.kind.startsWith("unscannable")) return true;
    const inner = f.where.split("!/").slice(1).join("!/").replace(/^[^/]+\//, "");
    return !compiled.some((r) => r.kind === f.kind && r.re.test(inner));
  });
}

/** Every text and blob cell of a SQLite file, one per line, read from a copy in memory (never written back). */
function sqliteText(b: Buffer): string {
  const db = new Database(b, { readonly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
    const lines: string[] = [];
    for (const { name } of tables) {
      for (const row of db.prepare(`SELECT * FROM "${name.replace(/"/g, '""')}"`).raw().iterate() as Iterable<unknown[]>) {
        for (const v of row) if (typeof v === "string") lines.push(v); else if (Buffer.isBuffer(v)) lines.push(v.toString("latin1"));
      }
    }
    return lines.join("\n");
  } finally {
    db.close();
  }
}

/** Every finding in one file's bytes, opening archives inside it (see the header). */
export function scanArtifact(name: string, bytes: Buffer, limits: { maxDepth: number; maxEntryBytes: number; maxTotalBytes: number } = LIMITS): ArtifactFinding[] {
  const findings: ArtifactFinding[] = [];
  let total = 0;
  const unscannable = (where: string, why: string) => findings.push({ where, kind: `unscannable: ${why}`, excerpt: why });
  const visit = (where: string, b: Buffer, depth: number): void => {
    total += b.length;
    if (total > limits.maxTotalBytes) { unscannable(where, `more than ${limits.maxTotalBytes} bytes in all once opened`); return; }
    let kind: Kind;
    try { kind = kindOf(b); } catch { kind = "plain"; }
    if (kind !== "plain" && depth >= limits.maxDepth) { unscannable(where, `nested deeper than ${limits.maxDepth} archives`); return; }
    try {
      if (kind === "gzip") return visit(where, gunzipSync(b, { maxOutputLength: limits.maxTotalBytes }), depth + 1);
      if (kind === "tar") { for (const e of tarEntries(b)) visit(`${where}!/${e.path}`, e.content, depth + 1); return; }
      if (kind === "zip") { for (const e of zipEntries(b, limits.maxEntryBytes)) visit(`${where}!/${e.path}`, e.content, depth + 1); return; }
    } catch (e) {
      unscannable(where, (e as Error).message.slice(0, 200));
      return;
    }
    // A SQLite file (a ledger backup): every text cell on its own line, since a record packs its values with nothing
    // between them; then its raw bytes too, below, for what free pages still hold.
    if (kind === "sqlite") {
      try {
        for (const h of scanForSecrets(sqliteText(b))) findings.push({ where, kind: h.kind, excerpt: h.excerpt });
      } catch (e) {
        unscannable(where, `the SQLite file cannot be opened: ${(e as Error).message.slice(0, 160)}`);
      }
    }
    // Text, a log, a SQLite backup or any other binary: its bytes as Latin-1 keep every ASCII credential intact.
    for (const h of scanForSecrets(b.toString("latin1"))) findings.push({ where, kind: h.kind, excerpt: h.excerpt });
  };
  visit(name, bytes, 0);
  return findings;
}
