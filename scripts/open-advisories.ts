// npm run open-advisories                  the open advisories, the exploited first, each with the day to fix it by
// npm run open-advisories -- --check       exits 1 when a snapshot is old, a lockfile changed since, a date has passed with
//                                          nothing written about it, or a waiting entry has ended
// npm run open-advisories -- --write       writes the table in docs/security/advisories/README.md
// npm run open-advisories -- --update      takes the snapshots again (the network), pins them and writes the table
//
// --update reads four public files whole and sends nothing about Purser to anyone: OSV's database of npm, crates.io and
// PyPI (about 270 MB, matched on this machine, kept in memory only), CISA's KEV catalogue and FIRST's EPSS scores of the
// day. In the repository go: the OSV records that hit a lockfile .github/workflows/osv-scanner.yml scans, the whole KEV
// catalogue (ids and dates), and the EPSS scores of the CVEs among those records (src/advisories/osv.ts).
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { z } from "zod";
import { affects, OsvRecord, zipEntries } from "../src/advisories/osv.js";
import { lockedPackages, type Ecosystem } from "../src/sentinel/advisories/lockfiles.js";
import { advisoryLine, rankRepository, type Ranked } from "../src/sentinel/advisories/rank.js";
import { DIR, freshSource, Known, Pins, readSnapshots, sha256, snapshotAge } from "../src/sentinel/advisories/snapshot.js";

const ROOT = resolve(import.meta.dirname, "..");
const OSV = (e: Ecosystem) => `https://osv-vulnerabilities.storage.googleapis.com/${e}/all.zip`;
const KEV = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";
const EPSS = "https://epss.empiricalsecurity.com/epss_scores-current.csv.gz";
const ECOSYSTEMS: readonly Ecosystem[] = ["npm", "crates.io", "PyPI"];

/** The lockfiles OSV-Scanner reads daily (test/dependency-scanning.test.ts holds that list to every one on disk). */
export const scannedLockfiles = (workflow: string): string[] => [...workflow.matchAll(/--lockfile=(?:[a-z-]+\.(?:json|txt):)?(\S+)/g)].map((m) => m[1]!).sort();

const word = (s: string | null | undefined): Known["severity"] => ({ critical: "critical", high: "high", moderate: "medium", medium: "medium", low: "low" } as const)[(s ?? "").toLowerCase() as "low"] ?? null;
const RANKS = ["critical", "high", "medium", "low"] as const;

