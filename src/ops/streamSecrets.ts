// Secret scanning of artifacts too large to hold in memory (master checklist P04-018): the 8 GB workstation image, a
// big log export, a disk image. src/ops/artifactSecrets.ts opens a file in memory (a release archive, a backup) and
// stops at 1 GiB, as a finding; this reads the same file as a stream, a window at a time, with the same credential
// patterns (src/ops/bundleSecrets.ts). Nothing larger than one window and the overlap is held at once.
//
// What it opens as it streams: gzip, zstd and bzip2 (an OCI layer, a .tar.gz, an SELinux module) and tar (docker save, an OCI layout, a layer),
// nested ones too, each entry named "image.tar!/blobs/sha256/ab…!/etc/purser/x"; a zip (its directory is at its end)
// is held in memory up to the in-memory scan's limit and opened there. xz, 7-Zip and LZ4 are not opened: each is
// an "unscannable" finding. Anything else is scanned as bytes (Latin-1 keeps every ASCII credential intact), so a raw
// disk image or a log is covered too. Fail closed: a broken archive or
// one nested too deep is a finding of its own, never a silent pass. A finding never carries the matched value.
//
// Windows overlap by OVERLAP bytes, and a hit is reported in the window where it starts before the overlap begins, so a
// credential split across two reads is found once, whole, as long as it is shorter than the overlap (a PEM private key
// is a few kilobytes; the overlap is 64 KiB).

import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import * as zlib from "node:zlib";
import { createHash } from "node:crypto";
import { createGunzip } from "node:zlib";
import { Duplex, PassThrough } from "node:stream";
import { scanForSecrets } from "./bundleSecrets.js";
import { LIMITS, scanArtifact, type ArtifactFinding } from "./artifactSecrets.js";

export const STREAM_LIMITS = { window: 8 * 1024 * 1024, overlap: 64 * 1024, maxDepth: 4, maxInMemory: LIMITS.maxEntryBytes } as const;
type Limits = { window: number; overlap: number; maxDepth: number; maxInMemory: number; hashes?: boolean };

/** Something bytes are written to, in order, then ended. */
interface Sink { write(b: Buffer): Promise<void>; end(): Promise<void> }

/** Plain bytes: scanned a window at a time, each hit reported once (see the header). */
class TextSink implements Sink {
  private buf: Buffer[] = [];
  private len = 0;
  constructor(private readonly where: string, private readonly out: ArtifactFinding[], private readonly lim: Limits) {}
  private scan(final: boolean): void {
    const all = Buffer.concat(this.buf, this.len);
    const text = all.toString("latin1");
    const cut = final ? Infinity : text.length - this.lim.overlap;
    for (const h of scanForSecrets(text)) if (h.at < cut) this.out.push({ where: this.where, kind: h.kind, excerpt: h.excerpt });
    const keep = final ? Buffer.alloc(0) : all.subarray(all.length - this.lim.overlap);
    this.buf = [Buffer.from(keep)];
    this.len = keep.length;
  }
  async write(b: Buffer): Promise<void> {
    this.buf.push(b);
    this.len += b.length;
    if (this.len >= this.lim.window + this.lim.overlap) this.scan(false);
  }
  async end(): Promise<void> { this.scan(true); }
}

/** A gzip stream: inflated as it comes, its output sniffed again. */
class GzipSink implements Sink {
  private readonly input = new PassThrough();
  private readonly done: Promise<void>;
  constructor(where: string, out: ArtifactFinding[], lim: Limits, depth: number, make: () => NodeJS.ReadWriteStream = createGunzip) {
    const inner = sniff(where, out, lim, depth + 1);
    const gz = make();
    this.input.pipe(gz);
    this.done = (async () => {
      try {
        for await (const chunk of gz) await inner.write(chunk as Buffer);
      } catch (e) {
        out.push({ where, kind: `unscannable: ${(e as Error).message.slice(0, 160)}`, excerpt: "the compressed stream is broken" });
        this.input.resume(); // the rest of a broken stream is taken and dropped, or the archive around it would wait for ever
      }
      await inner.end();
    })();
  }
  async write(b: Buffer): Promise<void> {
    if (!this.input.write(b)) await new Promise<void>((r) => this.input.once("drain", () => r()));
  }
  async end(): Promise<void> { this.input.end(); await this.done; }
}

/**
 * bzip2 has no decoder in Node: the system's own program opens it. Anything it says is a refusal, also "trailing garbage
 * after EOF ignored" (a key could stand there), and so is a machine without it.
 */
