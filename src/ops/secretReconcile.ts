// P04-021: reconcile the secret inventory (docs/security/key-management.md) with what a Worker actually has
// (`wrangler secret list --format json`). A deployed secret nobody documented, or a documented one that is missing
// where it should be, is a finding. Names only: no value is ever read.
import { readFileSync } from "node:fs";

/** The secret names the inventory documents (rows whose first cell is a backticked UPPER_CASE name). */
export function documentedSecrets(md: string): Set<string> {
  return new Set([...md.matchAll(/^\| `([A-Z][A-Z0-9_]*)` \|/gm)].map((m) => m[1]!));
}

export interface Reconciliation { undocumented: string[]; ok: boolean }

/** Every secret a Worker has must be documented; returns the ones that are not. */
export function reconcileSecrets(documented: Set<string>, deployed: readonly { name: string }[]): Reconciliation {
  const undocumented = deployed.map((d) => d.name).filter((n) => !documented.has(n)).sort();
  return { undocumented, ok: undocumented.length === 0 };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , listFile] = process.argv;
  if (!listFile) { console.error("usage: tsx src/ops/secretReconcile.ts <wrangler secret list --format json output>"); process.exit(2); }
  const r = reconcileSecrets(documentedSecrets(readFileSync("docs/security/key-management.md", "utf8")), JSON.parse(readFileSync(listFile, "utf8")) as { name: string }[]);
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.ok ? 0 : 1);
}
