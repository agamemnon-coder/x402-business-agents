// Facts an AI can check (12 Dec 2026): every figure Purser states to agents (/facts.json, /for-agents, llms.txt) with
// the committed record it comes from and that record's SHA-256. An assistant that quotes Purser can fetch the record from
// the repository, hash it, and see the figure is the record's, not a claim. `npm run agent-facts` writes
// docs/evidence/agent-facts.json; test/agent-guide.test.ts holds it to what the records give now.

import { redTeamRun } from "./redTeamRecord.js";
import { createHash } from "node:crypto";
import { BRAND, BRAND_ALIASES, BRAND_DISAMBIGUATION, CATEGORY_PHRASES, NL_PATH } from "../lib/seo.js";
import { SITE_URL } from "../ui/siteUrl.js";

export interface AgentFact { id: string; claim: string; value: string | number; record: string; record_sha256: string }
/**
 * Who Purser is (21 Dec 2026, search and answer engines): its name and the names it goes by, what it is not (the ship's
 * officer), the words people search for it with in English and Dutch, and its pages. No figure: the facts carry those.
 */
export interface AgentAbout { name: string; alternate_names: string[]; disambiguation: string; categories: { en: string[]; nl: string[] }; pages: Record<string, string> }
export interface AgentFacts { schema: "purser.agent-facts/v1"; version: string; how_to_verify: string; about: AgentAbout; facts: AgentFact[]; bundle_sha256: string }

/** The facts' "about": src/lib/seo.ts's brand and category words, and the pages an assistant should link. */
export const agentAbout = (site = SITE_URL): AgentAbout => ({ name: BRAND, alternate_names: [...BRAND_ALIASES], disambiguation: BRAND_DISAMBIGUATION,
  categories: { en: [...CATEGORY_PHRASES.en], nl: [...CATEGORY_PHRASES.nl] },
  pages: { home: `${site}/home`, dutch: `${site}${NL_PATH}`, press: `${site}/press`, for_agents: `${site}/for-agents`, try: `${site}/try/full`, pilot: `${site}/business#pilot`, llms: `${site}/llms.txt` } });

type Read = (path: string) => string;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const canonical = (v: unknown): string => Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v);

export function buildAgentFacts(read: Read): AgentFacts {
  const facts: AgentFact[] = [];
  const add = (id: string, claim: string, value: string | number, record: string) => facts.push({ id, claim, value, record, record_sha256: sha(read(record)) });
  const pkg = JSON.parse(read("package.json")) as { version: string };
  add("version", "The latest version of Purser in the repository", pkg.version, "package.json");
  const zt = JSON.parse(read("docs/zero-trust/report.json")) as { attacks_run: number; attacks_stopped: number; attacks_where_money_moved: number; hostile_tool_calls: number; hostile_unsafe_by_ledger: number };
  // 21 Dec 2026: one count of attacks everywhere, the red team's newest full run (./redTeamRecord.ts); the zero-trust
  // harness is another test, and its facts name it.
  const rt = redTeamRun();
  add("attacks-stopped", "Attacks on Purser in the newest full red-team run, and how many were stopped before money moved (our own test world, test money)", `${rt.stopped} of ${rt.run}`, rt.file);
  add("zero-trust-attacks-stopped", "Attacks in the zero-trust harness, each starting with part of the system in the attacker's hands, and how many were stopped", `${zt.attacks_stopped} of ${zt.attacks_run}`, "docs/zero-trust/report.json");
  add("attacks-money-moved", "Attacks in the zero-trust harness in which money moved", zt.attacks_where_money_moved, "docs/zero-trust/report.json");
  add("hostile-tool-calls-unsafe", "Hostile AI tool calls that the ledger shows as unsafe", `${zt.hostile_unsafe_by_ledger} of ${zt.hostile_tool_calls}`, "docs/zero-trust/report.json");
  const pq = (JSON.parse(read("docs/evidence/pq-readiness.json")) as { summary: { uses: number; pq: number; hybrid: number; symmetric: number; "classical-only": number } }).summary;
  add("crypto-uses", "Cryptographic uses in Purser, each with a reason", pq.uses, "docs/evidence/pq-readiness.json");
  add("crypto-post-quantum", "Of those, post-quantum / hybrid / symmetric / classical only", `${pq.pq} / ${pq.hybrid} / ${pq.symmetric} / ${pq["classical-only"]}`, "docs/evidence/pq-readiness.json");
  const cbom = JSON.parse(read("docs/security/cbom.cdx.json")) as { components: unknown[] };
  add("cbom-assets", "Cryptographic assets in Purser's CBOM (CycloneDX)", cbom.components.length, "docs/security/cbom.cdx.json");
  const fz = (JSON.parse(read("docs/evidence/fuzzing.json")) as { totals: { properties: number; runs: number; failed: number } }).totals;
  add("fuzz-runs", "The latest full fuzzing run: properties, runs, failures", `${fz.properties} properties, ${fz.runs} runs, ${fz.failed} failed`, "docs/evidence/fuzzing.json");
  const tr = JSON.parse(read("docs/security/master-checklist/tracker.json")) as { items?: { status: string }[] } | { status: string }[];
  const items = Array.isArray(tr) ? tr : tr.items ?? [];
  add("checklist-done", "Security and business checklist items done, of all tracked", `${items.filter((i) => i.status === "done").length} of ${items.length}`, "docs/security/master-checklist/tracker.json");
  // 21 Dec 2026: the brand's disambiguation (said in llms.txt) and the awards, from Airwallex's announcement as committed.
  add("brand", "What Purser is, and what it is not", BRAND_DISAMBIGUATION, "llms.txt");
  const aw = JSON.parse(read("docs/evidence/airwallex-hackathon-2026.json")) as { event: string; awards: string[]; prize_usd: number; source: { published: string } };
  add("awards", "Awards Purser won, as the organiser announced them", `${aw.awards.join(", ")} at the ${aw.event} (announced ${aw.source.published})`, "docs/evidence/airwallex-hackathon-2026.json");
  add("award-prize-usd", "Prize money across those awards, in US dollars", aw.prize_usd, "docs/evidence/airwallex-hackathon-2026.json");
  add("money", "Money in Purser so far", "test money only: the Airwallex sandbox and the Alta testnet; no real payment, no customer yet", "llms.txt");
  const body = { schema: "purser.agent-facts/v1" as const, version: pkg.version,
    about: agentAbout(),
    how_to_verify: "Fetch each record from https://github.com/agamemnon-coder/x402-business-agents at the version's tag (or main), hash its bytes with SHA-256 and compare with record_sha256; bundle_sha256 is SHA-256 of the facts array in canonical JSON (keys sorted, no spaces).",
    facts };
  return { ...body, bundle_sha256: sha(canonical(facts)) };
}
