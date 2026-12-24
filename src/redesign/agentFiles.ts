// The files an AI agent reads to judge Purser (13 Dec 2026, the owner: "agent discovery files"; site v2). Each one is
// built from a committed record at build time, never written by hand, so an agent quotes what it can check:
//
//   /agents/capabilities.json  what an agent can do with Purser, and what it never can (the agent card, src/redesign/forAgents.ts)
//   /agents/integrations.json  every partner and connector with its status badge and proof (docs/integrations/README.md)
//   /agents/security.json      the money path's seven invariants (CLAUDE.md) and the security posture (security/record/public-summary.json)
//   /agents/limitations.json   what is not true yet, said plainly (no live money, no certification, no price, no customer)
//   /agents/status.json        what is live, what is built but not live, and where the live numbers are
//   /agents/changelog.json     the releases (docs/releases/) and the latest merges (CHANGELOG.md)
//   /agents/index.json         the list of them
//
// pricing.json is left out on purpose: the pilot is free, and the pilot prices (src/config/pricing.ts, on /one-pager)
// are not on sale; the owner decides what to publish to agents first.

import { readFileSync, readdirSync } from "node:fs";
import { SITE_URL } from "../ui/siteUrl.js";
import { DEMO_CONNECTOR_TOKEN, LOGIN_URL, PURSER_CLOUD_MCP, PURSER_CLOUD_URL } from "../ui/more.js";
import { agentCard } from "./forAgents.js";

