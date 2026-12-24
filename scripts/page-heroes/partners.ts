// The partner and business pages' headers and pictures (2 December 2026, owner: every page in the README's contents
// "strakker, betere visuals, architectuur, animerend", with badges; on the GitHub iPhone app Mermaid shows as code).
// Five pages, each with the centred header (mark, title, one bold sentence, true badges, jump links) and one animated
// picture, dark and light, right under it:
// - docs/metal-award.md: the main run on Alta testnet, from mandate to sweep, with the refusal on chain;
// - docs/visa-award.md: the 14 November Airi run, one credential bound to one purchase and to the CFO's Face ID;
// - docs/claims.md: how a claim is held to its record (the page is kept by hand, not generated: only
//   `npm run test-count` rewrites its Tests row and history, which this header leaves alone);
// - docs/enterprise.md: what a finance team gets, the same layers as its Mermaid diagram;
// - docs/go-live.md: the items before real money by status, the same counts as its pie chart, and the open ones.
// Every figure is in FACTS, and test/page-heroes-partners.test.ts holds each to its record or the code.
// `npx tsx scripts/page-heroes/partners.ts` writes the pictures and puts each header and picture at the top of its page.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { posix } from "node:path";
import { badge, C, CI_BADGE, esc, eyebrow, FONT, frame, icon, mono, MONO, pageFile, pageHeader, pagePicture, type Pal, type Theme, type Tone } from "../page-kit.js";

/** Every figure the headers and pictures state; test/page-heroes-partners.test.ts reads each from its record or the code. */
export const FACTS = {
  metal: {
    // docs/demo/main-run-trace.json: the payments on rail "metal", by kind; its mandate events.
    altaTx: 86, sales: 41, purchases: 41, refunds: 3, sweeps: 1,
    bound: 4, replaced: 2, replacedBy: "P-0002",
    refusal: { seq: 24, amount: "0.04", cap: "0.03", tx: "0x2e92f9cb4549246f58b9b888881c258bf117c6233c1d8f126f4833ae6ae41871", reason: 8, name: "OverPerPaymentCap" },
  },
  visa: {
    // src/redesign/partners.ts visaRunsLine(), from the Airi run records; docs/runs/2026-11-14-vic-5.json.
    latestPaid: 1, latestDay: "14 Nov", paidAll: 6, runs: 4,
    amount: "45.00", alone: "20.00", rail: "airi_vic", proposal: "P-0002",
    refusals: ["PURSER_CREDENTIAL_AMOUNT_MISMATCH", "PURSER_CREDENTIAL_ALREADY_USED"],
  },
  claims: {
    // docs/claims.md itself: its tables' rows, its tables, the opening table's rows; docs/demo/main-run.json.
    rows: 284, tables: 15, openingRows: 13, lastChecked: "26 Nov 2026",
    example: { alone: 87, alta: 86, card: 1 },
  },
  enterprise: {
    // cloud/src/claude/mcp.ts READ_TOOLS and toolsFor; cloud/src/consoleShell.ts SHELL_WORDS.en; docs/cloud.md's alerts.
    readTools: 15, proposeTools: 2, groups: ["Home", "Money", "Agents", "Security", "Connect"], alerts: ["e-mail", "Slack", "Teams"],
  },
  goLive: {
    // docs/go-live.md's own table: its rows by status.
    items: 20, done: 5, doneNotExercised: 1, partly: 9, open: 5,
    openItems: [
      ["WAF and edge rate limits", "the owner (Cloudflare dashboard)"],
      ["A security test by an outside firm", "the owner (choose the firm); code fixes after"],
      ["Airwallex production account", "the owner"],
      ["Domain, Email Routing, SPF / DKIM / DMARC", "the owner (domain); code checks after"],
      ["Platform on-behalf-of through a Purser-held service", "code, then the owner (keys)"],
    ] as [string, string][],
  },
} as const;

const M = FACTS.metal, V = FACTS.visa, K = FACTS.claims, E = FACTS.enterprise, G = FACTS.goLive;

type Step = { ic: string; title: string; lines: string[]; tone?: Tone };

