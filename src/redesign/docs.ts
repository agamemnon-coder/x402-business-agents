// /docs, "Docs and API" (12 Nov): one page for a developer or integrator. Four cards: the agent API (an MCP server),
// the Purser Cloud REST API, payments between agents and Airwallex's webhooks, and how to run it offline. Nothing is
// typed in: the tools are the MCP server's own (asked from the server where the page is built, so the page cannot drift
// from the code), the commands are package.json's, each variable name is checked against the file that reads it, and
// every link goes to a file of the repository. Names only, never a value. Sandbox and testnet only. No script.

import { LOGO_BAND_CSS, LOGO_BAND_JS, logoBandHtml } from "./integrations.js";
import type { ClaudeReader } from "../claude/reader.js";
import type { DB } from "../db/open.js";
import { agentApiServer } from "../platform/mcpServer.js";
import { foldHtml, labelPill, outLink, productPage, repoHref, repoText } from "./productPage.js";
import { PROOF_CHAIN_CSS, type ChainStep } from "./proofRuns.js";
import { KIT_CSS, codeHtml, column, diagramHtml, headHtml, heroHtml, type DNode, type Layout } from "./siteKit.js";
import { COPY_JS } from "./runs.js";
import { TRY_URL, esc, icon } from "./ui.js";
import { DEMO_CONNECTOR_TOKEN, PURSER_CLOUD_MCP, PURSER_CLOUD_URL } from "../ui/more.js";

// The agent API.

export interface ApiTool { name: string; title: string; description: string }

/**
 * The agent API's tools, as src/platform/mcpServer.ts registers them: the server is built here (no tool is called, so
 * it needs no ledger, no key and no reader) and its own list is read, in the order of the code. test/saas-status-docs
 * asks the same server over the protocol and holds this list to the answer.
 */
export function agentTools(): ApiTool[] {
  const server = agentApiServer({} as DB, "ext:docs", null, {} as ClaudeReader, "");
  const registered = (server as unknown as { _registeredTools?: Record<string, { title?: string; description?: string; enabled?: boolean }> })._registeredTools;
  const tools = Object.entries(registered ?? {}).filter(([, t]) => t.enabled !== false).map(([name, t]) => {
    if (!t.title || !t.description) throw new Error(`src/platform/mcpServer.ts: the tool ${name} has no title or no description`);
    return { name, title: t.title, description: t.description };
  });
  if (!tools.length) throw new Error("src/platform/mcpServer.ts: the server's tools could not be read");
  return tools;
}

/** The npm script that runs `command`, by its name in package.json; none: an error, never a guess. */
function npmScript(command: string): string {
  const scripts = (JSON.parse(repoText("package.json")) as { scripts: Record<string, string> }).scripts;
  const name = Object.keys(scripts).find((k) => scripts[k] === command);
  if (!name) throw new Error(`package.json has no script that runs: ${command}`);
  return name;
}
/** The agent API on stdio (src/cli/mcp.ts); -s keeps npm's own lines off stdout, which is the MCP channel. */
export const MCP_COMMAND = `npm run -s ${npmScript("tsx src/cli/mcp.ts")}`;
export const JUDGE_COMMAND = `npm run ${npmScript("tsx src/cli/judge.ts")}`;

