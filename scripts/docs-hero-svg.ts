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
const tag = (c: Pal, x: number, y: number, t: string, col: string) => { const w = Math.round(t.length * 7.4 + 16); return { w, svg: `<rect x="${x}" y="${y}" width="${w}" height="20" rx="6" fill="${c.chip}" stroke="${col}" stroke-opacity=".55"/><text x="${x + w / 2}" y="${y + 14}" text-anchor="middle" font-family="${MONO}" font-size="11.5" font-weight="700" fill="${col}">${esc(t)}</text>` }; };

/** The protocol, as a trace: every message from the AI client to the rail, grouped by phase, on a lit rail. */
export function aiSvg(theme: Theme): string {
  const c = C[theme];
  type Row = { lane: string; msg: string; res: string; green?: boolean; red?: boolean };
  const phases: { name: string; rows: Row[] }[] = [
    { name: "CONNECT", rows: [
      { lane: "client → /mcp", msg: `POST /mcp {"method":"initialize"}`, res: `← 401 WWW-Authenticate: Bearer resource_metadata=…` },
      { lane: "client → oauth", msg: "/oauth/register · /authorize (PKCE S256) · /token", res: "← access token · read, or read + propose" },
      { lane: "client → /mcp", msg: `tools/list · prompts/list`, res: `← ${HERO_FACTS.tools} tools (${HERO_FACTS.readTools} read, ${HERO_FACTS.proposeTools} propose) · ${HERO_FACTS.prompts} prompts` },
    ] },
    { name: "PROPOSE", rows: [
      { lane: "client → /mcp", msg: `tools/call propose_invoice_payment {invoice_id}`, res: "← proposal P-… filed, never paid by a tool" },
      { lane: "engine", msg: "limits · payee on file · duplicate · fraud · floors", res: "→ terms_sha256 = SHA-256(canonical terms)" },
    ] },
    { name: "SIGN", rows: [
      { lane: "engine → CFO", msg: "webhook approval.needed · x-purser-signature", res: "HMAC-SHA256 over t.body, no secret inside" },
      { lane: "CFO device", msg: `WebAuthn get(), challenge = SHA-256(`, res: `  "purser/approve/v1" ‖ terms_sha256 )  · 1¢ off: refused`, green: true },
    ] },
    { name: "PAY", rows: [
      { lane: "engine → rail", msg: "POST /api/v1/transfers/create", res: "{ request_id, metadata.approval_sha256 }", green: true },
      { lane: "timeout", msg: "no answer: row stays SUBMITTING", res: "retry looks request_id up · adopts · never resends blind", red: true },
    ] },
    { name: "PROVE", rows: [
      { lane: "engine", msg: "audit checkpoint · sig_scheme ed25519+ml-dsa-65", res: "→ webhook payment.paid · /verify offline", green: true },
    ] },
  ];
  const X = 40, L = 70, RH = 66, PH = 34;
  let y = 108; let rows = ""; let rail0 = 0, rail1 = 0;
  for (const p of phases) {
    rows += mono(c, L, y + 14, p.name, c.faint, 11.5, 700);
    rows += `<path d="M${L + p.name.length * 8 + 10} ${y + 10} H610" stroke="${c.line}" stroke-width="1"/>`;
    y += PH - 8;
    for (const r of p.rows) {
      const col = r.red ? c.bad : r.green ? c.ok : c.accent;
      if (!rail0) rail0 = y + 22;
      rail1 = y + 22;
      const t = tag(c, L, y + 6, r.lane, col);
      rows += `<rect x="${L - 8}" y="${y}" width="${610 - L + 8}" height="${RH - 10}" rx="12" fill="${c.card}" stroke="${r.red ? c.bad : c.line}" stroke-opacity="${r.red ? 0.5 : 1}" ${r.red ? 'stroke-dasharray="5 4"' : ""}/>` +
        `<circle cx="${X}" cy="${y + 22}" r="6" fill="${c.card2}" stroke="${col}" stroke-width="2"/>` + t.svg +
        mono(c, L + t.w + 10, y + 20, r.msg, c.title, 12.5, 600) + mono(c, L, y + 44, r.res, r.red ? c.bad : r.green ? c.ok : c.sub, 12, 500);
      y += RH;
    }
    y += 6;
  }
  const body = `
${eyebrow(c, "MCP · OAUTH · WEBAUTHN · AIRWALLEX", "One payment, every message on the wire")}
<ellipse class="halo" cx="330" cy="${(rail0 + rail1) / 2}" rx="330" ry="${(rail1 - rail0) / 2 + 60}" fill="url(#h)"/>
<path d="M${X} ${rail0} V${rail1}" stroke="url(#rl)" stroke-width="2.4" opacity=".35"/>
<path class="rail" d="M${X} ${rail0} V${rail1}" stroke="url(#rl)" stroke-width="2.4"/>
<circle class="pkt" r="5.5" fill="${c.ok}" style="offset-path:path('M${X} ${rail0} V${rail1}')"/>
${rows}
<text x="30" y="${y + 18}" font-family="${FONT}" font-size="13" fill="${c.sub}">No tool approves, pays or changes a limit, for any token. Test money only.</text>`;
  return frame(c, 640, y + 44, `One payment, every message: the client calls POST /mcp initialize and gets 401 with the OAuth resource metadata; it registers, authorizes with PKCE S256 and gets a token for read and propose; tools/list gives ${HERO_FACTS.tools} tools (${HERO_FACTS.readTools} read, ${HERO_FACTS.proposeTools} propose) and ${HERO_FACTS.prompts} prompts; tools/call propose_invoice_payment files a proposal; the engine checks limits, payee, duplicates, fraud and floors and hashes the canonical terms; a signed webhook approval.needed reaches the CFO, whose WebAuthn assertion signs SHA-256("purser/approve/v1" ‖ terms_sha256), and one changed cent is refused; the engine calls POST /api/v1/transfers/create with the request_id and metadata.approval_sha256; on a timeout the row stays SUBMITTING and a retry looks the request_id up and adopts the transfer, never resending blind; an audit checkpoint is signed ed25519+ml-dsa-65 and payment.paid goes out. No tool approves or pays.`, body);
}