/** A CVSS 3 vector's base score (FIRST's formula); null for another version, whose score is no formula, or a broken one. */
export function cvss3(vector: string): number | null {
  if (!/^CVSS:3\.[01]\//.test(vector)) return null;
  const m = new Map(vector.split("/").slice(1).map((x) => x.split(":") as [string, string])), wide = m.get("S") === "C";
  const of = (k: string, w: Record<string, number>) => w[m.get(k) ?? ""] ?? NaN, cia = { H: 0.56, L: 0.22, N: 0 };
  const iss = 1 - (1 - of("C", cia)) * (1 - of("I", cia)) * (1 - of("A", cia));
  const impact = wide ? 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 : 6.42 * iss;
  const ease = 8.22 * of("AV", { N: 0.85, A: 0.62, L: 0.55, P: 0.2 }) * of("AC", { L: 0.77, H: 0.44 }) * of("PR", wide ? { N: 0.85, L: 0.68, H: 0.5 } : { N: 0.85, L: 0.62, H: 0.27 }) * of("UI", { N: 0.85, R: 0.62 });
  if (Number.isNaN(impact + ease) || !["U", "C"].includes(m.get("S") ?? "")) return null;
  const n = Math.round(Math.min((wide ? 1.08 : 1) * (impact + ease), 10) * 100_000);
  return impact <= 0 ? 0 : (n % 10_000 === 0 ? n / 10_000 : Math.floor(n / 10_000) + 1) / 10;
}
/** The database's word, else the one its CVSS 3 vector comes to (RustSec writes only the vector). */
function severityOf(r: OsvRecord): Known["severity"] {
  const said = word(r.database_specific?.severity), n = Math.max(-1, ...(r.severity ?? []).map((s) => cvss3(s.score) ?? -1));
  return said ?? (n < 0 ? null : n >= 9 ? "critical" : n >= 7 ? "high" : n >= 4 ? "medium" : "low");
}

/** The records that hit a locked package, one entry for the several ids one hole goes by. */
export function matchRecords(locks: { path: string; text: string }[], records: Iterable<OsvRecord>): Known[] {
  const by = new Map<string, { version: string; name: string; eco: Ecosystem; lock: string }[]>();
  const key = (eco: string, name: string) => `${eco} ${eco === "PyPI" ? name.toLowerCase().replace(/[-_.]+/g, "-") : name}`;
  for (const l of locks) for (const p of lockedPackages(l.path, l.text)) by.set(key(p.ecosystem, p.name), [...(by.get(key(p.ecosystem, p.name)) ?? []), { version: p.version, name: p.name, eco: p.ecosystem, lock: l.path }]);
  const hits: Known[] = [];
  for (const r of records) {
    if (r.withdrawn) continue;
    for (const k of new Set((r.affected ?? []).filter((a) => a.package).map((a) => key(a.package!.ecosystem, a.package!.name)))) for (const p of by.get(k) ?? []) {
      const a = affects(r, { ecosystem: p.eco, name: p.name, version: p.version });
      if (!a.hit) continue;
      const notices = (r.affected ?? []).map((x) => (x as { database_specific?: { informational?: unknown } }).database_specific?.informational).filter((x): x is string => typeof x === "string");
      const ids = [r.id, ...(r.aliases ?? [])];
      const row: Known = { id: r.id, aliases: r.aliases ?? [], ecosystem: p.eco, package: p.name, version: p.version, lockfiles: [p.lock], published: r.published?.slice(0, 10) ?? null, severity: severityOf(r), notice: notices[0] ?? null, fixed: a.fixed };
      const mates = hits.filter((h) => h.package === p.name && h.version === p.version && h.ecosystem === p.eco && [h.id, ...h.aliases].some((x) => ids.includes(x))), same = mates[0];
      if (!same) { hits.push(row); continue; }
      // This record can show two earlier entries to be one hole: they go into the first.
      const rest = mates.slice(1), all = new Set([same, ...rest, row].flatMap((x) => [x.id, ...x.aliases]));
      for (const x of rest) hits.splice(hits.indexOf(x), 1);
      // RustSec's own id for a crate, GitHub's for the rest: the one the VEX statements go by.
      same.id = [...all].filter((x) => x.startsWith(p.eco === "crates.io" ? "RUSTSEC-" : "GHSA-")).sort()[0] ?? same.id;
      same.aliases = [...all].filter((x) => x !== same.id);
      for (const x of [...rest, row]) {
        same.lockfiles = [...new Set([...same.lockfiles, ...x.lockfiles])];
        same.published = [same.published, x.published].filter((y): y is string => Boolean(y)).sort()[0] ?? null;
        same.severity = [same.severity, x.severity].filter((y): y is NonNullable<Known["severity"]> => y !== null).sort((y, z) => RANKS.indexOf(y) - RANKS.indexOf(z))[0] ?? null;
        same.notice ??= x.notice;
        same.fixed = [...new Set([...same.fixed, ...x.fixed])];
      }
    }
  }
  for (const h of hits) { h.aliases.sort(); h.lockfiles.sort(); }
  return hits.sort((a, b) => `${a.ecosystem} ${a.package}@${a.version} ${a.id}`.localeCompare(`${b.ecosystem} ${b.package}@${b.version} ${b.id}`));
}

/** The day each advisory a VEX statement names was published, and one id for the several names of one hole. */
export function publishedOf(names: readonly string[], records: Iterable<OsvRecord>): Record<string, { hole: string; published: string | null }> {
  const by = new Map<string, OsvRecord[]>();
  for (const r of records) for (const id of [r.id, ...(r.aliases ?? [])]) by.set(id, [...(by.get(id) ?? []), r]);
  return Object.fromEntries([...new Set(names)].sort().map((n) => {
    const all = new Set([n]);
    let days: string[] = [];
    for (let size = 0; size !== all.size;) { size = all.size; const rs = [...all].flatMap((x) => by.get(x) ?? []); for (const r of rs) for (const x of [r.id, ...(r.aliases ?? [])]) all.add(x); days = rs.map((r) => r.published?.slice(0, 10) ?? "").filter(Boolean); }
    return [n, { hole: [...all].sort()[0]!, published: days.sort()[0] ?? null }];
  }));
}

const Kev = z.object({ catalogVersion: z.string().max(40), count: z.number().int(), vulnerabilities: z.array(z.object({ cveID: z.string().regex(/^CVE-\d{4}-\d{4,}$/), dateAdded: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), knownRansomwareCampaignUse: z.string().max(40).optional() })) });
/** CISA's feed cut down to its ids and dates. A feed that lists fewer than it counts is refused. */
export function reduceKev(text: string, day: string): unknown {
  const k = Kev.parse(JSON.parse(text));
  freshSource("CISA's KEV catalogue", k.catalogVersion.slice(0, 10).replaceAll(".", "-"), day);
  if (k.vulnerabilities.length !== k.count) throw new Error(`the KEV catalogue says ${k.count} and lists ${k.vulnerabilities.length}`);
  return { schema: "purser.advisories-kev/v1", as_of: day, catalog_version: k.catalogVersion, columns: ["cve", "added", "due", "ransomware"], rows: k.vulnerabilities.map((v) => [v.cveID, v.dateAdded, v.dueDate, /^known$/i.test(v.knownRansomwareCampaignUse ?? "") ? 1 : 0]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))) };
}
/** FIRST's scores of the day for these CVEs; one it does not score is null, so "no score" and "not asked" stay apart. */
export function reduceEpss(csv: string, cves: readonly string[], day: string): unknown {
  const head = /^#model_version:([\w.-]{1,40}),score_date:(\d{4}-\d{2}-\d{2})/.exec(csv);
  if (!head) throw new Error("the EPSS file does not say its model and its day");
  freshSource("FIRST's EPSS file", head[2], day);
  const want = new Set(cves), scores = new Map<string, number>();
  for (const l of csv.split("\n")) {
    const [cve, epss] = l.split(",");
    if (cve && want.has(cve) && epss && Number.isFinite(Number(epss))) scores.set(cve, Number(epss));
  }
  return { schema: "purser.advisories-epss/v1", as_of: day, model: head[1], score_date: head[2], scores: Object.fromEntries([...want].sort().map((c) => [c, scores.get(c) ?? null])) };
}