export interface EnvName { name: string; what: string; /** The file that reads it from the environment. */ source: string }
/** The variables the agent API reads, by name (src/cli/mcp.ts says which): never a value. */
export const MCP_ENV: readonly EnvName[] = [
  { name: "KIT11_AGENT", what: "the name of the outside agent this server serves", source: "src/cli/mcp.ts" },
  { name: "KIT11_AGENT_KEY", what: "the agent's key, once one was issued; a rotated or missing key is refused", source: "src/platform/mcpServer.ts" },
  { name: "KIT11_DB", what: "the runner's ledger file", source: "src/db/open.ts" },
  { name: "AIRWALLEX_CLIENT_ID", what: "the Airwallex sandbox keys' client id", source: "src/airwallex/client.ts" },
  { name: "AIRWALLEX_API_KEY", what: "the Airwallex sandbox key; without the two, no card can be charged", source: "src/airwallex/client.ts" },
];
/** Each name, checked against the file that reads it; a file that no longer reads it is an error. */
function envNames(): readonly EnvName[] {
  for (const e of MCP_ENV) if (!new RegExp(`\\benv\\.${e.name}\\b`).test(repoText(e.source))) throw new Error(`${e.source} no longer reads ${e.name}`);
  return MCP_ENV;
}
const AGENT_API_DOC = "docs/agent-api.md";
/** What no tool can do, as the server's own file says it (checked where the page is built). */
const NO_TOOL = "no tool approves, sets a limit or touches another agent's card";

// The Purser Cloud REST API.

/**
 * A public demo of Purser Cloud's API, when there is one: its address (https). Unset for now: the page links the hands-on
 * test preview (TRY_URL) and the repository. Once set, the page also links the demo's OpenAPI document.
 */
export const CLOUD_DEMO_URL: string | null = null;
/** The OpenAPI document's route (cloud/src/app.ts builds it from its route table). */
export const CLOUD_OPENAPI_PATH = "/v1/openapi.json";
const CLOUD_DOC = "docs/cloud.md", CLOUD_ROUTES = "cloud/src/app.ts";
/** One statement wherever Purser Cloud's status is said (jury check, 12 Nov): docs/cloud.md, this page, the form. */
export const CLOUD_PREVIEW_LINE = "Purser Cloud runs publicly as a test preview at purser-try.max-31b.workers.dev/try: test companies, test money on a simulated bank. Its console's hosted preview exists but is private (behind an access key); no customer uses it.";

/** The demo's OpenAPI address; only an https address is ever linked. */
function demoOpenApi(url: string): string {
  const u = new URL(url);
  if (u.protocol !== "https:") throw new Error(`the Purser Cloud demo address must be https: ${url}`);
  return `${u.origin}${CLOUD_OPENAPI_PATH}`;
}

// Payments and webhooks; offline.

const X402_DOC = "docs/metal-award.md", X402_ANCHOR = "#3-x402-on-alta-agents-pay-per-request";
const WEBHOOKS_DOC = "docs/airwallex.md", WEBHOOKS_ANCHOR = "#webhooks";
const README = "README.md", README_ANCHOR = "#verify-it-yourself-in-3-commands";
/** Connect your AI (owner, 13 Nov): the connector's own guide, and the demo company's public read-only token. */
const CONNECT_DOC = "docs/connect-claude.md", MCP_DOC = "docs/mcp.md", DEMO_TOKEN = DEMO_CONNECTOR_TOKEN;
/** Said beside the token wherever it is shown bare (jury scan, 14 Nov). */
export const DEMO_TOKEN_NOTE = "public, read-only demo token (demo company only)";
const DEMO_TOKEN_LABEL = `${DEMO_TOKEN_NOTE[0]!.toUpperCase()}${DEMO_TOKEN_NOTE.slice(1)}`;
/** The cloud's per-client setup page (cloud/src/claude/connectPage.ts) and the connections guide (13 Nov). */
const CONNECT_PAGE = `${PURSER_CLOUD_URL}connect-ai`, CONNECTIONS_DOC = "docs/connections.md";

/** The cloud MCP server's read tools, counted from its own list (cloud/src/claude/mcp.ts READ_TOOLS), so the number
 *  /docs gives follows the server when tools are added. */
