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

type Theme = "dark" | "light";
const C = {
  dark: { bg: "#070910", bg2: "#0e1322", card: "#0f1628", card2: "#131d36", line: "rgba(168,201,255,.14)", title: "#f5f7ff", sub: "#a9b3c9", faint: "#7d879e", accent: "#98bfff", ok: "#3ccf82", okSoft: "rgba(60,207,130,.12)", bad: "#ff6b70", badSoft: "rgba(255,107,112,.10)", glow: "#68a1fd", glowOp: ".30", chip: "rgba(152,191,255,.10)", chipLine: "rgba(152,191,255,.28)", grid: "rgba(152,191,255,.06)", shadow: ".45" },
  light: { bg: "#f8f9fc", bg2: "#eef3ff", card: "#ffffff", card2: "#f6f9ff", line: "rgba(14,11,26,.10)", title: "#0b1020", sub: "#4d5670", faint: "#7a8299", accent: "#2469db", ok: "#0b7d43", okSoft: "rgba(11,125,67,.08)", bad: "#c5363c", badSoft: "rgba(197,54,60,.07)", glow: "#2469db", glowOp: ".14", chip: "rgba(36,105,219,.07)", chipLine: "rgba(36,105,219,.25)", grid: "rgba(36,105,219,.05)", shadow: ".10" },
} as const;
type Pal = (typeof C)[Theme];
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,monospace";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

/** The facts the pictures state, each read from the code by test/docs-hero.test.ts. */
export const HERO_FACTS = { tools: 17, readTools: 15, proposeTools: 2, prompts: 5 };

const CSS = `<style>
.rail{stroke-dasharray:3 9;animation:dash 1.4s linear infinite}.pkt{animation:pkt 6s cubic-bezier(.45,0,.25,1) infinite}
.halo{animation:breathe 5s ease-in-out infinite}.lock{animation:breathe 2.6s ease-in-out infinite}
.ping{animation:ping 2.6s ease-out infinite;transform-box:fill-box;transform-origin:center}
.in{stroke-dasharray:2 8;animation:dash 1.2s linear infinite}
@keyframes dash{to{stroke-dashoffset:-24}}@keyframes breathe{0%,100%{opacity:.65}50%{opacity:1}}
@keyframes ping{0%{transform:scale(.6);opacity:.8}100%{transform:scale(1.9);opacity:0}}
@keyframes pkt{0%{offset-distance:0%;opacity:0}5%{opacity:1}92%{opacity:1}100%{offset-distance:100%;opacity:0}}
@media (prefers-reduced-motion: reduce){.rail,.pkt,.halo,.lock,.ping,.in{animation:none}.pkt,.ping{opacity:0}}
</style>`;

const defs = (c: Pal) => `<defs>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.bg}"/><stop offset="1" stop-color="${c.bg2}"/></linearGradient>
<radialGradient id="h" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${c.glow}" stop-opacity="${c.glowOp}"/><stop offset="1" stop-color="${c.glow}" stop-opacity="0"/></radialGradient>
<linearGradient id="ic" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7fb0ff"/><stop offset="1" stop-color="#3a6fe0"/></linearGradient>
<linearGradient id="icg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5ee0a0"/><stop offset="1" stop-color="#14935a"/></linearGradient>
<linearGradient id="icr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8a8f"/><stop offset="1" stop-color="#c9353b"/></linearGradient>
<linearGradient id="rl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.accent}"/><stop offset=".62" stop-color="${c.accent}"/><stop offset="1" stop-color="${c.ok}"/></linearGradient>
<pattern id="gr" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="${c.grid}" stroke-width="1"/></pattern>
<filter id="sh" x="-10%" y="-10%" width="120%" height="140%"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000" flood-opacity="${c.shadow}"/></filter>
</defs>`;

