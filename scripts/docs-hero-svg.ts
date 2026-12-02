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
const chips = (c: Pal, x: number, y: number, items: readonly string[], green = false) => {
  let cx = x; let out = "";
  for (const t of items) {
    const w = Math.round(t.length * 7.3 + 22);
    out += `<rect x="${cx}" y="${y}" width="${w}" height="24" rx="12" fill="${green ? c.okSoft : c.chip}" stroke="${green ? c.ok : c.chipLine}" stroke-opacity="${green ? 0.5 : 1}"/><text x="${cx + w / 2}" y="${y + 16.5}" text-anchor="middle" font-family="${FONT}" font-size="12.5" font-weight="600" fill="${green ? c.ok : c.accent}">${esc(t)}</text>`;
    cx += w + 8;
  }
  return out;
};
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

/** The request path as numbered steps on a lit rail, and the barred path under it. */
export function aiSvg(theme: Theme): string {
  const c = C[theme];
  const X = 58, CARD = 92, W = 516, H = 104, GAP = 20, TOP = 104;
  const steps = [
    { n: "1", icon: "ai", title: "Your AI asks", sub: "Claude, ChatGPT, Cursor, VS Code, any MCP client", tags: ["read", "propose"] },
    { n: "2", icon: "plug", title: "/mcp signs it in", sub: "OAuth with PKCE, a token scoped to one company", tags: [`${HERO_FACTS.readTools} read tools`, `${HERO_FACTS.proposeTools} propose tools`] },
    { n: "3", icon: "shield", title: "Purser checks it in code", sub: "limits, payee on file, duplicates, fraud, reserves", tags: ["proposal filed"] },
    { n: "4", icon: "face", title: "The CFO signs with Face ID", sub: "a passkey over the SHA-256 of the exact terms", tags: ["1 cent changed: refused"], green: true },
    { n: "5", icon: "bank", title: "The rail pays, once", sub: "Airwallex · Visa via Airi · Alta, test money", tags: ["one request id, one transfer"], green: true },
  ];
  const y = (i: number) => TOP + i * (H + GAP);
  const railTop = y(0) + H / 2, railBot = y(4) + H / 2;
  const cards = steps.map((s, i) => {
    const yy = y(i), g = !!s.green;
    return `<g filter="url(#sh)"><rect x="${CARD}" y="${yy}" width="${W}" height="${H}" rx="18" fill="${c.card}" stroke="${g ? c.ok : c.line}" stroke-opacity="${g ? 0.45 : 1}" stroke-width="1.3"/></g>` +
      icon(s.icon, CARD + 18, yy + 18, 44, g ? "green" : "blue") +
      `<text x="${CARD + 76}" y="${yy + 36}" font-family="${FONT}" font-size="18.5" font-weight="800" fill="${c.title}">${esc(s.title)}</text>` +
      `<text x="${CARD + 76}" y="${yy + 58}" font-family="${FONT}" font-size="13.5" fill="${c.sub}">${esc(s.sub)}</text>` +
      chips(c, CARD + 76, yy + 68, s.tags, g) +
      `<circle cx="${X}" cy="${yy + H / 2}" r="16" fill="${c.card2}" stroke="${g ? c.ok : c.accent}" stroke-width="2"/>` +
      `<text x="${X}" y="${yy + H / 2 + 5}" text-anchor="middle" font-family="${MONO}" font-size="14" font-weight="800" fill="${g ? c.ok : c.accent}">${s.n}</text>`;
  }).join("");
  const barY = y(4) + H + 22;
  const body = `
${eyebrow(c, "ANY AI · ONE PATH TO MONEY", "How an AI request becomes a payment")}
<ellipse class="halo" cx="330" cy="${(railTop + railBot) / 2}" rx="320" ry="300" fill="url(#h)"/>
<path d="M${X} ${railTop} V${railBot}" stroke="url(#rl)" stroke-width="2.5" opacity=".35"/>
<path class="rail" d="M${X} ${railTop} V${railBot}" stroke="url(#rl)" stroke-width="2.5"/>
<circle class="pkt" r="6" fill="${c.ok}" style="offset-path:path('M${X} ${railTop} V${railBot}')"/>
${cards}
<circle class="ping" cx="${X}" cy="${railBot}" r="16" fill="none" stroke="${c.ok}" stroke-width="1.6"/>
<g class="lock"><rect x="${CARD}" y="${barY}" width="${W}" height="56" rx="16" fill="${c.badSoft}" stroke="${c.bad}" stroke-opacity=".5" stroke-dasharray="5 5"/></g>
${icon("lock", CARD + 14, barY + 10, 36, "red")}
<text x="${CARD + 64}" y="${barY + 25}" font-family="${FONT}" font-size="15.5" font-weight="800" fill="${c.bad}">No tool approves or pays</text>
<text x="${CARD + 64}" y="${barY + 45}" font-family="${FONT}" font-size="13" fill="${c.sub}">for any token: from step 1 to step 5 only through the CFO's passkey</text>`;
  return frame(c, 640, barY + 86, `How an AI request becomes a payment: 1, your AI asks (Claude, ChatGPT, Cursor, VS Code); 2, /mcp signs it in with OAuth (${HERO_FACTS.readTools} read tools, ${HERO_FACTS.proposeTools} propose tools); 3, Purser checks limits, payee, duplicates and fraud in code and files a proposal; 4, the CFO signs the exact terms with Face ID, and one changed cent is refused; 5, the rail (Airwallex, Visa via Airi, Alta, test money) pays once. No tool approves or pays.`, body);
}

