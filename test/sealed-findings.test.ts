// scripts/sealed-findings.mjs (v1.7.0): the AI audit's and the red team's findings travel between the job that holds
// the model key and the job that uploads them to code scanning as a run artifact, which anyone who can read a public
// repository can download. So they travel sealed: AES-256-GCM under the repository secret AI_FINDINGS_KEY (32 random
// bytes, base64). Without the key the artifact is noise; a changed byte is refused.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { keyFrom, open, seal } from "../scripts/sealed-findings.mjs";

const key = randomBytes(32);
const plain = Buffer.from(JSON.stringify({ version: "2.1.0", runs: [{ results: [{ message: { text: "a finding" } }] }] }));

describe("sealed findings", () => {
  it("opens what it sealed, and the sealed text holds nothing of the plain text", () => {
    const s = seal(plain, key);
    expect(s).not.toContain("finding");
    expect(Buffer.from(JSON.parse(s).data, "base64").toString("utf8")).not.toContain("finding");
    expect(open(s, key).equals(plain)).toBe(true);
    expect(seal(plain, key)).not.toBe(s); // a fresh IV each time
  });

  it("refuses the wrong key and a changed byte", () => {
    const s = seal(plain, key);
    expect(() => open(s, randomBytes(32))).toThrow();
    const o = JSON.parse(s) as { data: string };
    const d = Buffer.from(o.data, "base64");
    d[0] = d[0]! ^ 1;
    expect(() => open(JSON.stringify({ ...o, data: d.toString("base64") }), key)).toThrow();
  });

  it("takes the whole 16-byte tag only: a shorter one, right or guessed, is refused", () => {
    const o = JSON.parse(seal(plain, key)) as { tag: string };
    for (const n of [4, 8, 12, 15]) expect(() => open(JSON.stringify({ ...o, tag: Buffer.from(o.tag, "base64").subarray(0, n).toString("base64") }), key), `${n} bytes`).toThrow();
  });

  it("takes only a 32-byte key in base64", () => {
    expect(keyFrom(key.toString("base64")).equals(key)).toBe(true);
    expect(() => keyFrom("")).toThrow(/AI_FINDINGS_KEY/);
    expect(() => keyFrom(randomBytes(16).toString("base64"))).toThrow(/32 bytes/);
  });

  it("runs as the workflows run it: plain node, the key in FINDINGS_KEY", () => {
    const dir = mkdtempSync(join(tmpdir(), "sealed-"));
    writeFileSync(join(dir, "in.sarif"), plain);
    const env = { ...process.env, FINDINGS_KEY: key.toString("base64") };
    execFileSync(process.execPath, ["scripts/sealed-findings.mjs", "seal", join(dir, "in.sarif"), join(dir, "sealed", "x.sealed")], { env });
    execFileSync(process.execPath, ["scripts/sealed-findings.mjs", "open", join(dir, "sealed", "x.sealed"), join(dir, "out.sarif")], { env });
    expect(readFileSync(join(dir, "out.sarif")).equals(plain)).toBe(true);
    expect(() => execFileSync(process.execPath, ["scripts/sealed-findings.mjs", "open", join(dir, "sealed", "x.sealed"), join(dir, "o2")], { env: { ...process.env, FINDINGS_KEY: "" }, stdio: "pipe" })).toThrow();
  });
});
