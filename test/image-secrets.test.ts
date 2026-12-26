// P04-018 and P17-010: before the workstation image is published, every layer is read for keys and tokens
// (src/ops/imageSecrets.ts, npm run secret-scan:artifacts -- --image), and the bill of materials must be that image's
// own. A small made-up OCI archive stands in for the 8 GB one: a planted key in our layer stops it and is never printed,
// a key a later layer deletes still stops it, a file exactly as Fedora ships it does not, a changed copy at the same path
// does. Then the workflow: nothing is kept or pushed before the scan, and only the file that was scanned.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { imageLayers, ImageScanError, judgeImage, rpmDigests } from "../src/ops/imageSecrets.js";
import { scanStream } from "../src/ops/streamSecrets.js";

const AWS = ["AK", "IA", "Q".repeat(16)].join("");
const PEM = ["-----BEGIN ", "PRIVATE KEY-----"].join("");
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const dir = mkdtempSync(join(tmpdir(), "purser-image-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function tar(files: Record<string, string | Buffer>): Buffer {
  const parts: Buffer[] = [];
  for (const [name, body] of Object.entries(files)) {
    const data = Buffer.from(body as string);
    const h = Buffer.alloc(512);
    h.write(name, 0, 100); h.write("0000644\0", 100); h.write("0000000\0", 108); h.write("0000000\0", 116);
    h.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124); h.write("00000000000\0", 136); h.write("        ", 148);
    h.write("0", 156); h.write("ustar\0", 257); h.write("00", 263);
    h.write(`${h.reduce((a, b) => a + b, 0).toString(8).padStart(6, "0")}\0 `, 148);
    parts.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}

function image(layers: Record<string, string | Buffer>[]) {
  const raw = layers.map(tar), blobs = raw.map((r) => gzipSync(r)), ids = raw.map((r) => `sha256:${sha(r)}`);
  const config = JSON.stringify({ rootfs: { type: "layers", diff_ids: ids } });
  const manifest = JSON.stringify({ config: { digest: `sha256:${sha(config)}` }, layers: blobs.map((b) => ({ digest: `sha256:${sha(b)}` })) });
  const files: Record<string, string | Buffer> = {
    ...Object.fromEntries(blobs.map((b) => [`blobs/sha256/${sha(b)}`, b])),
    [`blobs/sha256/${sha(config)}`]: config, [`blobs/sha256/${sha(manifest)}`]: manifest,
    "index.json": JSON.stringify({ manifests: [{ digest: `sha256:${sha(manifest)}` }] }),
  };
  return { files, ids, bytes: tar(files), member: (p: string) => String(files[p]) };
}

const BASE = { "usr/lib/fedora-test.pem": `${PEM}\nfrom Fedora` };
const FEDORA_FILE = `${PEM}\na test key in a package's own documentation`;
const filler = Array.from({ length: 1000 }, (_, i) => sha(`file ${i}`)).join("\n");
const rpmText = `${filler}\n\n${sha(FEDORA_FILE)}\n`;
const one = async function* (b: Buffer) { yield b; };

async function judge(layers: Record<string, string | Buffer>[], rules: { path: string; kind: string; reason: string }[] = []) {
  const im = image(layers);
  const found = await scanStream("image.tar", one(im.bytes), { hashes: true, maxDepth: 6 });
  return judgeImage(found, imageLayers(im.member, Object.keys(im.files), [im.ids[0]!]), rpmDigests(rpmText), rules);
}

describe("the image's layers, one by one", () => {
  it("a planted key in our layer stops it, also when a later layer deletes the file", async () => {
    const v = await judge([BASE, { "etc/purser/env": `KEY=${AWS}` }, { "etc/purser/.wh.env": "" }]);
    expect(v.open.map((f) => [f.where.split("!/").at(-1), f.kind])).toEqual([["etc/purser/env", "AWS access key id"]]);
    expect(v.base).toBe(1);
    expect(JSON.stringify(v)).not.toContain(AWS);
  });
  it("a file exactly as Fedora ships it is counted; one byte more at the same path is ours again", async () => {
    expect(await judge([BASE, { "usr/share/doc/x.pem": FEDORA_FILE }])).toEqual({ open: [], base: 1, published: 1, accepted: 0 });
    expect((await judge([BASE, { "usr/share/doc/x.pem": `${FEDORA_FILE}.` }])).open).toHaveLength(1);
  });
  it("a rule accepts its own path and kind only", async () => {
    const rule = [{ path: "^usr/lib/tool/", kind: "private key (PEM)", reason: "the tool's own text" }];
    expect((await judge([BASE, { "usr/lib/tool/a.js": PEM }], rule)).accepted).toBe(1);
    expect((await judge([BASE, { "usr/lib/tool/a.js": AWS }], rule)).open).toHaveLength(1);
    expect((await judge([BASE, { "opt/usr/lib/tool/a.js": PEM }], rule)).open).toHaveLength(1);
  });
  it("what could not be opened in our layer stops it too", async () => {
    const xz = Buffer.concat([Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0]), Buffer.alloc(600, 1)]);
    expect((await judge([BASE, { "opt/x.xz": xz }])).open[0]!.kind).toMatch(/^unscannable/);
  });
  it("a finding on a whole base layer (it could not be read) is never counted as the base's", () => {
    const im = image([BASE, { a: "b" }]);
    const l = imageLayers(im.member, Object.keys(im.files), [im.ids[0]!]);
    expect(judgeImage([{ where: `image.tar!/blobs/sha256/${[...l.base][0]}`, kind: "unscannable: broken", excerpt: "" }], l, rpmDigests(rpmText), []).open).toHaveLength(1);
  });
  it("refuses another base, a base that is the whole image, a missing layer and an rpm list that is none", () => {
    const im = image([BASE, { a: "b" }]), names = Object.keys(im.files);
    expect(() => imageLayers(im.member, names, [`sha256:${"0".repeat(64)}`])).toThrow(/not the first layers/);
    expect(() => imageLayers(im.member, names, im.ids)).toThrow(ImageScanError);
    expect(() => imageLayers(im.member, names, [])).toThrow(ImageScanError);
    expect(() => imageLayers(im.member, names.slice(1), [im.ids[0]!])).toThrow(/not in the archive/);
    expect(() => rpmDigests(sha("x"))).toThrow(/names 1 files/);
    expect(() => rpmDigests(`${filler}\nbash`)).toThrow(/not a SHA-256/);
  });
});