/** Numbered cards on a lit rail (as scripts/docs-hero-svg.ts draws the AI path); returns the body and where it ends. */
function rail(c: Pal, steps: Step[], top: number): { svg: string; end: number } {
  const X = 52, CX = 88, W = 522, GAP = 16;
  const h = (s: Step) => 70 + 22 * s.lines.length;
  const ys: number[] = [];
  let y = top;
  for (const s of steps) { ys.push(y); y += h(s) + GAP; }
  const r0 = ys[0]! + h(steps[0]!) / 2, r1 = ys.at(-1)! + h(steps.at(-1)!) / 2;
  const cards = steps.map((s, i) => {
    const yy = ys[i]!, hh = h(s), tone = s.tone ?? "blue", col = tone === "green" ? c.ok : tone === "red" ? c.bad : c.accent;
    return `<g filter="url(#sh)"><rect x="${CX}" y="${yy}" width="${W}" height="${hh}" rx="18" fill="${c.card}" stroke="${tone === "blue" ? c.line : col}" stroke-opacity="${tone === "blue" ? 1 : 0.45}" stroke-width="1.3"/></g>` +
      icon(s.ic, CX + 18, yy + (hh - 48) / 2, 48, tone) +
      `<text x="${CX + 82}" y="${yy + 38}" font-family="${FONT}" font-size="19" font-weight="800" fill="${c.title}">${esc(s.title)}</text>` +
      s.lines.map((l, j) => mono(c, CX + 82, yy + 64 + j * 22, l, j ? c.sub : col, 13.5, j ? 500 : 600)).join("") +
      `<circle cx="${X}" cy="${yy + hh / 2}" r="15" fill="${c.card2}" stroke="${col}" stroke-width="2"/>` +
      `<text x="${X}" y="${yy + hh / 2 + 5}" text-anchor="middle" font-family="${MONO}" font-size="14" font-weight="800" fill="${col}">${i + 1}</text>`;
  }).join("");
  const svg = `<ellipse class="halo" cx="330" cy="${(r0 + r1) / 2}" rx="320" ry="${Math.round((r1 - r0) / 2 + 120)}" fill="url(#h)"/>
<path d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4" opacity=".35"/>
<path class="rail" d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4"/>
<circle class="pkt" r="5.5" fill="${c.ok}" style="offset-path:path('M${X} ${r0} V${r1}')"/>
${cards}`;
  return { svg, end: y - GAP };
}

/** A wide card under the rail: an icon, one bold line, one mono line. */
const note = (c: Pal, y: number, ic: string, title: string, line: string, tone: Tone = "blue", x = 88, w = 522) =>
  `<rect x="${x}" y="${y}" width="${w}" height="58" rx="16" fill="${c.card}" stroke="${c.line}"/>` +
  `<g class="lock">${icon(ic, x + 14, y + 11, 36, tone)}</g>` +
  `<text x="${x + 64}" y="${y + 25}" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.title}">${esc(title)}</text>` +
  mono(c, x + 64, y + 45, line, c.sub, 12.5, 500);
const foot = (c: Pal, y: number, t: string) => `<text x="30" y="${y}" font-family="${FONT}" font-size="13" fill="${c.sub}">${esc(t)}</text>`;

