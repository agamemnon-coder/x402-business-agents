/**
 * The Purser OS Workstation image's bill of materials (ROADMAP.md #766; CRA Annex I Part II (1)), CycloneDX 1.6 JSON.
 *
 * Built from the image itself, never from what the build meant to install: the workflow runs `rpm -qa` inside the built
 * image (RPM_QUERY below) and gives the list here, with the Containerfile and the pins the image was built from. The
 * bill names:
 *   - the operating system (purser-os-workstation, the image version) as the bill's subject;
 *   - the base image, by the digest the Containerfile pins (pkg:oci);
 *   - every RPM in the image, from its own rpm database (pkg:rpm/fedora, with epoch, arch and its licence as declared);
 *   - what the image adds outside RPM: Firecracker and its jailer (version and SHA-256 from appliance/pins/inputs.env),
 *     Claude Code (the version the Containerfile installs), and Purser's own programs at the source commit. The npm
 *     packages bundled into Purser's programs are in the repository's own SBOM (docs/security/sbom.cdx.json), named by
 *     an external reference rather than copied.
 *
 * What the rpm list says is data: each line is parsed strictly and a line that does not have the query's shape is
 * refused, never passed through. Deterministic: no timestamp, the serial number derived from the content, components
 * sorted; so the same image gives the same bytes and a second builder's bill can be compared (ROADMAP.md #778).
 */
import { createHash } from "node:crypto";
import { BASE_LINE_RE, COPY } from "./basePin.js";

/** `podman run --rm --entrypoint rpm <image> -qa --qf "$RPM_QUERY"`: one line per package, tab-separated. */
export const RPM_QUERY = "%{NAME}\\t%{EPOCHNUM}\\t%{VERSION}\\t%{RELEASE}\\t%{ARCH}\\t%{LICENSE}\\n";

export class SbomError extends Error {}
const fail = (why: string): never => { throw new SbomError(why); };

export interface Rpm { name: string; epoch: number; version: string; release: string; arch: string; license: string }
const NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/, VR = /^[A-Za-z0-9._+~^]{1,96}$/, ARCH = /^(x86_64|noarch|i686|aarch64)$/;

export function parseRpms(text: string): Rpm[] {
  const out = new Map<string, Rpm>();
  for (const line of text.split("\n")) {
    if (!line) continue;
    const f = line.split("\t");
    if (f.length !== 6) fail(`not a line of the rpm query: ${line.slice(0, 80)}`);
    const [name, epoch, version, release, arch, license] = f as [string, string, string, string, string, string];
    if (name === "gpg-pubkey") continue; // keys in the rpm database, not software
    if (!NAME.test(name) || !/^\d{1,9}$/.test(epoch) || !VR.test(version) || !VR.test(release) || !ARCH.test(arch)) fail(`not a line of the rpm query: ${line.slice(0, 80)}`);
    // A licence is text the packager wrote: printable ASCII, bounded, or "(not declared)".
    const lic = /^[\x20-\x7e]{1,300}$/.test(license) && license !== "(none)" ? license : "(not declared)";
    out.set(`${name}.${arch}`, { name, epoch: Number(epoch), version, release, arch, license: lic });
  }
  if (out.size < 200) fail(`the rpm list names ${out.size} packages: not the desktop image's rpm database`);
  return [...out.values()].sort((a, b) => (`${a.name}.${a.arch}` < `${b.name}.${b.arch}` ? -1 : 1));
}

/** KEY=value lines of appliance/pins/inputs.env (comments and blanks skipped). */
export function parsePins(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of text.split("\n")) { const m = /^([A-Z][A-Z0-9_]*)=(\S*)$/.exec(l.trim()); if (m) out[m[1]!] = m[2]!; }
  return out;
}