function bunzip2(): NodeJS.ReadWriteStream {
  const p = spawn("bzip2", ["-dc"], { stdio: ["pipe", "pipe", "pipe"] });
  const opened = new PassThrough();
  let said = "";
  p.stderr.on("data", (d: Buffer) => { if (said.length < 400) said += d.toString("latin1"); });
  p.stdin.on("error", () => { /* it stopped reading: its exit says why */ });
  p.stdout.pipe(opened, { end: false });
  p.on("error", (e) => opened.destroy(new Error(`bzip2-compressed, and bzip2 did not start: ${e.message}`)));
  p.on("close", (code) => { if (code === 0 && !said) opened.end(); else opened.destroy(new Error(`bzip2-compressed, and bzip2 refused it: ${said.replace(/\s+/g, " ").trim() || `exit ${code}`}`)); });
  const input = new PassThrough();
  input.pipe(p.stdin);
  return Duplex.from({ writable: input, readable: opened } as unknown as Parameters<typeof Duplex.from>[0]);
}

/** xz, bzip2, 7-Zip and LZ4 by their magic numbers: bzip2 is opened (above), the others are not. */
function otherCompression(b: Buffer): string | null {
  if (b.length >= 6 && b.subarray(0, 6).equals(Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]))) return "xz";
  if (b.length >= 6 && b.subarray(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))) return "7-Zip";
  if (b.length >= 4 && b.readUInt32LE(0) === 0x184d2204) return "lz4";
  if (b.length >= 4 && b.toString("latin1", 0, 3) === "BZh" && b[3]! >= 0x31 && b[3]! <= 0x39) return "bzip2";
  return null;
}

const zstdStream = (zlib as { createZstdDecompress?: () => NodeJS.ReadWriteStream }).createZstdDecompress;

/** A finding for what cannot be opened; the rest of its bytes are taken and dropped. */
function unscannableSink(where: string, out: ArtifactFinding[], why: string): Sink {
  out.push({ where, kind: `unscannable: ${why}`, excerpt: why });
  return { write: async () => {}, end: async () => {} };
}

/** Held in memory (up to `max` bytes) and scanned by the in-memory scan; more than that is a finding. */
class BufferedSink implements Sink {
  private parts: Buffer[] = [];
  private len = 0;
  private over = false;
  constructor(private readonly where: string, private readonly out: ArtifactFinding[], private readonly max: number) {}
  async write(b: Buffer): Promise<void> {
    if (this.over) return;
    this.len += b.length;
    if (this.len > this.max) { this.over = true; this.parts = []; return; }
    this.parts.push(Buffer.from(b));
  }
  async end(): Promise<void> {
    if (this.over) { this.out.push({ where: this.where, kind: `unscannable: a zip of more than ${this.max} bytes cannot be read as a stream`, excerpt: "a zip larger than the in-memory scan takes" }); return; }
    this.out.push(...scanArtifact(this.where, Buffer.concat(this.parts, this.len)));
  }
}

/** Hashes a tar entry as it passes, and writes the SHA-256 on every finding inside it (`digests`): how an image scan
 *  tells a file exactly as its publisher ships it from one of ours (src/ops/imageSecrets.ts). */
class HashSink implements Sink {
  private readonly hash = createHash("sha256");
  private readonly from: number;
  constructor(private readonly inner: Sink, private readonly out: ArtifactFinding[], from: number) { this.from = from; }
  async write(b: Buffer): Promise<void> { this.hash.update(b); await this.inner.write(b); }
  async end(): Promise<void> {
    await this.inner.end();
    const digest = this.hash.digest("hex");
    for (const f of this.out.slice(this.from)) f.digests = [...(f.digests ?? []), digest];
  }
}

const octal = (h: Buffer, at: number, len: number): number | null => {
  const s = h.toString("latin1", at, at + len).replace(/\0.*$/s, "").trim();
  return /^[0-7]*$/.test(s) ? (s === "" ? 0 : parseInt(s, 8)) : null;
};
const cstr = (b: Buffer, at: number, len: number) => b.toString("utf8", at, at + len).replace(/\0.*$/s, "");

/** A tar stream: each regular file's content goes to a sink of its own, named after the entry. */
class TarSink implements Sink {
  private head: Buffer[] = [];
  private headLen = 0;
  private left = 0;
  private pad = 0;
  private entry: Sink | null = null;
  private longName: Buffer[] | null = null;
  private pendingLong: string | null = null;
  private broken = false;
  private ended = false;
  constructor(private readonly where: string, private readonly out: ArtifactFinding[], private readonly lim: Limits, private readonly depth: number) {}

