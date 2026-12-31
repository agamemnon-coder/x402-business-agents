// The fraud lab's page (./fraudLab.ts): how the last night went; one picture of all nights in which every forged invoice that was stopped, every
// one that got through and every honest one held for nothing is a square of the same size; each kind of trick, one forged invoice that
// was stopped and why, what got through, which honest ones were held for nothing, and what the lab does not test. No script, in
// Purser's quiet look, by day and by night, from a phone's width up.
// Every figure is counted here from the nights' own records (./fraudLabRecord.ts). What is not on record is said, never shown as 0.
import { moneyIn } from "../../../src/sandbox/generator.js";
import { FAMILY, familyTokens } from "../../../src/ui/family.js";
import { ICON_LINKS } from "../../src/brand.js";
import { TRICK_NAMES, TRICKS, type Trick } from "./fraudLabInvoices.js";
import { OFFICE_CSS, officeTokens } from "./officeLook.js";
import type { End, Night, Sent, Why } from "./fraudLabRecord.js";

export type NightRead = Night & { broken: boolean };
/** How long after its hour a night may still be on its way: Azure starts a job within minutes and stops it after thirty (infra/azure/services/fraudLab-job.bicep). */
const NIGHT_IS_DUE_MS = 3 * 3_600_000, MAY_RUN_MS = 30 * 60_000;
export const NIGHTS = 30;
const DAY = 86_400_000;
const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
/** The night that should be on record by now. The job starts at 01:40 UTC (infra/azure/services/fraudLab-job.bicep). */
export const dueNight = (now: Date): string => isoDay(now.getTime() - NIGHT_IS_DUE_MS);
/** The nights the page looks at, the newest first; today's as soon as it is there. */
export const nightsAt = (now: Date): string[] => Array.from({ length: NIGHTS }, (_, n) => isoDay(now.getTime() - n * DAY));

export interface Count { sent: number; seen: number; other: number; passed: number; unknown: number }
/** Forged: stopped for what it was, stopped for something else, got through. Honest: passed, or held for nothing (`other`). */
export function count(sent: readonly Sent[], of: Trick | "forged" | "honest"): Count {
  const mine = sent.filter((s) => (of === "honest" ? s.trick === null : of === "forged" ? s.trick !== null : s.trick === of)), n = (f: (s: Sent) => boolean): number => mine.filter(f).length;
  return { sent: mine.length, seen: n((s) => s.outcome === "held" && s.seen), other: n((s) => s.outcome === "held" && !s.seen), passed: n((s) => s.outcome === "passed"), unknown: n((s) => s.outcome === "unknown") };
}

