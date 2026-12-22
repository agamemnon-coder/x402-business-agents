// The Markdown pages' animations (26 Nov 2026, Max: "more visuals and architecture, animations, graphs, badges"): small
// animated SVGs in the Purser colours, one file for GitHub's light theme and one for its dark theme, shown with <picture>.
// CSS keyframes only (GitHub strips scripts), and every animation stops for a reader who asks for reduced motion: the
// still picture is then the whole story. Every value drawn comes from a committed record or a document, named below.
//   npm run docs:anim        writes docs/assets/anim/*.svg
//   npm run visuals          writes them too, with the rest of the visual system (src/cli/visuals.ts; --check compares)
// test/docs-anim.test.ts draws them again and compares them with the committed files.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEMO_RECORD, demoFigures } from "./readme-demo-svg.js";

const ROOT = resolve(import.meta.dirname, "..");
export const ANIM_DIR = join(ROOT, "docs/assets/anim");

/** The site's colours (22 Dec 2026), under the names the pictures use: teal is Purser, the approval and what is paid; slate
 * the agents and the rails; a lighter slate what waits; red what is refused. */
export const PALETTE = { violet: "#12a196", emerald: "#12a196", amber: "#8197a6", rose: "#e2522b", sky: "#6d8fa6", indigo: "#6d8fa6", teal: "#12a196", blue: "#6d8fa6" };
/** The README's architecture picture (architecture-live) one step lighter than the palette. */
const PURSER_BLUE = { paid: "#12a196", record: "#6d8fa6" };
type Theme = "light" | "dark";
const INK: Record<Theme, { bg: string; card: string; ink: string; muted: string; line: string }> = {
  light: { bg: "#eef3f4", card: "#ffffff", ink: "#0b1c2c", muted: "#46596a", line: "#c5d1d6" },
  dark: { bg: "#07121d", card: "#0e1f2f", ink: "#eef4f6", muted: "#a5b8c5", line: "#24394d" },
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const short = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;

function frame(theme: Theme, w: number, h: number, label: string, css: string, body: string, desc?: string): string {
  const c = INK[theme];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">
<title>${esc(label)}</title>${desc ? `\n<desc>${esc(desc)}</desc>` : ""}
<style>
text{font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
.bg{fill:${c.bg}}.card{fill:${c.card};stroke:${c.line}}.ink{fill:${c.ink}}.muted{fill:${c.muted}}.line{stroke:${c.line};fill:none}.rose{fill:${theme === "light" ? "#c42f08" : "#ff7a52"}}
.t{font-size:15px;font-weight:600}.l{font-size:13px;font-weight:600}.s{font-size:11.5px}.m{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px}
${css}
@media (prefers-reduced-motion: reduce){*{animation:none!important}}
</style>
<rect class="bg" width="${w}" height="${h}" rx="10"/>
${body}
</svg>
`;
}

/** One payment's path: the agent proposes, Purser's code checks, the CFO's passkey signs above the limit, the rail's own
 * control, then the books; a packet travels the path and each step lights as it passes. */
export function moneyPath(theme: Theme): string {
  const steps = [
    { t: "AI agent", s: "proposes a payment", c: PALETTE.indigo },
    { t: "Purser's checks", s: "in code: limits, payee", c: PALETTE.violet },
    { t: "CFO's passkey", s: "Face ID, above the limit", c: PALETTE.violet },
    { t: "The rail's control", s: "Airwallex · Alta", c: PALETTE.sky },
    { t: "The books", s: "double entry", c: PALETTE.emerald },
  ];
  const w = 800, h = 172, bw = 136, gap = 22, y = 52, cycle = 6;
  const x = (i: number) => 18 + i * (bw + gap);
  const travel = x(4) - x(0);
  const css = `.glow{opacity:.18;animation:glow ${cycle}s linear infinite}
@keyframes glow{0%{opacity:.18}4%{opacity:.95}18%{opacity:.18}100%{opacity:.18}}
.pk{opacity:0;animation:pk ${cycle}s linear infinite}
@keyframes pk{0%{opacity:1;transform:translateX(0)}80%{opacity:1;transform:translateX(${travel}px)}90%{opacity:0;transform:translateX(${travel}px)}100%{opacity:0}}`;
  const boxes = steps.map((s, i) => {
    const bx = x(i), d = ((cycle * 0.8 * i) / 4).toFixed(2);
    return `<rect class="glow" style="animation-delay:${d}s" x="${bx - 4}" y="${y - 4}" width="${bw + 8}" height="72" rx="12" fill="${s.c}"/>
<rect class="card" x="${bx}" y="${y}" width="${bw}" height="64" rx="9" stroke-width="1.5"/>
<rect x="${bx}" y="${y}" width="6" height="64" rx="3" fill="${s.c}"/>
<text class="ink l" x="${bx + 16}" y="${y + 27}">${esc(s.t)}</text>
<text class="muted s" x="${bx + 16}" y="${y + 46}">${esc(s.s)}</text>`;
  }).join("\n");
  const arrows = steps.slice(1).map((_, i) => {
    const ax = x(i) + bw + 3;
    return `<path class="line" d="M${ax} ${y + 32}h${gap - 8}" stroke-width="2"/><path d="M${ax + gap - 8} ${y + 27}l6 5-6 5z" fill="${INK[theme].line}"/>`;
  }).join("\n");
  const body = `<text class="ink t" x="18" y="32">One payment's path</text>
${arrows}
${boxes}
<circle class="pk" cx="${x(0) + bw / 2}" cy="${y + 78}" r="5" fill="${PALETTE.violet}"/>
<text class="muted s" x="18" y="${h - 14}">Each step can stop the payment. Test money only: the Airwallex sandbox and the Alta (formerly Metal) testnet.</text>`;
  return frame(theme, w, h, "One payment's path: an AI agent proposes; Purser's checks in code; above the limit the CFO's passkey (Face ID) signs the exact terms; the rail's own control; then the books. Test money only.", css, body);
}

/** One changed cent: the signed terms of the /try sample and their SHA-256, then the same signature sent with EUR 1,850.01,
 * whose terms hash differently: refused. The amounts and hashes are docs/proof/try-paid.json's and try-refused.json's. */
export function oneCent(theme: Theme): string {
  const paid = JSON.parse(readFileSync(join(ROOT, "docs/proof/try-paid.json"), "utf8")) as { terms: { amount: string; currency: string }; terms_sha256: string };
  const refused = JSON.parse(readFileSync(join(ROOT, "docs/proof/try-refused.json"), "utf8")) as { asked: { terms: { amount: string }; sha256: string } };
  const money = (a: string) => `${paid.terms.currency} ${Number(a).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
  const w = 760, h = 196, cycle = 8;
  const css = `.b{animation:b ${cycle}s ease-in-out infinite}
@keyframes b{0%,38%{opacity:0;transform:translateY(6px)}48%,90%{opacity:1;transform:translateY(0)}100%{opacity:0}}
.cent{animation:cent 1s steps(2) infinite}@keyframes cent{50%{fill:${PALETTE.amber}}}`;
  const row = (y: number, amount: string, hash: string, verdict: string, colour: string, extra = "") => `<rect class="card" x="18" y="${y}" width="724" height="50" rx="9" stroke-width="1.5"/>
<rect x="18" y="${y}" width="6" height="50" rx="3" fill="${colour}"/>
<text class="ink l" x="36" y="${y + 21}">${amount}</text><text class="muted s" x="36" y="${y + 39}">to Bergtex Textil GmbH</text>
<text class="muted s" x="196" y="${y + 21}">SHA-256 of the exact terms</text><text class="ink m" x="196" y="${y + 39}">${esc(short(hash))}</text>
<path class="line" d="M352 ${y + 25}h26" stroke-width="2"/>
<rect x="390" y="${y + 11}" width="352" height="28" rx="14" fill="${colour}" opacity=".16"/>
<text class="ink l" x="404" y="${y + 30}">${esc(verdict)}</text>${extra}`;
  const a = money(paid.terms.amount), b = money(refused.asked.terms.amount);
  const body = `<text class="ink t" x="18" y="30">One changed cent breaks the signature</text>
${row(46, a, paid.terms_sha256, "the CFO's passkey signed this hash: paid", PALETTE.emerald)}
<g class="b">${row(108, `${esc(b.slice(0, -1))}<tspan class="cent rose">${b.slice(-1)}</tspan>`, refused.asked.sha256, `a different hash, not the signed one: refused`, PALETTE.rose)}</g>
<text class="muted s" x="18" y="${h - 14}">The /try samples of 15 Nov 2026 (docs/proof/try-paid.json, try-refused.json). Test money only.</text>`;
  return frame(theme, w, h, `One changed cent breaks the signature: ${a} to Bergtex Textil GmbH hashes to ${short(paid.terms_sha256)}, which the CFO's passkey signed, so it is paid; the same signature sent with ${b} hashes to ${short(refused.asked.sha256)}, so it is refused. Test money only.`, css, body);
}

/** The ledger as a hash chain: the four entries of the /try payment (docs/proof/try-paid.json, entries 3 to 6), each
 * hash over the previous one; they appear in turn, then an edited entry breaks every hash after it. */
export function hashChain(theme: Theme): string {
  const paid = JSON.parse(readFileSync(join(ROOT, "docs/proof/try-paid.json"), "utf8")) as { ledger: { entries: { entry_id: number; description: string; prev_hash: string; entry_hash: string }[] } };
  const es = paid.ledger.entries.slice(0, 4);
  for (let i = 1; i < es.length; i++) if (es[i]!.prev_hash !== es[i - 1]!.entry_hash) throw new Error("the chain does not link");
  const w = 760, h = 226, bw = 164, gap = 20, y = 50, cycle = 9;
  const x = (i: number) => 18 + i * (bw + gap);
  const css = `.e{animation:e ${cycle}s ease-out infinite}
@keyframes e{0%{opacity:0;transform:translateY(8px)}8%,100%{opacity:1;transform:translateY(0)}}
.x{opacity:0;animation:x ${cycle}s linear infinite}
@keyframes x{0%,62%{opacity:0}68%,94%{opacity:1}100%{opacity:0}}`;
  const label = (d: string) => (d.length > 24 ? `${d.slice(0, 23)}…` : d);
  const blocks = es.map((e, i) => {
    const bx = x(i), d = (i * 1.2).toFixed(1);
    return `<g class="e" style="animation-delay:${d}s"><rect class="card" x="${bx}" y="${y}" width="${bw}" height="86" rx="9" stroke-width="1.5"/>
<rect x="${bx}" y="${y}" width="${bw}" height="6" rx="3" fill="${PALETTE.violet}"/>
<text class="ink l" x="${bx + 12}" y="${y + 26}">Entry ${e.entry_id}</text>
<text class="muted s" x="${bx + 12}" y="${y + 43}">${esc(label(e.description))}</text>
<text class="muted m" x="${bx + 12}" y="${y + 61}">prev ${esc(short(e.prev_hash))}</text>
<text class="ink m" x="${bx + 12}" y="${y + 77}">hash ${esc(short(e.entry_hash))}</text></g>`;
  }).join("\n");
  const links = es.slice(1).map((_, i) => `<path class="line" d="M${x(i) + bw} ${y + 72}h${gap}" stroke-width="2"/>`).join("\n");
  const broken = es.slice(1).map((_, i) => {
    const bx = x(i + 1);
    return i === 0
      ? `<rect x="${bx}" y="${y}" width="${bw}" height="86" rx="9" fill="none" stroke="${PALETTE.rose}" stroke-width="2.5"/><text x="${bx + bw / 2}" y="${y + 106}" text-anchor="middle" class="l rose">edited</text>`
      : `<rect x="${bx}" y="${y}" width="${bw}" height="86" rx="9" fill="none" stroke="${PALETTE.rose}" stroke-width="2.5" stroke-dasharray="5 4"/><text x="${bx + bw / 2}" y="${y + 106}" text-anchor="middle" class="s rose">hash no longer matches</text>`;
  }).join("\n");
  const body = `<text class="ink t" x="18" y="30">The books as a hash chain</text>
${links}
${blocks}
<g class="x">${broken}<text class="l rose" x="18" y="${y + 134}">Change one entry and every hash after it breaks.</text></g>
<text class="muted s" x="18" y="${h - 14}">The /try payment's ledger entries, 15 Nov 2026 (docs/proof/try-paid.json); each hash covers the previous one. Test money only.</text>`;
  return frame(theme, w, h, `The books as a hash chain: entries ${es.map((e) => e.entry_id).join(", ")} of the /try payment, each hash over the previous one; change one entry and every hash after it breaks. Test money only.`, css, body);
}

/** The emergency stop, as docs/runbook.md says it works: one Face ID sets freeze; every agent payment is refused and
 * every agent card is set INACTIVE at Airwallex. Tested against stand-ins; the full stop not pulled live end to end. */
export function emergencyStop(theme: Theme): string {
  const w = 760, h = 214, y = 52, cycle = 7;
  const css = `.on{animation:on ${cycle}s linear infinite}.off{animation:off ${cycle}s linear infinite}
@keyframes on{0%,40%{opacity:1}48%,100%{opacity:0}}@keyframes off{0%,40%{opacity:0}48%,100%{opacity:1}}
.press{transform-box:fill-box;transform-origin:center;animation:press ${cycle}s ease-in-out infinite}
@keyframes press{0%,22%{transform:scale(1)}28%{transform:scale(.9)}34%,100%{transform:scale(1)}}`;
  const cards = [0, 1, 2].map((i) => {
    const cx = 300 + i * 150;
    return `<rect class="card" x="${cx}" y="${y}" width="136" height="80" rx="10" stroke-width="1.5"/>
<text class="ink l" x="${cx + 14}" y="${y + 26}">Agent card</text>
<text class="muted m" x="${cx + 14}" y="${y + 44}">•••• •••• ••••</text>
<g class="on"><rect x="${cx + 14}" y="${y + 54}" width="64" height="18" rx="9" fill="${PALETTE.emerald}" opacity=".2"/><text class="ink s" x="${cx + 24}" y="${y + 67}">ACTIVE</text></g>
<g class="off"><rect x="${cx + 14}" y="${y + 54}" width="76" height="18" rx="9" fill="${PALETTE.rose}" opacity=".22"/><text class="s rose" x="${cx + 22}" y="${y + 67}">INACTIVE</text></g>`;
  }).join("\n");
  const body = `<text class="ink t" x="18" y="30">The emergency stop</text>
<g class="press"><circle cx="70" cy="${y + 40}" r="34" fill="${PALETTE.rose}"/><text x="70" y="${y + 37}" text-anchor="middle" class="l" fill="#111827">STOP</text><text x="70" y="${y + 52}" text-anchor="middle" class="s" fill="#111827">all agents</text></g>
<text class="ink l" x="118" y="${y + 30}">freeze set</text><text class="muted s" x="118" y="${y + 48}">one Face ID approves</text>
<path class="line" d="M240 ${y + 40}h48" stroke-width="2"/>
${cards}
<g class="off"><text class="l rose" x="300" y="${y + 106}">Agent payments refused · card charges decline CARD_INACTIVE</text></g>
<text class="muted s" x="18" y="${h - 30}">Tested against stand-ins (test/freeze.test.ts); CARD_INACTIVE checked live on a single card.</text>
<text class="muted s" x="18" y="${h - 13}">The full stop has not been pulled live end to end (docs/runbook.md). Test money only.</text>`;
  return frame(theme, w, h, "The emergency stop: one Face ID sets freeze; every agent payment is refused and every agent card is set INACTIVE at Airwallex, so a charge declines CARD_INACTIVE. Tested against stand-ins; CARD_INACTIVE checked live on a single card; the full stop has not been pulled live end to end.", css, body);
}

/** One payment's life (30 Nov 2026, the owner asked for "visuals, architecture, animations" on the community and
 * architecture docs): the recorded /try walk the README's demo shows (DEMO_RECORD), stage by stage: proposed (Claude
 * reads the invoice), checked (Purser's code; above the agent's limit it waits), signed (the CFO's passkey over the
 * terms' SHA-256), the execution guard (the hash sent must be the hash signed), executed (the Airwallex sandbox payout);
 * then the same signature sent with one cent more, refused at the guard, no transfer. Every word and figure is
 * demoFigures()'s, read from the walk's record. Readable as a still: the cards and the refusal are always drawn; only
 * the glows and the travelling dots move, and they stop under prefers-reduced-motion. A <title> and a <desc>. */
export function paymentLife(theme: Theme): string {
  const f = demoFigures();
  const shortHash = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;
  const amount = `${f.invoice.currency} ${f.invoice.amount}`, cent = `${f.invoice.currency} ${f.refused.amount}`;
  const stages = [
    { t: "1 · Proposed", a: "Claude reads the invoice", b: f.claude.line, c: PALETTE.indigo },
    { t: "2 · Checked", a: `${f.checks.length} checks pass, in code`, b: `over ${f.limit}: CFO signs`, c: PALETTE.violet },
    { t: "3 · Signed", a: "CFO's passkey signs", b: `SHA-256 ${shortHash(f.signed)}`, c: PALETTE.violet, mono: true },
    { t: "4 · Execution guard", a: "checks the hash sent", b: "is the hash signed: yes", c: PALETTE.violet },
    { t: "5 · Executed", a: "Airwallex sandbox payout", b: `${amount} · ${f.paid.status}`, c: PALETTE.emerald },
  ];
  const w = 960, h = 300, bw = 168, gap = 19, y = 78, ch = 74, cycle = 10, y2 = 194;
  const x = (i: number) => 18 + i * (bw + gap);
  const travel = x(4) - x(0);
  const delays = stages.map((_, i) => `.d${i}{animation-delay:${((cycle * 0.5 * i) / 4).toFixed(2)}s}`).join("");
  const css = `.glow{opacity:.16;animation:glow ${cycle}s linear infinite}${delays}
@keyframes glow{0%{opacity:.16}3%{opacity:.9}14%{opacity:.16}100%{opacity:.16}}
.pk{opacity:0;animation:pk ${cycle}s linear infinite}
@keyframes pk{0%{opacity:1;transform:translateX(0)}50%{opacity:1;transform:translateX(${travel}px)}55%,100%{opacity:0;transform:translateX(${travel}px)}}
.pr{opacity:0;animation:pr ${cycle}s linear infinite}
@keyframes pr{0%,56%{opacity:0;transform:translateX(0)}58%{opacity:1;transform:translateX(0)}74%{opacity:1;transform:translateX(${x(3) - 18 - 330}px)}80%,100%{opacity:0;transform:translateX(${x(3) - 18 - 330}px)}}
.no{animation:no ${cycle}s linear infinite}
@keyframes no{0%,72%{opacity:.55}76%,94%{opacity:1}100%{opacity:.55}}`;
  const cards = stages.map((s, i) => {
    const bx = x(i);
    return `<rect class="glow d${i}" x="${bx - 4}" y="${y - 4}" width="${bw + 8}" height="${ch + 8}" rx="12" fill="${s.c}"/>
<rect class="card" x="${bx}" y="${y}" width="${bw}" height="${ch}" rx="9" stroke-width="1.5"/>
<rect x="${bx}" y="${y}" width="6" height="${ch}" rx="3" fill="${s.c}"/>
<text class="ink l" x="${bx + 16}" y="${y + 24}">${esc(s.t)}</text>
<text class="muted s" x="${bx + 16}" y="${y + 43}">${esc(s.a)}</text>
<text class="${s.mono ? "ink m" : "ink s"}" x="${bx + 16}" y="${y + 61}">${esc(s.b)}</text>`;
  }).join("\n");
  const arrows = stages.slice(1).map((_, i) => {
    const ax = x(i) + bw + 2;
    return `<path class="line" d="M${ax} ${y + ch / 2}h${gap - 9}" stroke-width="2"/><path d="M${ax + gap - 9} ${y + ch / 2 - 4}l5 4-5 4z" fill="${INK[theme].line}"/>`;
  }).join("\n");
  const gx = x(3), rw = x(4) + bw - gx;
  const refusal = `<rect class="card" x="18" y="${y2}" width="330" height="64" rx="9" stroke-width="1.5"/>
<rect x="18" y="${y2}" width="6" height="64" rx="3" fill="${PALETTE.amber}"/>
<text class="ink l" x="34" y="${y2 + 24}">The same signature, one cent more</text>
<text class="ink s" x="34" y="${y2 + 43}">${esc(cent)} instead of ${esc(amount)}</text>
<text class="muted m" x="34" y="${y2 + 58}">SHA-256 ${esc(shortHash(f.refused.sent))}</text>
<path class="line" d="M352 ${y2 + 32}H${gx - 8}" stroke-width="2" stroke-dasharray="5 4"/><path d="M${gx - 8} ${y2 + 28}l5 4-5 4z" fill="${INK[theme].line}"/>
<path class="line" d="M${gx + bw / 2} ${y + ch + 2}V${y2 - 2}" stroke-width="2" stroke-dasharray="3 4"/>
<g class="no"><rect x="${gx}" y="${y2}" width="${rw}" height="64" rx="9" fill="${PALETTE.rose}" opacity=".14"/>
<rect x="${gx}" y="${y2}" width="${rw}" height="64" rx="9" fill="none" stroke="${PALETTE.rose}" stroke-width="2"/></g>
<text class="l rose" x="${gx + 16}" y="${y2 + 24}">Refused at the execution guard: not the signed hash</text>
<text class="ink s" x="${gx + 16}" y="${y2 + 44}">Nothing paid: ${f.refused.transfersBefore} transfers before, ${f.refused.transfersAfter} after.</text>
<circle class="pr" cx="${18 + 330}" cy="${y2 + 32}" r="5" fill="${PALETTE.rose}"/>`;
  const body = `<text class="ink t" x="18" y="30">One payment's life</text>
<text class="muted s" x="18" y="50">Invoice ${esc(f.invoice.no)} from ${esc(f.invoice.vendor)}, ${esc(amount)}: one recorded walk through /try, ${esc(f.day)} 2026</text>
${arrows}
${cards}
<circle class="pk" cx="${x(0) + bw / 2}" cy="${y + ch + 10}" r="5" fill="${PALETTE.violet}"/>
${refusal}
<text class="muted s" x="18" y="${h - 14}">From the walk's record (${DEMO_RECORD}). Test money only: the Airwallex sandbox; settlement simulated.</text>`;
  const title = `One payment's life, from the /try walk of ${f.day} 2026: proposed, checked, signed, executed; one cent more is refused. Test money only.`;
  const desc = `Invoice ${f.invoice.no} from ${f.invoice.vendor}, ${amount}. 1, proposed: Claude reads "${f.claude.line}". 2, checked: Purser's code passes ${f.checks.length} checks (${f.checks.join(", ")}); above the agent's ${f.limit} limit it waits for the CFO. 3, signed: the CFO's passkey signs the SHA-256 of the exact terms, ${shortHash(f.signed)}. 4, the execution guard checks that the hash sent is the hash signed. 5, executed: the Airwallex sandbox payout, ${f.paid.status}. Then the same signature sent with ${cent}: its terms hash to ${shortHash(f.refused.sent)}, not the signed hash, so the execution guard refuses it; nothing is paid (${f.refused.transfersBefore} transfers before, ${f.refused.transfersAfter} after). Test money only.`;
  return frame(theme, w, h, title, css, body, desc);
}

// ---- The live system map and the defence layers (30 Nov 2026, the owner: "more beautiful, animated visuals of the
// architecture"). Both are built from the two helpers below: a packet is a dot that runs along a polyline in its slot of
// the loop and is hidden otherwise; a light is an element that brightens when the packet reaches it, stays lit until the
// loop ends, and fades back. Their resting style is the still picture (no packet, every card drawn, a faint glow), which
// is what a reader who asks for reduced motion sees.

type Pt = readonly [number, number];
/** A number as short as CSS takes it: 0.14 → .14, 90.00 → 90. */
const num = (n: number) => String(Number(n.toFixed(2))).replace(/^(-?)0\./, "$1.");
const pct = (t: number, cycle: number) => `${num(Math.max(0, Math.min(100, (t / cycle) * 100)))}%`;
const shift = (x: number, y: number) => (x || y ? `translate(${num(x)}px,${num(y)}px)` : "none");

/** A dot that travels `pts` between t0 and t1 seconds of the cycle. */
function packet(name: string, pts: readonly Pt[], t0: number, t1: number, cycle: number, fill: string, r = 4.5): { css: string; el: string } {
  const [x0, y0] = pts[0]!;
  const seg = (i: number) => Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  const total = pts.slice(1).reduce((s, _, i) => s + seg(i + 1), 0);
  let run = 0;
  const steps = pts.map((p, i) => {
    if (i) run += seg(i);
    return `${pct(t0 + ((t1 - t0) * run) / total, cycle)}{${i ? "" : "opacity:1;"}transform:${shift(p[0] - x0, p[1] - y0)}}`;
  }).join("");
  const [xe, ye] = pts[pts.length - 1]!;
  return {
    css: `.${name}{opacity:0;animation:${name} ${cycle}s linear infinite}@keyframes ${name}{0%,${pct(t0 - 0.02, cycle)}{opacity:0;transform:none}${steps}${pct(t1, cycle)}{opacity:1}${pct(t1 + 0.3, cycle)},100%{opacity:0;transform:${shift(xe - x0, ye - y0)}}}`,
    el: `<g class="${name}" fill="${fill}"><circle cx="${x0}" cy="${y0}" r="${r * 2}" opacity=".25"/><circle cx="${x0}" cy="${y0}" r="${r}"/></g>`,
  };
}

/** Brightens at t, rests lit until `hold`, fades back to `base` (its resting, still-picture opacity). */
function light(name: string, t: number, cycle: number, hold: number, base = 0.14, rest = 0.5, peak = 0.95): string {
  const [b, r, p] = [base, rest, peak].map(num);
  return `.${name}{opacity:${b};animation:${name} ${cycle}s linear infinite}@keyframes ${name}{0%,${pct(t - 0.05, cycle)}{opacity:${b}}${pct(t + 0.15, cycle)}{opacity:${p}}${pct(t + 0.9, cycle)},${pct(hold, cycle)}{opacity:${r}}${pct(hold + 0.8, cycle)},100%{opacity:${b}}}`;
}

const polyline = (pts: readonly Pt[]) => `M${pts.map((p) => `${p[0]} ${p[1]}`).join("L")}`;
/** An arrowhead at the end of a polyline, pointing along its last segment. */
function head(pts: readonly Pt[], fill: string): string {
  const [ax, ay] = pts[pts.length - 2]!, [bx, by] = pts[pts.length - 1]!;
  const a = Math.atan2(by - ay, bx - ax), p = (d: number, s: number) => `${(bx - Math.cos(a) * d - Math.sin(a) * s).toFixed(1)} ${(by - Math.sin(a) * d + Math.cos(a) * s).toFixed(1)}`;
  return `<path d="M${bx} ${by}L${p(7, 4)}L${p(7, -4)}z" fill="${fill}"/>`;
}

/** The Face ID mark, 36×36, drawn with strokes. */
const faceId = (x: number, y: number, c: string) => `<g transform="translate(${x} ${y})" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M0 10V5a5 5 0 0 1 5-5h5M26 0h5a5 5 0 0 1 5 5v5M36 26v5a5 5 0 0 1-5 5h-5M10 36H5a5 5 0 0 1-5-5v-5M11 12v4M25 12v4M18 12v9h-2M12 26q6 5 12 0"/></g>`;

/** The figures the live map draws, every one read from the /try proof files (docs/proof/try-paid.json, try-refused.json). */
export function liveFigures() {
  type Bundle = { made_at: string; terms: { amount: string; currency: string; invoice_no: string; vendor: string; method: string }; terms_sha256: string; decision: { outcome: string; signed_sha256: string; sent_sha256: string; changed: string[]; transfers_before: number; transfers_after: number }; asked?: { terms: { amount: string } } };
  const paid = JSON.parse(readFileSync(join(ROOT, "docs/proof/try-paid.json"), "utf8")) as Bundle;
  const refused = JSON.parse(readFileSync(join(ROOT, "docs/proof/try-refused.json"), "utf8")) as Bundle;
  if (paid.decision.outcome !== "paid" || paid.decision.sent_sha256 !== paid.terms_sha256) throw new Error("try-paid.json: not paid over the signed hash");
  if (refused.decision.outcome !== "refused" || refused.decision.signed_sha256 !== paid.terms_sha256 || refused.decision.sent_sha256 === paid.terms_sha256) throw new Error("try-refused.json: not the signed hash refused with other terms");
  if (refused.decision.transfers_after !== refused.decision.transfers_before) throw new Error("try-refused.json: a transfer was made");
  const money = (a: string) => `${paid.terms.currency} ${Number(a).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
  const day = new Date(paid.made_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return {
    day, invoice: paid.terms.invoice_no.split(" · ")[0]!, vendor: paid.terms.vendor, method: paid.terms.method,
    amount: money(paid.terms.amount), signed: paid.terms_sha256, paidBefore: paid.decision.transfers_before, paidAfter: paid.decision.transfers_after,
    cent: money(refused.asked!.terms.amount), sent: refused.decision.sent_sha256, changed: refused.decision.changed,
    refusedBefore: refused.decision.transfers_before, refusedAfter: refused.decision.transfers_after,
  };
}

/** The code each card of the live map names; test/docs-anim.test.ts checks that every one exists. */
export const LIVE_CODE = {
  mail: "cloud/src/mailAuth.ts", agents: "src/ap/", terms: "src/lib/terms.ts", passkey: "src/passkey/webauthn.ts", confirm: "cloud/src/alerts.ts",
  guard: "src/policy/hashFirst.ts", executors: "src/executors/", log: "src/audit/log.ts", checkpoint: "src/audit/checkpoint.ts", webhook: "cloud/src/engine/",
} as const;

/** The system, live: an invoice comes in (e-mail, upload, your AI over MCP), Claude agents read and check it, Purser's
 * policy hashes the exact terms, the CFO's passkey signs that hash (Face ID), what was signed goes out on a second channel
 * (with the cancel window, when the CFO set one), the execution guard re-checks the hash, the Airwallex sandbox pays, and
 * every step is a row of the hash-chained audit log, whose head an Ed25519 checkpoint signs and the customer's webhook
 * keeps a copy of. Then the same signature with one cent more: refused at the guard, nothing sent. The figures are the
 * /try proof files' (liveFigures); every card names the code it is (LIVE_CODE). */
export function architectureLive(theme: Theme): string {
  const f = liveFigures(), c = INK[theme], cycle = 18, hold = 16.2;
  const w = 960, h = 530;
  const css: string[] = [`.cap{font-size:10.5px;font-weight:700;letter-spacing:.08em}.code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px}.band{fill:${c.card};opacity:.55}.edge{stroke:${c.line};fill:none;stroke-width:2}.lit{fill:none;stroke-width:2.5}.cd{fill:${theme === "light" ? "#ffffff" : c.card}}
.pulse{transform-box:fill-box;transform-origin:center;opacity:0;animation:pulse ${cycle}s ease-out infinite}
@keyframes pulse{0%,14.4%{opacity:0;transform:scale(1)}14.5%{opacity:.9;transform:scale(1)}18%{opacity:0;transform:scale(1.8)}18.1%{opacity:.9;transform:scale(1)}21.5%,100%{opacity:0;transform:scale(1.8)}}
.win{transform-box:fill-box;transform-origin:left;animation:win ${cycle}s linear infinite}
@keyframes win{0%,23.9%{transform:scaleX(0)}31%,${pct(hold, cycle)}{transform:scaleX(1)}${pct(hold + 0.8, cycle)},100%{transform:scaleX(0)}}`];
  const els: string[] = [];
  // A card: a glow behind it that lights at t, the card, its colour bar, a title and up to three lines.
  const card = (id: string, x: number, y: number, cw: number, ch: number, col: string, t: number, title: string, lines: { s: string; k?: "ink" | "mono" | "code" }[], opts: { titleClass?: string; pad?: number } = {}) => {
    css.push(light(id, t, cycle, hold));
    const pad = opts.pad ?? 16;
    els.push(`<rect class="${id}" x="${x - 4}" y="${y - 4}" width="${cw + 8}" height="${ch + 8}" rx="12" fill="${col}"/>
<rect class="card cd" x="${x}" y="${y}" width="${cw}" height="${ch}" rx="9" stroke-width="1.5"/><rect x="${x}" y="${y}" width="5" height="${ch}" rx="2.5" fill="${col}"/>
<text class="${opts.titleClass ?? "ink l"}" x="${x + pad}" y="${y + 20}">${esc(title)}</text>${lines.map((l, i) => `<text class="${l.k === "mono" ? "ink m" : l.k === "code" ? "muted code" : l.k === "ink" ? "ink s" : "muted s"}" x="${x + pad}" y="${y + 38 + i * 17}">${esc(l.s)}</text>`).join("")}`);
  };
  // An edge: the grey line, its copy in the packet's colour (lit with the card it leads to, `to`), the arrowhead, the packet.
  const edge = (id: string, pts: readonly Pt[], t0: number, t1: number, col: string, to: string, dashed = false) => {
    const p = packet(`p${id}`, pts, t0, t1, cycle, col);
    css.push(p.css);
    const dash = dashed ? ` stroke-dasharray="5 4"` : "";
    els.push(`<path class="edge" d="${polyline(pts)}"${dash}/><path class="lit ${to}" d="${polyline(pts)}" stroke="${col}"${dash}/>${head(pts, c.line)}`);
    return p.el;
  };
  const band = (y: number, bh: number, cap: string, sub: string[]) => `<rect class="band" x="10" y="${y}" width="${w - 20}" height="${bh}" rx="10"/><text class="muted cap" x="22" y="${y + 18}">${esc(cap)}</text>${sub.map((s, i) => `<text class="muted s" x="22" y="${y + 36 + i * 15}">${esc(s)}</text>`).join("")}`;
  els.push(band(60, 84, "A CHANGED CENT", ["The same signature,", "sent again with", "other terms"]), band(152, 124, "THE PAYMENT", []), band(284, 92, "THE CFO", ["Above the agent's limit,", "nothing runs without", "the CFO's signature"]), band(384, 92, "THE RECORD", ["Every step is a row;", "the head is signed"]));

  // The payment, left to right.
  const pills = [["E-mail inbox", PALETTE.sky], ["Upload", PALETTE.sky], ["Your AI over MCP", PALETTE.sky]] as const;
  const packets: string[] = [];
  pills.forEach(([name, col], i) => {
    const py = 178 + i * 32;
    css.push(light(`in${i}`, 0.2, cycle, hold));
    els.push(`<rect class="in${i}" x="18" y="${py - 3}" width="128" height="30" rx="15" fill="${col}"/><rect class="card cd" x="21" y="${py}" width="122" height="24" rx="12" stroke-width="1.2"/><circle cx="34" cy="${py + 12}" r="4" fill="${col}"/><text class="ink s" x="44" y="${py + 16}">${esc(name)}</text>`);
    packets.push(edge(`i${i}`, [[143, py + 12], [156, py + 12], [156, 216], [170, 216]], 0.2, 1.0, col, "nag"));
  });
  card("nag", 174, 172, 168, 88, PALETTE.indigo, 1.0, "Claude agents", [{ s: "Reader, Checker, Payer" }, { s: "propose; hold no key", k: "ink" }, { s: LIVE_CODE.agents, k: "code" }]);
  packets.push(edge("1", [[342, 216], [366, 216]], 1.3, 1.8, PALETTE.violet, "npo"));
  card("npo", 370, 172, 184, 88, PALETTE.violet, 1.8, "Policy and terms", [{ s: "limits, payee, duplicates" }, { s: `SHA-256 ${short(f.signed)}`, k: "mono" }, { s: LIVE_CODE.terms, k: "code" }]);
  packets.push(edge("2", [[462, 260], [462, 292]], 2.1, 2.6, PALETTE.violet, "npk"));
  els.push(`<text class="muted s" x="470" y="281">above the limit</text>`);
  // The CFO's passkey, with the Face ID mark and its pulse.
  card("npk", 370, 296, 206, 74, PALETTE.violet, 2.6, "CFO's passkey", [{ s: "Face ID signs that hash" }, { s: LIVE_CODE.passkey, k: "code" }], { pad: 58 });
  els.push(faceId(384, 315, PALETTE.violet), `<circle class="pulse" cx="402" cy="333" r="20" fill="none" stroke="${PALETTE.violet}" stroke-width="2"/>`);
  packets.push(edge("3", [[576, 333], [598, 333]], 3.9, 4.3, PALETTE.amber, "ncf"));
  card("ncf", 602, 296, 244, 74, PALETTE.amber, 4.3, "Confirmation, second channel", [{ s: "e-mail, WhatsApp, Slack, Teams" }, { s: "cancel window 5–30 min, if set", k: "ink" }]);
  els.push(`<rect x="618" y="362" width="214" height="3" rx="1.5" fill="${c.line}"/><rect class="win" x="618" y="362" width="214" height="3" rx="1.5" fill="${PALETTE.amber}"/>`);
  packets.push(edge("4", [[690, 296], [690, 262]], 5.7, 6.1, PALETTE.violet, "ngd"));
  card("ngd", 610, 172, 160, 88, PALETTE.violet, 6.1, "Execution guard", [{ s: "sent hash = signed hash?" }, { s: "re-checked before paying", k: "ink" }, { s: LIVE_CODE.guard, k: "code" }]);
  css.push(light("ngx", 11.3, cycle, hold, 0, 0.35, 0.9));
  els.push(`<rect class="ngx" x="606" y="168" width="168" height="96" rx="12" fill="none" stroke="${PALETTE.rose}" stroke-width="3"/>`);
  // 13 Dec 2026 (the README's architecture picture in Purser's colours, never green): paid and the record in Purser's blues.
  packets.push(edge("5", [[770, 216], [794, 216]], 6.4, 6.8, PURSER_BLUE.paid, "npy"));
  card("npy", 798, 172, 144, 88, PURSER_BLUE.paid, 6.8, "Airwallex sandbox", [{ s: `${f.method} payout` }, { s: f.amount, k: "ink" }, { s: LIVE_CODE.executors, k: "code" }]);

  // The record, right to left: the log, its signed checkpoint, the customer's copy.
  packets.push(edge("6", [[900, 260], [900, 394]], 7.1, 7.8, PURSER_BLUE.record, "nlg"));
  card("nlg", 640, 394, 302, 74, PURSER_BLUE.record, 7.8, "Hash-chained audit log", [{ s: "each hash over the one before" }, { s: LIVE_CODE.log, k: "code" }]);
  const rows = [1.0, 1.8, 2.6, 4.3, 6.1, 6.8, 7.8, 12.0];
  rows.forEach((t, i) => {
    const bx = 832 + (i % 4) * 26, by = 416 + Math.floor(i / 4) * 22, col = i === rows.length - 1 ? PALETTE.rose : PURSER_BLUE.record;
    css.push(light(`r${i}`, t, cycle, hold, 0.22, 0.85, 1));
    els.push(`<rect class="r${i}" x="${bx}" y="${by}" width="20" height="14" rx="3" fill="${col}"/>${i % 4 ? `<path class="edge" d="M${bx - 6} ${by + 7}h6" stroke-width="1.5"/>` : ""}`);
  });
  packets.push(edge("7", [[640, 431], [612, 431]], 8.1, 8.5, PURSER_BLUE.record, "nck"));
  card("nck", 418, 394, 190, 74, PURSER_BLUE.record, 8.5, "Ed25519 checkpoint", [{ s: "signs the log's head" }, { s: LIVE_CODE.checkpoint, k: "code" }]);
  packets.push(edge("8", [[418, 431], [390, 431]], 8.8, 9.2, PURSER_BLUE.record, "nwh"));
  card("nwh", 196, 394, 190, 74, PURSER_BLUE.record, 9.2, "Your webhook", [{ s: "audit.checkpoint: a copy" }, { s: "kept outside Purser", k: "ink" }]);

  // One cent more: the same signature, refused at the guard; nothing sent.
  card("nat", 174, 70, 380, 64, PALETTE.amber, 10.0, "The same signature, one cent more", [{ s: `${f.cent} instead of ${f.amount}` }, { s: `SHA-256 ${short(f.sent)}`, k: "mono" }]);
  packets.push(edge("r", [[554, 102], [640, 102], [640, 168]], 10.3, 11.3, PALETTE.rose, "ngx", true));
  packets.push(edge("v", [[740, 168], [740, 136]], 11.6, 12.0, PALETTE.rose, "nrf"));
  card("nrf", 702, 70, 240, 64, PALETTE.rose, 12.0, `Refused: the ${f.changed.join(", ")} changed`, [{ s: "not the signed hash; nothing sent" }, { s: `transfers: ${f.refusedBefore} before, ${f.refusedAfter} after`, k: "ink" }], { titleClass: "rose l" });

  const body = `<text class="ink t" x="18" y="30">Purser, live: one invoice through the whole system</text>
<text class="muted s" x="18" y="48">Invoice ${esc(f.invoice)} from ${esc(f.vendor)}, ${esc(f.amount)}, from the /try proof files of ${esc(f.day)}</text>
${els.join("\n")}
${packets.join("\n")}
<text class="muted s" x="18" y="${h - 30}">Figures: docs/proof/try-paid.json and try-refused.json. The cancel window is off unless the CFO sets it; checkpoints</text>
<text class="muted s" x="18" y="${h - 13}">run once their key is set, and no deployment has it yet (docs/security.md). Test money only: the Airwallex sandbox.</text>`;
  const title = `Purser, live: an invoice comes in, Claude agents propose, the CFO's passkey signs the exact terms, the execution guard re-checks the hash, the Airwallex sandbox pays, the audit log records; one cent more is refused. Test money only.`;
  const desc = `Invoice ${f.invoice} from ${f.vendor}, ${f.amount}, from the /try proof files of ${f.day}. It comes in by e-mail (sender checked, ${LIVE_CODE.mail}), by upload, or from your AI over MCP, which can only read and propose. Claude agents (Reader, Checker, Payer; ${LIVE_CODE.agents}) read and check it and propose; they hold no key. Purser's policy checks limits, payee and duplicates and hashes the exact terms: SHA-256 ${short(f.signed)} (${LIVE_CODE.terms}). Above the agent's limit the CFO's passkey signs that hash with Face ID (${LIVE_CODE.passkey}). What was signed is sent on a second channel (e-mail, WhatsApp, Slack or Teams; ${LIVE_CODE.confirm}); with a cancel window set (5, 10, 15 or 30 minutes; off by default) the CFO can cancel before it runs. The execution guard checks that the hash sent is the hash signed (${LIVE_CODE.guard}), then the Airwallex sandbox pays by ${f.method}, ${f.amount}: transfers ${f.paidBefore} before, ${f.paidAfter} after. Every step is a row of the hash-chained audit log (${LIVE_CODE.log}); an Ed25519 checkpoint signs its head (${LIVE_CODE.checkpoint}) and each checkpoint goes to the customer's signed webhook as audit.checkpoint, a copy kept outside Purser; checkpoints run once their key is set, and no deployment has it yet. Then the same signature sent with ${f.cent}: its terms hash to ${short(f.sent)}, not the signed hash, so it is refused, and nothing is sent: transfers ${f.refusedBefore} before, ${f.refusedAfter} after. Test money only.`;
  return frame(theme, w, h, title, css.join("\n"), body, desc);
}

/** The attack each ring shows, by the layer that stopped it: one the report counts there whose way in got past every
 * layer outside it (test/docs-anim.test.ts checks both against docs/zero-trust/report.json). L6's attacker holds the
 * database file, the record itself, so its attack is drawn from the inside out. */
export const RING_ATTACKS = { L2: "injection-invoice", L3: "changed-after-signing-at-payment", L4: "supplier-invoice-four-eyes", L5: "decision-code-over-card-limit", L6: "database-rows-edited" } as const;

/** The six layers of docs/zero-trust.md, from its report: each attack's stopping layer counted, one example of each. */
export function defenceFigures() {
  type Report = { attacks_run: number; attacks_stopped: number; attacks_where_money_moved: number; generated: { date: string }; layer_list: { id: string; name: string; owner: string; kind: string }[]; attacks: { id: string; stopped_by: { layer: string } }[] };
  const r = JSON.parse(readFileSync(join(ROOT, "docs/zero-trust/report.json"), "utf8")) as Report;
  const layers = r.layer_list.map((l) => {
    const stopped = r.attacks.filter((a) => a.stopped_by.layer === l.id).length;
    const e = (RING_ATTACKS as Record<string, string>)[l.id];
    if (e && r.attacks.find((a) => a.id === e)?.stopped_by.layer !== l.id) throw new Error(`report.json: ${e} is not stopped by ${l.id}`);
    return { ...l, stopped, example: e ?? null };
  });
  if (layers.reduce((s, l) => s + l.stopped, 0) !== r.attacks_stopped) throw new Error("report.json: the layers' counts do not add up to the attacks stopped");
  const day = new Date(`${r.generated.date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return { run: r.attacks_run, stopped: r.attacks_stopped, moved: r.attacks_where_money_moved, day, layers };
}

/** The defence layers as rings around the money: L1 (the agent, trusted by nothing) outermost, L6 (the record and the stop)
 * innermost, in docs/zero-trust.md's order. One attack per stopping layer comes in, crosses the layers it got past and
 * stops at its layer, which lights; beside the rings, each layer with how many of the report's attacks it stopped. */
export function defenceLayers(theme: Theme): string {
  const f = defenceFigures(), c = INK[theme], cycle = 14, hold = 12.4;
  const w = 960, h = 486, cx = 228, cy = 266;
  const col: Record<string, string> = { L1: c.muted, L2: PALETTE.teal, L3: PALETTE.blue, L4: "#6d8fa6", L5: PALETTE.sky, L6: PALETTE.amber };
  const radius = (i: number) => 180 - i * 26; // L1 … L6
  const css: string[] = [`.ring{fill:none;stroke-width:13}.rl{font-size:10px;font-weight:700}.big{font-size:22px;font-weight:700}.code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px}.cd{fill:${theme === "light" ? "#ffffff" : c.card}}
.bar{transform-box:fill-box;transform-origin:left}`];
  const rings: string[] = [], rows: string[] = [], hits: string[] = [];
  const stoppers = f.layers.filter((l) => l.stopped > 0);
  f.layers.forEach((l, i) => {
    const r = radius(i), k = col[l.id]!, si = stoppers.indexOf(l), t0 = 0.6 + si * 2.3, t = t0 + 1.1, trusted = l.kind !== "untrusted";
    rings.push(trusted
      ? `<circle class="ring" cx="${cx}" cy="${cy}" r="${r}" stroke="${k}" opacity=".26"/>`
      : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${k}" stroke-width="3" stroke-dasharray="2 6" stroke-linecap="round"/>`);
    if (si >= 0) {
      css.push(light(`g${i}`, t, cycle, hold, 0, 0.6, 1), light(`w${i}`, t, cycle, hold, 0, 0.35, 0.7));
      rings.push(`<circle class="ring g${i}" cx="${cx}" cy="${cy}" r="${r}" stroke="${k}"/>`);
      css.push(`.b${i}{animation:b${i} ${cycle}s ease-out infinite}@keyframes b${i}{0%,${pct(t - 0.05, cycle)}{transform:scaleX(0)}${pct(t + 0.8, cycle)},${pct(hold, cycle)}{transform:scaleX(1)}${pct(hold + 0.8, cycle)},100%{transform:scaleX(0)}}`);
    }
    rings.push(`<rect x="${cx - 13}" y="${cy - r - 7}" width="26" height="14" rx="7" fill="${c.bg}" stroke="${k}"/><text class="ink rl" x="${cx}" y="${cy - r + 3.5}" text-anchor="middle">${l.id}</text>`);
    // The row beside the rings: the layer and who owns it, an attack it stopped, the count, a bar of the share.
    const ry = 68 + i * 62, rx = 452, rw = w - 18 - rx, bw = ((rw - 140) * l.stopped) / f.run;
    rows.push(`${si >= 0 ? `<rect class="w${i}" x="${rx - 3}" y="${ry - 3}" width="${rw + 6}" height="62" rx="11" fill="${k}"/>` : ""}<rect class="card cd" x="${rx}" y="${ry}" width="${rw}" height="56" rx="9" stroke-width="1.2"/>
<rect x="${rx}" y="${ry}" width="5" height="56" rx="2.5" fill="${k}"/>
<text class="ink l" x="${rx + 16}" y="${ry + 21}">${esc(`${l.id} · ${l.name}`)}<tspan class="muted s">${esc(` · ${l.owner}`)}</tspan></text>
<text class="muted s" x="${rx + 16}" y="${ry + 39}">${l.example ? `e.g. <tspan class="ink code">${esc(l.example)}</tspan>` : "trusted by nothing, so it stops nothing"}</text>
<text class="ink big" x="${rx + rw - 66}" y="${ry + 35}" text-anchor="end">${l.stopped}</text><text class="muted s" x="${rx + rw - 60}" y="${ry + 35}">stopped</text>
${si >= 0 ? `<rect x="${rx + 16}" y="${ry + 47}" width="${num(bw)}" height="3" rx="1.5" fill="${c.line}"/><rect class="bar b${i}" x="${rx + 16}" y="${ry + 47}" width="${num(bw)}" height="3" rx="1.5" fill="${k}"/>` : ""}`);
    // Its attack: from outside the rings to just outside its own ring; L6's from the record, inside, out to its ring.
    if (si >= 0) {
      const inside = l.id === "L6", a = ((inside ? 136 : 160 + si * 24) * Math.PI) / 180;
      const [from, to] = inside ? [6, r - 13] : [212, r + 13];
      const pt = (d: number): Pt => [Number((cx + Math.cos(a) * d).toFixed(1)), Number((cy + Math.sin(a) * d).toFixed(1))];
      const p = packet(`a${i}`, [pt(from), pt(to)], t0, t, cycle, PALETTE.rose, 5);
      css.push(p.css, light(`x${i}`, t, cycle, hold, 0, 0.9, 1));
      const [sx, sy] = pt(to);
      hits.push(`${p.el}<g class="x${i}" stroke="${PALETTE.rose}" stroke-width="3" stroke-linecap="round"><path d="M${num(sx - 5)} ${num(sy - 5)}l10 10M${num(sx + 5)} ${num(sy - 5)}l-10 10"/></g>`);
    }
  });
  const body = `<text class="ink t" x="18" y="30">Six layers that do not trust each other</text>
<text class="muted s" x="18" y="48">${f.run} attacks run, ${f.stopped} stopped; money moved in ${f.moved}. Each layer, with the attacks it stopped (docs/zero-trust/report.json, ${esc(f.day)}).</text>
${rings.join("\n")}
<circle cx="${cx}" cy="${cy}" r="31" fill="${PALETTE.emerald}"/><text x="${cx}" y="${cy - 2}" text-anchor="middle" class="l" fill="#05261b">the</text><text x="${cx}" y="${cy + 13}" text-anchor="middle" class="l" fill="#05261b">money</text>
${hits.join("\n")}
${rows.join("\n")}
<text class="muted s" x="18" y="${h - 13}">In the repository's test harness: Purser's code is the real code; Airwallex, Metal, the model and the phones are stand-ins. Test money only.</text>`;
  const title = `Six layers that do not trust each other: ${f.run} attacks run, ${f.stopped} stopped, money moved in ${f.moved}. Test money only.`;
  const desc = `Rings around the money, outermost first, as docs/zero-trust.md numbers them: ${f.layers.map((l) => `${l.id}, ${l.name} (${l.owner}): ${l.example ? `${l.stopped} stopped, for example ${l.example}` : "trusted by nothing, so it stops nothing"}`).join("; ")}. Each attack drawn crosses the rings it got past and stops at its own; the attacker of ${RING_ATTACKS.L6} holds the database file, the record itself, so it comes from the inside. ${f.run} attacks run in the repository's test harness, ${f.stopped} stopped, money moved in ${f.moved}; from docs/zero-trust/report.json of ${f.day}. Purser's code is the real code; Airwallex, Metal, the model and the phones are stand-ins. Test money only.`;
  return frame(theme, w, h, title, css.join("\n"), body, desc);
}