/** docs/metal-award.md: the main run on Alta testnet, from the mandates to the sweep. */
export function metalSvg(theme: Theme): string {
  const c = C[theme];
  const r = rail(c, [
    { ic: "lock", title: "A mandate per agent, on chain", lines: [`mandate bind ×${M.bound} · cap · budget · payee · end`] },
    { ic: "bolt", title: "Agents pay per request (x402)", lines: [`exact · ${M.sales} sales · ${M.purchases} purchases, signed`] },
    { ic: "shield", title: "Over the cap: Alta refuses", lines: [`#${M.refusal.seq} ${M.refusal.amount} > ${M.refusal.cap} → MandateRefused (${M.refusal.reason})`], tone: "red" },
    { ic: "face", title: "Face ID, then the mandates change", lines: [`${M.replacedBy} → mandate replace ×${M.replaced}`, "the old credential: mandate_revoked"], tone: "green" },
    { ic: "bank", title: "Refunds and the sweep as pulls", lines: [`${M.refunds} refunds · ${M.sweeps} sweep, after finality`, "booked at Airwallex once (sandbox deposit)"], tone: "green" },
  ], 104);
  const fy = r.end + 22;
  const body = `
${eyebrow(c, "ALTA TESTNET · MAIN RUN, 3 NOV 2026", "Agents pay under on-chain mandates")}
${r.svg}
${note(c, fy, "log", `${M.altaTx} Alta testnet transactions in the main run`, `${M.sales} + ${M.purchases} + ${M.refunds} + ${M.sweeps} · each one checked against the chain`)}
${foot(c, fy + 92, "Alta testnet and Airwallex sandbox · *USDZ shown as test USD · test money only")}`;
  return frame(c, 640, fy + 114, `How Purser uses Alta (formerly Metal), in the main run of 3 November 2026 on Alta testnet: 1, a mandate per agent bound on chain (${M.bound}: a cap per payment, a budget, one payee, an end date); 2, agents pay per request with x402 exact and signed orders (${M.sales} sales, ${M.purchases} purchases); 3, purchase #${M.refusal.seq} at ${M.refusal.amount} over the ${M.refusal.cap} cap refused by Alta and recorded on chain (MandateRefused, reason ${M.refusal.reason}); 4, after the CFO's Face ID on ${M.replacedBy}, ${M.replaced} mandates replaced and the old credential refused (mandate_revoked); 5, ${M.refunds} refunds and ${M.sweeps} sweep as mandate pulls, the sweep booked at Airwallex once after finality. ${M.altaTx} Alta testnet transactions in all. Test money only.`, body);
}

/** docs/visa-award.md: the 14 November run, one credential for one purchase. */
export function visaSvg(theme: Theme): string {
  const c = C[theme];
  const r = rail(c, [
    { ic: "ai", title: "The agent asks to pay", lines: [`EUR ${V.amount} · rail ${V.rail}, chosen by Claude`] },
    { ic: "face", title: `Above EUR ${V.alone}: the CFO's Face ID`, lines: [`passkey over SHA-256(exact terms) · ${V.proposal}`], tone: "green" },
    { ic: "lock", title: "Airi's mandate carries the hash", lines: ["read back from Airi and Airwallex: equal", "mandate (before the credential) · PaymentIntent"] },
    { ic: "bank", title: "One tap in Airi: paid", lines: ["succeeded · Airwallex sandbox, test card"], tone: "green" },
    { ic: "shield", title: "The same credential again: refused", lines: [`another amount: ${V.refusals[0]}`, `again: ${V.refusals[1]} · 0 calls`], tone: "red" },
  ], 104);
  const fy = r.end + 22;
  const body = `
${eyebrow(c, "VISA INTELLIGENT COMMERCE · AIRI · SANDBOX", "One credential, one purchase")}
${r.svg}
${note(c, fy, "log", `${V.latestPaid} paid in the ${V.latestDay} run · ${V.paidAll} across ${V.runs} Visa runs`, "Airi's credential, not a Visa agentic token")}
${foot(c, fy + 92, "Airwallex sandbox · Airi's test card · test money only")}`;
  return frame(c, 640, fy + 114, `Visa Intelligent Commerce through Airwallex's Airi, the run of 14 November 2026 in the Airwallex sandbox: 1, the agent asks to pay EUR ${V.amount} and Claude chooses the rail ${V.rail}; 2, above EUR ${V.alone} the CFO's passkey (Face ID) signs the SHA-256 of the exact terms (${V.proposal}); 3, Airi's mandate carries that hash, read back from the mandate and Airwallex's PaymentIntent, equal; 4, one tap in Airi, paid; 5, the same credential for another amount or a second time is refused by Purser (${V.refusals.join(", ")}) with no Airwallex call. ${V.latestPaid} paid in the ${V.latestDay} run, ${V.paidAll} across ${V.runs} Visa runs. Airi's credential, not a Visa agentic token. Test money only.`, body);
}