export function readToolCount(): number {
  const t = repoText("cloud/src/claude/mcp.ts"), a = t.indexOf("const READ_TOOLS"), b = t.indexOf("\n];", a);
  const n = a < 0 || b < 0 ? 0 : (t.slice(a, b).match(/\n {2}\{\n/g) ?? []).length;
  if (!n) throw new Error("cloud/src/claude/mcp.ts no longer has a READ_TOOLS list to count");
  return n;
}

const code = (s: string) => `<code>${esc(s)}</code>`;
const head = (ic: string, title: string, pill = "") => `<h2><span class="ic">${icon(ic, 22)}</span>${esc(title)}${pill ? `<span class="pill">${esc(pill)}</span>` : ""}</h2>`;
/** A value to paste, with a copy button (Max, 14 Nov: "less text, more clear and concrete"). The button is rendered
 *  hidden; the script shows it where there is a clipboard, so without script the value simply stays selectable. */
const chip = (label: string, value: string) => `<span class="cchip"><span class="k">${esc(label)}</span>${code(value)}<button type="button" class="cp" data-copy="${esc(value)}" aria-label="${esc(`Copy ${label.toLowerCase()}: ${value}`)}" hidden>${icon("copy", 15)}</button></span>`;
/**
 * "Any MCP client", with Claude's own two as examples (partner scan, 14 Nov: no other vendor named on the page); the
 * full list of clients stays in docs/connect-claude.md.
 */
export const WORKS_WITH = ["Claude", "Claude Code"] as const;
/**
 * Each tool's purpose in a few words, for the grid (Max, 14 Nov). Keyed by the server's own names: a tool the code adds
 * without one here is an error where the page is built, so the grid never drops or invents a tool. The title and the
 * description, the code's own words, are in the fold.
 */
export const TOOL_PURPOSE: Readonly<Record<string, string>> = {
  request_company_card: "Ask for a card",
  company_card: "Show my card",
  pay_with_card: "Pay a merchant",
  request_limit_raise: "Ask for a higher limit",
  ask_for_task_card: "A card per task",
};
/** The path of a request, from your AI to the rails: what /docs draws above the cards. */
export const DOCS_FLOW: readonly ChainStep[] = [
  { icon: "agent", title: "Your AI", text: "Asks" },
  { icon: "link-2", title: "MCP", text: "Reads, proposes" },
  { icon: "database", title: "Purser", text: "Checks" },
  { icon: "scan-face", title: "CFO's Face ID", text: "Approves above the limit" },
  { icon: "landmark", title: "The rails", text: "Pay" },
];

/** The owner, 21 Nov: Purser as the control layer where AI already works (Home's "Works where your AI already works"), in one line. */
export const DOCS_AI_LINE = "Airwallex now reaches agents in ChatGPT. Purser adds the controls a company needs: limits in code, your passkey above them.";
export const DOCS_CSS = `${PROOF_CHAIN_CSS}
${LOGO_BAND_CSS}
.dband .dai { margin: 4px auto 12px; max-width: 44em; text-align: center; font-size: 15px; color: var(--muted); }
.dband { min-width: 0; max-width: 100%; margin: 8px 0 28px; padding: 24px 0 8px; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
@media (min-width: 761px) { ol.pchain.n5 { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
ol.pchain.n5 { margin: 0; }
.pc .promise { font-size: 17px; font-weight: 600; line-height: 1.45; }
.chips { display: flex; flex-wrap: wrap; gap: 6px 8px; align-items: center; }
.cchip { display: inline-flex; align-items: center; gap: 8px; max-width: 100%; min-width: 0; padding: 0 0 0 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--sunken); }
.cchip .k { font-size: 14px; font-weight: 650; color: var(--muted); white-space: nowrap; }
/* Jury scan, 14 Nov: the demo token's longer label wraps on a phone instead of widening the page. */
@media (max-width: 640px) { .cchip { flex-wrap: wrap; padding-top: 6px; } .cchip .k { white-space: normal; flex-basis: 100%; } }
.cchip code { min-width: 0; overflow-wrap: anywhere; }
.cchip .cp { flex: none; width: 44px; height: 44px; border: 0; background: transparent; color: var(--muted); cursor: pointer; border-radius: 10px; display: inline-grid; place-items: center; }
.cchip .cp:hover { color: var(--text); } .cchip .cp.ok { color: var(--ok); } .cchip .cp[hidden] { display: none; }
.ww { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 0; padding: 0; list-style: none; font-size: 14px; color: var(--muted); }
.ww li { padding: 2px 10px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface); color: var(--text); font-weight: 600; }
.ww li.l { padding: 0; border: 0; background: none; color: var(--muted); font-weight: 600; }
ul.tools { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px 16px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (max-width: 600px) { ul.tools { grid-template-columns: minmax(0, 1fr); } }
ul.tools li { display: grid; gap: 1px; font-size: 14.5px; line-height: 1.35; color: var(--muted); padding: 8px 10px; border-radius: 10px; background: var(--sunken); min-width: 0; }
ul.tools li code { color: var(--text); font-size: 14px; }`;

// The site kit (13 Dec 2026, the owner: "upgrade the docs ... no visuals, architecture"): a hero, the architecture as a
// drawing, a quick start in three code blocks and a card per thing to build on, each linked to its doc in the repository.

export const DOCS_LEAD = "Build on Purser: AI agents propose payments, code checks each one, and above the limit only the CFO's passkey approves.";
const ARCH_LABEL = "Purser's architecture: AI agents propose a payment; Purser's checks hold it to the CFO's limits; above a limit the CFO's passkey signs the exact terms (terms_sha256); the execution guard checks that hash, the signature and the window again; only then do the rails pay: the Airwallex sandbox and the Alta testnet. Purser Cloud holds each company's books, one tenant each; your AI reads and proposes over MCP; other agents ask over A2A with an agent passport and Know Your Agent.";

/** The architecture's nodes, by id: the same words in both layouts. */
const ARCH: Record<string, Omit<DNode, "x" | "y" | "w" | "h">> = {
  agents: { id: "agents", icon: "agent", title: "AI agents", sub: ["Reader, Checker,", "Coder, Payer"] },
  checks: { id: "checks", icon: "file-check", title: "Purser's checks", sub: ["Limits, duplicates,", "payee, in code"] },
  key: { id: "key", icon: "scan-face", title: "CFO's passkey", sub: ["Approves above the limit", "signs terms_sha256"], tone: "key" },
  guard: { id: "guard", icon: "shield-check", title: "Execution guard", sub: ["Hash, signature,", "window: again"], tone: "guard" },
  awx: { id: "awx", icon: "landmark", title: "Airwallex", sub: "sandbox", tone: "rail" },
  alta: { id: "alta", icon: "link-2", title: "Alta", sub: "testnet", tone: "rail" },
  cloud: { id: "cloud", icon: "database", title: "Purser Cloud", sub: ["REST API, ledger,", "one tenant each"] },
  mcp: { id: "mcp", icon: "link-2", title: "Your AI, over MCP", sub: "Reads, proposes", tone: "quiet" },
  a2a: { id: "a2a", icon: "arrow-left-right", title: "Agents, over A2A", sub: ["Passport and", "Know Your Agent"], tone: "quiet" },
};
const at = (id: string, x: number, y: number, w: number, h: number): DNode => ({ ...ARCH[id]!, x, y, w, h });
export function architectureLayouts(): { wide: Layout; narrow: Layout } {
  const W = 214, G = 24, H = 82, Y = 40;
  const col = (i: number) => i * (W + G);
  const wide: Layout = {
    w: col(4) + W, h: 400,
    zones: [{ x: col(1) - 12, y: Y - 34, w: 3 * W + 2 * G + 24, h: H + 52, label: "The money path" }],
    nodes: [at("agents", col(0), Y, W, H), at("checks", col(1), Y, W, H), at("key", col(2), Y, W, H), at("guard", col(3), Y, W, H),
      at("awx", col(4), Y - 30, W, 64), at("alta", col(4), Y + 56, W, 64),
      at("mcp", col(0), 236, W, 70), at("a2a", col(0), 326, W, 70), at("cloud", col(1), 280, W, H)],
    links: [
      { a: "agents", b: "checks" }, { a: "checks", b: "key" }, { a: "key", b: "guard" },
      { a: "guard", b: "awx", from: "r", to: "l" }, { a: "guard", b: "alta", from: "r", to: "l" },
      { a: "mcp", b: "cloud", from: "r", to: "l" }, { a: "a2a", b: "cloud", from: "r", to: "l" },
      { a: "cloud", b: "checks", from: "t", to: "b", dash: true, label: "every proposal", at: 0.55 },
    ],
  };
  const order = ["agents", "checks", "key", "guard", "awx", "alta"];
  const top = column(order.map((id) => ARCH[id]!), { w: 290, h: 70, gap: 30, x: 20, y: 8 });
  const lower = column(["cloud", "mcp", "a2a"].map((id) => ARCH[id]!), { w: 290, h: 70, gap: 30, x: 20, y: top.at(-1)!.y + 70 + 64 });
  const narrow: Layout = {
    w: 330, h: lower.at(-1)!.y + 70 + 8,
    nodes: [...top, ...lower],
    links: [
      { a: "agents", b: "checks" }, { a: "checks", b: "key" }, { a: "key", b: "guard" }, { a: "guard", b: "awx" },
      { a: "guard", b: "alta", from: "r", to: "r" },
      { a: "mcp", b: "cloud" }, { a: "a2a", b: "cloud", from: "l", to: "l" },
      { a: "cloud", b: "checks", from: "r", to: "r", dash: true },
    ],
  };
  return { wide, narrow };
}
function architectureHtml(): string {
  const { wide, narrow } = architectureLayouts();
  return `<section class="sk-sec" id="architecture" aria-labelledby="architecture-h">${headHtml("Architecture", "How a payment moves", "", "architecture-h")}
${diagramHtml({ id: "arch", label: ARCH_LABEL, wide, narrow, caption: "No model, agent, tool or API approves: above the limit only the CFO's passkey does." })}</section>`;
}

/** The repository's address, for the clone line. */
const REPO_URL = "https://github.com/agamemnon-coder/x402-business-agents";
function quickStartHtml(): string {
  if (!repoText(README).includes("npm run judge")) throw new Error("README.md no longer runs npm run judge");
  if (!repoText("sdk/typescript/README.md").includes("npm install purser-client")) throw new Error("sdk/typescript/README.md no longer installs purser-client");
  return `<section class="sk-sec" id="quick-start" aria-labelledby="quick-start-h">${headHtml("Quick start", "Three ways in", "", "quick-start-h")}
<div class="sk-qs">
${codeHtml("Connect Claude Code to the demo company", `$ claude mcp add --transport http purser ${PURSER_CLOUD_MCP} --header "Authorization: Bearer ${DEMO_TOKEN}"`)}
${codeHtml("Run the whole site offline, no keys", `$ git clone ${REPO_URL}\n$ cd x402-business-agents\n$ npm ci\n$ ${JUDGE_COMMAND}`)}
${codeHtml("Install the TypeScript client", "$ npm install purser-client")}
</div></section>`;
}

/** What a developer builds on, each with its doc: the routes and guides that exist in the repository. */
export const BUILD_CARDS: readonly { id: string; icon: string; title: string; line: string; links: [string, string, string][] }[] = [
  { id: "b-api", icon: "database", title: "REST API", line: "Invoices, suppliers, payments and the ledger as JSON, with an OpenAPI document.", links: [[CLOUD_DOC, "#the-api", "Reference"], ["openapi/purser.yaml", "", "OpenAPI"]] },
  { id: "b-mcp", icon: "link-2", title: "MCP server", line: "Your AI reads the books and proposes a payment; it never approves.", links: [[MCP_DOC, "", "MCP reference"], [CONNECT_DOC, "", "Connect Claude"]] },
  { id: "b-a2a", icon: "arrow-left-right", title: "A2A", line: "Another agent asks in one JSON-RPC message whether a spend may go.", links: [["docs/integrations/agent-passports.md", "#a2a-one-message-one-answer", "A2A guide"]] },
  { id: "b-passport", icon: "agent", title: "Agent passports", line: "The CFO signs an agent's limits once with Face ID; the agent carries them.", links: [["docs/security/agent-passport.md", "#the-passport-the-cfos-spending-authority-carried-by-the-agent", "How it works"]] },
  { id: "b-kya", icon: "shield-check", title: "Know Your Agent", line: "A card the company signs: who owns the agent, its key, its limits and its record.", links: [["docs/security/agent-passport.md", "#know-your-agent-kya", "KYA"]] },
  { id: "b-webhooks", icon: "zap", title: "Webhooks", line: "Signed events when a payment is paid, an approval is needed or the books close.", links: [[CONNECTIONS_DOC, "#webhooks", "Webhooks"], [WEBHOOKS_DOC, WEBHOOKS_ANCHOR, "Airwallex webhooks"]] },
  { id: "b-sdk", icon: "package", title: "SDK", line: "TypeScript and Python clients: list invoices, propose a payment, read its status. No method approves.", links: [["sdk/typescript/README.md", "", "TypeScript"], ["sdk/python/README.md", "", "Python"]] },
];
function buildCardsHtml(): string {
  return `<section class="sk-sec" id="build" aria-labelledby="build-h">${headHtml("Build on Purser", "The building blocks", "", "build-h")}
<div class="sk-grid">${BUILD_CARDS.map((c) => `<div class="sk-card lift" id="${esc(c.id)}"><div class="sk-top"><span class="sk-ic">${icon(c.icon, 21)}</span><h3>${esc(c.title)}</h3></div><p>${esc(c.line)}</p><div class="sk-links">${c.links.map(([f, a, l]) => outLink(repoHref(f, a), l)).join("")}</div></div>`).join("")}</div></section>`;
}
export const DOCS_KIT_CSS = `.sk-qs { display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } .sk-qs > :first-child { grid-column: 1 / -1; }
@media (max-width: 860px) { .sk-qs { grid-template-columns: minmax(0, 1fr); } }
#quick-start .sk-code pre { white-space: pre; }
main.sk .dband { border-color: var(--sk-line); }
main.sk .pc.card { border-radius: 20px; }
main.sk .pc h2 { font-size: 20px; }
main.sk .cchip { background: rgba(2, 8, 20, .5); border-color: var(--sk-line); }`;

export function docsPage(o: { cloudDemoUrl?: string | null } = {}): string {
  const tools = agentTools(), env = envNames();
  const demo = o.cloudDemoUrl === undefined ? CLOUD_DEMO_URL : o.cloudDemoUrl;
  if (!repoText("src/platform/mcpServer.ts").includes(NO_TOOL)) throw new Error("src/platform/mcpServer.ts no longer says what no tool can do");
  if (!repoText(CLOUD_ROUTES).includes(`path: "${CLOUD_OPENAPI_PATH}"`)) throw new Error(`${CLOUD_ROUTES} no longer serves ${CLOUD_OPENAPI_PATH}`);
  if (!repoText(CONNECT_DOC).includes(`\`${DEMO_CONNECTOR_TOKEN}\``) || !repoText("cloud/src/auth.ts").includes(`DEMO_CONNECTOR_TOKEN = "${DEMO_CONNECTOR_TOKEN}"`)) throw new Error("the demo company's connector token is not the one the cloud and its guide name");
  if (!repoText("cloud/src/claude/routes.ts").includes('path: "/connect-ai"')) throw new Error("the cloud no longer serves /connect-ai");
  if (!repoText("cloud/src/connections.ts").includes("export function connectionsCatalogue")) throw new Error("cloud/src/connections.ts no longer lists the connections");
  if (!repoText(CLOUD_DOC).replace(/\*\*/g, "").replace(/\s+/g, " ").includes(CLOUD_PREVIEW_LINE)) throw new Error(`${CLOUD_DOC} no longer says what the preview is`);
  for (const t of tools) if (!TOOL_PURPOSE[t.name]) throw new Error(`docs.ts: the tool ${t.name} has no purpose for the grid`);
  for (const c of WORKS_WITH) if (!repoText(CONNECT_DOC).includes(c)) throw new Error(`${CONNECT_DOC} no longer names ${c}`);
  // Max, 14 Nov: "less text, more clear and concrete". One promise per card, the values to paste as chips with a copy
  // button, the clients as chips, the tools as a grid; the steps, the variables and each tool's words stay folded.
  // 21 Nov (Max: "logos of the companies you can integrate with, as a moving band, on the homepage (and on /docs)").
  const body = `${architectureHtml()}
${quickStartHtml()}
${buildCardsHtml()}
<section class="sk-sec" id="reference" aria-labelledby="reference-h">${headHtml("Reference", "Connect and run", "", "reference-h")}
<div class="dband">${logoBandHtml({ label: "Connects to" })}<p class="dai">${esc(DOCS_AI_LINE)}</p></div>
<div class="cols c2">
  <article class="pc card wide" id="connect-ai">${head("link-2", "Connect your AI")}
    <p class="promise">Your AI reads the books; only the CFO's Face ID approves.</p>
    <div class="chips">${chip("MCP", PURSER_CLOUD_MCP)}${chip(DEMO_TOKEN_LABEL, DEMO_TOKEN)}</div>
    <ul class="ww"><li class="l">${readToolCount()} read tools · works with any MCP client:</li>${WORKS_WITH.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
    <div class="links">${outLink(CONNECT_PAGE, "Setup for each AI")}${outLink(`${PURSER_CLOUD_URL}#/guest`, "Try as guest (test money)")}</div>
    ${foldHtml("Connect Claude, step by step", [
      `Open Purser Cloud and choose <b>Try as guest</b>. No passkey, no e-mail.`,
      `claude.ai or Claude Desktop: Settings, Connectors, <b>Add custom connector</b>. Paste ${code(PURSER_CLOUD_MCP)}. On Purser's sign-in page choose <b>Use the demo company</b>.`,
      `Claude Code: ${code(`claude mcp add --transport http purser ${PURSER_CLOUD_MCP} --header "Authorization: Bearer ${DEMO_TOKEN}"`)} (${esc(DEMO_TOKEN_NOTE)})`,
      `Then ask "what's waiting for the CFO?". The demo token reads and proposes nothing.`,
      outLink(repoHref(CONNECT_DOC), "The connector's guide"),
      outLink(repoHref(MCP_DOC), "The MCP reference: every tool, its annotations, the error codes, the safety model"),
    ])}
    ${foldHtml("Other connections", [
      `Live: the MCP server, the read API and its OpenAPI (${code("/v1/openapi.read.json")}), signed webhooks for ${code("payment.paid")}, ${code("approval.needed")} and ${code("books.closed")}.`,
      "Format exports, not live integrations: Xero, QuickBooks Online and Exact Online CSV, Slack and Teams messages, an ISO payment message.",
      `From the runner: Moneybird's API (run once in a sandbox) and Exact Online's API (built, not tested live). ${outLink(repoHref(CONNECTIONS_DOC), "The webhooks and exports in detail")}`,
      outLink(repoHref("docs/integrations/README.md"), "Connect Purser to anything: every connection, labelled, with a quickstart"),
    ])}</article>
  <article class="pc card fd wide" id="agent-api">${head("agent", "Outside-agent card API (local)")}
    <p class="promise">Outside agents work under the CFO's policy.</p>
    <ul class="tools">${tools.map((t) => `<li data-tool="${esc(t.name)}"><code>${esc(t.name)}</code> ${esc(TOOL_PURPOSE[t.name]!)}</li>`).join("")}</ul>
    <div class="chips">${chip("Run", MCP_COMMAND)}</div>
    ${foldHtml("What each tool does", [esc(`${NO_TOOL.replace(/^n/, "N")}.`), ...tools.map((t) => `${code(t.name)}, ${esc(t.title)}: ${esc(t.description)}`), outLink(repoHref(AGENT_API_DOC, "#outside-agents-the-agent-api-mcp"), "The agent API guide")])}
    ${foldHtml("Variables it reads", env.map((e) => `${code(e.name)}: ${esc(e.what)}`))}</article>
  <article class="pc card" id="cloud-api">${head("database", "Purser Cloud REST API", demo ? "" : "Test preview")}
    <p class="promise">One JSON API for invoices, suppliers, payments and the ledger.</p>
    <div class="chips">${chip("OpenAPI", CLOUD_OPENAPI_PATH)}</div>
    <div class="links">${outLink(repoHref(CLOUD_DOC, "#the-api"), "The API reference")}${demo ? outLink(demoOpenApi(demo), "OpenAPI on the demo (test money)") : ""}</div>
    ${foldHtml("Where it runs", [`${demo ? "" : "It runs publicly as a test preview: test companies, test money on a simulated bank. "}The OpenAPI document is built from ${outLink(repoHref(CLOUD_ROUTES), "the route table")}.`, ...(demo ? [] : [outLink(TRY_URL, "The test preview")])])}</article>
  <article class="pc card" id="payments">${head("arrow-left-right", "Payments and webhooks")}
    <ul class="pl"><li>x402 payments between agents, on Alta's testnet. ${outLink(repoHref(X402_DOC, X402_ANCHOR), "x402 on Alta")}</li><li>Airwallex's sandbox webhooks, each signature checked. ${outLink(repoHref(WEBHOOKS_DOC, WEBHOOKS_ANCHOR), "Airwallex webhooks")}</li></ul></article>
  <article class="pc card wide" id="offline">${head("play", "Run it yourself, offline")}
    <p class="promise">The whole site offline, no keys.</p>
    <div class="chips">${chip("Run", JUDGE_COMMAND)}</div>
    <div class="links">${outLink(repoHref(README, README_ANCHOR), "The README")}</div></article>
</div></section>`;
  return productPage({
    key: "docs", title: "Docs and API", h1: "Docs and API", label: "Sandbox and testnet only",
    lead: "For developers and integrators.",
    hero: heroHtml({ eyebrow: "For developers and integrators", pill: labelPill("Sandbox and testnet only"), h1: "Docs and API", lead: DOCS_LEAD,
      actions: [{ href: "#quick-start", label: "Quick start", primary: true, icon: "play" }, { href: "#architecture", label: "Architecture", icon: "route" }, { href: "#connect-ai", label: "Connect your AI", icon: "link-2" }] }),
    flow: { invite: "business#pilot" },
    description: "Purser for developers: the agent API's tools (an MCP server), the Purser Cloud REST API and its OpenAPI document, x402 payments between agents, Airwallex webhooks, and how to run it offline. Sandbox and testnet only.",
    body, css: `${DOCS_CSS}\n${KIT_CSS}\n${DOCS_KIT_CSS}`, js: COPY_JS + LOGO_BAND_JS,
    source: `Source: src/platform/mcpServer.ts (the tools), package.json (the commands), ${CLOUD_ROUTES} and the docs each link names.`,
    real: [
      "Sandbox and testnet only: Airwallex's sandbox, Alta's testnet, test money.",
      "The tools are read from the agent API's own code where this page is built.",
      "Purser Cloud runs publicly as a test preview at purser-try.max-31b.workers.dev/try: test companies, test money on a simulated bank. Its console's hosted preview exists but is private (behind an access key); no customer uses it.",
    ],
  });
}