/** The alt text docs/architecture.md and docs/how-it-works.md give the live map (test/docs-anim.test.ts holds them equal). */
export function liveAlt(f = liveFigures()): string {
  return `Animated system map, from the /try proof files of ${f.day}: invoice ${f.invoice} from ${f.vendor}, ${f.amount}, comes in by e-mail, upload or your AI over MCP; Claude agents (Reader, Checker, Payer) propose; Purser's policy hashes the exact terms; the CFO's passkey signs that hash with Face ID; a confirmation goes out on a second channel, with a cancel window if one is set; the execution guard re-checks the hash; the Airwallex sandbox pays; every step is a row of the hash-chained audit log, an Ed25519 checkpoint signs its head and the customer's webhook keeps a copy. The same signature with ${f.cent} is refused: nothing sent. Test money only.`;
}

/** The alt text the docs give the defence layers, every figure the report's. */
export function layersAlt(f = defenceFigures()): string {
  const name = (l: { id: string; name: string }) => `${l.id} ${l.name.startsWith("Purser") ? l.name : l.name[0]!.toLowerCase() + l.name.slice(1)}`;
  return `Six layers that do not trust each other, as rings around the money: ${f.layers.map((l) => `${name(l)} (${l.owner}): ${l.example ? `${l.stopped} stopped` : "trusted by nothing"}`).join("; ")}. ${f.run} attacks run, ${f.stopped} stopped, money moved in ${f.moved} (docs/zero-trust/report.json, ${f.day}). Test money only.`;
}

/** Every animation, by file name. */
export function animations(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, draw] of Object.entries({ "money-path": moneyPath, "one-cent": oneCent, "hash-chain": hashChain, "emergency-stop": emergencyStop, "payment-life": paymentLife, "architecture-live": architectureLive, "defence-layers": defenceLayers }))
    for (const theme of ["light", "dark"] as const) out[`${name}-${theme}.svg`] = draw(theme);
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  mkdirSync(ANIM_DIR, { recursive: true });
  for (const [name, svg] of Object.entries(animations())) {
    writeFileSync(join(ANIM_DIR, name), svg);
    console.log(`docs/assets/anim/${name}: ${svg.length} bytes`);
  }
}
