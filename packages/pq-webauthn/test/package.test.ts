// purser-pq-webauthn as a package: `npm pack` builds it (ESM with declarations) and packs only dist, README.md,
// CHANGELOG.md, LICENSE and package.json; the built JavaScript runs under plain `node`, with no TypeScript loader, and
// loads @noble/post-quantum only when a post-quantum key is checked (an ES256-only relying party never evaluates it).
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { bareEnv } from "../../../test/support/commands.js";

const PKG = resolve(import.meta.dirname, "..");
const ROOT = resolve(PKG, "../..");
const exec = promisify(execFile);
const NPM = process.platform === "win32" ? "npm.cmd" : "npm";
const temps: string[] = [];
afterAll(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

describe("purser-pq-webauthn as a package", () => {
  it("packs its build and runs under plain node; @noble/post-quantum loads only for an ML-DSA key", { timeout: 240_000 }, async () => {
    const pkg = JSON.parse(readFileSync(join(PKG, "package.json"), "utf8")) as Record<string, unknown>;
    const root = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { engines: unknown; dependencies: Record<string, string> };
    expect(pkg).toMatchObject({ name: "purser-pq-webauthn", version: "0.1.0", type: "module", license: "MIT", engines: root.engines, sideEffects: false });
    // One runtime dependency, pinned exactly, the same version Purser itself runs.
    expect(pkg.dependencies).toEqual({ "@noble/post-quantum": root.dependencies["@noble/post-quantum"] });

    const out = mkdtempSync(join(tmpdir(), "pq-webauthn-pack-"));
    temps.push(out);
    const packed = JSON.parse((await exec(NPM, ["pack", "--ignore-scripts=false", "--json", "--pack-destination", out, "--no-audit", "--no-fund", "--no-update-notifier"], { cwd: PKG, encoding: "utf8", shell: process.platform === "win32", timeout: 180_000 })).stdout.replace(/^[^[]*/, "")) as { files: { path: string }[] }[];
    const files = packed[0]!.files.map((f) => f.path).sort();
    expect(files.filter((f) => !f.startsWith("dist/"))).toEqual(["CHANGELOG.md", "LICENSE", "README.md", "package.json"]);
    expect(files).toContain("dist/index.js");
    expect(files).toContain("dist/index.d.ts");
    expect(files.filter((f) => /\.test\.|\/test\//.test(f))).toEqual([]);

    const check = join(out, "check.mjs");
    writeFileSync(check, `
import * as m from ${JSON.stringify(pathToFileURL(join(PKG, "dist/index.js")).href)};
// An ES256 COSE key (kty 2, alg -7, crv 1, x, y) and an ML-DSA-65 one (kty 7, alg -49, pub of 1952 bytes), in CBOR.
const es = m.parseCosePublicKey(new Uint8Array([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20, ...new Array(32).fill(1), 0x22, 0x58, 0x20, ...new Array(32).fill(2)]));
const pq = m.parseCosePublicKey(new Uint8Array([0xa3, 0x01, 0x07, 0x03, 0x38, 0x30, 0x20, 0x59, 0x07, 0xa0, ...new Array(1952).fill(3)]));
console.log(JSON.stringify({ es: m.algName(es.alg), pq: pq.params.name, fp: (await m.spkiFingerprint(pq)).length, verdict: await m.verifySignature(pq, new Uint8Array(8), new Uint8Array(3309)) }));
`);
    // Run with the package directory's resolution (dist/ finds @noble/post-quantum up the tree, as an installed copy would).
    const run = await exec(process.execPath, [check], { cwd: PKG, env: bareEnv(), encoding: "utf8" });
    expect(JSON.parse(run.stdout)).toEqual({ es: "ES256", pq: "ML-DSA-65", fp: 64, verdict: false });

    // The built verifier imports @noble/post-quantum only dynamically.
    const sig = readFileSync(join(PKG, "dist/signature.js"), "utf8");
    expect(sig).toMatch(/await import\("@noble\/post-quantum\/ml-dsa\.js"\)/);
    expect(sig).not.toMatch(/^import .*@noble/m);
  });
  it("check-pack: the tarball ships only what it should, and the README's example runs from it outside the repository", { timeout: 240_000 }, async () => {
    const run = await exec(process.execPath, [join(PKG, "../check-pack.mjs")], { cwd: PKG, encoding: "utf8", timeout: 220_000 });
    const r = JSON.parse(run.stdout.trim().split("\n").pop()!) as { name: string; problems: string[]; example: string };
    expect(r).toMatchObject({ name: "purser-pq-webauthn", problems: [] });
    expect(r.example).toMatch(/ran$/);
  });
});
