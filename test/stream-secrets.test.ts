// P04-018: the streaming secret scan (src/ops/streamSecrets.ts) for artifacts too large for memory, such as the 8 GB
// workstation image. Built here with small windows, so a credential lands across a read boundary, inside a gzipped
// layer inside an image tar: it is found once, at its path, never printed; a clean image has no finding; a broken or
// too-deep archive is a finding, never a pass. Credential-shaped values are assembled at run time.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { scanFileStream, scanStream } from "../src/ops/streamSecrets.js";

const AWS = ["AK", "IA", "Q".repeat(16)].join("");
const PEM = ["-----BEGIN ", "PRIVATE KEY-----"].join("");

function tar(files: Record<string, string | Buffer>): Buffer {
  const parts: Buffer[] = [];
  for (const [name, body] of Object.entries(files)) {
    const data = Buffer.isBuffer(body) ? body : Buffer.from(body);
    const h = Buffer.alloc(512);
    h.write(name, 0, 100, "utf8");
    h.write("0000644\0", 100); h.write("0000000\0", 108); h.write("0000000\0", 116);
    h.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124);
    h.write("00000000000\0", 136);
    h.write("        ", 148);
    h.write("0", 156);
    h.write("ustar\0", 257); h.write("00", 263);
    parts.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}

/** Feeds `b` in reads of `n` bytes, as a file stream would. */
async function* reads(b: Buffer, n: number): AsyncIterable<Buffer> {
  for (let i = 0; i < b.length; i += n) yield b.subarray(i, i + n);
}

const SMALL = { window: 4096, overlap: 256 };

describe("streaming secret scan (P04-018, images larger than memory)", () => {
  it("finds a key split across two windows once, inside a gzipped layer inside an image, and never prints it", async () => {
    const filler = "x".repeat(4096 - 10);
    const layer = gzipSync(tar({ "etc/purser/env": `${filler}AWS_KEY=${AWS}\n${"y".repeat(9000)}\n` }));
    const image = tar({ "manifest.json": "[]", "blobs/sha256/abc": layer });
    for (const read of [1, 7, 512, 100_000]) {
      const f = await scanStream("image.tar", reads(image, read), SMALL);
      expect(f.map((x) => `${x.where}: ${x.kind}`)).toEqual(["image.tar!/blobs/sha256/abc!/etc/purser/env: AWS access key id"]);
      expect(JSON.stringify(f)).not.toContain(AWS);
    }
  });

  it("finds every key in a long plain stream, each once, wherever the windows fall", async () => {
    const parts: string[] = [];
    for (let i = 0; i < 40; i++) parts.push("z".repeat(997 + i * 13), i % 2 ? AWS : PEM);
    const f = await scanStream("disk.raw", reads(Buffer.from(parts.join("\n")), 333), SMALL);
    expect(f.filter((x) => x.kind === "AWS access key id")).toHaveLength(20);
    expect(f.filter((x) => x.kind === "private key (PEM)")).toHaveLength(20);
  });

  it("a clean image has no finding; the same image with the key has one (read from disk as a stream)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-stream-"));
    const clean = join(dir, "clean.tar"), dirty = join(dir, "dirty.tar.gz");
    writeFileSync(clean, tar({ "usr/bin/purser": "#!/bin/sh\necho ok\n".repeat(2000) }));
    writeFileSync(dirty, gzipSync(tar({ "usr/bin/purser": `#!/bin/sh\n${PEM}\n` })));
    expect(await scanFileStream(clean, SMALL)).toEqual([]);
    expect((await scanFileStream(dirty, SMALL)).map((x) => x.kind)).toEqual(["private key (PEM)"]);
  });

  it("refuses to pass what it cannot read: a truncated tar, a broken gzip, archives nested too deep", async () => {
    const t = tar({ "a.txt": "a".repeat(2000) });
    const cut = await scanStream("cut.tar", reads(t.subarray(0, 1200), 100), SMALL);
    expect(cut.map((x) => x.kind)).toEqual(["unscannable: a tar entry runs past the end of the archive"]);
    const gz = gzipSync(Buffer.from(`${"q".repeat(5000)}`));
    const broken = await scanStream("bad.gz", reads(Buffer.concat([gz.subarray(0, 20), Buffer.alloc(600, 7)]), 64), SMALL);
    expect(broken.some((x) => x.kind.startsWith("unscannable"))).toBe(true);
    let deep: Buffer = Buffer.from(AWS);
    for (let i = 0; i < 6; i++) deep = gzipSync(deep);
    const d = await scanStream("deep.gz", reads(deep, 50), { ...SMALL, maxDepth: 4 });
    expect(d.map((x) => x.kind)).toEqual(["unscannable: nested deeper than 4 archives"]);
  });

  it("the window must exceed the overlap", async () => {
    await expect(scanStream("x", reads(Buffer.from("a"), 1), { window: 10, overlap: 10 })).rejects.toThrow(/window/);
  });
});

