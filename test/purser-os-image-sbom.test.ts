// The Purser OS Workstation image's SBOM (appliance/workstation/src/imageSbom.ts, scripts/sbom.ts) and the workflow
// steps that write and attest it (.github/workflows/workstation-image.yml; CRA Annex I Part II (1), docs/compliance/cra.md).
// Refusals first: an rpm line that is not the query's shape, a list too short to be the desktop's, a Containerfile that
// does not pin its base, pins without hashes. Then the bill: deterministic, every RPM with its package URL and licence,
// the base by digest, Firecracker and the jailer by hash, Claude Code by version, Purser's layer at its commit. Then the
// workflow: built every run, from the image's own rpm database, attested to the pushed digest with least privilege.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { imageSbom, parsePins, parseRpms, RPM_QUERY, SbomError } from "../appliance/workstation/src/imageSbom.js";

const ROOT = join(import.meta.dirname, "..");
const containerfile = readFileSync(join(ROOT, "appliance/workstation/Containerfile"), "utf8");
const pins = parsePins(readFileSync(join(ROOT, "appliance/pins/inputs.env"), "utf8"));
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const line = (n: string, e = "0", v = "1.0", r = "1.fc45", a = "x86_64", l = "MIT") => [n, e, v, r, a, l].join("\t");
const LIST = [line("gpg-pubkey", "0", "f577861e", "6720e9b4", "noarch", "pubkey"), line("kernel-core", "0", "7.3.9", "300.fc45"), line("openssl-libs", "1", "3.5.4", "2.fc45", "x86_64", "Apache-2.0"), line("bash", "0", "5.3.0", "2.fc45", "x86_64", "(none)"),
  ...Array.from({ length: 220 }, (_, i) => line(`pkg${i}`, "0", "1.0", "1.fc45", i % 2 ? "noarch" : "x86_64"))].join("\n") + "\n";

describe("the image SBOM: refusals", () => {
  it("refuses an rpm line that is not the query's shape", () => {
    expect(() => parseRpms(`${LIST}bash 5.3\n`)).toThrow(SbomError);
    expect(() => parseRpms(`${LIST}${line("$(id)")}\n`)).toThrow(/not a line of the rpm query/);
    expect(() => parseRpms(`${LIST}${line("ok", "x")}\n`)).toThrow(/not a line/);
    expect(() => parseRpms(`${LIST}${line("ok", "0", "1", "1", "sparc")}\n`)).toThrow(/not a line/);
  });
  it("refuses a list too short to be the desktop image's rpm database", () => {
    expect(() => parseRpms(`${line("bash")}\n`)).toThrow(/names 1 packages/);
  });
  it("refuses a Containerfile that does not pin its base, pins without hashes, a bad version or commit", () => {
    const rpms = parseRpms(LIST);
    expect(() => imageSbom({ rpms, containerfile: "FROM quay.io/fedora/fedora-silverblue:45\n", pins, imageVersion: "45.1", commit: COMMIT })).toThrow(/does not pin/);
    expect(() => imageSbom({ rpms, containerfile, pins: { ...pins, FIRECRACKER_BIN_SHA256: "nope" }, imageVersion: "45.1", commit: COMMIT })).toThrow(/not a SHA-256/);
    expect(() => imageSbom({ rpms, containerfile, pins, imageVersion: "45.1; rm -rf /", commit: COMMIT })).toThrow(/not a version/);
    expect(() => imageSbom({ rpms, containerfile, pins, imageVersion: "45.1", commit: "main" })).toThrow(/full SHA-1/);
  });
});