/** What developers and AI tools can set, call and build on, in code cards with the names the code uses. */
export function hubSvg(theme: Theme): string {
  const c = C[theme];
  type Card = { title: string; sub: string; ic: string; lines: string[]; green?: boolean };
  const cards: Card[] = [
    { title: "Policy as code", sub: "the CFO's limits, read by every agent", ic: "shield", lines: SHOWN.policy.map((k) => `${k}`) },
    { title: `MCP · ${HERO_FACTS.tools} tools · ${HERO_FACTS.prompts} prompts`, sub: "any MCP client, OAuth or a scoped token", ic: "ai", lines: [...SHOWN.tools.map((t) => `${t}()`), ...SHOWN.prompts.map((p) => `/${p}`)] },
    { title: "Events out", sub: "one HTTPS URL per company, signed", ic: "bolt", lines: [...SHOWN.events, "x-purser-signature:", "  t=<s>,v1=HMAC-SHA256(t.body)"] },
    { title: "SDKs and APIs", sub: "build your own agent or connector", ic: "api", lines: ["npm i purser-client", "REST · OpenAPI 3.1", "Python client", "A2A Agent Card", "n8n node"] },
  ];
  const colW = 284, x0 = [30, 326];
  let out = ""; const top = 108; let maxY = top;
  const colY = [top, top];
  for (const [i, k] of cards.entries()) {
    const col = i % 2, x = x0[col]!, y = colY[col]!;
    const h = 76 + k.lines.length * 21 + 14;
    out += `<g filter="url(#sh)"><rect x="${x}" y="${y}" width="${colW}" height="${h}" rx="16" fill="${c.card}" stroke="${c.line}" stroke-width="1.3"/></g>` +
      `<rect x="${x}" y="${y}" width="${colW}" height="58" rx="16" fill="${c.card2}"/><rect x="${x}" y="${y + 42}" width="${colW}" height="16" fill="${c.card2}"/>` +
      icon(k.ic, x + 12, y + 11, 36) +
      `<text x="${x + 58}" y="${y + 27}" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.title}">${esc(k.title)}</text>` +
      `<text x="${x + 58}" y="${y + 45}" font-family="${FONT}" font-size="11.5" fill="${c.sub}">${esc(k.sub)}</text>` +
      k.lines.map((l, j) => mono(c, x + 16, y + 82 + j * 21, l, l.startsWith("/") ? c.ok : l.startsWith(" ") || l.endsWith(":") ? c.sub : c.accent, 12.5, 600)).join("");
    colY[col] = y + h + 14; maxY = Math.max(maxY, colY[col]!);
  }
  const by = maxY + 4;
  const body = `
${eyebrow(c, "BUILD ON PURSER", "What you can set, call and build")}
<ellipse class="halo" cx="320" cy="${(top + by) / 2}" rx="330" ry="${(by - top) / 2 + 40}" fill="url(#h)"/>
${out}
<g class="lock"><rect x="30" y="${by}" width="580" height="60" rx="16" fill="${c.badSoft}" stroke="${c.bad}" stroke-opacity=".5" stroke-dasharray="5 5"/></g>
${icon("lock", 44, by + 12, 36, "red")}
<text x="94" y="${by + 26}" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.bad}">The boundary nothing here crosses</text>
<text x="94" y="${by + 46}" font-family="${MONO}" font-size="12" fill="${c.sub}">keys read and propose · only the CFO's passkey approves</text>`;
  return frame(c, 640, by + 90, `Build on Purser. Policy as code, the CFO's limits every agent reads: ${SHOWN.policy.join(", ")}. MCP with ${HERO_FACTS.tools} tools and ${HERO_FACTS.prompts} prompts, among them ${SHOWN.tools.join(", ")} and the prompts ${SHOWN.prompts.join(", ")}. Events out, signed with HMAC-SHA256: ${SHOWN.events.join(", ")}. SDKs and APIs: purser-client on npm, REST with OpenAPI 3.1, a Python client, an A2A Agent Card and an n8n node. The boundary: keys read and propose; only the CFO's passkey approves.`, body);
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
  ai: "One payment, every message on the wire: MCP initialize and OAuth with PKCE, tools/list, tools/call propose_invoice_payment, the engine's checks and terms hash, the signed approval.needed webhook, the CFO's WebAuthn signature over the exact terms, transfers/create with request_id and approval_sha256, the lookup after a timeout, the signed audit checkpoint (animated)",
  hub: "Build on Purser: the CFO's policy keys, the MCP tools and prompts, the signed events, the SDKs and APIs, and the boundary that keys read and propose while only the CFO's passkey approves (animated)",
} as const;

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [f, s] of Object.entries(heroSvgs())) writeFileSync(f, s);
}
