// docs/agentic-banking.md's header and picture (2 December 2026): "Agentic banking, built", what agentic banking needs
// and where Purser does each. The picture is the agentic banking stack, top to bottom, drawn for a phone first with
// scripts/page-kit.ts (dark and light, CSS animation only, stopped by prefers-reduced-motion): the agent's identity, the
// protocols it speaks, the mandates and limits, the policy in code, the CFO's signature over the exact terms, the rails,
// the proof; then the AI threats it is tested against, and what is planned and not built (labelled so).
// Every name and number comes from FACTS, which test/page-heroes-agentic.test.ts checks against the code and the records.
// `npx tsx scripts/page-heroes/agentic.ts` writes docs/assets/pages/agentic-{dark,light}.svg.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { badge, C, CI_BADGE, esc, FONT, frame, eyebrow, icon, mono, MONO, pageFile, pageHeader, pagePicture, type Pal, type Theme, type Tone } from "../page-kit.js";

/** What the picture and the header state, each checked against the code or a record by test/page-heroes-agentic.test.ts. */
export const FACTS = {
  /** src/policy/agentIdentity.ts: the signature scheme and IDENTITY_WINDOW_S. */
  identity: { alg: "Ed25519", windowMin: 5 },
  /** cloud/src/claude/mcp.ts: READ_TOOLS, PROPOSE_TOOLS (via toolsFor) and PROMPTS. */
  mcp: { read: 15, propose: 2, prompts: 5 },
  /** cloud/src/discovery.ts agentCard().protocolVersion. */
  a2a: { protocolVersion: "0.3.0" },
  /** The policy keys: src/policy/aloneLimit.ts ALONE_KEY, src/policy/fourEyes.ts, src/policy/cooldownRule.ts COOLDOWN_KEY. */
  keys: { alone: "ap.alone_eur", fourEyes: "approval.four_eyes_eur", cooldown: "approval.cooldown_minutes" },
  /** src/lib/terms.ts TERMS_SCHEMA and src/lib/challengeDomain.ts's approval tag. */
  terms: { schema: "kit11.approval-terms/v1", tag: "purser/approve/v1" },
  /** The rails, each with the label its run records carry. */
  rails: [
    { name: "Airwallex", label: "sandbox" },
    { name: "Alta", label: "testnet" },
    { name: "Visa via Airi", label: "sandbox" },
    { name: "x402", label: "testnet" },
  ],
  /** docs/evals/ap-hostile.json: the hostile-model eval. */
  hostile: { calls: 380, refused: 370, unsafe: 0 },
  /**
   * Not built: AP2's wire format (since 4 Dec, src/ap2/ builds AP2 v0.2's mandates in Purser's shape, signed with its
   * hybrid keys, not as SD-JWT: docs/security/agent-attestation.md), a portable mandate the CFO signs as an SD-JWT
   * (docs/roadmap-v2.md), Visa ICC direct (docs/visa-icc.md: access not granted).
   */
  planned: ["AP2 wire format", "Portable mandate", "Visa ICC direct"],
} as const;

type Step = { n: string; ic: string; title: string; code: string; tone?: Tone };
const X = 52, CX = 88, W = 522;

/** Numbered layers on a lit rail, a card per layer with a title and one line of code (as scripts/page-heroes/root.ts). */
function rail(c: Pal, steps: readonly Step[], top: number, h = 80, gap = 12): { svg: string; end: number } {
  const y = (i: number) => top + i * (h + gap);
  const r0 = y(0) + h / 2, r1 = y(steps.length - 1) + h / 2;
  const cards = steps.map((s, i) => {
    const yy = y(i), col = s.tone === "green" ? c.ok : s.tone === "red" ? c.bad : c.accent, lit = s.tone === "green" || s.tone === "red";
    const is = Math.round(h * 0.5);
    return `<g filter="url(#sh)"><rect x="${CX}" y="${yy}" width="${W}" height="${h}" rx="18" fill="${c.card}" stroke="${lit ? col : c.line}" stroke-opacity="${lit ? 0.45 : 1}" stroke-width="1.3"/></g>` +
      icon(s.ic, CX + 18, yy + (h - is) / 2, is, s.tone ?? "blue") +
      `<text x="${CX + 34 + is}" y="${yy + h / 2 - 5}" font-family="${FONT}" font-size="18" font-weight="800" fill="${c.title}">${esc(s.title)}</text>` +
      mono(c, CX + 34 + is, yy + h / 2 + 19, s.code, col, 12.5, 600) +
      (s.tone === "green" ? `<circle class="ping" cx="${X}" cy="${yy + h / 2}" r="15" fill="none" stroke="${col}" stroke-width="2"/>` : "") +
      `<circle cx="${X}" cy="${yy + h / 2}" r="15" fill="${c.card2}" stroke="${col}" stroke-width="2"/>` +
      `<text x="${X}" y="${yy + h / 2 + 5}" text-anchor="middle" font-family="${MONO}" font-size="14" font-weight="800" fill="${col}">${esc(s.n)}</text>`;
  }).join("");
  const svg = `<path d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4" opacity=".35"/>
<path class="rail" d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4"/>
<circle class="pkt" r="5.5" fill="${c.ok}" style="offset-path:path('M${X} ${r0} V${r1}')"/>
${cards}`;
  return { svg, end: y(steps.length - 1) + h };
}