/** The records of one registry's database that `wanted` asks for. One that is empty or stands still is refused. */
export function osvDatabase(e: Ecosystem, zip: Buffer, day: string, wanted: (r: { id: string; aliases?: string[]; affected?: { package?: { name?: string } }[] }) => boolean): { read: number; records: OsvRecord[] } {
  const records: OsvRecord[] = [];
  let read = 0, newest = "";
  for (const f of zipEntries(zip)) {
    read++;
    const raw = JSON.parse(f.text()) as Parameters<typeof wanted>[0] & { modified?: string };
    if (typeof raw.modified === "string" && raw.modified > newest) newest = raw.modified;
    if (wanted(raw)) records.push(OsvRecord.parse(raw));
  }
  freshSource(`OSV ${e}`, newest.slice(0, 10), day);
  return { read, records };
}

async function get(url: string): Promise<{ body: Buffer; source: { url: string; sha256: string; bytes: number } }> {
  const r = await fetch(url, { headers: { "user-agent": "open-advisories" }, signal: AbortSignal.timeout(300_000) });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  const body = Buffer.from(await r.arrayBuffer());
  return { body, source: { url, sha256: sha256(body), bytes: body.length } };
}

/** One row a line: a new advisory is one new line in a review. */
const lines = (o: Record<string, unknown>, list: string): string => {
  const rows = o[list] as unknown[];
  return `${JSON.stringify({ ...o, [list]: [] }, null, 1).replace(new RegExp(`"${list}": \\[\\]`), () => `"${list}": [\n${rows.map((r) => `  ${JSON.stringify(r)}`).join(",\n")}\n ]`)}\n`;
};