describe("the command the workflow runs", () => {
  const run = (layers: Record<string, string>[], base?: string[]) => {
    const im = image(layers), f = (n: string, c: string | Buffer) => { writeFileSync(join(dir, n), c); return join(dir, n); };
    return spawnSync("npx", ["tsx", "scripts/secret-scan-artifacts.ts", "--image", f("i.tar", im.bytes), "--base-layers", f("b.json", JSON.stringify(base ?? [im.ids[0]])),
      "--rpm-digests", f("r.txt", rpmText), "--allow", "security/policies/image-secrets-allow.json"], { encoding: "utf8" });
  };
  it("exits 1 on a planted key and names the file, never the value; 0 on a clean image; 2 when it cannot judge", () => {
    const bad = run([BASE, { "etc/purser/env": `KEY=${AWS}` }]);
    expect(bad.status).toBe(1);
    expect(bad.stdout).toContain("etc/purser/env: AWS access key id: [REDACTED]");
    expect(bad.stdout + bad.stderr).not.toContain(AWS);
    const ok = run([BASE, { "etc/purser/env": "MODE=test" }]);
    expect([ok.status, ok.stderr]).toEqual([0, ""]);
    expect(run([BASE, { a: "b" }], ["sha256:x"]).status).toBe(2);
  }, 60_000);
});

describe("the workflow: nothing leaves before the scan", () => {
  type Step = { name?: string; id?: string; if?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> };
  const wf = parseYaml(readFileSync(".github/workflows/workstation-image.yml", "utf8")) as { jobs: Record<string, { needs?: string; outputs?: Record<string, string>; steps: Step[] }> };
  const build = wf.jobs.build!, pub = wf.jobs.publish!;
  it("the scan runs whenever the image is kept, before it is kept, and cannot be passed over", () => {
    const scan = build.steps.findIndex((s) => s.id === "scan"), save = build.steps.findIndex((s) => s.run?.startsWith("podman save"));
    const keep = build.steps.findIndex((s) => s.with?.name === "purser-os-workstation-oci");
    expect(save).toBeGreaterThan(0);
    expect(scan).toBeGreaterThan(save);
    expect(keep).toBeGreaterThan(scan);
    expect(build.steps[scan]!.if).toBe(build.steps[keep]!.if);
    expect(build.steps[scan]).not.toHaveProperty("continue-on-error");
    expect(build.steps[scan]!.run).toContain("secret-scan:artifacts -- --image");
  });
  it("the publish job pushes only the file that was scanned, with a bill of materials of this version and commit", () => {
    expect(pub.needs).toBe("build");
    const check = pub.steps.findIndex((s) => s.name === "The scanned image and its own bill of materials");
    expect(check).toBeGreaterThan(pub.steps.findIndex((s) => s.with?.name === "purser-os-workstation-sbom"));
    expect(pub.steps.findIndex((s) => s.id === "push")).toBeGreaterThan(check);
    expect(build.outputs).toEqual({ scanned: "${{ steps.scan.outputs.sha256 }}" });
    const step = pub.steps[check]!;
    expect(step.env!.SCANNED).toBe("${{ needs.build.outputs.scanned }}");
    const commit = "0123456789abcdef0123456789abcdef01234567";
    const bom = (version: string, c: string, rpms: number) => JSON.stringify({ bomFormat: "CycloneDX", metadata: { component: { name: "purser-os-workstation", version } },
      components: [{ name: "purser-workstation", purl: `pkg:github/x/y@${c}#z` }, ...Array.from({ length: rpms }, (_, i) => ({ name: `p${i}`, purl: `pkg:rpm/fedora/p${i}@1` }))] });
    const go = (text: string | null, scanned?: string) => {
      writeFileSync(join(dir, "purser-os-workstation.tar"), "image");
      if (text === null) rmSync(join(dir, "purser-os-workstation.cdx.json"), { force: true }); else writeFileSync(join(dir, "purser-os-workstation.cdx.json"), text);
      return spawnSync("bash", ["-e", "-c", step.run!], { encoding: "utf8", env: { PATH: process.env.PATH, RUNNER_TEMP: dir, SCANNED: scanned ?? sha("image"), VERSION: "45.7", GITHUB_SHA: commit } });
    };
    expect(go(bom("45.7", commit, 200)).status).toBe(0);
    expect(go(bom("45.7", commit, 200), "").stdout).toContain("not scanned for keys");
    expect(go(bom("45.7", commit, 200), sha("another")).stdout).toContain("not the file that was scanned");
    for (const wrong of [bom("45.6", commit, 200), bom("45.7", "f".repeat(40), 200), bom("45.7", commit, 3), "not json", null]) expect(go(wrong).status).not.toBe(0);
  });
});
