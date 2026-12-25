// P06-044: the bill of materials and the digest of a Purser OS image are in what is attested. The appliance: the
// independent rebuild attests SHA256SUMS and, by its own digest, each file it made again bit for bit, never one that
// carries a signature; a second builder's bill of materials can match at all (sbom-normalize.jq). The workstation: the
// bill and the build provenance are attested to the pushed digest and read back before the publish ends. What the
// signing step refuses to sign is in test/appliance-install-plan.test.ts.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { main } from "../appliance/hardening/bin/purser-hardening.js";
import { attestedSubjects, compare } from "../appliance/hardening/src/rebuild.js";

const ROOT = join(import.meta.dirname, "..");
const has = (c: string) => spawnSync("sh", ["-c", `command -v ${c}`]).status === 0;
const V = "purser-appliance_45.3";
const USR = `${V}.usr-x86-64.0a1b2c3d-0000-4000-8000-000000000001.raw`;
const NAMES = [USR, `${V}.roothash`, `${V}.efi`, `${V}.image.json`, `${V}.raw`, `${V}.cdx.json`, `${V}.cbom.json`];
const sums = (o: Record<string, string> = {}) => NAMES.map((n, i) => `${(o[n] ?? String(i + 1)).repeat(64).slice(0, 64)}  ${n}\n`).join("");