/** docs/claims.md: how one claim is held to its record, with the opening table's own example. */
export function claimsSvg(theme: Theme): string {
  const c = C[theme];
  const r = rail(c, [
    { ic: "chat", title: "A page says it", lines: [`docs/in-depth.md · /proof: ${K.example.alone} within the limits`] },
    { ic: "doc", title: "A row here names its record", lines: [`${K.example.alone}: ${K.example.alta} Alta payments + ${K.example.card} card charge`, "Main run: snapshot.counts.alone"] },
    { ic: "book", title: "The record holds the number", lines: ["docs/demo/main-run.json", `snapshot.counts.alone = ${K.example.alone}`] },
    { ic: "shield", title: "A test reads both", lines: ["test/claims-opening.test.ts", "a different number fails CI"], tone: "green" },
  ], 104);
  const fy = r.end + 22;
  const body = `
${eyebrow(c, "EVERY CLAIM, ITS RECORD", "How a claim is held to its record")}
${r.svg}
${note(c, fy, "log", `${K.rows} claims in ${K.tables} tables`, "what could not be proven was removed or softened", "green")}
${foot(c, fy + 92, "Airwallex sandbox and Alta testnet runs · test money only")}`;
  return frame(c, 640, fy + 114, `How a claim is held to its record, with one row of the opening table: 1, a page (docs/in-depth.md, /proof) says ${K.example.alone} payments within the limits; 2, its row here says ${K.example.alone}: ${K.example.alta} Alta payments and ${K.example.card} card charge, and names the main run's snapshot.counts.alone; 3, the record docs/demo/main-run.json holds ${K.example.alone}; 4, test/claims-opening.test.ts reads both, and a different number fails CI. ${K.rows} claims in ${K.tables} tables; what could not be proven was removed or softened. Test money only.`, body);
}

/** docs/enterprise.md: the same layers as its Mermaid diagram. */
export function enterpriseSvg(theme: Theme): string {
  const c = C[theme];
  const r = rail(c, [
    { ic: "ai", title: "Your AI, over MCP", lines: [`${E.readTools} read tools · +${E.proposeTools} for a token that proposes`, "no tool approves or pays"] },
    { ic: "flow", title: "A company in Purser Cloud", lines: [E.groups.join(" · "), "agents: a fixed set of tools, checked by code"] },
    { ic: "face", title: "The CFO's passkey", lines: ["approves each payment on its exact terms", "step-up on sensitive settings"], tone: "green" },
  ], 104);
  const fy = r.end + 22;
  const body = `
${eyebrow(c, "PURSER CLOUD · TEST PREVIEW", "What a finance team gets")}
${r.svg}
${note(c, fy, "chat", `Approval alerts: ${E.alerts.join(", ")}`, "never carry anything that approves · not sent live yet")}
${foot(c, fy + 92, "A public test preview: test companies · test money only")}`;
  return frame(c, 640, fy + 114, `What a finance team gets in Purser Cloud: 1, your AI connects over MCP with ${E.readTools} read tools, and ${E.proposeTools} more for a token made to propose; no tool approves or pays; 2, a company in Purser Cloud has a console (${E.groups.join(", ")}) and agents that act only through a fixed set of tools that code checks; 3, the CFO's passkey approves each payment on its exact terms and steps up on sensitive settings. Approval alerts by ${E.alerts.join(", ")} never carry anything that approves; built and tested with stand-ins, not sent live yet. A public test preview, test money only.`, body);
}

/** Neither done nor open: a quiet slate, so that red stays for what is open. */
const PARTLY = { dark: "#8fa5b4", light: "#566a7a" } as const;

