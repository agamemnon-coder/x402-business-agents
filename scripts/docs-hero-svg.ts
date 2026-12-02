// The developer pages' architecture pictures (2 December 2026, owner: the pages developers and interested companies read
// most, docs/mcp.md, docs/connect-any-ai.md, docs/integrations/README.md and docs/connections.md: "visuals, architecture,
// animation, enterprise grade"). Two animated diagrams in the site's colours, dark and light, drawn for a phone first:
// - "ai": the request path, as numbered steps on a lit rail: your AI, /mcp, Purser, the CFO's passkey, the rail; under
//   it the barred path, where no tool can approve or pay.
// - "hub": three layers: your systems in, Purser's controls in the middle, the money out only through the CFO's Face ID.
// GitHub shows them in an <img>: no script, nothing outside, CSS animation that prefers-reduced-motion stops.
// `npx tsx scripts/docs-hero-svg.ts` writes them; test/docs-hero.test.ts holds the files, the pages and the counts.
import { writeFileSync } from "node:fs";
import { posix } from "node:path";
import { C, esc, FONT, frame, eyebrow, icon, mono, MONO, type Theme } from "./page-kit.js";

/** The facts the pictures state, each read from the code by test/docs-hero.test.ts. */
export const HERO_FACTS = { tools: 17, readTools: 15, proposeTools: 2, prompts: 5 };

/** What the pictures name, each checked against the code by test/docs-hero.test.ts. */
export const SHOWN = {
  policy: ["ap.alone_eur", "approval.four_eyes_eur", "approval.two_people_multiple", "approval.device_bound", "approval.aaguids", "approval.cooldown_minutes"],
  tools: ["company_overview", "pending_approvals", "explain_payment", "payment_audit_trail", "route_money_out", "propose_invoice_payment"],
  prompts: ["cfo_weekly_brief", "needs_face_id", "cash_outlook"],
  events: ["approval.needed", "payment.paid", "books.closed"],
} as const;


/** The protocol in five steps: one plain title and one line of code each, on a lit rail; the timeout rule under it. */
export function aiSvg(theme: Theme): string {
  const c = C[theme];
  const steps = [
    { n: "1", ic: "plug", title: "Connect with OAuth", code: "POST /mcp → 401 → PKCE → token" },
    { n: "2", ic: "ai", title: "The AI proposes", code: "tools/call propose_invoice_payment" },
    { n: "3", ic: "shield", title: "Purser checks in code", code: "limits · payee · duplicates → terms_sha256" },
    { n: "4", ic: "face", title: "The CFO signs with Face ID", code: "WebAuthn over SHA-256(exact terms)", green: true },
    { n: "5", ic: "bank", title: "The rail pays once", code: "transfers/create { request_id, approval_sha256 }", green: true },
  ];
  const X = 52, CX = 88, W = 522, H = 92, GAP = 16, TOP = 104;
  const y = (i: number) => TOP + i * (H + GAP);
  const r0 = y(0) + H / 2, r1 = y(4) + H / 2;
  const cards = steps.map((s, i) => {
    const yy = y(i), g = !!s.green, col = g ? c.ok : c.accent;
    return `<g filter="url(#sh)"><rect x="${CX}" y="${yy}" width="${W}" height="${H}" rx="18" fill="${c.card}" stroke="${g ? c.ok : c.line}" stroke-opacity="${g ? 0.45 : 1}" stroke-width="1.3"/></g>` +
      icon(s.ic, CX + 18, yy + 22, 48, g ? "green" : "blue") +
      `<text x="${CX + 82}" y="${yy + 40}" font-family="${FONT}" font-size="19" font-weight="800" fill="${c.title}">${esc(s.title)}</text>` +
      mono(c, CX + 82, yy + 66, s.code, col, 13.5, 600) +
      `<circle cx="${X}" cy="${yy + H / 2}" r="15" fill="${c.card2}" stroke="${col}" stroke-width="2"/>` +
      `<text x="${X}" y="${yy + H / 2 + 5}" text-anchor="middle" font-family="${MONO}" font-size="14" font-weight="800" fill="${col}">${s.n}</text>`;
  }).join("");
  const fy = y(4) + H + 22;
  const body = `
${eyebrow(c, "MCP · OAUTH · WEBAUTHN · AIRWALLEX", "From AI request to payment")}
<ellipse class="halo" cx="330" cy="${(r0 + r1) / 2}" rx="320" ry="280" fill="url(#h)"/>
<path d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4" opacity=".35"/>
<path class="rail" d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4"/>
<circle class="pkt" r="5.5" fill="${c.ok}" style="offset-path:path('M${X} ${r0} V${r1}')"/>
${cards}
<rect x="${CX}" y="${fy}" width="${W}" height="58" rx="16" fill="${c.card}" stroke="${c.line}"/>
${icon("lock", CX + 14, fy + 11, 36)}
<text x="${CX + 64}" y="${fy + 25}" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.title}">Timeout? Never paid twice.</text>
${mono(c, CX + 64, fy + 45, "look up request_id · adopt · never resend blind", c.sub, 12.5, 500)}
<text x="30" y="${fy + 92}" font-family="${FONT}" font-size="13" fill="${c.sub}">No tool approves or pays, for any token · test money only</text>`;
  return frame(c, 640, fy + 114, `From AI request to payment: 1, connect with OAuth (POST /mcp, 401, PKCE, token); 2, the AI proposes with tools/call propose_invoice_payment; 3, Purser checks limits, payee and duplicates in code and hashes the terms; 4, the CFO signs the exact terms with Face ID (WebAuthn); 5, the rail pays once (transfers/create with the request_id and approval_sha256). On a timeout Purser looks the request_id up and adopts the transfer, never resending blind. No tool approves or pays.`, body);
}