const label = (c: Pal, y: number, t: string) => `<text x="30" y="${y}" font-family="${MONO}" font-size="12" font-weight="700" letter-spacing="2" fill="${c.faint}">${esc(t)}</text>`;

/** The layers, top to bottom: what an agent's payment passes through before and after money moves. */
export function layers(): Step[] {
  const f = FACTS;
  return [
    { n: "1", ic: "ai", title: "Agent identity and keys", code: `${f.identity.alg} per agent API call · ${f.identity.windowMin} min · nonce once` },
    { n: "2", ic: "plug", title: "Protocols it speaks", code: `MCP ${f.mcp.read}+${f.mcp.propose} tools · A2A ${f.a2a.protocolVersion} · x402` },
    { n: "3", ic: "flow", title: "Mandates and limits", code: `Alta mandate on chain · ${f.keys.alone}` },
    { n: "4", ic: "shield", title: "Policy in code", code: "terms_sha256 · four eyes · cancel window" },
    { n: "5", ic: "face", title: "The CFO signs the exact terms", code: `passkey · SHA-256("${f.terms.tag}" ‖ hash)`, tone: "green" },
    { n: "6", ic: "bank", title: "Four rails, test money", code: f.rails.map((r) => r.name).join(" · ") },
    { n: "7", ic: "log", title: "Proof, checkable offline", code: "hash chain · signed checkpoints · receipts", tone: "green" },
  ];
}

export function agenticSvg(theme: Theme): string {
  const c = C[theme], f = FACTS, top = 104;
  const r = rail(c, layers(), top);
  const t = r.end + 16;
  const threat = `<rect x="30" y="${t}" width="580" height="62" rx="16" fill="${c.card}" stroke="${c.bad}" stroke-opacity=".5"/>` +
    icon("shield", 44, t + 13, 36, "red") +
    `<text x="94" y="${t + 27}" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.title}">Tested against: injected invoices, a hostile script</text>` +
    mono(c, 94, t + 48, `${f.hostile.calls} hostile calls · ${f.hostile.refused} refused by code · ${f.hostile.unsafe} unsafe`, c.sub, 12.5, 500);
  const p = t + 104, cw = 185;
  const chips = f.planned.map((name, i) => {
    const x = 30 + i * (cw + 12);
    return `<rect x="${x}" y="${p}" width="${cw}" height="46" rx="14" fill="none" stroke="${c.faint}" stroke-dasharray="5 5"/>` +
      `<text x="${x + cw / 2}" y="${p + 28}" text-anchor="middle" font-family="${FONT}" font-size="13.5" font-weight="700" fill="${c.sub}">${esc(name)}</text>`;
  }).join("");
  const body = `
${eyebrow(c, "AGENTIC BANKING · BUILT · TEST MONEY", "The stack an agent's payment passes")}
<ellipse class="halo" cx="330" cy="${(top + r.end) / 2}" rx="320" ry="330" fill="url(#h)"/>
${r.svg}
${threat}
${label(c, p - 14, "PLANNED · NOT BUILT")}
${chips}
<text x="30" y="${p + 78}" font-family="${FONT}" font-size="13" fill="${c.sub}">${esc(`${f.rails.map((x) => `${x.name}: ${x.label}`).join(" · ")}`)}</text>`;
  return frame(c, 640, p + 100, `The agentic banking stack in Purser, top to bottom: 1, agent identity and keys: an ${f.identity.alg} signature on every agent API call, within ${f.identity.windowMin} minutes, each nonce once; 2, the protocols it speaks: MCP with ${f.mcp.read} read tools and ${f.mcp.propose} propose tools, an A2A Agent Card ${f.a2a.protocolVersion}, x402; 3, mandates and limits: the agent's mandate on Alta's chain and the CFO's limit to pay alone, ${f.keys.alone}; 4, policy in code: the terms' SHA-256, four eyes and a cancel window; 5, the CFO signs the exact terms with a passkey, over SHA-256 of "${f.terms.tag}" and the hash; 6, four rails with test money: ${f.rails.map((x) => `${x.name} (${x.label})`).join(", ")}; 7, proof checkable offline: a hash-chained audit log, signed checkpoints and receipts. Tested against injected invoices and a hostile script with a fixed policy (the weekly Opus red team is the adaptive test): ${f.hostile.calls} hostile tool calls, ${f.hostile.refused} refused by code, ${f.hostile.unsafe} unsafe by the ledger. Planned and not built: ${f.planned.join(", ")}.`, body);
}