/** docs/go-live.md: the items by status (its pie chart's counts) and the open ones with who does them. */
export function goLiveSvg(theme: Theme): string {
  const c = C[theme], amber = PARTLY[theme];
  const segs: [number, string, string][] = [[G.done, c.ok, "Done"], [G.doneNotExercised, c.ok, "Done, not exercised"], [G.partly, amber, "Partly"], [G.open, c.bad, "Open"]];
  const bx = 30, bw = 580, by = 104;
  let x = bx;
  const bar = segs.map(([n, col], i) => {
    const w = (bw * n) / G.items, s = `<rect x="${x.toFixed(1)}" y="${by}" width="${(w - 3).toFixed(1)}" height="20" rx="6" fill="${col}" opacity="${i === 1 ? 0.55 : 1}"/>`;
    x += w;
    return s;
  }).join("");
  const tw = 136, tg = 12, ty = by + 40;
  const tiles = segs.map(([n, col, label], i) => {
    const tx = bx + i * (tw + tg);
    return `<g filter="url(#sh)"><rect x="${tx}" y="${ty}" width="${tw}" height="84" rx="16" fill="${c.card}" stroke="${c.line}"/></g>` +
      `<text x="${tx + 16}" y="${ty + 46}" font-family="${FONT}" font-size="32" font-weight="800" fill="${col}" opacity="${i === 1 ? 0.8 : 1}">${n}</text>` +
      `<text x="${tx + 16}" y="${ty + 70}" font-family="${FONT}" font-size="13" font-weight="600" fill="${c.sub}">${esc(label)}</text>`;
  }).join("");
  const oy = ty + 84 + 34;
  const open = G.openItems.map(([item, who], i) => {
    const y = oy + 14 + i * 70;
    return `<g filter="url(#sh)"><rect x="${bx}" y="${y}" width="${bw}" height="58" rx="16" fill="${c.card}" stroke="${c.bad}" stroke-opacity=".35"/></g>` +
      `<circle class="ping" cx="${bx + 26}" cy="${y + 29}" r="7" fill="${c.bad}" opacity=".5"/><circle cx="${bx + 26}" cy="${y + 29}" r="5" fill="${c.bad}"/>` +
      `<text x="${bx + 48}" y="${y + 25}" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.title}">${esc(item)}</text>` +
      mono(c, bx + 48, y + 45, `who: ${who}`, c.sub, 12.5, 500);
  }).join("");
  const fy = oy + 14 + G.openItems.length * 70 + 12;
  const body = `
${eyebrow(c, "PURSER CLOUD · BEFORE REAL MONEY", `${G.items} items, where each stands`)}
<ellipse class="halo" cx="320" cy="${ty + 40}" rx="320" ry="160" fill="url(#h)"/>
${bar}
<path class="in" d="M${bx} ${by + 30} H${bx + bw}" stroke="${c.accent}" stroke-width="1.4" opacity=".6"/>
${tiles}
<text x="${bx}" y="${oy}" font-family="${FONT}" font-size="17" font-weight="800" fill="${c.title}">Still open, and who does it</text>
${open}
${foot(c, fy + 10, "Nothing here is in production · test companies · test money only")}`;
  return frame(c, 640, fy + 32, `Purser Cloud before real money: ${G.items} items, ${G.done} done, ${G.doneNotExercised} done but not exercised, ${G.partly} partly, ${G.open} open. Still open: ${G.openItems.map(([i, w]) => `${i} (${w})`).join("; ")}. Nothing here is in production; test money only.`, body);
}

/** Each page: its picture's slug, header and alt text. */
type Page = { page: string; slug: string; title: string; sentence: string; badges: () => string[]; jumps: [string, string][]; alt: string; svg: (t: Theme) => string };
const MONEY = badge("money", "test only", "f59e0b", "Test money only", "../README.md#built-with");
const testsBadge = () => {
  const t = JSON.parse(readFileSync("docs/assets/test-summary.json", "utf8")) as { passed: number };
  return badge("tests, last full run", `${t.passed} passing`, "16a34a", "Tests: from assets/test-summary.json", "assets/test-summary.json");
};

