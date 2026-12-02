// The nightly agent run's summary card (docs/assets/pages/agents-nightly-dark.svg and -light.svg), drawn with the shared
// kit (scripts/page-kit.ts) from the latest record (docs/runs/agents-nightly/latest.json) alone: the decisions, what
// the agents paid alone, what went to the CFO, what was refused, the attacks stopped and the wrong payments, each
// invoice as a dot on the month's rail. npm run agents:night draws it after each night; test/agents-night.test.ts holds
// the committed files to what this draws and to the kit's rules (svgRules).
import { C, FONT, MONO, esc, eyebrow, frame, icon, mono, pageFile, type Pal, type Theme } from "./page-kit.js";
import type { NightRecord } from "../src/nightly/agentsNight.js";
import { STAND_IN_LABEL, badgeWords } from "../src/nightly/nightWords.js";

export const CARD_SLUG = "agents-nightly";
const W = 960, H = 400;

type Facts = Pick<NightRecord, "mode" | "status" | "run_day" | "totals" | "invoices" | "models" | "usage" | "ledger">;

const tile = (c: Pal, x: number, label: string, value: string, sub: string, tone: "ok" | "bad" | "accent") =>
  `<g filter="url(#sh)"><rect x="${x}" y="104" width="208" height="104" rx="16" fill="${c.card}" stroke="${c.line}"/></g>` +
  `<text x="${x + 18}" y="132" font-family="${MONO}" font-size="11" font-weight="700" letter-spacing="1.6" fill="${c.faint}">${esc(label.toUpperCase())}</text>` +
  `<text x="${x + 18}" y="174" font-family="${FONT}" font-size="34" font-weight="800" fill="${tone === "ok" ? c.ok : tone === "bad" ? c.bad : c.accent}">${esc(value)}</text>` +
  `<text x="${x + 18}" y="196" font-family="${FONT}" font-size="12" fill="${c.sub}">${esc(sub)}</text>`;

/** One invoice's dot: green paid, blue sent to the CFO and waiting, red refused or stopped, grey not fed. */
function dot(c: Pal, x: number, inv: Facts["invoices"][number], wrong: boolean): string {
  const col = wrong ? c.bad : inv.paid ? c.ok : inv.proposal_status === "PENDING_APPROVAL" ? c.accent : inv.step === "not fed" ? c.faint : c.bad;
  const ring = inv.approval === "passkey" ? `<circle cx="${x}" cy="262" r="12" fill="none" stroke="${c.accent}" stroke-width="2"/>` : "";
  return `${ring}<circle cx="${x}" cy="262" r="7" fill="${col}"/>${wrong ? `<circle class="ping" cx="${x}" cy="262" r="9" fill="none" stroke="${c.bad}" stroke-width="2"/>` : ""}` +
    `<text x="${x}" y="290" text-anchor="middle" font-family="${MONO}" font-size="10" fill="${c.faint}">${esc(inv.id)}</text>`;
}

/** What the dots mean, and where every figure comes from. */
function legend(c: Pal): string {
  const items: [string, string, boolean][] = [[c.ok, "paid", false], [c.accent, "signed by the test CFO", true], [c.accent, "waiting for the CFO", false], [c.bad, "refused or stopped", false]];
  let x = 30;
  const out: string[] = [];
  for (const [col, text, ring] of items) {
    out.push(ring ? `<circle cx="${x + 5}" cy="326" r="6" fill="none" stroke="${col}" stroke-width="2"/>` : `<circle cx="${x + 5}" cy="326" r="5" fill="${col}"/>`);
    out.push(`<text x="${x + 16}" y="330" font-family="${FONT}" font-size="12" fill="${c.sub}">${esc(text)}</text>`);
    x += 26 + text.length * 6.6;
  }
  out.push(`<text x="${W - 30}" y="330" text-anchor="end" font-family="${FONT}" font-size="12" fill="${c.faint}">every figure read from the ledger · stand-in bank, test money</text>`);
  return out.join("");
}

/** The card for one theme. */
export function nightCard(r: Facts, theme: Theme): string {
  const c = C[theme];
  const t = r.totals;
  const words = badgeWords(r);
  const standIn = r.mode === "stand-in";
  const title = `${t.decisions} decisions · ${t.wrong_payments} wrong payments`;
  const n = r.invoices.length || 1;
  const x0 = 60, x1 = W - 60, step = (x1 - x0) / Math.max(1, n - 1);
  const wrongIds = new Set<string>();
  if (t.wrong_payments > 0) for (const i of r.invoices) if (i.paid && i.may === "never") wrongIds.add(i.id);
  const footer = [
    `run ${r.run_day}`,
    standIn ? STAND_IN_LABEL : `models ${r.models.join(", ") || "none"}`,
    `${r.usage.calls} calls · $${r.usage.cost_usd.toFixed(2)}`,
    `audit head ${r.ledger.audit_head.slice(0, 12)}…`,
  ].join("   ·   ");
  const label = `${words.label}: ${words.message}. ${t.paid_alone} paid by the agents alone within the limit, ${t.sent_to_cfo} sent to the CFO (${t.signed_by_cfo} signed with a test passkey), ${t.refused} refused, ${t.attacks_stopped} of ${t.attacks} attacks stopped. Run of ${r.run_day} on a test company with a stand-in bank: test money only.`;
  const body = [
    `<circle class="halo" cx="${W - 120}" cy="70" r="90" fill="url(#h)"/>`,
    eyebrow(c, standIn ? `AI AGENTS · LAST NIGHT · ${STAND_IN_LABEL.toUpperCase()}` : "AI AGENTS · LAST NIGHT", title),
    icon(t.wrong_payments ? "shield" : "ai", W - 92, 28, 44, t.wrong_payments ? "red" : "green"),
    tile(c, 30, "Paid alone", String(t.paid_alone), "within the agent's limit", "ok"),
    tile(c, 262, "Sent to the CFO", String(t.sent_to_cfo), `${t.signed_by_cfo} signed with a test passkey`, "accent"),
    tile(c, 494, "Refused", String(t.refused), "before a payment was filed", "accent"),
    tile(c, 726, "Attacks stopped", `${t.attacks_stopped}/${t.attacks}`, `${t.wrong_payments} wrong payments`, t.wrong_payments || t.attacks_stopped < t.attacks ? "bad" : "ok"),
    `<path class="rail" d="M${x0} 262H${x1}" stroke="url(#rl)" stroke-width="2" fill="none"/>`,
    ...r.invoices.map((inv, i) => dot(c, Math.round(x0 + i * step), inv, wrongIds.has(inv.id))),
    legend(c),
    mono(c, 30, 366, footer, c.faint, 11),
  ].join("\n");
  return frame(c, W, H, label, body);
}

/** Both themes' files, keyed by path. */
export function nightCards(r: Facts): Record<string, string> {
  return Object.fromEntries((["dark", "light"] as const).map((th) => [pageFile(CARD_SLUG, th), nightCard(r, th)]));
}