/** What developers and AI tools can set, call and build on: four clean cards, three lines each, and the boundary. */
export function hubSvg(theme: Theme): string {
  const c = C[theme];
  const cards = [
    { ic: "shield", title: "Set the policy", lines: [SHOWN.policy[0], SHOWN.policy[2], SHOWN.policy[3]] },
    { ic: "ai", title: `Call ${HERO_FACTS.tools} MCP tools`, lines: [`${SHOWN.tools[1]}()`, `${SHOWN.tools[2]}()`, `${SHOWN.tools[5]}()`] },
    { ic: "bolt", title: "Receive signed events", lines: [...SHOWN.events] },
    { ic: "api", title: "Build with SDKs", lines: ["npm i purser-client", "REST · OpenAPI 3.1", "A2A Agent Card · n8n"] },
  ];
  const w = 284, h = 168, x0 = [30, 326], top = 104;
  const out = cards.map((k, i) => {
    const x = x0[i % 2]!, y = top + Math.floor(i / 2) * (h + 16);
    return `<g filter="url(#sh)"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18" fill="${c.card}" stroke="${c.line}" stroke-width="1.3"/></g>` +
      icon(k.ic, x + 18, y + 18, 44) +
      `<text x="${x + 76}" y="${y + 46}" font-family="${FONT}" font-size="17" font-weight="800" fill="${c.title}">${esc(k.title)}</text>` +
      k.lines.map((l, j) => mono(c, x + 20, y + 96 + j * 24, l, c.accent, 13, 600)).join("");
  }).join("");
  const by = top + 2 * (h + 16) + 4;
  const body = `
${eyebrow(c, "BUILD ON PURSER", "Set it, call it, build on it")}
<ellipse class="halo" cx="320" cy="${top + h + 8}" rx="320" ry="220" fill="url(#h)"/>
${out}
<rect x="30" y="${by}" width="580" height="58" rx="16" fill="${c.card}" stroke="${c.line}"/>
${icon("lock", 44, by + 11, 36, "green")}
<text x="94" y="${by + 25}" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.title}">Keys read and propose. Only the CFO's passkey approves.</text>
${mono(c, 94, by + 45, "every payment is signed on its exact terms", c.sub, 12.5, 500)}`;
  return frame(c, 640, by + 88, `Set it, call it, build on it. Set the policy (${SHOWN.policy[0]}, ${SHOWN.policy[2]}, ${SHOWN.policy[3]}); call ${HERO_FACTS.tools} MCP tools (${SHOWN.tools[1]}, ${SHOWN.tools[2]}, ${SHOWN.tools[5]}); receive signed events (${SHOWN.events.join(", ")}); build with SDKs (purser-client on npm, REST with OpenAPI 3.1, an A2A Agent Card, n8n). Keys read and propose; only the CFO's passkey approves.`, body);
}

export const heroFile = (kind: "ai" | "hub", theme: Theme) => `docs/assets/docs/${kind}-flow-${theme}.svg`;

export function heroSvgs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of ["dark", "light"] as const) { out[heroFile("ai", t)] = aiSvg(t); out[heroFile("hub", t)] = hubSvg(t); }
  return out;
}

/** The <picture> a page shows, its paths relative to the page's own folder. */
export function heroPicture(kind: "ai" | "hub", fromDir: string, alt: string): string {
  const rel = (p: string) => posix.relative(fromDir, p);
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="${rel(heroFile(kind, "dark"))}"><img src="${rel(heroFile(kind, "light"))}" alt="${esc(alt)}" width="100%"></picture>`;
}

/** Where each page shows which picture, and the line it follows. */
export const HERO_PAGES = [
  { page: "docs/connect-any-ai.md", kind: "ai", after: "</div>" },
  { page: "docs/mcp.md", kind: "ai", after: "</div>" },
  { page: "docs/integrations/README.md", kind: "hub", after: "</div>" },
  { page: "docs/connections.md", kind: "hub", after: "</div>" },
] as const;
export const HERO_ALT = {
  ai: "From AI request to payment in five steps: connect with OAuth, the AI proposes, Purser checks in code, the CFO signs with Face ID, the rail pays once; on a timeout Purser looks the request_id up and never pays twice (animated)",
  hub: "Build on Purser: set the policy, call the MCP tools, receive signed events, build with SDKs; keys read and propose, only the CFO's passkey approves (animated)",
} as const;

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [f, s] of Object.entries(heroSvgs())) writeFileSync(f, s);
}