export const PAGES: Page[] = [
  {
    page: "docs/metal-award.md", slug: "metal-award", title: "Metal Award checklist", svg: metalSvg,
    sentence: "Purser's entry for the Metal Award: what it uses from Alta (formerly Metal), and each proof on Alta testnet.",
    badges: () => [CI_BADGE,
      badge("Alta (formerly Metal)", "testnet only", "6099f4", "Alta (formerly Metal): testnet only, no mainnet", "#7-what-we-do-not-use-and-why"),
      badge("main run, 3 Nov", `${M.altaTx} Alta transactions`, "10b981", `The main run of 3 November: ${M.altaTx} Alta testnet transactions`, "runs/2026-11-03-main-run.md"),
      badge("mandates", `${M.bound} bound · ${M.replaced} replaced after Face ID`, "5996f9", `Mandates: ${M.bound} bound on chain, ${M.replaced} replaced after the CFO's Face ID`, "#2-mandates-each-agents-limits-enforced-by-the-account"),
      badge("over the cap", `refused on chain (#${M.refusal.seq})`, "f43f5e", `Over the cap: purchase #${M.refusal.seq} refused by Alta and recorded on chain`, "runs/2026-11-12-metal-inspector.md"),
      MONEY],
    jumps: [["What it uses", "#what-it-uses"], ["Why this wins", "#why-this-wins"], ["Mandates", "#2-mandates-each-agents-limits-enforced-by-the-account"], ["x402", "#3-x402-on-alta-agents-pay-per-request"], ["Enterprise controls", "#8-enterprise-controls-on-alta-30-october-evening"], ["How a judge checks it", "#10-how-a-judge-checks-it"]],
    alt: `How Purser uses Alta in the main run, on testnet: a mandate per agent on chain, x402 payments per request, purchase #${M.refusal.seq} refused over the cap on chain, mandates replaced after the CFO's Face ID, refunds and the sweep as pulls; ${M.altaTx} transactions (animated)`,
  },
  {
    page: "docs/visa-award.md", slug: "visa-award", title: "Visa Award", svg: visaSvg,
    sentence: "Purser's Visa Award entry: Visa Intelligent Commerce through Airwallex's Airi, one credential bound to one purchase and, above the CFO's limit, to the CFO's Face ID.",
    badges: () => [CI_BADGE,
      badge("track", "Visa Intelligent Commerce via Airi", "1a1f71", "The track: Visa Intelligent Commerce through Airwallex's Airi", "#what-ran"),
      badge("Visa runs", `${V.latestPaid} paid on ${V.latestDay} · ${V.paidAll} across ${V.runs} runs`, "10b981", `${V.latestPaid} paid in the ${V.latestDay} run, ${V.paidAll} paid across ${V.runs} Visa runs`, "runs/2026-11-14-vic-5.md"),
      badge("Airwallex", "sandbox · Airi test card", "0ea5e9", "Airwallex sandbox, Airi's test card", "runs/2026-11-14-vic-5.md"),
      badge("reuse, another amount", "refused by Purser", "f43f5e", "The credential reused or for another amount: refused by Purser before any Airwallex call", "#what-visa-asks-and-how-purser-meets-it"),
      MONEY],
    jumps: [["What ran", "#what-ran"], ["What Visa asks", "#what-visa-asks-and-how-purser-meets-it"], ["Agent identity and TAP", "#agent-identity-and-visa-tap"]],
    alt: `One Visa credential, one purchase: the agent asks, the CFO signs the exact terms with Face ID above EUR ${V.alone}, Airi's mandate carries the hash, one tap pays; the same credential again is refused by Purser; Airwallex sandbox, test card (animated)`,
  },
  {
    page: "docs/claims.md", slug: "claims", title: "Claims and their proof", svg: claimsSvg,
    sentence: "Every number and factual claim Purser makes, with the record it comes from and where it is said.",
    badges: () => [CI_BADGE,
      badge("claims", `${K.rows} in ${K.tables} tables`, "5996f9", `${K.rows} claims in ${K.tables} tables`, "#how-to-read-this-page"),
      badge("opening table", `${K.openingRows} rows, held by a test`, "10b981", `The opening table: ${K.openingRows} rows, each held to its record by test/claims-opening.test.ts`, "../test/claims-opening.test.ts"),
      badge("last checked", K.lastChecked, "0ea5e9", `Last checked: ${K.lastChecked}`, "#the-main-run-3-november-and-the-site-as-it-stands"),
      MONEY],
    jumps: [["How to read this page", "#how-to-read-this-page"], ["The main run", "#the-main-run-3-november-and-the-site-as-it-stands"], ["Controls and tests", "#controls-and-tests"], ["Separate live runs", "#things-that-happened-in-separate-live-runs-not-in-the-recorded-one"], ["Removed or softened", "#removed-or-softened-after-the-audits-summary"], ["Test count history", "#the-test-count-earlier-values"]],
    alt: `How a claim is held to its record: a page says ${K.example.alone} payments within the limits, its row here names the main run's snapshot.counts.alone, the record holds ${K.example.alone}, and test/claims-opening.test.ts fails CI on a different number (animated)`,
  },
  {
    page: "docs/enterprise.md", slug: "enterprise", title: "Enterprise", svg: enterpriseSvg,
    sentence: "What a finance team gets beyond the demo, each with where to check it; test money today.",
    badges: () => [CI_BADGE, testsBadge(),
      badge("approval alerts", "built · not sent live yet", "f59e0b", "Approval alerts: built and tested with stand-ins, not sent live yet", "cloud.md#approval-alerts"),
      badge("an alert", "never approves", "5996f9", "An alert never carries anything that approves", "cloud.md#approval-alerts"),
      badge("Purser Cloud", "test preview · Try as guest", "0ea5e9", "Purser Cloud: a public test preview", "https://purser-try.max-31b.workers.dev/"),
      MONEY],
    jumps: [["Purser Cloud", "cloud.md"], ["Approval alerts", "cloud.md#approval-alerts"], ["Zero trust", "security.md#zero-trust-layer-by-layer"], ["Connect any AI", "connect-any-ai.md"], ["Before real money", "go-live.md"]],
    alt: `What a finance team gets: your AI over MCP reads and proposes, a company in Purser Cloud with its console and agents checked by code, the CFO's passkey approves; approval alerts never approve (animated)`,
  },
  {
    page: "docs/go-live.md", slug: "go-live", title: "Purser Cloud: before real money", svg: goLiveSvg,
    sentence: "Every item the reviews named before real customers and real money, with where it stands and who does it.",
    badges: () => [CI_BADGE,
      badge("items", `${G.items} · ${G.done + G.doneNotExercised} done, ${G.partly} partly, ${G.open} open`, "5996f9", `Items before real money: ${G.items}; ${G.done + G.doneNotExercised} done, ${G.partly} partly, ${G.open} open`, "#the-items"),
      badge("in production", "nothing", "f43f5e", "Nothing here is in production", "#how-to-read-it"),
      badge("preview", "test companies · simulated bank", "0ea5e9", "The public test preview: test companies, test money on a simulated bank", "https://purser-try.max-31b.workers.dev/try"),
      MONEY],
    jumps: [["How to read it", "#how-to-read-it"], ["The items", "#the-items"], ["Runbook", "runbook.md"], ["Purser Cloud", "cloud.md"], ["Security", "security.md"], ["Controls", "controls.md"]],
    alt: `Before real money: ${G.items} items, ${G.done + G.doneNotExercised} done, ${G.partly} partly, ${G.open} open, and the open ones with who does them; nothing is in production (animated)`,
  },
];

