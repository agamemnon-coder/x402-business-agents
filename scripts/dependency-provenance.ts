// npm run dependency-provenance
// A systematic look at who stands behind each direct dependency (P17-003): for every package package.json names, the
// version the lockfile installs and, from the npm registry's public metadata, who published that version, the
// maintainers now, whether that version was published with a provenance attestation (npm's dist.attestations: built by
// a CI that signed where it came from), its repository, how old it was when locked, and the signals that call for a
// person's look:
//   - maintainer_changed   the version's publisher is not one who published the version before it (a hand-over, or a
//                          stolen account), or a maintainer was added since the version before;
//   - no_provenance        the pinned version has no provenance attestation while the version before had one;
//   - young                the pinned version was published fewer than YOUNG_DAYS days before the record was made
//                          (Dependabot's cooldown is 5 days: a younger one came in another way);
//   - single_maintainer    one person alone can publish it.
// Writes docs/evidence/dependency-provenance.json. The registry's answers are data: parsed with zod; nothing is
// installed or run. Only public metadata is read: a publisher's npm user name, never an e-mail address.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";

export const OUT = "docs/evidence/dependency-provenance.json";
export const YOUNG_DAYS = 5;

const Person = z.object({ name: z.string().max(200).optional(), email: z.string().max(300).optional() }).passthrough();
const Version = z.object({
  version: z.string(), _npmUser: Person.optional(), maintainers: z.array(Person).optional(),
  repository: z.union([z.string(), z.object({ url: z.string().optional() }).passthrough()]).optional(),
  dist: z.object({ attestations: z.unknown().optional() }).passthrough().optional(),
}).passthrough();
export const Packument = z.object({ name: z.string(), maintainers: z.array(Person).optional(), time: z.record(z.string(), z.string()).optional(), versions: z.record(z.string(), Version) }).passthrough();
export type Packument = z.infer<typeof Packument>;

export interface DependencyRow {
  name: string; version: string; kind: "runtime" | "dev";
  published_by: string | null; published_at: string | null; maintainers: number;
  provenance: boolean; repository: string | null; previous: string | null;
  signals: ("maintainer_changed" | "no_provenance" | "young" | "single_maintainer")[];
}

const who = (p: z.infer<typeof Person> | undefined) => (p?.name ?? "").toLowerCase() || null;
/** semver-ish order of the versions published before `v` (the registry's own time order, which is the order they came). */
function previousOf(p: Packument, v: string): string | null {
  const t = p.time ?? {};
  const at = t[v];
  if (!at) return null;
  const before = Object.keys(p.versions).filter((x) => x !== v && t[x] && t[x]! < at && !/-/.test(x)).sort((a, b) => t[a]!.localeCompare(t[b]!));
  return before.at(-1) ?? null;
}

/** One dependency's row from its packument, as of `now`. */
export function dependencyRow(p: Packument, name: string, version: string, kind: "runtime" | "dev", now: Date): DependencyRow {
  const v = p.versions[version];
  const prev = previousOf(p, version);
  const pv = prev ? p.versions[prev] : undefined;
  const signals: DependencyRow["signals"] = [];
  const publisher = who(v?._npmUser);
  if (v && pv) {
    const before = new Set([who(pv._npmUser), ...(pv.maintainers ?? []).map(who)].filter(Boolean));
    const nowMaint = (v.maintainers ?? []).map(who).filter(Boolean);
    // A move to trusted publishing (npm's "GitHub Actions" publisher, with a provenance attestation) is not a hand-over.
    const trusted = (x: string | null) => x === "github actions" && Boolean(v.dist?.attestations);
    if ((publisher && !before.has(publisher) && !trusted(publisher)) || nowMaint.some((m) => !before.has(m) && !trusted(m))) signals.push("maintainer_changed");
    if (!v.dist?.attestations && pv.dist?.attestations) signals.push("no_provenance");
  }
  const publishedAt = p.time?.[version] ?? null;
  if (publishedAt && now.getTime() - Date.parse(publishedAt) < YOUNG_DAYS * 86_400_000) signals.push("young");
  const maintainers = (p.maintainers ?? v?.maintainers ?? []).length;
  if (maintainers === 1) signals.push("single_maintainer");
  const repo = typeof v?.repository === "string" ? v.repository : v?.repository?.url ?? null;
  return { name, version, kind, published_by: publisher, published_at: publishedAt, maintainers, provenance: Boolean(v?.dist?.attestations), repository: repo ? repo.slice(0, 200) : null, previous: prev, signals };
}

/** The direct dependencies and the versions the lockfile installs. */
export function directDependencies(pkgText: string, lockText: string): { name: string; version: string; kind: "runtime" | "dev" }[] {
  const pkg = JSON.parse(pkgText) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  const lock = JSON.parse(lockText) as { packages?: Record<string, { version?: string }> };
  const out: { name: string; version: string; kind: "runtime" | "dev" }[] = [];
  for (const [deps, kind] of [[pkg.dependencies ?? {}, "runtime"], [pkg.devDependencies ?? {}, "dev"]] as const) {
    for (const name of Object.keys(deps).sort()) {
      const v = lock.packages?.[`node_modules/${name}`]?.version;
      if (v) out.push({ name, version: v, kind });
    }
  }
  return out;
}

async function main(): Promise<void> {
  const now = new Date();
  const deps = directDependencies(readFileSync("package.json", "utf8"), readFileSync("package-lock.json", "utf8"));
  const rows: DependencyRow[] = [];
  for (const d of deps) {
    const r = await fetch(`https://registry.npmjs.org/${d.name.replace(/\//g, "%2F")}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`the registry answered ${r.status} for ${d.name}`);
    rows.push(dependencyRow(Packument.parse(await r.json()), d.name, d.version, d.kind, now));
  }
  const flagged = rows.filter((r) => r.signals.some((s) => s !== "single_maintainer"));
  writeFileSync(OUT, `${JSON.stringify({ schema: "purser.dependency-provenance/v1", as_of: now.toISOString().slice(0, 10), source: "registry.npmjs.org (public metadata)", young_days: YOUNG_DAYS, rows, to_look_at: flagged.map((r) => `${r.name}@${r.version}: ${r.signals.join(", ")}`) }, null, 2)}\n`);
  console.log(`dependency-provenance: ${rows.length} direct dependencies; ${rows.filter((r) => r.provenance).length} with provenance; ${flagged.length} to look at`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e: unknown) => { console.error(`dependency-provenance: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); });
}