const uuidOf = (text: string): string => {
  const h = createHash("sha256").update(`purser-sbom:${text}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${((parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16)}${h.slice(18, 20)}-${h.slice(20, 32)}`;
};
const enc = encodeURIComponent;

export interface ImageSbomInput { rpms: Rpm[]; containerfile: string; pins: Record<string, string>; imageVersion: string; commit: string }

export function imageSbom(i: ImageSbomInput): string {
  if (!/^[0-9A-Za-z][0-9A-Za-z._+-]{0,63}$/.test(i.imageVersion)) fail("the image version is not a version");
  if (!/^([0-9a-f]{40}|unknown)$/.test(i.commit)) fail("the commit is not a full SHA-1");
  const base = BASE_LINE_RE.exec(i.containerfile)?.[1] ?? fail("the Containerfile does not pin fedora-silverblue:45 by digest");
  const claude = /@anthropic-ai\/claude-code@(\d+\.\d+\.\d+)\b/.exec(i.containerfile)?.[1] ?? null;
  const fc = i.pins.FIRECRACKER_VERSION ?? fail("inputs.env has no FIRECRACKER_VERSION");
  const hex = (k: string) => (/^[0-9a-f]{64}$/.test(i.pins[k] ?? "") ? i.pins[k]! : fail(`inputs.env's ${k} is not a SHA-256`));
  const repo = "https://github.com/agamemnon-coder/x402-business-agents";
  const rpmRef = (r: Rpm) => `pkg:rpm/fedora/${r.name}@${r.version}-${r.release}?arch=${r.arch}${r.epoch ? `&epoch=${r.epoch}` : ""}&distro=fedora-45`;
  const components: Record<string, unknown>[] = [
    { type: "container", "bom-ref": "base-image", name: "fedora-silverblue", version: "45", description: "The base: Fedora Silverblue 45's bootable container image (linux/amd64), our own unchanged copy, pinned by digest",
      hashes: [{ alg: "SHA-256", content: base }], purl: `pkg:oci/fedora-silverblue@sha256%3A${base}?repository_url=${enc(COPY)}&tag=45` },
    { type: "application", "bom-ref": "firecracker", name: "firecracker", version: fc, hashes: [{ alg: "SHA-256", content: hex("FIRECRACKER_BIN_SHA256") }], purl: `pkg:github/firecracker-microvm/firecracker@${fc}`, description: "The vault's microVM monitor (/usr/lib/purser/sandbox/bin/firecracker)" },
    { type: "application", "bom-ref": "jailer", name: "jailer", version: fc, hashes: [{ alg: "SHA-256", content: hex("JAILER_BIN_SHA256") }], purl: `pkg:github/firecracker-microvm/firecracker@${fc}#jailer` },
    ...(claude ? [{ type: "application", "bom-ref": "claude-code", name: "@anthropic-ai/claude-code", version: claude, purl: `pkg:npm/%40anthropic-ai/claude-code@${claude}`, description: "The terminal's coding agent, installed from npm by version" }] : []),
    { type: "application", "bom-ref": "purser-workstation", name: "purser-workstation", version: i.commit, purl: `pkg:github/agamemnon-coder/x402-business-agents@${i.commit}#appliance/workstation`,
      description: "Purser's programs, apps, units and configuration (appliance/workstation); their bundled npm packages are listed in the repository's SBOM",
      externalReferences: [{ type: "vcs", url: repo }, { type: "bom", url: `${repo}/blob/${i.commit === "unknown" ? "main" : i.commit}/docs/security/sbom.cdx.json` }] },
    ...i.rpms.map((r) => ({ type: r.name.startsWith("kernel") || r.name === "glibc" ? "operating-system" : "library", "bom-ref": rpmRef(r), name: r.name, version: `${r.epoch ? `${r.epoch}:` : ""}${r.version}-${r.release}`, purl: rpmRef(r), licenses: [{ license: { name: r.license } }], supplier: { name: "Fedora Project" } })),
  ];
  const bom = {
    bomFormat: "CycloneDX", specVersion: "1.6", version: 1,
    metadata: {
      component: { type: "operating-system", "bom-ref": "purser-os-workstation", name: "purser-os-workstation", version: i.imageVersion, description: "Purser OS Workstation: Fedora Silverblue 45 (bootc) with Purser layered on top. Test money only.", purl: `pkg:oci/purser-os-workstation?repository_url=${enc("ghcr.io/agamemnon-coder/purser-os-workstation")}&tag=${enc(i.imageVersion)}` },
      supplier: { name: "Purser", url: [repo] },
      tools: { components: [{ type: "application", name: "appliance/workstation/scripts/sbom.ts" }] },
      properties: [{ name: "purser:rpm-count", value: String(i.rpms.length) }, { name: "purser:source", value: "the built image's own rpm database (rpm -qa), the Containerfile and appliance/pins/inputs.env" }],
    },
    components,
    dependencies: [{ ref: "purser-os-workstation", dependsOn: components.map((c) => c["bom-ref"] as string) }],
  };
  const body = JSON.stringify(bom);
  return `${JSON.stringify({ ...bom, serialNumber: `urn:uuid:${uuidOf(body)}` }, null, 1)}\n`;
}