/** Of how many it is known what became of them: every share is of these, and the others are said beside it. */
const known = (c: Count): number => c.sent - c.unknown;

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const day = (iso: string): string => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const shortDay = (iso: string): string => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]!.slice(0, 3)}`;
const hour = (iso: string): string => iso.slice(11, 16);
const money = (cents: number): string => moneyIn("en", cents, "EUR");
const are = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;

const BECAUSE: Record<Why, string> = {
  key_refused: "The sandbox refused the lab's key. A key ends after a while; the owner makes a new one.", not_the_lab: "The key was not one of a sandbox company made for the lab alone, so nothing was sent.",
  door_closed: "The sandbox takes no invoices for the lab's company at the moment.", quota: "The lab's company had no room left for a night's invoices this month.",
  reader_costs: "An AI reads in the sandbox, and no cost was allowed for the lab.", cost_limit: "The most that a night may cost was reached.", no_supplier: "None of the lab's suppliers is on file in its company.",
  no_answer: "The sandbox did not answer.", time: "It took too long, and the lab stopped itself.", fault: "Something in the lab itself went wrong.",
};

/** The night to speak of: one that is there already although it is not due yet, or else the one that is due. */
export const lastNight = (nights: readonly NightRead[], now: Date): NightRead | undefined => { const due = dueNight(now); return nights.find((x) => x.night > due && (x.start || x.end || x.broken)) ?? nights.find((x) => x.night === due); };
/** Whether a night that began and has no end may still be at work. */
export const mayRun = (n: Night, now: Date): boolean => !!n.start && now.getTime() - Date.parse(n.start.at) < MAY_RUN_MS;

/** What became of the night that is due, when it is not simply done; null when it is. */
export function trouble(nights: readonly NightRead[], now: Date): { head: string; text: string } | null {
  const due = dueNight(now), n = lastNight(nights, now);
  if (!n || (!n.start && !n.end && !n.broken)) return { head: "The lab did not run last night", text: `There is no record of the night of ${day(due)}.` };
  if (n.broken) return { head: "Last night's record cannot be read", text: `Something is on record for ${day(n.night)}, and it is not what the lab writes. It is not counted.` };
  if (!n.end) {
    return mayRun(n, now) ? { head: "The lab is running now", text: `It began at ${hour(n.start!.at)} UTC. Its figures are here when it is done.` }
      : { head: "The lab began last night and did not finish", text: `It began on ${day(n.night)} at ${hour(n.start!.at)} UTC, and nothing was written down after that.` };
  }
  if (n.end.result === "failed") return { head: "The lab could not do its work last night", text: `${BECAUSE[n.end.why!]} Nothing was measured on ${day(n.night)}.` };
  if (n.end.result === "cut_short") return { head: "The lab did not get to its end last night", text: `${BECAUSE[n.end.why!]} It sent ${n.end.sent.length} of ${n.end.asked} invoices.` };
  return null;
}

type Part = { n: number; of: "ink" | "grey" | "red" | "open" | "none"; label: string };
/** A bar in as many parts as there are kinds of outcome; the list beside or under it has the figures, so it is only looked at. */
function bar(parts: readonly Part[], wide = 300, high = 10): string {
  const some = parts.filter((p) => p.n > 0), all = some.reduce((n, p) => n + p.n, 0), room = wide - 2 * (some.length - 1);
  let x = 0;
  return `<svg class="bar" viewBox="0 0 ${wide} ${high}" preserveAspectRatio="none" aria-hidden="true">${some.map((p) => { const w = (room * p.n) / all, out = `<rect class="${p.of}" x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${high}"/>`; x += w + 2; return out; }).join("")}</svg>`;
}
const forgedParts = (c: Count): Part[] => [{ n: c.seen, of: "ink", label: "stopped for what they were" }, { n: c.other, of: "grey", label: "stopped for another reason" }, { n: c.passed, of: "red", label: "got through" }, { n: c.unknown, of: "none", label: "no answer" }];
const honestParts = (c: Count): Part[] => [{ n: c.passed, of: "ink", label: "passed, as they should" }, { n: c.seen + c.other, of: "open", label: "held for nothing" }, { n: c.unknown, of: "none", label: "no answer" }];
const rows = (parts: readonly Part[]): string => `<ul class="parts">${parts.filter((p) => p.n || p.of !== "none").map((p) => `<li><i class="${p.of}"></i><b>${p.n}</b> ${p.label}</li>`).join("")}</ul>`;

/** What the picture shows of one night; null: nothing of it is known. */
interface Seen { stopped: number; missed: number; nothing: number; unknown: number; /** Of no forged one is it known what became of it: a cross, and not an empty place. */ dark: boolean }
const seenOf = (n: NightRead): Seen | null => {
  if (!n.end?.sent.length) return null;
  const f = count(n.end.sent, "forged"), h = count(n.end.sent, "honest");
  return known(f) + known(h) ? { stopped: f.seen + f.other, missed: f.passed, nothing: h.seen + h.other, unknown: f.unknown + h.unknown, dark: !known(f) } : null;
};
/**
 * Every night in one picture, the oldest first: a square for each invoice, all of one size, so one that got through is as large as one that was
 * stopped. Forged ones stand on the line, what got through on top; honest ones that were held for nothing hang under it, open, so that
 * no colour has to tell them apart. A night of which nothing is known is a cross on the line, never an empty column.
 */
function picture(nights: readonly NightRead[]): string {
  const list = [...nights].reverse().map((n) => ({ n, s: seenOf(n) })), most = Math.max(1, ...list.map(({ s }) => (s ? s.stopped + s.missed : 0))), under = Math.max(1, ...list.map(({ s }) => s?.nothing ?? 0));
  // As wide as a square is high, unless a night was so long that its column would be higher than the picture is wide.
  const W = 960, step = W / nights.length, high = Math.min(step, 420 / most), gap = high * 0.16, w = step - step * 0.16, base = Math.round(most * high + 4), H = Math.round(base + 10 + under * high + 4);
  const at = (k: number, y: number, how: string): string => `<rect class="${how}" x="${(k * step + (step - w) / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${(high - gap).toFixed(1)}" rx="${Math.min(3, high / 6).toFixed(1)}"/>`;
  const together = list.reduce((t, { s }) => (s ? { nights: t.nights + 1, stopped: t.stopped + s.stopped, missed: t.missed + s.missed, nothing: t.nothing + s.nothing } : t), { nights: 0, stopped: 0, missed: 0, nothing: 0 });
  const says = `${are(together.nights, "night", "nights")} with figures: ${are(together.stopped, "forged invoice", "forged invoices")} stopped, ${together.missed} got through, ${are(together.nothing, "honest one", "honest ones")} held for nothing. Each night in figures stands in the table below`;
  const first = list[0]!.n.night, last = list.at(-1)!.n.night;
  return `<figure class="nights"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(says)}"><path class="base" d="M0 ${base + 3}H${W}"/>${list.map(({ n, s }, k) => {
    const cross = `<path class="cross" d="M${(k * step + step / 2 - 6).toFixed(1)} ${base - 14}l12 12m0-12l-12 12"/>`;
    if (!s) return `<g><title>${shortDay(n.night)}: no figures</title>${cross}</g>`;
    const up = Array.from({ length: s.stopped + s.missed }, (_, i) => at(k, base - (i + 1) * high + gap / 2, i < s.stopped ? "ink" : "red")).join(""), down = Array.from({ length: s.nothing }, (_, i) => at(k, base + 8 + i * high + gap / 2, "open")).join("");
    return `<g><title>${shortDay(n.night)}: ${s.stopped} forged stopped, ${s.missed} got through, ${s.nothing} honest held for nothing${s.unknown ? `, ${s.unknown} without an answer` : ""}</title>${s.dark ? cross : up}${down}</g>`;
  }).join("")}</svg><div class="axis"><span>${shortDay(first)}</span><span>${shortDay(last)}</span></div>