describe("what the stream cannot open is never a pass", () => {
  it("a zip is opened in memory (a key in it found), and one over the limit is a finding", async () => {
    const { zipStore } = await import("../src/lib/zip.js");
    const z = Buffer.from(zipStore([{ path: "conf/env", content: `KEY=${AWS}\n` }], "2026-12-12T00:00:00Z"));
    const f = await scanStream("bundle.zip", reads(z, 100), SMALL);
    expect(f.map((x) => x.kind)).toEqual(["AWS access key id"]);
    const big = await scanStream("bundle.zip", reads(z, 100), { ...SMALL, maxInMemory: 64 });
    expect(big.map((x) => x.kind)).toEqual(["unscannable: a zip of more than 64 bytes cannot be read as a stream"]);
  });
  describe("bzip2, as an SELinux module's files are packed (27 Dec 2026: they stopped every publish of Purser OS)", () => {
    const pack = (text: string | Buffer) => { const r = spawnSync("bzip2", ["-c"], { input: text }); expect(r.status, String(r.stderr)).toBe(0); return r.stdout; };
    const KEY = ["AK", "IA", "Q".repeat(16)].join("");
    const kinds = async (b: Buffer, size = 700) => (await scanStream("m.cil", reads(b, size), SMALL)).map((x) => x.kind);

    it("a key in it is found, also inside an archive, and the finding does not carry it", async () => {
      const found = await scanStream("image.tar", reads(tar({ "etc/selinux/x/cil": pack(`(allow a b)\nKEY=${KEY}\n`) }), 900), SMALL);
      expect(found.map((x) => [x.where, x.kind])).toEqual([["image.tar!/etc/selinux/x/cil", "AWS access key id"]]);
      expect(JSON.stringify(found)).not.toContain(KEY);
    });
    it("a broken one, a cut one and bytes behind its end are findings", async () => {
      const whole = pack(Array.from({ length: 5000 }, (_, i) => `(allow a${i * 7919} b)`).join("\n")), broken = Buffer.from(whole);
      broken.fill(0x55, 40, 80);
      expect(await kinds(broken)).toEqual([expect.stringMatching(/^unscannable: bzip2-compressed/)]);
      expect(await kinds(whole.subarray(0, whole.length - 20))).toEqual([expect.stringMatching(/^unscannable: bzip2-compressed/)]);
      expect(await kinds(Buffer.concat([whole, Buffer.from(`KEY=${KEY}`)]))).toEqual([expect.stringMatching(/^unscannable: bzip2-compressed.*trailing garbage/)]);
    });
    it("a large broken one does not hold up the archive around it", async () => {
      const big = Buffer.concat([Buffer.from("BZh9"), Buffer.alloc(3_000_000, 7)]);
      const found = await scanStream("image.tar", reads(tar({ "a.bz2": big, "z.env": `KEY=${KEY}` }), 65_536), SMALL);
      expect(found.map((x) => x.where)).toEqual(["image.tar!/a.bz2", "image.tar!/z.env"]);
    }, 20_000);
    it("one packed too deep is a finding", async () => {
      let b: Buffer = Buffer.from("x".repeat(600));
      for (let n = 0; n < 6; n++) b = pack(b);
      expect(await kinds(b)).toEqual([expect.stringMatching(/^unscannable: nested deeper than/)]);
    });
    it("an ordinary one is no finding", async () => {
      expect(await kinds(pack("(block purserws)\n".repeat(20_000)))).toEqual([]);
    });
  });

  it("xz, 7-Zip and LZ4 are unscannable findings, at the top or inside an image", async () => {
    const xz = Buffer.concat([Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]), Buffer.alloc(600, 1)]);
    const bz = Buffer.concat([Buffer.from("BZh9"), Buffer.alloc(600, 2)]);
    expect((await scanStream("disk.img.xz", reads(xz, 64), SMALL)).map((x) => x.kind)).toEqual(["unscannable: xz-compressed: not opened by the scan"]);
    // bzip2 is opened, so what is no bzip2 behind its first bytes is a broken one.
    expect((await scanStream("x.bz2", reads(bz, 64), SMALL)).map((x) => x.kind)).toEqual([expect.stringMatching(/^unscannable: bzip2-compressed, and bzip2 refused it/)]);
    const image = tar({ "usr/lib/modules/x.ko.xz": xz });
    expect((await scanStream("image.tar", reads(image, 1000), SMALL)).map((x) => `${x.where}: ${x.kind}`)).toEqual(["image.tar!/usr/lib/modules/x.ko.xz: unscannable: xz-compressed: not opened by the scan"]);
  });
  it("zstd is opened where this Node has it (a key inside found)", async (ctx) => {
    const zlib = await import("node:zlib");
    const make = (zlib as { zstdCompressSync?: (b: Buffer) => Buffer }).zstdCompressSync;
    if (!make) return ctx.skip("this Node has no zstd");
    const f = await scanStream("layer.zst", reads(make(Buffer.from(`x${PEM}x`)), 50), SMALL);
    expect(f.map((x) => x.kind)).toEqual(["private key (PEM)"]);
  });
});
