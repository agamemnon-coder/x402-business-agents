// The release's bill of materials (`npm sbom --sbom-format cyclonedx --omit dev`, release.yml) made comparable and,
// with one change to release.yml, reproducible (docs/security/release-verification.md).
//
// npm writes two fields that differ on every run: `serialNumber` (a random urn:uuid) and `metadata.timestamp` (the
// time of the run). Everything else is a function of the tag's lockfile, the npm version and the name of the folder
// it runs in (the root component's name): two runs with those the same give the same file apart from these two fields
// (checked on v1.5.4, 30 Nov 2026).
//
//   node scripts/sbom-reproducible.mjs compare <published.json> <rebuilt.json>
//     Exit 0 when the two are the same with those two fields set aside, else 1 with the first differences.
//   node scripts/sbom-reproducible.mjs normalise <in.json> <out.json> <commit sha> <commit time, Unix seconds>
//     Sets serialNumber to a UUID derived from the commit (SHA-256 of "purser-sbom:<commit>", as a version 8 UUID) and
//     metadata.timestamp to the commit's time (SOURCE_DATE_EPOCH), so the file itself is reproducible. This is what
//     release.yml would run after `npm sbom`; it is not wired in yet (the owner's step, in the doc above).
//
//   node scripts/sbom-reproducible.mjs runtime <full.json> <package-lock.json> <out.json>
//     Keeps, of a full bill (`npm sbom` WITHOUT --omit dev, CycloneDX or SPDX, on a full `npm ci`), what the lockfile
//     installs at runtime. `npm sbom --omit dev` cannot be used for that: it also leaves out every runtime package that a
//     development tool happens to need too (24 December 2026: 18 of 205, zod among them). Exit 1 when a runtime package
//     of the lockfile is not in the result.
//
// Plain Node (no dependencies, no TypeScript loader), so it runs before `npm ci`.
/* global process, console, structuredClone */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const VOLATILE = ["serialNumber", "metadata.timestamp"];

/** @param {string} path */
const load = (path) => JSON.parse(readFileSync(path, "utf8"));

/** @param {Record<string, unknown>} bom */
function withoutVolatile(bom) {
  const copy = structuredClone(bom);
  delete copy.serialNumber;
  if (copy.metadata && typeof copy.metadata === "object") delete copy.metadata.timestamp;
  return copy;
}

/** Stable JSON (keys sorted), one value per line, so a difference can be shown by line. */
function stable(v, indent = "") {
  if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => `${indent}  ${stable(x, `${indent}  `)}`).join(",\n")}\n${indent}]` : "[]";
  if (v && typeof v === "object") {
    const keys = Object.keys(v).sort();
    return keys.length ? `{\n${keys.map((k) => `${indent}  ${JSON.stringify(k)}: ${stable(v[k], `${indent}  `)}`).join(",\n")}\n${indent}}` : "{}";
  }
  return JSON.stringify(v);
}

/** A version 8 (custom) UUID from the first 16 bytes of a SHA-256. */
export function uuidFromCommit(commit) {
  const h = createHash("sha256").update(`purser-sbom:${commit}`).digest();
  h[6] = (h[6] & 0x0f) | 0x80;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** The runtime part of a full bill, by the lockfile's own `dev` marks. Throws when a runtime package is missing. */
export function runtimeOnly(bom, lock) {
  const runtime = Object.entries(lock.packages).filter(([path, p]) => path !== "" && !p.dev);
  const paths = new Set(runtime.map(([path]) => path));
  const out = structuredClone(bom);
  let have;
  if (bom.bomFormat === "CycloneDX") {
    const at = (c) => c.properties?.find((p) => p.name === "cdx:npm:package:path")?.value;
    out.components = bom.components.filter((c) => paths.has(at(c)));
    have = new Set(out.components.map(at));
    const refs = new Set([bom.metadata.component["bom-ref"], ...out.components.map((c) => c["bom-ref"])]);
    out.dependencies = bom.dependencies.filter((d) => refs.has(d.ref)).map((d) => ({ ...d, dependsOn: d.dependsOn.filter((r) => refs.has(r)) }));
  } else if (typeof bom.spdxVersion === "string") {
    const roots = new Set(bom.documentDescribes);
    out.packages = bom.packages.filter((p) => roots.has(p.SPDXID) || paths.has(p.packageFileName));
    have = new Set(out.packages.map((p) => p.packageFileName));
    const ids = new Set(["SPDXRef-DOCUMENT", ...out.packages.map((p) => p.SPDXID)]);
    out.relationships = bom.relationships.filter((r) => ids.has(r.spdxElementId) && ids.has(r.relatedSpdxElement));
  } else throw new Error("neither a CycloneDX nor an SPDX bill");
  // An optional package for another platform is in the lockfile and not on this machine: nothing to list.
  const missing = runtime.filter(([path, p]) => !have.has(path) && !p.optional).map(([path]) => path);
  if (missing.length) throw new Error(`runtime packages of the lockfile that the bill does not list: ${missing.join(", ")}`);
  return out;
}

const [mode, ...args] = process.argv.slice(2);
if (mode === "compare" && args.length === 2) {
  const [a, b] = args.map((p) => stable(withoutVolatile(load(p))).split("\n"));
  const diffs = [];
  for (let i = 0; i < Math.max(a.length, b.length) && diffs.length < 20; i++) if (a[i] !== b[i]) diffs.push(`line ${i + 1}:\n  published: ${a[i] ?? "(none)"}\n  rebuilt:   ${b[i] ?? "(none)"}`);
  if (diffs.length) {
    console.log(`DIFFERENT (with ${VOLATILE.join(" and ")} set aside):\n${diffs.join("\n")}`);
    process.exit(1);
  }
  console.log(`SAME: ${a.length} lines, with only ${VOLATILE.join(" and ")} set aside`);
} else if (mode === "normalise" && args.length === 4) {
  const [input, output, commit, epoch] = args;
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`not a commit SHA: ${commit}`);
  if (!/^\d+$/.test(epoch)) throw new Error(`not Unix seconds: ${epoch}`);
  const bom = load(input);
  bom.serialNumber = `urn:uuid:${uuidFromCommit(commit)}`;
  bom.metadata = { ...bom.metadata, timestamp: new Date(Number(epoch) * 1000).toISOString() };
  writeFileSync(output, `${JSON.stringify(bom, null, 2)}\n`);
  console.log(`${output}: serialNumber ${bom.serialNumber}, timestamp ${bom.metadata.timestamp}`);
} else if (mode === "runtime" && args.length === 3) {
  const [full, lock, output] = args;
  const bom = runtimeOnly(load(full), load(lock));
  writeFileSync(output, `${JSON.stringify(bom, null, 2)}\n`);
  console.log(`${output}: ${(bom.components ?? bom.packages).length} entries`);
} else {
  console.error("usage: sbom-reproducible.mjs compare <published.json> <rebuilt.json> | runtime <full.json> <package-lock.json> <out.json> | normalise <in> <out> <commit> <epoch>");
  process.exit(2);
}