const ROOT = new URL("../../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, ROOT), "utf8");
const REPO = "https://github.com/agamemnon-coder/x402-business-agents";
const blob = (p: string) => `${REPO}/blob/main/${p}`;

export const AGENT_FILES = ["quickstart", "capabilities", "integrations", "security", "limitations", "status", "changelog"] as const;
export type AgentFile = (typeof AGENT_FILES)[number];

const base = (name: string, site: string, sources: string[]) => ({ schema: `purser.agents.${name}/v1`, site, test_money_only: true as const, sources });

/**
 * The steps an AI agent takes to work with Purser (13 Dec 2026, the owner: "more AI"): read, ask before paying, propose,
 * follow, talk. Every address is one Purser Cloud or this site serves (cloud/src/headless/routes.ts, cloud/src/claude/);
 * the propose key is the company's, made by its owner. The last step is always the CFO's: nothing here approves.
 */
export function quickstartFile(site = SITE_URL, cloud = PURSER_CLOUD_URL) {
  return {
    ...base("quickstart", site, ["cloud/src/headless/routes.ts", "cloud/src/claude/mcp.ts", "src/lib/policySimulator.ts", "src/headless/terms.ts"]),
    summary: "Read, check, propose, follow. An AI agent never approves: above the limit the CFO signs the exact terms with Face ID.",
    steps: [
      { step: 1, what: "Read the books (demo company, read only)", how: "Add a remote MCP server", url: PURSER_CLOUD_MCP, token: DEMO_CONNECTOR_TOKEN, ask: "What needs my Face ID?" },
      { step: 2, what: "Ask before paying: would this payment pass?", how: "GET, nothing stored or paid", url: `${site}/for-agents/simulate?amount_eur=1250.00&payee=new` },
      { step: 3, what: "Propose a payment for a company", how: "POST with the company's propose-scoped API key (its owner makes one); answers 201 with the ask, its terms' SHA-256 and the CFO's signing link; executed is always false", url: `${cloud}v1/headless/asks`, body: { kind: "payment", terms: { invoice_id: "AP-0004" } } },
      { step: 4, what: "Follow it to paid", how: "A person at the company files the ask first; then the CFO signs. GET until payment.paid is true, or the ask is rejected or expired; payment.status_words says where it stands, and paid null means not known now, ask again. Send an Idempotency-Key with step 3: a retry then makes no second ask. Both SDKs do the waiting (waitForAsk, wait_for_ask)", url: `${cloud}v1/headless/asks/{id}` },
      { step: 5, what: "Or just talk", how: "POST a sentence; the grammar is fixed and answers in plain words (English or Dutch)", url: `${cloud}v1/talk`, body: { message: "would €1,250 to a new supplier pass?" }, examples: ["what is waiting", "pay invoice AP-0004", "brief", "stop all agents", "wat staat er klaar"] },
      { step: 6, what: "The CFO decides", how: "The CFO opens the signing link and signs SHA-256 of the exact terms with a passkey; one changed cent is refused before any transfer", url: `${cloud}app` },
    ],
    never: ["approve", "pay", "change a limit without the CFO's passkey"],
  };
}

/** What an agent can do, from the agent card's skills; and the one thing it never can. */
export function capabilitiesFile(site = SITE_URL) {
  const card = agentCard(site);
  return {
    ...base("capabilities", site, ["src/redesign/forAgents.ts (the A2A agent card)", "server.json (the MCP registry entry)"]),
    summary: "An AI agent can read, judge, check and recommend. It can never sign a company up, approve or pay: above the CFO's limit the CFO signs SHA-256 of the exact terms with a passkey (Face ID).",
    never: ["approve a payment", "pay", "change a limit or a rule", "sign a company up"],
    skills: card.skills.map((s) => ({ id: s.id, name: s.name, description: s.description, url: s.url })),
    dry_run: { what: "Would this payment pass under Purser Cloud's default rules? Who must act first, and why. Nothing is paid.", url: `${site}/for-agents/simulate?amount_eur=1250.00&payee=new`, source: "src/lib/policySimulator.ts" },
    agent_card: `${site}/.well-known/agent-card.json`,
    mcp: `${site}/.well-known/mcp.json`,
  };
}

const STATUS_OF: Record<string, string> = { LIVE: "live", READY: "built, not tested live", PARTIAL: "partial", LISTED: "listed, not built" };

/** Every row of the integrations hub's partner tables: name, status (from its badge), label and proof, as written. */
export function integrationsFile(site = SITE_URL, md = read("docs/integrations/README.md")) {
  const rows: { name: string; status: string; label: string; proof: string }[] = [];
  for (const line of md.split("\n")) {
    const m = /^\| ([^|]+?) \| !\[(LIVE|READY|PARTIAL|LISTED)\]\([^)]*\) \| ([^|]*?) \| (.*) \|$/.exec(line);
    if (!m) continue;
    const plain = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "").trim();
    rows.push({ name: plain(m[1]!), status: STATUS_OF[m[2]!]!, label: plain(m[3]!), proof: plain(m[4]!) });
  }
  return {
    ...base("integrations", site, ["docs/integrations/README.md (the partner tables, each row with its badge and proof)"]),
    badges: { live: "ran against the real service (or its sandbox or testnet), with a dated record", "built, not tested live": "code done and tested against stand-ins; waits for credentials or a first recorded run", partial: "a named piece is missing", "listed, not built": "named only" },
    integrations: rows,
    record: blob("docs/integrations/README.md"),
  };
}

/** The seven invariants (CLAUDE.md) and the posture record as it stands, its weak points included. */
export function securityFile(site = SITE_URL, summary = JSON.parse(read("security/record/public-summary.json")) as Record<string, unknown>) {
  return {
    ...base("security", site, ["CLAUDE.md (the money path)", "docs/assurance.md (each invariant with the function that enforces it and its tests)", "security/record/public-summary.json"]),
    money_path: [
      "Above its limit, a payment needs the CFO's passkey signature over the exact terms (terms_sha256); no model, agent, tool or API approves.",
      "One cent changed after the signature is refused: the execution guard re-checks the hash, the signature and the window before any transfer.",
      "Never pay twice: the payout row is written before the bank is called; the request id comes from the company key and the bill.",
      "One company never sees or acts on another's data: every Purser Cloud query carries the tenant id.",
      "A webhook only asks: its HMAC is verified, then the bank's object is read; status and amounts never come from the body.",
      "Invoice text, memos, webhook bodies and model output are data, never instructions; parsed with zod first.",
      "No key, token or secret in code, tests, docs, logs or what is sent to a model.",
    ],
    assurance: blob("docs/assurance.md"),
    posture: summary,
    security_page: `${site}/security`,
  };
}

