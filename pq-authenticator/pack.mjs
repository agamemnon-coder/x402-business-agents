/* global process, console, Buffer */
// Packs the built extension (dist/) as a CRX3 file signed with the owner's CRX key, for Purser OS's force-install
// (appliance/CONTRACT.md §4). Writes <out>/purser-pq-authenticator.crx and <out>/extension-id.txt (32 letters a-p,
// derived from the key, the id Chromium gives the extension). The key is a file the owner keeps (appliance/KEYS.md,
// part 2): read here, never printed, never written anywhere.
//
//   npm run pack -- --key <CRX key PEM> --out <dir> [--dist <dir>]
//
// CRX3 (Chromium components/crx_file): "Cr24", version 3 (uint32 LE), the header's length (uint32 LE), the header
// (protobuf CrxFileHeader: sha256_with_rsa = 2 { public_key = 1, signature = 2 }, signed_header_data = 10000, which is
// SignedData { crx_id = 1 }), then the ZIP. The signature is RSASSA-PKCS1-v1_5 SHA-256 over
// "CRX3 SignedData\x00" ‖ uint32 LE length of signed_header_data ‖ signed_header_data ‖ the ZIP. crx_id is the first
// 16 bytes of SHA-256(public key, DER SubjectPublicKeyInfo). The ZIP is stored (no compression), its entries sorted, with
// a fixed time: the same dist/ and key give the same file.
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));

export function varint(n) {
  const out = [];
  while (n > 0x7f) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
  out.push(n);
  return Buffer.from(out);
}
const field = (num, bytes) => Buffer.concat([varint((num << 3) | 2), varint(bytes.length), bytes]);

/** A stored ZIP of every file under `dir`, names sorted, DOS time 1980-01-01 00:00. */
export function storedZip(dir) {
  const files = [];
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p); else files.push(p);
    }
  };
  walk(dir);
  const local = [], central = [];
  let offset = 0;
  for (const p of files) {
    const name = Buffer.from(relative(dir, p).split("\\").join("/"), "utf8");
    const data = readFileSync(p);
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(0, 8);
    head.writeUInt16LE(0, 10); head.writeUInt16LE(0x21, 12); head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(name.length, 26); head.writeUInt16LE(0, 28);
    local.push(head, name, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(0, 10);
    c.writeUInt16LE(0, 12); c.writeUInt16LE(0x21, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

/** The extension id Chromium derives from a public key: the first 16 bytes of its SHA-256, each nibble as a-p. */
export function extensionId(spkiDer) {
  return [...createHash("sha256").update(spkiDer).digest().subarray(0, 16).toString("hex")].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
}

export function crx3(zip, keyPem) {
  const key = createPrivateKey(keyPem);
  if (key.asymmetricKeyType !== "rsa") throw new Error("the CRX key must be an RSA key (sha256_with_rsa)");
  const spki = createPublicKey(key).export({ type: "spki", format: "der" });
  const crxId = createHash("sha256").update(spki).digest().subarray(0, 16);
  const signedHeaderData = field(1, crxId);
  const len = Buffer.alloc(4);
  len.writeUInt32LE(signedHeaderData.length);
  const signature = sign("sha256", Buffer.concat([Buffer.from("CRX3 SignedData\x00", "binary"), len, signedHeaderData, zip]), key);
  const header = Buffer.concat([field(2, Buffer.concat([field(1, spki), field(2, signature)])), field(10000, signedHeaderData)]);
  const prefix = Buffer.alloc(12);
  prefix.write("Cr24", 0, "ascii"); prefix.writeUInt32LE(3, 4); prefix.writeUInt32LE(header.length, 8);
  return { crx: Buffer.concat([prefix, header, zip]), id: extensionId(spki) };
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const keyPath = arg("--key"), out = arg("--out");
  if (!keyPath || !out) throw new Error("usage: npm run pack -- --key <CRX key PEM> --out <dir> [--dist <dir>]");
  const dist = resolve(arg("--dist") ?? join(here, "dist"));
  const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
  if (typeof manifest.version !== "string") throw new Error("dist/manifest.json has no version: npm run build first");
  // Only a release build is packed (build.mjs): a dev build allows http://localhost and must never be installed.
  const built = existsSync(join(dist, "BUILD.json")) ? JSON.parse(readFileSync(join(dist, "BUILD.json"), "utf8")) : null;
  if (built?.mode !== "release") throw new Error("dist/ is not a release build (BUILD.json mode): run npm run build, not build:dev");
  if ((manifest.content_scripts ?? []).some((c) => (c.matches ?? []).some((u) => /^http:\/\/localhost/.test(u)))) throw new Error("dist/manifest.json matches http://localhost: a dev build is never packed");
  const { crx, id } = crx3(storedZip(dist), readFileSync(resolve(keyPath)));
  mkdirSync(resolve(out), { recursive: true });
  writeFileSync(join(resolve(out), "purser-pq-authenticator.crx"), crx);
  writeFileSync(join(resolve(out), "extension-id.txt"), `${id}\n`);
  console.log(`packed ${manifest.name ?? "extension"} ${manifest.version} as ${id} (${crx.length} bytes) into ${resolve(out)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(`pack: ${e.message}`); process.exitCode = 1; }
}
