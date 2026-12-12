// npm run threat-intel -- --osv osv.json [--out <dir>]
// Fetches the threat intelligence the sentinel ranks advisories by (P17-009, P20-017; src/sentinel/sensors/advisories.ts):
//   - CISA's Known Exploited Vulnerabilities catalogue, its JSON feed, whole (a few MB, public);
//   - FIRST's EPSS score of each CVE an OSV-Scanner output names (its ids and aliases), from FIRST's public API, 100 a
//     request.
// Writes <out>/kev.json and <out>/epss.json (default: the current directory), then:
//   npm run purser-security -- --osv osv.json --kev kev.json --epss epss.json
// Nothing is sent but the CVE ids themselves (public identifiers). The answers are written as they came and parsed by
// the sentinel with zod; nothing in them is followed. No key is needed.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";

export const KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";
export const EPSS_API = "https://api.first.org/data/v1/epss";
const CVE = /^CVE-\d{4}-\d{4,}$/;

const Osv = z.object({ results: z.array(z.object({ packages: z.array(z.object({ vulnerabilities: z.array(z.object({ id: z.string(), aliases: z.array(z.string()).optional() })).optional() })).optional() })) });

/** The CVE ids an OSV-Scanner output names, sorted, once each. */
export function cvesOf(osvText: string): string[] {
  const osv = Osv.parse(JSON.parse(osvText));
  const out = new Set<string>();
  for (const r of osv.results) for (const p of r.packages ?? []) for (const v of p.vulnerabilities ?? []) for (const id of [v.id, ...(v.aliases ?? [])]) if (CVE.test(id)) out.add(id);
  return [...out].sort();
}

/** FIRST's API addresses for these CVEs, 100 a request. */
export function epssUrls(cves: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < cves.length; i += 100) out.push(`${EPSS_API}?cve=${cves.slice(i, i + 100).join(",")}`);
  return out;
}

async function getJson(url: string): Promise<unknown> {
  const r = await fetch(url, { headers: { accept: "application/json", "user-agent": "purser-threat-intel" }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r.json();
}

async function main(argv: string[]): Promise<void> {
  const opt = (n: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const osvPath = opt("--osv");
  if (!osvPath) throw new Error("usage: npm run threat-intel -- --osv osv.json [--out <dir>]");
  const out = opt("--out") ?? ".";
  const cves = cvesOf(readFileSync(osvPath, "utf8"));
  writeFileSync(join(out, "kev.json"), `${JSON.stringify(await getJson(KEV_URL))}\n`);
  const data: unknown[] = [];
  for (const u of epssUrls(cves)) data.push(...((await getJson(u)) as { data?: unknown[] }).data ?? []);
  writeFileSync(join(out, "epss.json"), `${JSON.stringify({ data }, null, 1)}\n`);
  console.log(`threat-intel: KEV catalogue and ${data.length} EPSS score(s) for ${cves.length} CVE(s) written to ${out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e: unknown) => { console.error(`threat-intel: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); });
}
