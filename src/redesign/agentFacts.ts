// Facts an AI can check (12 Dec 2026): every figure Purser states to agents (/facts.json, /for-agents, llms.txt) with
// the committed record it comes from and that record's SHA-256. An assistant that quotes Purser can fetch the record from
// the repository, hash it, and see the figure is the record's, not a claim. `npm run agent-facts` writes
// docs/evidence/agent-facts.json; test/agent-guide.test.ts holds it to what the records give now.

import { createHash } from "node:crypto";

export interface AgentFact { id: string; claim: string; value: string | number; record: string; record_sha256: string }
export interface AgentFacts { schema: "purser.agent-facts/v1"; version: string; how_to_verify: string; facts: AgentFact[]; bundle_sha256: string }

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
  add("attacks-stopped", "Attacks on the payment path run against Purser, and how many were stopped (test money)", `${zt.attacks_stopped} of ${zt.attacks_run}`, "docs/zero-trust/report.json");
  add("attacks-money-moved", "Attacks in which money moved", zt.attacks_where_money_moved, "docs/zero-trust/report.json");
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
  add("money", "Money in Purser so far", "test money only: the Airwallex sandbox and the Alta testnet; no real payment, no customer yet", "llms.txt");
  const body = { schema: "purser.agent-facts/v1" as const, version: pkg.version,
    how_to_verify: "Fetch each record from https://github.com/agamemnon-coder/x402-business-agents at the version's tag (or main), hash its bytes with SHA-256 and compare with record_sha256; bundle_sha256 is SHA-256 of the facts array in canonical JSON (keys sorted, no spaces).",
    facts };
  return { ...body, bundle_sha256: sha(canonical(facts)) };
}