/** Three layers: your systems in, Purser's controls, the money out through the CFO's Face ID. */
export const HUB_IN = [
  { icon: "ai", label: "AI over MCP" }, { icon: "api", label: "REST API · SDKs" }, { icon: "bolt", label: "Webhooks" },
  { icon: "flow", label: "n8n · Zapier · Make" }, { icon: "chat", label: "Slack · Teams" }, { icon: "book", label: "Accounting" },
  { icon: "doc", label: "Peppol · ISO 20022" }, { icon: "log", label: "Full export" },
] as const;
export const HUB_CORE = ["Limits and policy", "Payee and fraud checks", "Duplicate guard", "Signed audit log"] as const;
export const HUB_RAILS = ["Airwallex sandbox", "Visa via Airi", "Alta testnet"] as const;

export function hubSvg(theme: Theme): string {
  const c = C[theme];
  const tileW = 284, tileH = 52, tx = [30, 326], ty0 = 132;
  const tiles = HUB_IN.map((t, i) => {
    const x = tx[i % 2]!, y = ty0 + Math.floor(i / 2) * (tileH + 12);
    return `<rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="14" fill="${c.card}" stroke="${c.line}" stroke-width="1.2"/>${icon(t.icon, x + 10, y + 9, 34)}<text x="${x + 56}" y="${y + 32}" font-family="${FONT}" font-size="15" font-weight="700" fill="${c.title}">${esc(t.label)}</text>`;
  }).join("");
  const l1Bot = ty0 + 4 * (tileH + 12) - 12;
  const cy = l1Bot + 52, ch = 170;
  const core = HUB_CORE.map((t, i) => {
    const x = 54 + (i % 2) * 280, y = cy + 82 + Math.floor(i / 2) * 38;
    return `<circle cx="${x + 6}" cy="${y + 13}" r="4.5" fill="${c.ok}"/><text x="${x + 20}" y="${y + 18}" font-family="${FONT}" font-size="15" font-weight="600" fill="${c.title}">${esc(t)}</text>`;
  }).join("");
  const gy = cy + ch + 30, ry = gy + 74;
  const rw = Math.round((580 - 16) / 3);
  const rails = HUB_RAILS.map((t, i) => { const x = 30 + i * (rw + 8); return `<rect x="${x}" y="${ry}" width="${rw}" height="52" rx="14" fill="${c.card}" stroke="${c.ok}" stroke-opacity=".5" stroke-width="1.3"/>${icon("bank", x + 10, ry + 9, 34, "green")}<text x="${x + 52}" y="${ry + 31}" font-family="${FONT}" font-size="13.5" font-weight="700" fill="${c.title}">${esc(t)}</text>`; }).join("");
  const flowIn = [120, 240, 400, 520].map((x) => `<path class="in" d="M${x} ${l1Bot + 6} V${cy - 6}" stroke="${c.accent}" stroke-width="2" stroke-linecap="round"/>`).join("");
  const body = `
${eyebrow(c, "EVERY WAY IN · ONE WAY OUT", "Connect anything. Money moves one way.")}
<text x="30" y="${ty0 - 14}" font-family="${MONO}" font-size="11.5" font-weight="700" letter-spacing="2" fill="${c.faint}">YOUR SYSTEMS · READ, PROPOSE, NOTIFY, EXPORT</text>
${tiles}
${flowIn}
<ellipse class="halo" cx="320" cy="${cy + ch / 2}" rx="300" ry="130" fill="url(#h)"/>
<g filter="url(#sh)"><rect x="30" y="${cy}" width="580" height="${ch}" rx="20" fill="${c.card}" stroke="${c.accent}" stroke-opacity=".55" stroke-width="1.6"/></g>
${icon("shield", 50, cy + 18, 44)}
<text x="108" y="${cy + 38}" font-family="${FONT}" font-size="21" font-weight="800" fill="${c.title}">Purser</text>
<text x="108" y="${cy + 59}" font-family="${FONT}" font-size="13.5" fill="${c.sub}">the control layer between agents and money, in code</text>
${core}
<path d="M320 ${cy + ch} V${ry - 6}" stroke="${c.ok}" stroke-width="2.5"/>
<circle class="pkt" r="6" fill="${c.ok}" style="offset-path:path('M320 ${cy + ch} V${ry}')"/>
<rect x="196" y="${gy}" width="248" height="40" rx="20" fill="${c.card2}" stroke="${c.ok}" stroke-width="1.6"/>
${icon("face", 204, gy + 6, 28, "green")}<text x="242" y="${gy + 25}" font-family="${FONT}" font-size="14.5" font-weight="800" fill="${c.ok}">CFO's Face ID, exact terms</text>
<text x="30" y="${ry - 12}" font-family="${MONO}" font-size="11.5" font-weight="700" letter-spacing="2" fill="${c.faint}">THE MONEY · TEST MONEY ONLY</text>
${rails}`;
  return frame(c, 640, ry + 84, `Connect anything, money moves one way. Your systems (AI over MCP, the REST API and SDKs, webhooks, n8n, Zapier and Make, Slack and Teams, accounting, Peppol and ISO 20022, the full export) read, propose, notify or export. Purser enforces limits and policy, payee and fraud checks, the duplicate guard and a signed audit log in code. Money goes out to the rails (Airwallex sandbox, Visa via Airi, Alta testnet) only after the CFO's Face ID over the exact terms.`, body);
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
  ai: "Any AI connects through /mcp with OAuth and reads or proposes in Purser; only the CFO's Face ID over the exact terms lets a rail pay; no tool approves or pays (animated)",
  hub: "Purser in the middle: AI over MCP, the REST API, webhooks, no-code tools, Slack and Teams, accounting exports, Peppol and ISO 20022 around it; money goes out to the payment rails only after the CFO's Face ID (animated)",
} as const;

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [f, s] of Object.entries(heroSvgs())) writeFileSync(f, s);
}