describe("the image SBOM: the bill", () => {
  const text = imageSbom({ rpms: parseRpms(LIST), containerfile, pins, imageVersion: "45.123", commit: COMMIT });
  const bom = JSON.parse(text) as { bomFormat: string; specVersion: string; serialNumber: string; metadata: { component: { name: string; version: string; type: string } }; components: { "bom-ref": string; name: string; version: string; purl: string; hashes?: { content: string }[]; licenses?: { license: { name: string } }[] }[]; dependencies: { ref: string; dependsOn: string[] }[] };
  const by = (n: string) => bom.components.find((c) => c.name === n)!;

  it("is CycloneDX 1.6 about purser-os-workstation, deterministic, with a content-derived serial", () => {
    expect([bom.bomFormat, bom.specVersion, bom.metadata.component.name, bom.metadata.component.version, bom.metadata.component.type]).toEqual(["CycloneDX", "1.6", "purser-os-workstation", "45.123", "operating-system"]);
    expect(imageSbom({ rpms: parseRpms(LIST), containerfile, pins, imageVersion: "45.123", commit: COMMIT })).toBe(text);
    expect(bom.serialNumber).toMatch(/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(text).not.toMatch(/"timestamp"/);
  });
  it("names every RPM by package URL with epoch, arch and licence; gpg-pubkey is not software", () => {
    expect(by("openssl-libs").purl).toBe("pkg:rpm/fedora/openssl-libs@3.5.4-2.fc45?arch=x86_64&epoch=1&distro=fedora-45");
    expect(by("openssl-libs").version).toBe("1:3.5.4-2.fc45");
    expect(by("openssl-libs").licenses).toEqual([{ license: { name: "Apache-2.0" } }]);
    expect(by("bash").licenses).toEqual([{ license: { name: "(not declared)" } }]);
    expect(bom.components.find((c) => c.name === "gpg-pubkey")).toBeUndefined();
    expect(bom.components.filter((c) => c.purl.startsWith("pkg:rpm/"))).toHaveLength(223);
  });
  it("names the base by its pinned digest, Firecracker and the jailer by hash, Claude Code by version, Purser at its commit", () => {
    const digest = /fedora-silverblue:45@sha256:([0-9a-f]{64})/.exec(containerfile)![1]!;
    expect(by("fedora-silverblue").hashes).toEqual([{ alg: "SHA-256", content: digest }]);
    expect(by("firecracker").hashes![0]!.content).toBe(pins.FIRECRACKER_BIN_SHA256);
    expect(by("jailer").hashes![0]!.content).toBe(pins.JAILER_BIN_SHA256);
    expect(by("@anthropic-ai/claude-code").version).toBe(/claude-code@(\d+\.\d+\.\d+)/.exec(containerfile)![1]);
    expect(by("purser-workstation").purl).toContain(COMMIT);
    expect(bom.dependencies[0]!.dependsOn).toHaveLength(bom.components.length);
  });
  it("asks rpm for exactly the six tab-separated fields it parses", () => {
    expect(RPM_QUERY).toBe("%{NAME}\\t%{EPOCHNUM}\\t%{VERSION}\\t%{RELEASE}\\t%{ARCH}\\t%{LICENSE}\\n");
  });
});

describe("the workflow writes and attests it", () => {
  const text = readFileSync(join(ROOT, ".github/workflows/workstation-image.yml"), "utf8");
  type Step = { name?: string; uses?: string; run?: string; id?: string; with?: Record<string, unknown>; env?: Record<string, string> };
  const wf = parseYaml(text) as { permissions: Record<string, string>; jobs: Record<string, { permissions: Record<string, string>; steps: Step[] }> };

  it("pins every action by its full commit SHA and keeps permissions empty at the top", () => {
    expect(wf.permissions).toEqual({});
    for (const j of Object.values(wf.jobs)) for (const s of j.steps) if (s.uses) expect(s.uses).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
  });
  it("builds the SBOM on every run from the built image's own rpm database, offline, and keeps it", () => {
    const steps = wf.jobs.build!.steps;
    const sbom = steps.find((s) => s.run?.includes("appliance/workstation/scripts/sbom.ts --rpm-list"))!;
    expect(sbom.run).toMatch(/podman run --rm --network none --entrypoint rpm localhost\/purser-os-workstation:ci -qa --qf/);
    expect(sbom.run).toContain('--commit "$GITHUB_SHA"');
    expect((sbom as { if?: string }).if).toBeUndefined();
    const up = steps.find((s) => s.uses?.startsWith("actions/upload-artifact@") && s.with?.name === "purser-os-workstation-sbom")!;
    expect(up.with!.path).toBe("${{ runner.temp }}/purser-os-workstation.cdx.json");
    expect(steps.indexOf(sbom)).toBeGreaterThan(steps.findIndex((s) => s.name?.startsWith("Build the image")));
    expect(wf.jobs.build!.permissions).toEqual({ contents: "read" });
  });
  it("attests the SBOM to exactly the pushed digest, with only the permissions that needs", () => {
    const pub = wf.jobs.publish!;
    expect(pub.permissions).toEqual({ contents: "read", packages: "write", "id-token": "write", attestations: "write" });
    const push = pub.steps.find((s) => s.id === "push")!;
    expect(push.run).toContain('--digestfile "$RUNNER_TEMP/digest"');
    expect(push.run).toMatch(/grep -Eqx 'sha256:\[0-9a-f\]\{64\}'/);
    const attest = pub.steps.find((s) => s.uses?.startsWith("actions/attest@"))!;
    expect(attest.with).toEqual({ "subject-name": "ghcr.io/agamemnon-coder/purser-os-workstation", "subject-digest": "${{ steps.push.outputs.digest }}", "sbom-path": "${{ runner.temp }}/purser-os-workstation.cdx.json", "push-to-registry": true });
    expect(pub.steps.indexOf(attest)).toBeGreaterThan(pub.steps.indexOf(push));
    const egress = String(pub.steps[0]!.with!["allowed-endpoints"]);
    for (const h of ["fulcio.sigstore.dev:443", "rekor.sigstore.dev:443", "token.actions.githubusercontent.com:443"]) expect(egress).toContain(h);
    expect(pub.steps[0]!.with!["egress-policy"]).toBe("block");
  });
  it("still refuses to publish without the owner's signing key, and only from main, where the key's own environment is", () => {
    expect(text).toContain("nothing is published unsigned");
    expect(wf.jobs.publish).toMatchObject({ if: "github.event_name == 'workflow_dispatch' && inputs.publish && github.ref == 'refs/heads/main'", environment: { name: "workstation-signing", deployment: false } });
  });
});