describe("the appliance: what the rebuild attests", () => {
  const signedDiffer = sums({ [`${V}.efi`]: "a", [`${V}.raw`]: "b" });
  it("nothing when the release, or its bill of materials, was not made again", () => {
    for (const n of [USR, `${V}.roothash`, `${V}.cdx.json`, `${V}.cbom.json`]) {
      const c = compare(sums(), sums({ [n]: "f" }));
      expect(c, n).toMatchObject({ reproduced: false, differs: [n] });
      expect(() => attestedSubjects(sums(), "e".repeat(64), c)).toThrow(/not reproduced/);
    }
    const noBill = sums().split("\n").filter((l) => !l.endsWith(".cdx.json")).join("\n");
    expect(compare(sums(), noBill)).toMatchObject({ reproduced: false, missing: [`${V}.cdx.json`] });
    expect(() => attestedSubjects(noBill, "e".repeat(64), compare(noBill, noBill))).toThrow(/bill of materials is not among/);
  });
  it("SHA256SUMS, the /usr image, the root hash, the manifest and both bills by digest; not a file that carries a signature", () => {
    const names = attestedSubjects(sums(), "e".repeat(64), compare(sums(), signedDiffer)).trim().split("\n");
    expect(names[0]).toBe(`${"e".repeat(64)}  SHA256SUMS`);
    expect(names.slice(1).map((l) => l.slice(66)).sort()).toEqual([USR, `${V}.roothash`, `${V}.image.json`, `${V}.cdx.json`, `${V}.cbom.json`].sort());
    expect(names).toContain(`${"1".repeat(64)}  ${USR}`);
  });
  it("the program writes that list only for a release it reproduced, and the workflow attests exactly it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "attested-"));
    try {
      const f = (n: string) => join(dir, n);
      writeFileSync(f("pub"), sums()); writeFileSync(f("bad"), sums({ [USR]: "f" })); writeFileSync(f("good"), signedDiffer);
      const run = (rebuilt: string) => main(["rebuild-compare", "--published", f("pub"), "--rebuilt", f(rebuilt), "--attest", f("attested.sha256")]);
      expect(await run("bad")).toBe(1);
      expect(existsSync(f("attested.sha256"))).toBe(false);
      expect(await run("good")).toBe(0);
      expect(readFileSync(f("attested.sha256"), "utf8").split("\n")[0]).toBe(`${createHash("sha256").update(sums()).digest("hex")}  SHA256SUMS`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    expect(readFileSync(join(ROOT, "appliance/hardening/scripts/rebuild-check.sh"), "utf8")).toContain('--attest "$rel/attested.sha256"');
    expect(readFileSync(join(ROOT, ".github/workflows/purser-os-rebuild.yml"), "utf8")).toMatch(/uses: actions\/attest@[0-9a-f]{40}[^\n]*\n\s+with:\n\s+subject-checksums: release\/attested\.sha256\n/);
  });
  it("the comparison really starts from a checkout: the script's own command, run as it stands", () => {
    const s = readFileSync(join(ROOT, "appliance/hardening/scripts/rebuild-check.sh"), "utf8");
    const cmd = /^.*purser-hardening\.ts"? rebuild-compare [^\n]*\n[^\n]*$/m.exec(s)![0];
    const dir = mkdtempSync(join(tmpdir(), "rebuild-cmd-"));
    try {
      const go = (rebuilt: string) => {
        writeFileSync(join(dir, "SHA256SUMS"), sums()); writeFileSync(join(dir, "SHA256SUMS.rebuilt"), rebuilt);
        const r = spawnSync("bash", ["-euo", "pipefail", "-c", `${cmd}\necho "ok=$ok"`], { cwd: dir, encoding: "utf8", env: { ...process.env, REPO_DIR: ROOT, rel: dir } });
        return r.stdout + r.stderr;
      };
      expect(go(sums({ [USR]: "f" }))).toBe("ok=0\n");
      expect(existsSync(join(dir, "attested.sha256"))).toBe(false);
      expect(JSON.parse(readFileSync(join(dir, "rebuild-report.json"), "utf8"))).toMatchObject({ reproduced: false, differs: [USR] });
      expect(go(signedDiffer)).toBe("ok=1\n");
      expect(readFileSync(join(dir, "attested.sha256"), "utf8")).toContain("  SHA256SUMS\n");
    } finally { rmSync(dir, { recursive: true, force: true }); }
    // Node alone does not read this program's TypeScript imports; a DEV build's timestamp key is made by the same program.
    for (const f of ["rebuild-check.sh", "prepare.sh"]) expect(readFileSync(join(ROOT, "appliance/hardening/scripts", f), "utf8"), f).not.toMatch(/\bnode "?[^\s"]*purser-hardening\.ts/);
  }, 60_000);
  it("the rebuild reads the committed release key: a fresh checkout has no build inputs", () => {
    const s = readFileSync(join(ROOT, "appliance/hardening/scripts/rebuild-check.sh"), "utf8");
    expect(s).toMatch(/spki --key "\$APPLIANCE_DIR\/pins\/appliance-release-key\.pub"\) >"\$key"/);
    expect(s).not.toMatch(/PURSER_RELEASE_KEY="\$INPUTS_DIR/);
  });
  it("build.sh puts both bills beside the image before SHA256SUMS is made over all of it", () => {
    const b = readFileSync(join(ROOT, "appliance/scripts/build.sh"), "utf8");
    const at = (x: string) => { expect(b).toContain(x); return b.indexOf(x); };
    expect(at('scripts/sbom.sh" "$out" "$base"')).toBeLessThan(at("xargs sha256sum >SHA256SUMS"));
    expect(at('cp "$REPO_DIR/docs/security/os-cbom.json" "$out/$base.cbom.json"')).toBeLessThan(at("xargs sha256sum >SHA256SUMS"));
  });

  it.skipIf(!has("jq"))("two runs of the bill of materials over one image give the same bytes; another package still shows", () => {
    const bill = (seed: string, pkg = "7.3.11") => {
      const u = (n: number) => `${seed.repeat(8)}-0000-4000-8000-${String(n).padStart(12, "0")}`;
      const os = { "bom-ref": u(2), type: "operating-system", name: "fedora", version: "45" }, k = { "bom-ref": "pkg:rpm/fedora/kernel-core@1", type: "library", name: "kernel-core", version: pkg };
      const two = [{ "bom-ref": u(3), type: "application", name: "same", version: "1" }, { "bom-ref": u(4), type: "application", name: "same", version: "2" }];
      return { bomFormat: "CycloneDX", serialNumber: `urn:uuid:${u(9)}`, metadata: { timestamp: `2026-12-25T00:00:0${seed}Z`, component: { "bom-ref": u(1), type: "operating-system", name: "purser-appliance", version: V } },
        components: seed === "1" ? [os, k, ...two] : [...two.reverse(), k, os], dependencies: [{ ref: u(1), dependsOn: seed === "1" ? [u(2), u(3)] : [u(3), u(2)] }, { ref: u(2), dependsOn: [k["bom-ref"]] }] };
    };
    const norm = (b: object) => { const r = spawnSync("jq", ["-f", join(ROOT, "appliance/scripts/sbom-normalize.jq")], { input: JSON.stringify(b), encoding: "utf8" }); expect(r.status, r.stderr).toBe(0); return r.stdout; };
    expect(norm(bill("1"))).toBe(norm(bill("2")));
    expect(norm(bill("1"))).not.toBe(norm(bill("2", "7.3.12")));
    const out = JSON.parse(norm(bill("1"))) as { metadata: { component: { "bom-ref": string } }; dependencies: { ref: string; dependsOn: string[] }[]; components: { "bom-ref": string }[] };
    expect(out.dependencies.find((d) => d.ref === out.metadata.component["bom-ref"])!.dependsOn).toEqual(["application:same", "operating-system:fedora"]);
    expect(out.components.map((c) => c["bom-ref"])).toContain("application:same:2");
    // A bill with nothing to replace is left whole.
    expect(JSON.parse(norm({ components: [{ "bom-ref": "pkg:a", name: "a" }] }))).toEqual({ components: [{ "bom-ref": "pkg:a", name: "a" }] });
  });
});

