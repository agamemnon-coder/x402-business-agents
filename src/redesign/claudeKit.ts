// /claude in the site kit's style (13 Dec 2026, the owner: bring the partner pages to the level of the new Home): where
// Claude works in Purser, each agent with the model its config gives it; what Claude can and cannot do; the guardrails a
// piece of untrusted text passes, drawn as layers; the MCP server and the negotiation agent. Every model is read from the
// constant that sets it; every file named exists where the page is built (an error otherwise, never a stale link). No
// logo and no partnership: Purser calls Claude through Anthropic's API, as any customer does.

import { existsSync } from "node:fs";
import { MODELS } from "../claude/reader.js";
import { CHECKER_MODEL } from "../ap/checkerCore.js";
import { CODER_MODEL } from "../ap/coderCore.js";
import { PAYER_MODEL } from "../ap/payerCore.js";
import { NEGOTIATE_MODEL } from "../negotiate/claude.js";
import { ASK_MODEL } from "../../cloud/src/ask/model.js";
import { REPO_BLOB } from "./metalStory.js";
import { modelName } from "./partnerKit.js";
import { column, diagramHtml, headHtml, type Layout } from "./siteKit.js";
import { esc, icon } from "./ui.js";

export interface ClaudeSeat { id: string; name: string; does: string; model: string; file: string }

/** Where Claude works, each with the model its own constant sets. */
export const CLAUDE_SEATS: readonly ClaudeSeat[] = [
  { id: "reader", name: "Reader", does: "Reads an invoice into fields; code checks the reading", model: MODELS.act, file: "src/ap/read.ts" },
  { id: "checker", name: "Checker", does: "Flags duplicates and changed bank details", model: CHECKER_MODEL, file: "src/ap/checkerCore.ts" },
  { id: "coder", name: "Coder", does: "Suggests the account and VAT code from a fixed list", model: CODER_MODEL, file: "src/ap/coderCore.ts" },
  { id: "payer", name: "Payer", does: "Proposes the payment; it cannot approve or send it", model: PAYER_MODEL, file: "src/ap/payerCore.ts" },
  { id: "ask", name: "Ask Purser", does: "Answers questions about the books, read-only", model: ASK_MODEL, file: "cloud/src/ask/model.ts" },
  { id: "negotiate", name: "Negotiation", does: "Asks a supplier for an early-payment discount", model: NEGOTIATE_MODEL, file: "src/negotiate/claude.ts" },
];

/** Each file a link names is still there. */
function checkFiles(files: readonly string[]): void {
  for (const f of files) if (!existsSync(new URL(`../../${f}`, import.meta.url))) throw new Error(`/claude names ${f}, which is not in the repository`);
}

const GUARD_FILES = ["src/claude/reader.ts", "src/claude/tools.ts", "test/injection.test.ts", "test/fuzz-untrusted-parsers.test.ts", "docs/mcp.md", "docs/runs/2026-11-26-negotiated-payout-live.md", "src/policy/approvals.ts"];

function guardrailsHtml(): string {
  const wide: Layout = { w: 1080, h: 230, nodes: [
    { id: "in", x: 10, y: 20, w: 300, h: 76, icon: "file-text", title: "Untrusted text", sub: "an invoice, a memo, a webhook body", tone: "quiet" },
    { id: "zod", x: 390, y: 20, w: 300, h: 76, icon: "check", title: "Parsed with zod", sub: "a schema first; never obeyed" },
    { id: "scr", x: 770, y: 20, w: 300, h: 76, icon: "shield-alert", title: "Injection screen", sub: "a line aimed at the AI is flagged" },
    { id: "cl", x: 770, y: 140, w: 300, h: 76, icon: "agent", title: "Claude proposes", sub: "its tools have no payee or approval field" },
    { id: "code", x: 390, y: 140, w: 300, h: 76, icon: "sliders-horizontal", title: "Purser's code", sub: "limits, duplicates, payee allowlist", tone: "guard" },
    { id: "cfo", x: 10, y: 140, w: 300, h: 76, icon: "scan-face", title: "CFO's passkey", sub: "over terms_sha256, above the limit", tone: "key" },
  ], links: [{ a: "in", b: "zod" }, { a: "zod", b: "scr" }, { a: "scr", b: "cl", from: "b", to: "t" }, { a: "cl", b: "code" }, { a: "code", b: "cfo" }] };
  const narrow: Layout = { w: 320, h: 6 + 6 * 94, nodes: column([
    { id: "in", icon: "file-text", title: "Untrusted text", sub: "invoice, memo, webhook body", tone: "quiet" },
    { id: "zod", icon: "check", title: "Parsed with zod", sub: "a schema first, never obeyed" },
    { id: "scr", icon: "shield-alert", title: "Injection screen", sub: "a line aimed at the AI is flagged" },
    { id: "cl", icon: "agent", title: "Claude proposes", sub: "no payee or approval field" },
    { id: "code", icon: "sliders-horizontal", title: "Purser's code", sub: "limits, duplicates, allowlist", tone: "guard" },
    { id: "cfo", icon: "scan-face", title: "CFO's passkey", sub: "over terms_sha256", tone: "key" },
  ], { w: 300, h: 64 }), links: [{ a: "in", b: "zod" }, { a: "zod", b: "scr" }, { a: "scr", b: "cl" }, { a: "cl", b: "code" }, { a: "code", b: "cfo" }] };
  return diagramHtml({ id: "guardrails", label: "The guardrails a piece of untrusted text passes: it is parsed with zod, screened for lines aimed at the AI, then Claude proposes with tools that have no payee or approval field, Purser's code checks the proposal, and above the limit only the CFO's passkey over terms_sha256 approves (animated).", wide, narrow, caption: "Claude reads and proposes. It never approves or pays: no tool it has can." });
}