/** The page, its picture's alt text, and the line its picture sits under. */
export const AGENTIC_PAGE = { page: "docs/agentic-banking.md", slug: "agentic", after: "</div>", alt: "The agentic banking stack in Purser: agent identity, protocols, mandates and limits, policy in code, the CFO's passkey over the exact terms, four rails on test money, offline proof; tested against injection, a hostile script (fixed policy) and the weekly red team; AP2's SD-JWT wire format, a portable SD-JWT mandate and Visa ICC direct planned, not built (animated)" } as const;

/** The page's centred header, its badges from FACTS and the records. */
export function agenticTop(): string {
  const f = FACTS, page = AGENTIC_PAGE.page;
  const tm = JSON.parse(readFileSync(new URL("../../docs/badges/tamper-matrix.json", import.meta.url), "utf8")) as { label: string; message: string };
  return pageHeader(page, "Agentic banking, built",
    "What agentic banking needs, and where Purser does each: every claim linked to its code, its test or its run record.",
    [CI_BADGE,
      badge("money", "test only", "f59e0b", "Test money only", "../README.md#built-with"),
      badge("MCP tools", `${f.mcp.read} read · ${f.mcp.propose} propose`, "5996f9", `MCP: ${f.mcp.read} read tools, ${f.mcp.propose} propose tools, none approves or pays`, "#the-protocols-it-speaks"),
      badge("rails", `${f.rails.length} · sandbox and testnet`, "10b981", `${f.rails.length} rails, sandbox and testnet only`, "#rails"),
      // v1.7.0 (AI-governance review): a fixed script in the model's place, not an adaptive model; the weekly red team,
      // where Claude Opus writes new attacks, is the adaptive test (#the-ai-threats says both).
      badge("hostile script", `fixed policy · ${f.hostile.calls} calls · ${f.hostile.unsafe} unsafe`, "f43f5e", `A hostile script (fixed policy): ${f.hostile.calls} tool calls, ${f.hostile.unsafe} unsafe`, "#the-ai-threats"),
      badge(tm.label, tm.message, "0ea5e9", `Tamper matrix: ${tm.message}`, "#proof"),
      badge("planned", f.planned.length === 3 ? "AP2 wire format · portable mandate · ICC" : String(f.planned.length), "6b7280", `Planned and not built: ${f.planned.join(", ")}`, "#implemented-vs-planned")],
    [["Identity", "#agent-identity-and-keys"], ["Mandates", "#mandates-and-limits"], ["Signature", "#the-humans-signature-on-the-exact-terms"], ["Rails", "#rails"], ["Proof", "#proof"], ["Protocols", "#the-protocols-it-speaks"]]);
}

/** The header, a blank line, then the picture: the top of docs/agentic-banking.md as written. */
export const agenticHead = () => `${agenticTop()}\n\n${pagePicture(AGENTIC_PAGE.slug, dirname(AGENTIC_PAGE.page), AGENTIC_PAGE.alt)}\n`;

export function agenticSvgs(): Record<string, string> {
  return Object.fromEntries((["dark", "light"] as const).map((t) => [pageFile("agentic", t), agenticSvg(t)]));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [file, svg] of Object.entries(agenticSvgs())) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, svg);
    console.log(`${file}: ${Buffer.byteLength(svg)} bytes`);
  }
}