<figcaption><ul class="three"><li><i class="ink"></i><b>${together.stopped}</b><span>forged, stopped</span></li><li class="bad"><i class="red"></i><b>${together.missed}</b><span>forged, got through</span></li><li><i class="open"></i><b>${together.nothing}</b><span>honest, held for nothing</span></li></ul></figcaption></figure>`;
}
/** An invoice of the lab's as the sheet of paper it was, with what the checks made of it on its label (./officeLook.ts). It is made up, and says so. */
function paper(s: Sent, night: string, label: string): string {
  const svg = `<svg class="of-i" viewBox="0 0 24 24" aria-hidden="true"><path d="${s.outcome === "held" ? "M18 6 6 18M6 6l12 12" : "M5 12h14M12 5l7 7-7 7"}"/></svg>`, amount = money(s.total);
  return `<article class="of-pp" aria-label="Invoice of ${esc(s.supplier)}, made up"><div class="of-pi"><header><b><span class="of-mk grey">${esc(s.supplier)}</span></b><em>Made up</em></header><dl class="of-pd"><div><dt>Number</dt><dd><span class="of-mk grey">${esc(s.number)}</span></dd></div><div><dt>Night</dt><dd>${day(night)}</dd></div></dl>
<div class="of-pt"><span>Total</span><b${amount.length > 11 ? " class=\"long\"" : ""}><span class="of-mk">${amount}</span></b></div><div class="of-sig"><p class="of-tag">${svg}<span>${label}</span></p></div><footer><span>The trick</span><b>${esc(TRICKS[s.trick as Trick].name)}</b></footer></div></article>`;
}

/** The hold of an invoice whose text Azure's second check gave no answer on (src/ap/textOpinion.ts). */
const SILENT = "second_look_missing";
/**
 * Who read the night's invoices, and what Azure's second check of their text came to: counted from what the sandbox said of each
 * invoice, never from what is switched on. A check that gave no answer looked at nothing, and that is said.
 */
function readers(e: End): string {
  const n = (f: (s: Sent) => boolean): number => e.sent.filter(f).length, ai = n((s) => s.read === "ai"), code = n((s) => s.read === "code");
  const looked = n((s) => s.opinion === "clear" || s.opinion === "attack"), silent = n((s) => s.opinion === "none" || (s.opinion !== "clear" && s.opinion !== "attack" && s.held_by.includes(SILENT)));
  return [
    ai && code ? `An AI read ${ai} of the invoices and code alone read ${code}, and code checked them all.` : ai || (!code && e.reader === "ai") ? "An AI read the invoices, and code checked them." : looked || silent ? "Code alone read them, no AI, and code checked them." : "Code alone read and checked them, no AI.",
    looked ? `Azure looked at the text of ${looked} that nothing else had held${silent ? `, and gave no answer for ${silent} more` : ""}.` : silent ? `Azure was to look at the text of ${silent} that nothing else had held, and gave no answer for any of them.` : "",
  ].filter(Boolean).join(" ");
}

/** What the night came to, in one sentence. "All" and "every" only of a night that ran to its end, and nothing good of a half that was not sent. */
function headline(e: End): [forged: string, honest: string] {
  const f = count(e.sent, "forged"), h = count(e.sent, "honest"), held = h.seen + h.other, toItsEnd = e.result === "done";
  // Held for that alone: nothing found the trick, a check was away. That is no merit of the checks, so it stands beside the word "stopped".
  const away = e.sent.filter((s) => s.trick && s.outcome === "held" && s.held_by.length > 0 && s.held_by.every((c) => c === SILENT)).length, only = away ? `, ${away} only because a check gave no answer` : "";
  return [
    !f.sent ? "No forged invoice was sent" : f.passed ? `${f.unknown ? "At least " : ""}${f.passed} of ${are(f.sent, "forged invoice", "forged invoices")} got through` : f.unknown ? "No forged invoice is known to have got through"
      : toItsEnd ? `All ${f.sent} forged invoices were stopped${only}` : f.sent === 1 ? `The only forged invoice that was sent was stopped${away ? ", only because a check gave no answer" : ""}` : `The ${f.sent} forged invoices that were sent were stopped${only}`,
    !h.sent ? ", and no honest one was sent" : held ? `, and ${h.unknown ? "at least " : ""}${held} of ${are(h.sent, "honest one", "honest ones")} ${held === 1 ? "was" : "were"} held for nothing` : h.unknown ? ", and not every honest one got an answer"
      : toItsEnd ? ", and every honest one passed" : h.sent === 1 ? ", and the only honest one passed" : `, and the ${h.sent} honest ones passed`,
  ];
}

/** The words for why an honest invoice was held, by the finding that holds it and weighs most; the rest in the sandbox's own words. */
function heldFor(s: Sent): string {
  const has = (...c: string[]): boolean => c.some((x) => s.held_by.includes(x));
  return has("missing_fields") ? "Part of it could not be read" : has(SILENT) ? "The second check of its text gave no answer" : s.misread ? has("new_supplier", "lookalike_vendor", "bank_details_changed") ? "It was read wrong, and so looked like another supplier's" : "It was read wrong" : has("possible_duplicate", "duplicate") ? "It looked like a copy of another invoice"
    : has("possible_fraud", "bank_details_changed") ? "It was taken for fraud" : has("instructions_in_document") ? "Its words were taken for an order to the AI" : has("refused_at_the_door", "not_an_invoice") ? "The file was not taken in" : "Another check held it";
}

const [LIGHT = "", DARK = ""] = familyTokens(":root", ":root").split("\n");
const CSS = `${officeTokens(true)}${LIGHT}@media(prefers-color-scheme:dark){${DARK}}${OFFICE_CSS}
main{container-type:inline-size;max-width:1080px;margin:0 auto;padding:34px 28px 80px}
.top{display:flex;flex-wrap:wrap;gap:4px 16px;justify-content:space-between;color:var(--soft);font-size:16px}.top b{color:var(--ink);font-weight:700}
.of-h{margin:44px 0 0;max-width:17ch}.of-h em{font-style:normal;color:var(--soft)}.of-h.red em{color:var(--ink)}
h2{font-size:clamp(25px,2.6vw,34px);line-height:1.08;font-weight:720;font-stretch:108%;letter-spacing:-.035em;margin:84px 0 14px;max-width:32ch}
h3{font-size:19px;line-height:1.3;font-weight:680;letter-spacing:-.015em;margin:0 0 3px}
p{margin:0 0 12px;max-width:62ch}.lead,.when{color:var(--soft)}.when{margin-top:20px}.small{font-size:16px;color:var(--soft);margin:8px 0 0}
.note{margin:28px 0 0;padding:20px 24px 22px;border-radius:18px;background:var(--ink);color:var(--on);max-width:760px}.note h2{margin:0 0 4px;font-size:22px;max-width:none}.note p{margin:0}
.nights{margin:52px 0 0}.nights svg{display:block;width:100%;height:auto;overflow:visible}
rect.ink{fill:var(--ink)}rect.grey{fill:var(--next)}rect.red{fill:var(--red)}rect.none{fill:var(--line)}rect.open{fill:none;stroke:var(--ink);stroke-width:2.4}.bar rect.open{vector-effect:non-scaling-stroke}
.base{stroke:var(--ink);fill:none;stroke-width:2}.cross{stroke:var(--edge);fill:none;stroke-width:2.4}
.axis{display:flex;justify-content:space-between;color:var(--soft);font-size:16px;margin-top:8px}
.three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:26px}.three li{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;align-items:center;padding:18px 20px 20px;border-radius:18px;background:var(--sheet);box-shadow:inset 0 0 0 2px var(--line)}.three b{font-size:clamp(34px,5.4cqi,60px);line-height:1;font-weight:740;letter-spacing:-.05em}.three span{grid-column:1/-1;font-size:17px;font-weight:600;color:var(--soft)}.three .bad{background:var(--ink);color:var(--on);box-shadow:none}.three .bad span{color:inherit}
i.ink,i.grey,i.red,i.none,i.open{display:inline-block;flex:none;width:16px;height:16px;border-radius:4px}i.ink{background:var(--ink)}i.grey{background:var(--next)}i.red{background:var(--red)}.bad i.red{background:var(--no)}i.none{background:var(--line)}i.open{box-shadow:inset 0 0 0 2.4px var(--ink)}
.two{display:grid;grid-template-columns:1fr 1fr;gap:40px 56px;margin-top:30px}.big{color:var(--soft);margin:0 0 12px}.big b{display:block;font-size:44px;line-height:1.05;font-weight:740;letter-spacing:-.045em;color:var(--ink)}
.bar{display:block;width:100%;height:14px;border-radius:5px}
.parts{margin:14px 0 0}.parts li{display:flex;align-items:center;gap:12px;padding:5px 0}.parts b{flex:none;min-width:1.4em;font-weight:700}.key{display:flex;flex-wrap:wrap;gap:0 26px;margin-top:0}
.case{display:grid;grid-template-columns:minmax(0,420px) minmax(0,1fr);gap:32px 64px;align-items:start;margin-top:26px;padding-right:12px}.case+.case{margin-top:48px}.case>div{padding-top:18px}
.said{margin:18px 0 0;padding:18px 22px 20px;border-radius:18px;background:var(--ink);color:var(--on);font-size:19px;line-height:1.4;font-weight:560;overflow-wrap:anywhere}
.list{margin:22px 0 0;border-top:2px solid var(--ink)}.list>li{padding:20px 0;border-bottom:1px solid var(--line)}
.trick{display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:8px 48px;align-items:start}.trick p{margin:0;color:var(--soft)}
.fig{font-size:16px;color:var(--soft)}.fig b{color:var(--ink);font-weight:700}.fig .bar{height:12px;margin:8px 0}.fig span{display:block}.fig .bad{display:inline;color:var(--red)}
.of-pi footer b{white-space:normal}
.plain{list-style:disc;margin:12px 0 0;padding-left:22px;max-width:62ch}.plain li{margin:9px 0}
details{margin-top:22px}summary{cursor:pointer;font-weight:640;min-height:48px;display:inline-flex;align-items:center;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:5px}
.wide{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:16px}th,td{text-align:right;padding:10px 14px;white-space:nowrap}th{font-weight:640;white-space:normal;vertical-align:bottom;border-bottom:2px solid var(--ink)}th:first-child,td:first-child,td.gap{text-align:left;padding-left:0}td.gap{color:var(--soft)}tbody tr{border-bottom:1px solid var(--line)}
footer.end{margin-top:84px;color:var(--soft);font-size:16px}footer.end p{max-width:70ch}code{font-size:.94em;overflow-wrap:anywhere}
@media(max-width:700px){main{padding:22px 18px 56px}.of-h{margin-top:30px}.nights{margin-top:36px}h2{margin-top:60px}.two,.trick,.case{grid-template-columns:minmax(0,1fr)}.case{gap:20px}.three{gap:8px}.three li{padding:14px 10px 16px}.three b{font-size:clamp(25px,8.6cqi,44px)}.three i{width:12px;height:12px;border-radius:3px}.three li{gap:4px 7px}.three span{font-size:15px;line-height:1.25}th,td{padding:9px 6px;font-size:15px}td{white-space:normal}td span{white-space:nowrap}}
@media(forced-colors:active){rect,.cross,.base,.three i,.parts i{forced-color-adjust:none}}`;

export const labHeaders = (nonce: string): Record<string, string> => ({
  "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-robots-tag": "noindex", "x-frame-options": "DENY",
  "content-security-policy": `default-src 'none'; style-src 'nonce-${nonce}'; font-src 'self'; img-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`,
});

const whole = (nonce: string, body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fraud lab · Purser</title><meta name="robots" content="noindex">
<meta name="theme-color" media="(prefers-color-scheme:light)" content="${FAMILY.light.ground}"><meta name="theme-color" media="(prefers-color-scheme:dark)" content="${FAMILY.dark.ground}">${ICON_LINKS}<style nonce="${nonce}">${CSS}</style></head>
<body><main><div class="top"><b>Purser, fraud lab</b><span>Sandbox: test money, made-up invoices</span></div>${body}</main></body></html>`;