/** The sections /claude adds above its folds. */
export function claudeKitHtml(): string {
  checkFiles([...CLAUDE_SEATS.map((s) => s.file), ...GUARD_FILES]);
  const link = (f: string, label: string) => `<a class="pf" href="${esc(`${REPO_BLOB}${f}`)}" target="_blank" rel="noopener">${esc(label)} ${icon("external-link", 13)}</a>`;
  return `<section class="sk-sec" id="where" aria-labelledby="where-h">${headHtml("Where Claude works", "Six seats, each with its model", "Each model as its own code sets it.", "where-h")}
<div class="sk-grid ck-seats">${CLAUDE_SEATS.map((s) => `<article class="sk-card" id="seat-${esc(s.id)}"><div class="sk-top"><span class="sk-ic">${icon("agent", 20)}</span><h3>${esc(s.name)}</h3><span class="sk-tag">${esc(modelName(s.model))}</span></div><p>${esc(s.does)}.</p><div class="sk-links">${link(s.file, s.file.split("/").at(-1)!)}</div></article>`).join("")}</div></section>
<section class="sk-sec" id="can" aria-labelledby="can-h">${headHtml("Can and cannot", "Claude reads and proposes", "", "can-h")}
<div class="sk-grid g2"><article class="sk-card"><div class="sk-top"><span class="sk-ic">${icon("circle-check", 20)}</span><h3>Can</h3></div><ul class="ck-ul">
<li>Read and propose: a reading, a code, a payment</li><li>Flag what looks wrong for the CFO</li></ul></article>
<article class="sk-card"><div class="sk-top"><span class="sk-ic">${icon("ban", 20)}</span><h3>Cannot</h3></div><ul class="ck-ul">
<li>Approve or pay: only the CFO's passkey does</li><li>Choose a payee: they come from the allowlist</li><li>Obey the text it reads: that is data, parsed with zod</li><li>See a key or secret</li></ul></article></div></section>
<section class="sk-sec" id="guard" aria-labelledby="guard-h">${headHtml("Guardrails", "Layers around every call", "", "guard-h")}
${guardrailsHtml()}
<p class="ck-links">${link("src/claude/reader.ts", "The reader")}${link("src/claude/tools.ts", "The tools")}${link("test/injection.test.ts", "Injection tests")}${link("test/fuzz-untrusted-parsers.test.ts", "Parser fuzzing")}${link("src/policy/approvals.ts", "The approval check")}</p></section>
<section class="sk-sec" id="mcp-neg" aria-labelledby="mcp-neg-h">${headHtml("Also with Claude", "MCP server and negotiation", "", "mcp-neg-h")}
<div class="sk-grid g2"><article class="sk-card"><div class="sk-top"><span class="sk-ic">${icon("link-2", 20)}</span><h3>Purser's MCP server</h3></div><p>Any MCP client reads a company's books; a propose-scoped token files a payment for the CFO. No token approves or pays.</p><div class="sk-links">${link("docs/mcp.md", "The MCP reference")}<a class="pf" href="docs#connect-ai">Connect your AI</a></div></article>
<article class="sk-card"><div class="sk-top"><span class="sk-ic">${icon("users", 20)}</span><h3>The negotiation agent</h3></div><p>${esc(`An early-payment discount, agreed in signed offers, then signed and paid like any other payment. The 26 Nov run used recorded turns (no model call) and a simulated supplier.`)}</p><div class="sk-links">${link("docs/runs/2026-11-26-negotiated-payout-live.md", "The run, 26 Nov")}</div></article></div></section>`;
}

export const CLAUDE_KIT_CSS = `
.ck-seats { grid-template-columns: repeat(auto-fill, minmax(min(100%, 330px), 1fr)); }
.ck-seats .sk-top { flex-wrap: wrap; }
.ck-ul { margin: 0; padding-left: 18px; display: grid; gap: 6px; color: var(--muted); font-size: 15.5px; line-height: 1.5; }
.ck-links { display: flex; flex-wrap: wrap; gap: 4px 18px; margin: 12px 0 0; }
.ck-links a, main.sk .sk-links a.pf { color: #a8c6ff; min-height: 44px; display: inline-flex; align-items: center; gap: 4px; }
main.pp.sk > .wrap > .phd, main.pp.sk > .wrap > figure:first-of-type { margin-top: clamp(16px, 4vw, 40px); }
main.pp.sk .phd h1 { font-size: clamp(40px, 6vw, 76px); line-height: 1.03; }
`;
