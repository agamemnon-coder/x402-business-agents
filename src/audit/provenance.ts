// What an audit report was made with (P14-026): the release commit, whether the checkout had changes, the runtime and
// every tool that shaped the report, by the version the lockfile pins, and the SHA-256 of the lockfile and the ledger
// read. A report that carries this can be made again from the same commit, tools and ledger, and its raw outputs
// (src/cli/auditReport.ts writes the report's data as JSON beside its PDF and a manifest with each output's SHA-256)
// compared byte for byte. Read only; nothing here is a secret (no key, path of a key or environment value but the
// commit's own variables).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface ReportProvenance {
  commit: string | null;
  /** Whether the working tree had uncommitted changes when the report was made (null: not a git checkout). */
  dirty: boolean | null;
  package_version: string | null;
  node: string;
  platform: string;
  lockfile_sha256: string | null;
  /** The tools that make the report, as package-lock.json pins them. */
  tools: Record<string, string>;
  ledger_sha256: string | null;
}

/** The packages that shape a report: the PDF writer, the SQLite driver, the TypeScript runner. */
export const REPORT_TOOLS = ["pdfkit", "better-sqlite3", "tsx", "typescript"] as const;

const git = (root: string, args: string[]): string | null => {
  try { return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; }
};
const sha256File = (p: string): string | null => (existsSync(p) ? createHash("sha256").update(readFileSync(p)).digest("hex") : null);

export function reportProvenance(o: { root: string; ledgerPath?: string | null; env?: Record<string, string | undefined> }): ReportProvenance {
  const env = o.env ?? process.env;
  // CI names the commit; else the checkout's own HEAD.
  const named = [env.PURSER_BUILD_COMMIT, env.GITHUB_SHA].find((x) => typeof x === "string" && /^[0-9a-f]{40}$/.test(x)) ?? null;
  const head = named ?? git(o.root, ["rev-parse", "HEAD"]);
  const status = git(o.root, ["status", "--porcelain", "--untracked-files=no"]);
  let pkgVersion: string | null, tools: Record<string, string>;
  try { pkgVersion = (JSON.parse(readFileSync(join(o.root, "package.json"), "utf8")) as { version?: string }).version ?? null; } catch { pkgVersion = null; }
  try {
    const lock = JSON.parse(readFileSync(join(o.root, "package-lock.json"), "utf8")) as { packages?: Record<string, { version?: string }> };
    tools = Object.fromEntries(REPORT_TOOLS.map((t) => [t, lock.packages?.[`node_modules/${t}`]?.version ?? "not in the lockfile"]));
  } catch { tools = {}; }
  return {
    commit: head && /^[0-9a-f]{40}$/.test(head) ? head : null,
    dirty: status === null ? null : status.length > 0,
    package_version: pkgVersion, node: process.version, platform: `${process.platform}-${process.arch}`,
    lockfile_sha256: sha256File(join(o.root, "package-lock.json")), tools,
    ledger_sha256: o.ledgerPath ? sha256File(o.ledgerPath) : null,
  };
}

/** The manifest of a report's raw outputs: each file's name and SHA-256, and the provenance they were made with. */
export function reportManifest(p: ReportProvenance, outputs: Record<string, Uint8Array | string>): { schema: "purser.audit-report-manifest/v1"; provenance: ReportProvenance; outputs: { file: string; sha256: string; bytes: number }[] } {
  return {
    schema: "purser.audit-report-manifest/v1", provenance: p,
    outputs: Object.entries(outputs).map(([file, b]) => { const buf = typeof b === "string" ? Buffer.from(b, "utf8") : Buffer.from(b); return { file, sha256: createHash("sha256").update(buf).digest("hex"), bytes: buf.length }; }),
  };
}