describe("the workstation: the pushed image's digest carries its bill of materials and its provenance", () => {
  type Step = { name?: string; id?: string; uses?: string; run?: string; if?: string; with?: Record<string, unknown> };
  const pub = (parseYaml(readFileSync(join(ROOT, ".github/workflows/workstation-image.yml"), "utf8")) as { jobs: Record<string, { steps: Step[] }> }).jobs.publish!;
  it("two attestations, one digest, and the publish ends by reading both back", () => {
    const attests = pub.steps.filter((s) => s.uses?.startsWith("actions/attest@"));
    expect(attests.map((s) => [s.with!["subject-name"], s.with!["subject-digest"], s.with!["push-to-registry"], "sbom-path" in s.with!])).toEqual([true, false].map((bom) => ["ghcr.io/agamemnon-coder/purser-os-workstation", "${{ steps.push.outputs.digest }}", true, bom]));
    expect(pub.steps.at(-1)!.name).toBe("Read both attestations back");
    expect(pub.steps.at(-1)!.if).toBeUndefined();
  });
  it("fails when either one is missing", () => {
    const run = pub.steps.at(-1)!.run!;
    const go = (missing: string) => {
      const dir = mkdtempSync(join(tmpdir(), "attest-back-"));
      try {
        writeFileSync(join(dir, "gh"), `#!/bin/bash\necho "$*" >> ${dir}/log\ncase "$*" in *"--predicate-type ${missing} "*) exit 1 ;; esac\n`); chmodSync(join(dir, "gh"), 0o755);
        const r = spawnSync("bash", ["-e", "-c", run], { encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH}`, REPO: "o/r", DIGEST: "sha256:abc", GITHUB_SHA: "c0ffee", GITHUB_STEP_SUMMARY: join(dir, "summary") } });
        return { status: r.status, log: readFileSync(join(dir, "log"), "utf8") };
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    const ok = go("none");
    expect(ok.status).toBe(0);
    for (const l of ok.log.trim().split("\n")) expect(l).toMatch(/oci:\/\/ghcr\.io\/agamemnon-coder\/purser-os-workstation@sha256:abc --bundle-from-oci -R o\/r .*--signer-workflow o\/r\/\.github\/workflows\/workstation-image\.yml --source-digest c0ffee/);
    expect(go("https://cyclonedx.org/bom").status).toBe(1);
    expect(go("https://slsa.dev/provenance/v1").status).toBe(1);
  });
});
