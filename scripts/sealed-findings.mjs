// Findings sealed between two jobs of one run (v1.7.0; docs/ai-engineering.md). The weekly AI security audit
// (claude-security-audit.yml) and the weekly red team (redteam-weekly.yml) write their findings in the job that holds
// the model key, and upload them to GitHub code scanning from a second job that holds security-events: write and no
// model key. Between the two they travel as a run artifact, which anyone who can read a public repository can
// download, so they travel sealed: AES-256-GCM under the repository secret AI_FINDINGS_KEY (32 random bytes, base64;
// `openssl rand -base64 32`), a fresh 12-byte IV each time, the tag checked on opening. Without the key the artifact
// is noise, and a changed byte is refused.
//
//   FINDINGS_KEY=… node scripts/sealed-findings.mjs seal <plain file> <sealed file>
//   FINDINGS_KEY=… node scripts/sealed-findings.mjs open <sealed file> <plain file>
//
// Plain Node (no dependencies, no TypeScript loader), so the upload job runs it from a one-file checkout.
/* global process, Buffer */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const AAD = Buffer.from("purser/sealed-findings/v1");

/** The key from its base64 form: exactly 32 bytes, or an error that names the secret. @param {string | undefined} b64 */
export function keyFrom(b64) {
  if (!b64) throw new Error("FINDINGS_KEY is empty: set the repository secret AI_FINDINGS_KEY (openssl rand -base64 32)");
  const key = Buffer.from(b64, "base64");
  if (key.length !== 32) throw new Error(`FINDINGS_KEY must be 32 bytes in base64 (AI_FINDINGS_KEY), not ${key.length}`);
  return key;
}

/** @param {Buffer} plain @param {Buffer} key @returns {string} */
export function seal(plain, key) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(AAD);
  const data = Buffer.concat([c.update(plain), c.final()]);
  return JSON.stringify({ v: 1, alg: "A256GCM", iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") });
}

/** @param {string} sealed @param {Buffer} key @returns {Buffer} */
export function open(sealed, key) {
  const o = JSON.parse(sealed);
  if (o.v !== 1 || o.alg !== "A256GCM") throw new Error("not a sealed-findings file (v1, A256GCM)");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(o.iv, "base64"), { authTagLength: 16 });
  d.setAAD(AAD);
  d.setAuthTag(Buffer.from(o.tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(o.data, "base64")), d.final()]);
}

if (process.argv[1]?.endsWith("sealed-findings.mjs")) {
  const [cmd, from, to] = process.argv.slice(2);
  if (!(cmd === "seal" || cmd === "open") || !from || !to) {
    process.stderr.write("usage: node scripts/sealed-findings.mjs seal|open <in> <out> (FINDINGS_KEY in the environment)\n");
    process.exit(2);
  }
  const key = keyFrom(process.env.FINDINGS_KEY);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, cmd === "seal" ? seal(readFileSync(from), key) : open(readFileSync(from, "utf8"), key));
}