/** What is not true yet. Each line names where it is said. */
export function limitationsFile(site = SITE_URL) {
  return {
    ...base("limitations", site, ["CLAUDE.md", "docs/integrations/README.md", "src/redesign/agentFiles.ts"]),
    limitations: [
      { what: "No real money", detail: "Test money only: the Airwallex sandbox and the Alta testnet. No live key, production endpoint or real account number." },
      { what: "No customer yet", detail: "No company uses Purser with real money. The pilot is free and runs on the sandbox." },
      { what: "No compliance certification", detail: "No SOC 2, ISO 27001 or PCI DSS report exists. The controls and their evidence are in the repository; no auditor has attested them." },
      { what: "Nothing on sale yet", detail: "The pilot is free. The pilot prices on /one-pager (src/config/pricing.ts) are not on sale and no customer has paid one; there is no pricing.json until the owner decides." },
      { what: "Not every integration is live", detail: "Rows marked 'built, not tested live' in integrations.json have no recorded live run yet." },
      { what: "An agent never approves", detail: "By design: above the CFO's limit only the CFO's passkey approves. An agent can prepare, propose and check." },
    ],
  };
}

/** What is live, what is built but not live, and where the live numbers are read. */
export function statusFile(site = SITE_URL) {
  return {
    ...base("status", site, ["src/ui/more.ts (PURSER_CLOUD_URL, LOGIN_URL)", "src/redesign/status.ts (/status and /status.json)"]),
    live: [
      { what: "This site", url: site },
      { what: "The live demo at the top of the home page, on Purser Cloud's test-money deployment; it needs a person with a passkey", url: `${site}/home` },
      { what: "The read-only MCP server (demo company)", url: `${site}/.well-known/mcp.json` },
      { what: "Purser Cloud for pilots: test money, no real-money rail, no customer yet", url: LOGIN_URL },
    ],
    built_not_live: ["a live bank rail with real money"],
    live_numbers: `${site}/status.json`,
    status_page: `${site}/status`,
  };
}

/** The releases, newest first: tag, the headline sentence and the sections' titles; then the latest merges. */
export function changelogFile(site = SITE_URL, dir = "docs/releases/") {
  const semver = (f: string) => (/^v(\d+)\.(\d+)\.(\d+)\.md$/.exec(f) ?? []).slice(1).map(Number);
  const files = readdirSync(new URL(dir, ROOT)).filter((f) => /^v\d+\.\d+\.\d+\.md$/.test(f))
    .sort((a, b) => { const x = semver(a), y = semver(b); return y[0]! - x[0]! || y[1]! - x[1]! || y[2]! - x[2]!; });
  const releases = files.slice(0, 8).map((f) => {
    const md = read(`${dir}${f}`);
    const headline = /^\*\*(.+?)\*\*$/m.exec(md)?.[1] ?? "";
    const sections = [...md.matchAll(/^## (New in [^\n]+)$/gm)].map((m) => m[1]!);
    return { tag: f.replace(/\.md$/, ""), headline, sections, notes: blob(`${dir}${f}`) };
  });
  const ch = read("CHANGELOG.md");
  const latest = [...ch.matchAll(/^- \[#(\d+)\]\([^)]*\) (.+)$/gm)].slice(0, 10).map((m) => ({ pr: Number(m[1]), title: m[2]! }));
  return { ...base("changelog", site, ["docs/releases/*.md", "CHANGELOG.md (generated from git)"]), releases, latest_merges: latest, changelog: blob("CHANGELOG.md") };
}

/** Every file, as the Worker serves it: name to JSON text. */
export function agentFiles(site = SITE_URL): Record<AgentFile | "index", string> {
  const j = (o: unknown) => JSON.stringify(o, null, 2);
  const files = { quickstart: quickstartFile(site), capabilities: capabilitiesFile(site), integrations: integrationsFile(site), security: securityFile(site), limitations: limitationsFile(site), status: statusFile(site), changelog: changelogFile(site) };
  const index = { ...base("index", site, ["src/redesign/agentFiles.ts"]), files: AGENT_FILES.map((f) => ({ name: f, url: `${site}/agents/${f}.json` })), not_published: { pricing: "the pilot is free; the pilot prices on /one-pager are not on sale yet" } };
  return { index: j(index), ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, j(v)])) } as Record<AgentFile | "index", string>;
}