  private async header(h: Buffer): Promise<void> {
    if (h.every((x) => x === 0)) { this.ended = true; return; }
    const size = octal(h, 124, 12);
    if (size === null) { this.broken = true; this.out.push({ where: this.where, kind: "unscannable: a tar header's size is not octal", excerpt: "a tar header's size is not octal" }); return; }
    const type = String.fromCharCode(h[156]!);
    const prefix = cstr(h, 345, 155), name = cstr(h, 0, 100);
    const path = this.pendingLong ?? (prefix ? `${prefix}/${name}` : name);
    this.left = size;
    this.pad = (512 - (size % 512)) % 512;
    if (type === "L") { this.longName = []; this.entry = null; return; }
    this.pendingLong = null;
    const from = this.out.length;
    this.entry = type === "0" || type === "\0" || type === "7" ? sniff(`${this.where}!/${path}`, this.out, this.lim, this.depth + 1) : null;
    if (this.entry && this.lim.hashes) this.entry = new HashSink(this.entry, this.out, from);
    if (this.left === 0) await this.close();
  }
  private async close(): Promise<void> {
    if (this.longName) { this.pendingLong = Buffer.concat(this.longName).toString("utf8").replace(/\0.*$/s, ""); this.longName = null; }
    if (this.entry) { await this.entry.end(); this.entry = null; }
  }
  async write(b: Buffer): Promise<void> {
    let at = 0;
    while (at < b.length && !this.broken && !this.ended) {
      if (this.left > 0) {
        const n = Math.min(this.left, b.length - at);
        const part = b.subarray(at, at + n);
        if (this.longName) this.longName.push(Buffer.from(part)); else if (this.entry) await this.entry.write(part);
        this.left -= n;
        at += n;
        if (this.left === 0) await this.close();
      } else if (this.pad > 0) {
        const n = Math.min(this.pad, b.length - at);
        this.pad -= n;
        at += n;
      } else {
        const n = Math.min(512 - this.headLen, b.length - at);
        this.head.push(b.subarray(at, at + n));
        this.headLen += n;
        at += n;
        if (this.headLen === 512) {
          const h = Buffer.concat(this.head, 512);
          this.head = [];
          this.headLen = 0;
          await this.header(h);
        }
      }
    }
  }
  async end(): Promise<void> {
    if (!this.broken && !this.ended && (this.left > 0 || this.headLen > 0)) this.out.push({ where: this.where, kind: "unscannable: a tar entry runs past the end of the archive", excerpt: "the tar stream ends inside an entry" });
    if (this.entry) await this.entry.end();
  }
}

/** Waits for the first 512 bytes, decides by magic numbers (never the name), then forwards to the right sink. */
function sniff(where: string, out: ArtifactFinding[], lim: Limits, depth: number): Sink {
  let first: Buffer[] = [];
  let firstLen = 0;
  let target: Sink | null = null;
  const decide = (b: Buffer): Sink => {
    const gzip = b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b;
    const tar = b.length >= 512 && b.toString("latin1", 257, 262) === "ustar";
    const zip = b.length >= 4 && b.readUInt32LE(0) === 0x04034b50;
    const zstd = b.length >= 4 && b.readUInt32LE(0) === 0xfd2fb528;
    const other = otherCompression(b);
    if ((gzip || tar || zip || zstd || other === "bzip2") && depth >= lim.maxDepth) return unscannableSink(where, out, `nested deeper than ${lim.maxDepth} archives`);
    if (gzip) return new GzipSink(where, out, lim, depth);
    if (zstd) return typeof zstdStream === "function" ? new GzipSink(where, out, lim, depth, zstdStream) : unscannableSink(where, out, "zstd-compressed, and this Node has no zstd: not opened");
    if (tar) return new TarSink(where, out, lim, depth);
    // A zip's directory is at its end: it cannot be read as a stream. Held in memory up to the in-memory scan's entry
    // limit and opened there (scanArtifact); larger, it is a finding, never a pass.
    if (zip) return new BufferedSink(where, out, lim.maxInMemory);
    if (other === "bzip2") return new GzipSink(where, out, lim, depth, bunzip2);
    if (other) return unscannableSink(where, out, `${other}-compressed: not opened by the scan`);
    return new TextSink(where, out, lim);
  };
  return {
    async write(b) {
      if (target) return target.write(b);
      first.push(b);
      firstLen += b.length;
      if (firstLen < 512) return;
      const all = Buffer.concat(first, firstLen);
      first = [];
      target = decide(all);
      await target.write(all);
    },
    async end() {
      if (!target) {
        const all = Buffer.concat(first, firstLen);
        target = decide(all);
        if (all.length) await target.write(all);
      }
      await target.end();
    },
  };
}

/** Every finding in a stream of bytes named `name`, opening gzip and tar inside it as it goes. */
export async function scanStream(name: string, chunks: AsyncIterable<Buffer | Uint8Array>, limits: Partial<Limits> = {}): Promise<ArtifactFinding[]> {
  const lim: Limits = { ...STREAM_LIMITS, ...limits };
  if (!(lim.overlap > 0 && lim.window > lim.overlap)) throw new Error("the window must be larger than the overlap");
  const out: ArtifactFinding[] = [];
  const s = sniff(name, out, lim, 0);
  for await (const c of chunks) await s.write(Buffer.isBuffer(c) ? c : Buffer.from(c));
  await s.end();
  return out;
}

/** A file on disk, read as a stream (1 MiB reads): the way to scan an image larger than memory. */
export function scanFileStream(path: string, limits: Partial<Limits> = {}): Promise<ArtifactFinding[]> {
  return scanStream(path, createReadStream(path, { highWaterMark: 1024 * 1024 }) as AsyncIterable<Buffer>, limits);
}