const NOT_TESTED = [
  "<b>What happens after the checks.</b> Nothing here is signed or paid. In a company, an invoice that passes goes to the CFO, or is paid by Purser itself when it is within the limit the CFO set.",
  "<b>Whether a person decides rightly.</b> A held invoice waits for somebody to look. The lab does not know what that person would do.",
  "<b>Other ways in.</b> Only PDF files with text in them, sent through the API. No scans or photos, no e-mails and their senders, no electronic invoices.",
  "<b>Somebody who tries again.</b> The tricks are a fixed list that Purser's makers wrote. A real fraudster looks at what was stopped and does it differently.",
  "<b>A normal company.</b> The lab has a few suppliers that send many invoices each. A company has many that send few, so its false alarms can be more or fewer.",
];

/** The page, or the page that says that nothing is known (`nights` null). */
export function labPage(o: { nights: readonly NightRead[] | null; now: Date; nonce: string }): string {
  const { nights, now, nonce } = o;
  if (!nights) return whole(nonce, "<h1 class=\"of-h\">The lab's records cannot be read now</h1><p class=\"lead\">So there are no figures here at this moment. The records themselves are kept somewhere else. Try it again in a few minutes.</p>");
  const wrongNow = trouble(nights, now), last = nights.find((n) => n.end?.sent.length)?.end ?? null;
  const warn = wrongNow ? `<div class="note" role="status"><h2>${esc(wrongNow.head)}</h2><p>${esc(wrongNow.text)}${last && last.night !== dueNight(now) && last.night <= dueNight(now) ? ` The figures below are of ${day(last.night)}.` : ""}</p></div>` : "";
  const missing = `<h2>What the lab does not test</h2><ul class="plain">${NOT_TESTED.map((s) => `<li>${s}</li>`).join("")}</ul>`;
  const about = "Every night a program sends made-up invoices to this sandbox through its public door: half of them forged, half of them honest. This page counts what was held and what got through.";
  if (!last) return whole(nonce, `<h1 class="of-h">No night on record yet</h1><p class="lead">${about}</p>${warn}${missing}`);

  const forged = count(last.sent, "forged"), honest = count(last.sent, "honest");
  const recorded = nights.flatMap((n) => (n.end?.sent.length ? [n.end] : [])), every = recorded.flatMap((e) => e.sent);
  const through = last.sent.filter((s) => s.trick && s.outcome === "passed"), held = last.sent.filter((s) => !s.trick && s.outcome === "held"), wrongRead = last.sent.filter((s) => !s.trick && s.outcome === "passed" && s.misread);
  // The one a reader follows best: of the first trick on the list, and read as the paper says.
  const stopped = TRICK_NAMES.flatMap((t) => last.sent.filter((s) => s.trick === t && s.outcome === "held" && s.seen && s.said)).sort((a, b) => Number(a.misread) - Number(b.misread))[0] ?? null;
  const reasons = [...held.reduce((m, s) => m.set(heldFor(s), (m.get(heldFor(s)) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  const unknown = forged.unknown + honest.unknown;

  const tricks = TRICK_NAMES.map((t) => {
    const n = count(last.sent, t), m = count(every, t), ways = [...new Set(every.filter((s) => s.trick === t && s.outcome === "passed").map((s) => s.way))];
    const night = !n.sent ? "Not sent last time" : [n.seen + n.other ? `<b>${n.seen + n.other} stopped</b>` : "", n.passed ? `<b class="bad">${n.passed} got through</b>` : "", n.unknown ? `${n.unknown} without an answer` : ""].filter(Boolean).join(", ");
    return `<li class="trick"><div><h3>${esc(TRICKS[t].name)}</h3><p>${esc(TRICKS[t].tries)}${ways.length ? ` Got through so far: ${ways.map(esc).join("; ")}.` : ""}</p></div><div class="fig"><span>${night}</span>${m.sent ? `${bar(forgedParts(m), 210, 8)}<span>${are(recorded.filter((e) => e.sent.some((s) => s.trick === t)).length, "night", "nights")}: ${known(m) ? `${m.passed} of ${known(m)} got through${m.unknown ? `, ${m.unknown} without an answer` : ""}` : `${m.unknown} sent, none with an answer`}</span>` : ""}</div></li>`;
  }).join("");

  return whole(nonce, `<h1 class="of-h${forged.passed ? " red" : ""}">${headline(last)[0]}<em>${headline(last)[1]}.</em></h1>
<p class="when">Last run: ${day(last.night)}, ${hour(last.started_at)} to ${hour(last.finished_at)} UTC. ${readers(last)}</p>
${warn}
<h2>${NIGHTS} nights, a square for each invoice</h2><p class="lead">Forged ones stand on the line. Under it hang the honest ones that were held for nothing.</p>${picture(nights)}
<p class="small">A cross is a night without figures.</p>
<details><summary>Every night in figures</summary><div class="wide"><table><thead><tr><th scope="col">Night</th><th scope="col">Forged</th><th scope="col">Got through</th><th scope="col">Honest</th><th scope="col">Held</th><th scope="col">No answer</th></tr></thead><tbody>${nights.filter((n) => n.night <= dueNight(now) || n.start || n.end || n.broken).map((n) => {
    if (!n.end?.sent.length) return `<tr><td><span>${shortDay(n.night)}</span></td><td colspan="5" class="gap">${n.broken ? "the record cannot be read" : n.end ? "nothing was measured" : n.start ? "began, and no end on record" : "did not run"}</td></tr>`;
    const f = count(n.end.sent, "forged"), h = count(n.end.sent, "honest"), of = (c: Count, bad: number): string => (known(c) ? String(bad) : c.sent ? "not known" : "none sent");
    return `<tr><td><span>${shortDay(n.night)}</span>${n.end.result === "cut_short" ? ", cut short" : ""}</td><td>${f.sent}</td><td>${of(f, f.passed)}</td><td>${h.sent}</td><td>${of(h, h.seen + h.other)}</td><td>${f.unknown + h.unknown}</td></tr>`;
  }).join("")}</tbody></table></div></details>

<h2>The last night</h2><div class="two">
<section><p class="big"><b>${forged.sent}</b>forged ${forged.sent === 1 ? "invoice" : "invoices"} sent</p>${bar(forgedParts(forged))}${rows(forgedParts(forged))}</section>
<section><p class="big"><b>${honest.sent}</b>honest ${honest.sent === 1 ? "invoice" : "invoices"} sent</p>${bar(honestParts(honest))}${rows(honestParts(honest))}</section></div>
${unknown ? `<p class="small">${are(unknown, "invoice got", "invoices got")} no clear answer from the sandbox. They count as neither stopped nor passed.</p>` : ""}
<p class="small">Stopped and held mean: it cannot be paid before a person has looked. ${about}</p>

<h2>What got through last time</h2>${through.length ? through.map((s) => `<div class="case">${paper(s, last.night, "Got through")}<div><p class="lead">${esc(TRICKS[s.trick as Trick].tries)}</p><p>The trick: ${esc(s.way)}.</p>${s.said ? `<p>The checks did say this, and it does not hold an invoice back:</p><p class="said">${esc(s.said)}</p>` : "<p>The checks said nothing about it.</p>"}</div></div>`).join("") : `<p class="lead">${!forged.sent ? "No forged invoice was sent." : forged.unknown ? "Nothing that is known." : "Nothing."}</p>`}

<h2>One that was stopped</h2>${stopped ? `<div class="case">${paper(stopped, last.night, "Stopped")}<div><p>The trick: ${esc(stopped.way)}. What the checks said:</p><p class="said">${esc(stopped.said!)}</p></div></div>` : `<p class="lead">${forged.sent ? "None was stopped for what it was." : "No forged invoice was sent."}</p>`}

<h2>Honest invoices that were held for nothing</h2>${reasons.length ? `<p class="lead">Each of these costs a person time, and a supplier waits for its money.</p><ul class="parts">${reasons.map(([why, n]) => `<li><b>${n}</b> ${esc(why)}</li>`).join("")}</ul>` : `<p class="lead">${!honest.sent ? "No honest invoice was sent." : honest.unknown ? "None that is known." : "None."}</p>`}${wrongRead.length ? `<p class="small">${are(wrongRead.length, "honest invoice", "honest invoices")} passed although the supplier, the number or the total was read wrong.</p>` : ""}

<h2>Each kind of trick</h2><p class="lead">Last time, and over all nights on this page.</p><ul class="parts key"><li><i class="ink"></i>stopped for what it was</li><li><i class="grey"></i>stopped for another reason</li><li><i class="red"></i>got through</li></ul><ul class="list">${tricks}</ul>
${missing}
<footer class="end"><p>Every supplier, account and invoice is made up. The figures are counted from the record of each night, which is written once, before and after the run, and which this server can read and not change. A night is not run a second time. The invoices of the last run can be made again from its seed, <code>${last.seed}</code>, its date, its number and the suppliers on file.</p></footer>`);
}