/** Line icons in a 24 box, white on a gradient tile. */
const ICON: Record<string, string> = {
  ai: "M12 3l1.8 4.7L18.5 9.5 13.8 11.3 12 16l-1.8-4.7L5.5 9.5l4.7-1.8z M18 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z",
  plug: "M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0z M12 16v5",
  shield: "M12 3l7 3v5c0 4.6-3 8-7 10-4-2-7-5.4-7-10V6z M9 12l2.2 2.2L15.5 10",
  face: "M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2 M9 10v1M15 10v1M12 10v3.5h-1M9.5 16.5c1.5 1 3.5 1 5 0",
  bank: "M3 9l9-5 9 5 M5 10v7M9.5 10v7M14.5 10v7M19 10v7 M3 20h18",
  api: "M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14",
  bolt: "M13 2L5 14h6l-1 8 8-12h-6z",
  flow: "M5 6h6v4H5zM13 14h6v4h-6z M8 10v4h8",
  chat: "M4 5h16v11H9l-5 4z",
  book: "M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z M8 7h8M8 11h6",
  doc: "M7 3h7l5 5v13H7z M14 3v5h5 M10 13h6M10 17h6",
  lock: "M6 11h12v9H6z M8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  log: "M5 4h14v16H5z M8 8h8M8 12h8M8 16h5",
};
type Tone = "blue" | "green" | "red";
const icon = (name: string, x: number, y: number, size = 40, tone: Tone = "blue") =>
  `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${(size * 0.28).toFixed(1)}" fill="url(#${tone === "green" ? "icg" : tone === "red" ? "icr" : "ic"})"/>` +
  `<g transform="translate(${(x + size * 0.2).toFixed(1)} ${(y + size * 0.2).toFixed(1)}) scale(${((size * 0.6) / 24).toFixed(3)})"><path d="${ICON[name]}" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></g>`;
const frame = (c: Pal, w: number, h: number, label: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">
${CSS}
${defs(c)}
<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="24" fill="url(#bg)"/>
<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="24" fill="url(#gr)"/>
${body}
<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="24" fill="none" stroke="${c.line}" stroke-width="1.4"/>
</svg>
`;
const eyebrow = (c: Pal, text: string, title: string) =>
  `<circle cx="34" cy="38" r="4" fill="${c.ok}"/><text x="46" y="43" font-family="${MONO}" font-size="13" font-weight="700" letter-spacing="2.5" fill="${c.accent}">${esc(text)}</text>` +
  `<text x="30" y="74" font-family="${FONT}" font-size="23" font-weight="800" letter-spacing="-.3" fill="${c.title}">${esc(title)}</text>`;

/** What the pictures name, each checked against the code by test/docs-hero.test.ts. */
export const SHOWN = {
  policy: ["ap.alone_eur", "approval.four_eyes_eur", "approval.two_people_multiple", "approval.device_bound", "approval.aaguids", "approval.cooldown_minutes"],
  tools: ["company_overview", "pending_approvals", "explain_payment", "payment_audit_trail", "route_money_out", "propose_invoice_payment"],
  prompts: ["cfo_weekly_brief", "needs_face_id", "cash_outlook"],
  events: ["approval.needed", "payment.paid", "books.closed"],
} as const;

const mono = (c: Pal, x: number, y: number, t: string, col: string, size = 13, weight = 500) => `<text x="${x}" y="${y}" font-family="${MONO}" font-size="${size}" font-weight="${weight}" fill="${col}">${esc(t)}</text>`;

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
  { page: "docs/connect-any-ai.md", kind: "ai", after: "# Connect any AI" },
  { page: "docs/mcp.md", kind: "ai", after: "</div>" },
  { page: "docs/integrations/README.md", kind: "hub", after: "# Connect Purser to anything" },
  { page: "docs/connections.md", kind: "hub", after: "</div>" },
] as const;
export const HERO_ALT = {
  ai: "From AI request to payment in five steps: connect with OAuth, the AI proposes, Purser checks in code, the CFO signs with Face ID, the rail pays once; on a timeout Purser looks the request_id up and never pays twice (animated)",
  hub: "Build on Purser: set the policy, call the MCP tools, receive signed events, build with SDKs; keys read and propose, only the CFO's passkey approves (animated)",
} as const;

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [f, s] of Object.entries(heroSvgs())) writeFileSync(f, s);
}
