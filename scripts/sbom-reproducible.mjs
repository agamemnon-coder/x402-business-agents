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
} else {
  console.error("usage: sbom-reproducible.mjs compare <published.json> <rebuilt.json> | normalise <in> <out> <commit> <epoch>");
  process.exit(2);
}
