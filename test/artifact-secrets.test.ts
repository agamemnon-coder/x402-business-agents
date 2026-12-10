// P04-018: secret scanning of release archives, container images, logs and backups (src/ops/artifactSecrets.ts). Each
// kind is built here, in memory or in a temporary directory, with a credential-shaped test value assembled at run time
// (so no committed file holds one): the scan finds it at its path inside the archive, never prints it, finds nothing in
// the same artifact without it, and reports what it cannot open instead of passing it.
import Database from "better-sqlite3";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { kindOf, scanArtifact, tarEntries, unaccepted, zipEntries, type AllowRule } from "../src/ops/artifactSecrets.js";
import { zipStore } from "../src/lib/zip.js";

// Shapes of real credentials, assembled here so no committed file carries one.
const AWS = ["AK", "IA", "Q".repeat(16)].join("");
const GITHUB = ["gh", "p_", "x".repeat(36)].join("");
const PEM = ["-----BEGIN ", "PRIVATE KEY-----"].join("");

/** A ustar archive of these files (enough of the format for the scan: name, size, type, checksum). */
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
    h.write(`${h.reduce((s, x) => s + x, 0).toString(8).padStart(6, "0")}\0 `, 148);
    parts.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}

/** A zip whose one entry is deflated (method 8), as release zips are. */
function deflatedZip(name: string, body: string): Buffer {
  const data = deflateRawSync(Buffer.from(body)), n = Buffer.from(name);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(body.length, 22); local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(body.length, 24); central.writeUInt16LE(n.length, 28); central.writeUInt32LE(0, 42);
  const cdAt = local.length + n.length + data.length;
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length + n.length, 12); end.writeUInt32LE(cdAt, 16);
  return Buffer.concat([local, n, data, central, n, end]);
}

describe("what the artifact scan opens", () => {
  it("tells archives by their bytes, not their names", () => {
    expect(kindOf(gzipSync("x"))).toBe("gzip");
    expect(kindOf(zipStore([{ path: "a", content: "b" }], "2026-12-10T00:00:00Z"))).toBe("zip");
    expect(kindOf(tar({ a: "b" }))).toBe("tar");
    expect(kindOf(Buffer.from("plain log line"))).toBe("plain");
    expect(tarEntries(tar({ "dir/a.txt": "one", "b.txt": "two" })).map((e) => [e.path, e.content.toString()])).toEqual([["dir/a.txt", "one"], ["b.txt", "two"]]);
    expect(zipEntries(deflatedZip("logs/run.log", "hello")).map((e) => [e.path, e.content.toString()])).toEqual([["logs/run.log", "hello"]]);
  });
});

describe("secrets in release archives, container images, logs and backups", () => {
  it("a release tarball (.tar.gz): found at its path inside, never printed", () => {
    const release = gzipSync(tar({ "package/dist/index.js": `export const k = "${AWS}";`, "package/README.md": "fine" }));
    const f = scanArtifact("purser-1.9.0.tgz", release);
    expect(f.map((x) => [x.where, x.kind])).toEqual([["purser-1.9.0.tgz!/package/dist/index.js", "AWS access key id"]]);
    expect(JSON.stringify(f)).not.toContain(AWS);
    expect(scanArtifact("clean.tgz", gzipSync(tar({ "package/dist/index.js": "export const k = 1;" })))).toEqual([]);
  });

  it("a release zip, stored or deflated", () => {
    expect(scanArtifact("r.zip", zipStore([{ path: "bin/purser.env", content: `TOKEN=${GITHUB}` }], "2026-12-10T00:00:00Z")).map((x) => x.where)).toEqual(["r.zip!/bin/purser.env"]);
    expect(scanArtifact("r.zip", deflatedZip("keys/signing.pem", `${PEM}\nMIIE...`)).map((x) => [x.where, x.kind])).toEqual([["r.zip!/keys/signing.pem", "private key (PEM)"]]);
  });

  it("a container image saved with docker save: a tar of gzipped layer tars", () => {
    const layer = gzipSync(tar({ "app/.env": `AWS_ACCESS_KEY_ID=${AWS}`, "app/server.js": "listen(8080)" }));
    const image = tar({ "manifest.json": '[{"Layers":["blobs/sha256/aa"]}]', "blobs/sha256/aa": layer });
    expect(scanArtifact("purser-image.tar", image).map((x) => x.where)).toEqual(["purser-image.tar!/blobs/sha256/aa!/app/.env"]);
  });

  it("a log file, as text or as JSON lines", () => {
    const log = [`{"at":"2026-12-10T09:00:00Z","msg":"calling","auth":"Bearer ${"y".repeat(48)}"}`, "plain line"].join("\n");
    expect(scanArtifact("runner.log", Buffer.from(log)).map((x) => x.kind)).toEqual(["bearer token literal"]);
    expect(scanArtifact("runner.log", Buffer.from('{"msg":"auth: Bearer [REDACTED]"}'))).toEqual([]);
  });

  it("a ledger backup (a SQLite file) with a credential in a row", () => {
    const dir = mkdtempSync(join(tmpdir(), "artifact-secrets-"));
    const file = join(dir, "ledger-backup.db");
    const db = new Database(file);
    db.exec("CREATE TABLE settings (key TEXT, value TEXT)");
    db.prepare("INSERT INTO settings VALUES (?, ?)").run("github", GITHUB);
    db.close();
    const f = scanArtifact("ledger-backup.db", readFileSync(file));
    expect(f.map((x) => x.kind)).toEqual(["GitHub token"]);
    const clean = join(dir, "clean.db");
    const c = new Database(clean); c.exec("CREATE TABLE t (v TEXT)"); c.prepare("INSERT INTO t VALUES (?)").run("nothing here"); c.close();
    expect(scanArtifact("clean.db", readFileSync(clean))).toEqual([]);
  });
});