async function update(day: string): Promise<void> {
  const locks = scannedLockfiles(readFileSync(join(ROOT, ".github/workflows/osv-scanner.yml"), "utf8")).map((path) => ({ path, text: readFileSync(join(ROOT, path), "utf8") }));
  const names = new Set(locks.flatMap((l) => lockedPackages(l.path, l.text).map((p) => p.name.toLowerCase().replace(/[-_.]+/g, "-"))));
  const statements = (JSON.parse(readFileSync(join(ROOT, "docs/security/vex/purser.openvex.json"), "utf8")) as { statements: { vulnerability: { name: string } }[] }).statements.map((s) => s.vulnerability.name), stated = new Set(statements);
  const records: OsvRecord[] = [], sources = [];
  for (const e of ECOSYSTEMS) {
    const { body, source } = await get(OSV(e));
    sources.push(source);
    const found = osvDatabase(e, body, day, (raw) => [raw.id, ...(raw.aliases ?? [])].some((x) => stated.has(x)) || (raw.affected ?? []).some((a) => names.has((a.package?.name ?? "").toLowerCase().replace(/[-_.]+/g, "-"))));
    records.push(...found.records);
    console.log(`OSV ${e}: ${found.read} records read`);
  }
  const known = matchRecords(locks, records);
  const kev = await get(KEV), epss = await get(EPSS);
  const cves = [...new Set(known.flatMap((k) => [k.id, ...k.aliases]).filter((x) => x.startsWith("CVE-")))];
  const files = {
    "osv.json": lines({ schema: "purser.advisories-osv/v1", as_of: day, lockfiles: Object.fromEntries(locks.map((l) => [l.path, sha256(l.text)])), packages: locks.reduce((n, l) => n + lockedPackages(l.path, l.text).length, 0), known, stated: publishedOf(statements, records) }, "known"),
    "kev.json": lines(reduceKev(kev.body.toString("utf8"), day) as Record<string, unknown>, "rows"),
    "epss.json": `${JSON.stringify(reduceEpss(gunzipSync(epss.body).toString("utf8"), cves, day), null, 1)}\n`,
  };
  const pins: Pins = Pins.parse({ schema: "purser.advisories-pins/v1", as_of: day, files: { "osv.json": { sha256: sha256(files["osv.json"]), sources }, "kev.json": { sha256: sha256(files["kev.json"]), sources: [kev.source] }, "epss.json": { sha256: sha256(files["epss.json"]), sources: [epss.source] } } });
  for (const [n, text] of Object.entries(files)) writeFileSync(join(ROOT, DIR, n), text);
  writeFileSync(join(ROOT, DIR, "pins.json"), `${JSON.stringify(pins, null, 1)}\n`);
  if (!readSnapshots(ROOT)) throw new Error("the snapshots were not written");
}

const START = "<!-- open:start (npm run open-advisories -- --write) -->", END = "<!-- open:end -->";
/** The table a person reads, for the day of the snapshots. */
export function table(r: Ranked, day: string): string {
  const cell = (s: string) => s.replace(/[\\|]/g, "\\$&");
  return [
    START, "", `As of ${day}, from the snapshots of that day: ${r.open.length} open, ${new Set(r.held.map((h) => `${h.id} ${h.package}@${h.version}`)).size} held by a statement in [the VEX document](../vex/README.md).`, "",
    "| First to last | Advisory | Package | Where | Exploited (CISA) | EPSS | Fixed in | Fix by |", "|---|---|---|---|---|---|---|---|",
    ...r.open.map((o) => `| ${o.level}${o.unscored ? " (nobody scored it)" : ""} | ${o.id} | \`${cell(o.package)}\` ${cell(o.version)} | ${o.lockfiles.map((l) => `\`${l}\``).join(", ")} | ${o.exploited ? `yes, since ${o.exploited.added}` : "no"} | ${o.epss === null ? "none" : `${(o.epss * 100).toFixed(2)}%`} | ${cell(o.fixed.join(", ")) || "no version"} | ${o.fix_by}${o.days_left < 0 ? " (passed)" : ""}${o.waiting ? `; waiting, looked at again by ${o.waiting.look_again}` : ""} |`),
    "", END,
  ].join("\n");
}

async function main(argv: string[]): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  if (argv.includes("--update")) await update(today);
  const s = readSnapshots(ROOT);
  if (!s) throw new Error(`no snapshot in ${DIR}; take one with npm run open-advisories -- --update`);
  if (argv.includes("--update") || argv.includes("--write")) {
    const path = join(ROOT, DIR, "README.md"), text = readFileSync(path, "utf8"), a = text.indexOf(START), b = text.indexOf(END);
    if (a < 0 || b < a) throw new Error(`${DIR}/README.md has no place for the table`);
    writeFileSync(path, text.slice(0, a) + table(rankRepository(ROOT, s, s.asOf), s.asOf) + text.slice(b + END.length));
  }
  const r = rankRepository(ROOT, s, today), age = snapshotAge(s.asOf, today);
  console.log(`Snapshots ${age.words}. CISA KEV ${s.kevVersion} (${s.kev.size}), EPSS of ${s.epssDate}, ${s.packages} locked packages.`);
  console.log(`${r.open.length} open, ${r.held.length} held by a statement, ${r.gone.length} gone since the snapshot${r.changed.length ? `; changed since, so not looked up: ${r.changed.join(", ")}` : ""}`);
  for (const o of r.open) console.log(`  ${advisoryLine(o)}`);
  for (const p of r.problems) console.log(`! ${p}`);
  if (argv.includes("--check") && (r.problems.length || r.changed.length || age.old)) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch((e: unknown) => { console.error(`open-advisories: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); });
