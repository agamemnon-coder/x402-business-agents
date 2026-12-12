// npm run verify-cloud-export -- <manifest.json> [--parts <dir>] [--keys <keys.json>]
// Checks a Purser Cloud staged export's manifest (the company's archive; cloud/src/exports.ts) offline: Ed25519 AND
// ML-DSA-65 over its canonical JSON with the key it names (src/crypto/cloudExportManifest.ts), and, with --parts, each
// part file <dir>/<table>-<n>.json against the SHA-256 the signed manifest lists. --keys is the company's public keys as
// GET /v1/pq/keys gives them (or just its export_manifest object): the manifest's key must be that one. Without --keys,
// whose key signed is not checked and the export is not VALID (anyone can sign a manifest with a key of their own).
// No database, no network. Exit 0 VALID; 1 a check failed (a signature missing or not verifying, a part changed, another
// key, an unsigned manifest); 2 a file cannot be read; 3 every check passed but no key was pinned (UNPINNED).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { verifyManifest } from "../crypto/cloudExportManifest.js";
import { isCompositeKey } from "../crypto/compositeSig.js";

export interface CliResult { code: 0 | 1 | 2 | 3; lines: string[] }

/** The CLI without its process: `read` returns a file's bytes or null. */
export function verifyCloudExportCli(args: string[], read: (path: string) => Uint8Array | null): CliResult {
  const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] ?? "" : null; };
  const file = args.find((a, i) => !a.startsWith("--") && !["--parts", "--keys"].includes(args[i - 1] ?? ""));
  if (!file) return { code: 2, lines: ["usage: npm run verify-cloud-export -- <manifest.json> [--parts <dir>] [--keys <keys.json>]"] };
  const parse = (path: string): unknown => { const b = read(path); if (!b) throw new Error(`cannot read ${path}`); return JSON.parse(new TextDecoder().decode(b)); };
  let manifest: unknown, pinned: { ed25519: string; ml_dsa_65: string } | null = null;
  try {
    manifest = parse(file);
    const k = flag("--keys");
    if (k !== null) {
      const raw = parse(k) as Record<string, unknown> | null;
      const key = raw && typeof raw === "object" && "export_manifest" in raw ? raw.export_manifest : raw;
      if (!isCompositeKey(key)) return { code: 2, lines: [`${k} holds no Ed25519 + ML-DSA-65 export key (GET /v1/pq/keys, export_manifest)`] };
      pinned = { ed25519: key.ed25519, ml_dsa_65: key.ml_dsa_65 };
    }
  } catch (e) { return { code: 2, lines: [(e as Error).message] }; }
  const dir = flag("--parts");
  const v = verifyManifest(manifest, { pinned, ...(dir !== null ? { partBytes: (name: string) => read(join(dir, `${name}.json`)) } : {}) });
  if (!v.ok) return { code: 1, lines: [`FAIL  ${v.code.padEnd(18)} ${v.why}`, "", `NOT VALID: ${file}`] };
  const lines = [
    `pass  signatures         Ed25519 and ML-DSA-65 both verify over the manifest (key ${v.key_id})`,
    dir !== null ? `pass  parts              ${v.parts_checked} of ${v.parts} part files hash to the signed SHA-256${v.parts_checked < v.parts ? " (the others were not in the folder: not checked)" : ""}` : `----  parts              not checked (pass --parts <dir>)`,
    pinned ? `pass  key                the manifest's key is the one pinned with --keys` : `----  key                UNPINNED: pass --keys <the company's keys, GET /v1/pq/keys>`,
  ];
  if (!pinned) return { code: 3, lines: [...lines, "", `UNPINNED: ${file}: both signatures verify, but not against a key you trust; it is not VALID`] };
  return { code: 0, lines: [...lines, "", `VALID: ${file}`] };
}

if (process.argv[1]?.endsWith("verifyCloudExport.ts")) {
  const r = verifyCloudExportCli(process.argv.slice(2), (p) => (existsSync(p) ? new Uint8Array(readFileSync(p)) : null));
  for (const l of r.lines) console.log(l);
  process.exit(r.code);
}