describe("fail closed: what cannot be scanned is a finding", () => {
  it("a truncated archive, an entry past the size limit, a zip bomb, and archives nested too deep", () => {
    const tgz = gzipSync(tar({ "a.txt": "x".repeat(2000) }));
    expect(scanArtifact("cut.tar", tar({ "a.txt": "x".repeat(2000) }).subarray(0, 1100))[0]).toMatchObject({ where: "cut.tar", kind: "unscannable: a tar entry runs past the end of the archive" });
    expect(scanArtifact("cut.tgz", tgz.subarray(0, tgz.length - 8))[0]!.kind).toMatch(/^unscannable: /);
    const bomb = gzipSync(Buffer.alloc(4 * 1024 * 1024));
    expect(scanArtifact("bomb.gz", bomb, { maxDepth: 4, maxEntryBytes: 1024 * 1024, maxTotalBytes: 2 * 1024 * 1024 })[0]!.kind).toMatch(/^unscannable: /);
    const bigEntry = Buffer.alloc(2 * 1024 * 1024, 0x61);
    expect(scanArtifact("big.zip", deflatedZip("a.log", bigEntry.toString()), { maxDepth: 4, maxEntryBytes: 1024 * 1024, maxTotalBytes: 1024 ** 3 })[0]!.kind).toBe(`unscannable: the zip entry a.log is ${bigEntry.length} bytes, more than the 1048576 this scan opens`);
    let nested: Buffer = Buffer.from(`k=${AWS}`);
    for (let i = 0; i < 6; i++) nested = gzipSync(nested);
    expect(scanArtifact("deep.gz", nested)).toEqual([{ where: "deep.gz", kind: "unscannable: nested deeper than 4 archives", excerpt: "nested deeper than 4 archives" }]);
    expect(scanArtifact("weird.zip", Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40)]))[0]!.kind).toBe("unscannable: no zip end-of-central-directory record");
  });
});

describe("accepted findings (security/policies/artifact-secrets-allow.json)", () => {
  const allow = JSON.parse(readFileSync("security/policies/artifact-secrets-allow.json", "utf8")) as { format: string; rules: AllowRule[] };

  it("accepts the release archive's test values and placeholders by path and kind, and nothing else", () => {
    expect(allow.format).toBe("purser.artifact-secrets-allow/v1");
    const release = gzipSync(tar({ "x402-business-agents-v1.9.0/test/signer.test.ts": `const id = "${AWS}";`, "x402-business-agents-v1.9.0/src/server.ts": `const id = "${AWS}";` }));
    const found = scanArtifact("v1.9.0.tar.gz", release);
    expect(found).toHaveLength(2);
    expect(unaccepted(found, allow.rules).map((f) => f.where)).toEqual(["v1.9.0.tar.gz!/x402-business-agents-v1.9.0/src/server.ts"]);
    // A rule names a kind: the placeholder's file accepts its placeholder's kind only.
    const sandbox = scanArtifact("r.tgz", gzipSync(tar({ "p/appliance/research-sandbox/vm/init": `KEY=${GITHUB}` })));
    expect(unaccepted(sandbox, allow.rules)).toHaveLength(1);
  });

  it("never accepts what could not be scanned, nor a wildcard: each rule names one exact file and one kind (review of p1-a)", () => {
    expect(unaccepted([{ where: "a.tgz!/p/test/x", kind: "unscannable: cut", excerpt: "cut" }], allow.rules)).toHaveLength(1);
    for (const r of allow.rules) {
      expect(r.kind, r.path).not.toBe("*");
      expect(r.path, r.path).toMatch(/^\^[A-Za-z0-9_/-]+(\\\.[A-Za-z0-9_-]+)*\$$/);
    }
    // A test file not listed, with a credential-shaped value, stays open: the test folder as a whole is not accepted.
    const other = scanArtifact("r.tgz", gzipSync(tar({ "p/test/new-thing.test.ts": `const k = "${AWS}";` })));
    expect(unaccepted(other, allow.rules)).toHaveLength(1);
    // And a wildcard kind in a rule accepts nothing.
    expect(unaccepted(other, [{ path: "^test/new-thing\\.test\\.ts$", kind: "*", reason: "a rule written as a wildcard" }])).toHaveLength(1);
  });
});