/** The header a page opens with. */
export const headerOf = (p: Page) => pageHeader(p.page, p.title, p.sentence, p.badges(), p.jumps);
/** The picture a page shows under its header. */
export const pictureOf = (p: Page) => pagePicture(p.slug, posix.dirname(p.page), p.alt);

/** The page with its header and picture at the top: whatever opened it before (a title line, or a centred header and
 *  a picture) is replaced, the rest kept as it is. */
export function withHeader(p: Page, md: string): string {
  let rest = md;
  if (rest.startsWith('<div align="center">')) rest = rest.slice(rest.indexOf("</div>") + "</div>".length);
  else rest = rest.replace(/^# [^\n]*\n/, "");
  rest = rest.replace(/^\n+/, "");
  if (rest.startsWith("<picture>")) rest = rest.slice(rest.indexOf("\n") + 1).replace(/^\n+/, "");
  return `${headerOf(p)}\n\n${pictureOf(p)}\n\n${rest}`;
}

/** Every picture file, dark and light. */
export function svgs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of PAGES) for (const t of ["dark", "light"] as const) out[pageFile(p.slug, t)] = p.svg(t);
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [f, s] of Object.entries(svgs())) { mkdirSync(posix.dirname(f), { recursive: true }); writeFileSync(f, s); }
  for (const p of PAGES) writeFileSync(p.page, withHeader(p, readFileSync(p.page, "utf8")));
}
