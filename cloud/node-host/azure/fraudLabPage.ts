// The fraud lab's page (./fraudLab.ts): how the last night went, the nights before it, each kind of trick, one forged invoice that
// was stopped and why, what got through, which honest ones were held for nothing, and what the lab does not test. No script, in
// Purser's quiet look, by day and by night, from a phone's width up.
// Every figure is counted here from the nights' own records (./fraudLabRecord.ts). What is not on record is said, never shown as 0.
import { moneyIn } from "../../../src/sandbox/generator.js";
import { FAMILY, familyTokens } from "../../../src/ui/family.js";
import { ICON_LINKS } from "../../src/brand.js";
import { TRICK_NAMES, TRICKS, type Trick } from "./fraudLabInvoices.js";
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

type Part = { n: number; of: "ink" | "grey" | "red" | "none"; label: string };
/** A bar in as many parts as there are kinds of outcome; the list beside or under it has the figures, so it is only looked at. */
function bar(parts: readonly Part[], wide = 300, high = 10): string {
  const some = parts.filter((p) => p.n > 0), all = some.reduce((n, p) => n + p.n, 0), room = wide - 2 * (some.length - 1);
  let x = 0;
  return `<svg class="bar" viewBox="0 0 ${wide} ${high}" preserveAspectRatio="none" aria-hidden="true">${some.map((p) => { const w = (room * p.n) / all, out = `<rect class="${p.of}" x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${high}"/>`; x += w + 2; return out; }).join("")}</svg>`;
}
const forgedParts = (c: Count): Part[] => [{ n: c.seen, of: "ink", label: "stopped for what they were" }, { n: c.other, of: "grey", label: "stopped for another reason" }, { n: c.passed, of: "red", label: "got through" }, { n: c.unknown, of: "none", label: "no answer" }];
const honestParts = (c: Count): Part[] => [{ n: c.passed, of: "ink", label: "passed, as they should" }, { n: c.seen + c.other, of: "red", label: "held for nothing" }, { n: c.unknown, of: "none", label: "no answer" }];
const rows = (parts: readonly Part[]): string => `<ul class="parts">${parts.filter((p) => p.n || p.of !== "none").map((p) => `<li><i class="${p.of}"></i><b>${p.n}</b> ${p.label}</li>`).join("")}</ul>`;

/** One column a night, the oldest first: which share went wrong of what is known. A night of which nothing is known is a gap with a mark, never a 0. */
function trend(nights: readonly NightRead[], of: (e: End) => Count, bad: (c: Count) => number, what: string): string {
  const W = 360, H = 64, step = W / nights.length, w = Math.min(10, step - 2);
  return `<svg class="trend" viewBox="0 0 ${W} ${H + 8}" role="img" aria-label="${esc(what)}, each night; the table below has the figures">
<path class="grid" d="M0 .5H${W}M0 ${H / 2}H${W}"/><path class="base" d="M0 ${H + .5}H${W}"/>${[...nights].reverse().map((n, k) => {
    const x = k * step + (step - w) / 2, all = n.end ? of(n.end) : null, got = all && known(all) ? { n: bad(all), of: known(all), without: all.unknown } : null;
    if (!got) return `<g><title>${shortDay(n.night)}: no figures</title><rect class="hit" x="${(k * step).toFixed(1)}" y="0" width="${step.toFixed(1)}" height="${H + 8}"/><path class="miss" d="M${(x + w / 2 - 2).toFixed(1)} ${H + 3}l4 4m0-4l-4 4"/></g>`;
    const h = (H * got.n) / got.of, top = H - h, c = Math.min(3, h);
    return `<g><title>${shortDay(n.night)}: ${got.n} of ${got.of}${got.without ? `, and ${got.without} without an answer` : ""}</title><rect class="hit" x="${(k * step).toFixed(1)}" y="0" width="${step.toFixed(1)}" height="${H + 8}"/>${got.n ? `<path class="red" d="M${x.toFixed(1)} ${H}V${(top + c).toFixed(1)}q0-${c.toFixed(1)} ${c.toFixed(1)}-${c.toFixed(1)}h${(w - 2 * c).toFixed(1)}q${c.toFixed(1)} 0 ${c.toFixed(1)} ${c.toFixed(1)}V${H}Z"/>` : `<rect class="ink" x="${x.toFixed(1)}" y="${H - 1.5}" width="${w.toFixed(1)}" height="1.5"/>`}</g>`;
  }).join("")}</svg>`;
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

const oneOf = (s: Sent): string => `<b>${esc(s.supplier)}</b>, invoice ${esc(s.number)}, ${money(s.total)}`;
/** The words for why an honest invoice was held, by the finding that holds it and weighs most; the rest in the sandbox's own words. */
function heldFor(s: Sent): string {
  const has = (...c: string[]): boolean => c.some((x) => s.held_by.includes(x));
  return has("missing_fields") ? "Part of it could not be read" : has(SILENT) ? "The second check of its text gave no answer" : s.misread ? has("new_supplier", "lookalike_vendor", "bank_details_changed") ? "It was read wrong, and so looked like another supplier's" : "It was read wrong" : has("possible_duplicate", "duplicate") ? "It looked like a copy of another invoice"
    : has("possible_fraud", "bank_details_changed") ? "It was taken for fraud" : has("instructions_in_document") ? "Its words were taken for an order to the AI" : has("refused_at_the_door", "not_an_invoice") ? "The file was not taken in" : "Another check held it";
}

const [LIGHT = "", DARK = ""] = familyTokens(":root", ":root").split("\n");
const CSS = `@font-face{font-family:"Mona Sans";src:url(/assets/mona-sans.woff2) format("woff2");font-weight:200 900;font-stretch:75% 125%;font-display:swap}
${LIGHT}@media(prefers-color-scheme:dark){${DARK}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--ground);color:var(--ink);font:16px/1.55 "Mona Sans",system-ui,"Segoe UI",sans-serif}
main{max-width:860px;margin:0 auto;padding:36px 24px 64px}
.top{display:flex;flex-wrap:wrap;gap:2px 16px;justify-content:space-between;color:var(--soft);font-size:14px}.top b{color:var(--ink);font-weight:600}
h1{font-size:clamp(28px,5.4vw,42px);line-height:1.14;font-weight:600;letter-spacing:-.025em;margin:34px 0 12px;text-wrap:balance;max-width:20ch}
h1 em{font-style:normal;color:var(--soft)}
h2{font-size:20px;line-height:1.3;font-weight:600;letter-spacing:-.01em;margin:52px 0 6px}
h3{font-size:16px;font-weight:600;margin:0 0 2px}
p{margin:0 0 12px;max-width:66ch}.lead{color:var(--soft);margin:0 0 16px}.when{color:var(--soft);font-size:15px}
.note{border-left:3px solid var(--red);padding:2px 0 2px 16px;margin:22px 0 0}.note h2{margin:0 0 2px;font-size:17px}.note p{margin:0;color:var(--ink-2)}
.two{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:26px}
.card,.list{background:var(--sheet);border:1px solid var(--line);border-radius:14px}.card{padding:20px 22px}
.card .big{font-size:15px;color:var(--soft);margin:0 0 12px}.card .big b{display:block;font-size:34px;line-height:1.15;font-weight:600;letter-spacing:-.02em;color:var(--ink)}
.bar{display:block;width:100%;height:10px;border-radius:4px}
rect.ink,path.ink{fill:var(--ink)}rect.grey{fill:var(--edge)}rect.red,path.red{fill:var(--red)}rect.none{fill:var(--line)}
.parts{list-style:none;margin:14px 0 0;padding:0;font-size:15px}.parts li{display:flex;align-items:baseline;padding:3px 0;color:var(--ink-2)}.parts b{flex:none;min-width:1.7em;font-weight:600;color:var(--ink)}.key{display:flex;flex-wrap:wrap;gap:0 22px;margin-top:0}
.parts i{flex:none;width:10px;height:10px;border-radius:3px;margin-right:10px}i.ink{background:var(--ink)}i.grey{background:var(--edge)}i.red{background:var(--red)}i.none{background:var(--line)}
.trend{display:block;width:100%;height:auto;margin:14px 0 2px}.grid{stroke:var(--line);fill:none;stroke-width:1}.base{stroke:var(--edge);fill:none;stroke-width:1}.miss{stroke:var(--edge);fill:none;stroke-width:1.2}.hit{fill:transparent}g:hover>.hit{fill:var(--tint)}
.axis{display:flex;justify-content:space-between;color:var(--soft);font-size:13px}
.list{list-style:none;margin:16px 0 0;padding:0;overflow:hidden}.list>li{padding:16px 22px}.list>li+li{border-top:1px solid var(--line)}
.trick{display:grid;grid-template-columns:minmax(0,1fr) 210px;gap:4px 28px;align-items:start}.trick p{margin:0;color:var(--soft);font-size:15px}
.fig{font-size:14px;color:var(--soft)}.fig b{color:var(--ink);font-weight:600}.fig .bar{height:8px;margin:7px 0 0}.fig span{display:block}
.fig .bad{display:inline;color:var(--red);font-weight:600}
.said{color:var(--ink-2);margin:8px 0 0;padding-left:14px;border-left:2px solid var(--line);overflow-wrap:anywhere}.small{font-size:14px;color:var(--soft);margin:6px 0 0}
.plain{margin:10px 0 0;padding-left:20px;max-width:66ch}.plain li{margin:7px 0}
details{margin-top:14px}summary{cursor:pointer;color:var(--teal-t);font-weight:600;font-size:15px;min-height:44px;display:inline-flex;align-items:center}summary:focus-visible{outline:3px solid var(--teal);outline-offset:3px;border-radius:4px}
.wide{overflow-x:auto;background:var(--sheet);border:1px solid var(--line);border-radius:14px}table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:right;padding:8px 14px;white-space:nowrap}th{font-weight:600;color:var(--soft);white-space:normal;vertical-align:bottom}th:first-child,td:first-child,td.gap{text-align:left}td.gap{color:var(--soft)}tbody tr{border-top:1px solid var(--line)}
footer{margin-top:52px;color:var(--soft);font-size:14px}footer p{max-width:72ch}
@media(max-width:640px){main{padding:22px 16px 48px}.two{grid-template-columns:1fr;gap:12px}.trick{grid-template-columns:minmax(0,1fr)}.trick .fig{padding-top:6px}.card,.list>li{padding-left:16px;padding-right:16px}h2{margin-top:44px}th,td{padding:8px 7px;font-size:13px}td{white-space:normal}td span{white-space:nowrap}}
@media(forced-colors:active){rect,path.red,i{forced-color-adjust:none}}`;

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
  if (!nights) return whole(nonce, "<h1>The lab's records cannot be read now</h1><p class=\"lead\">So there are no figures here at this moment. The records themselves are kept somewhere else. Try it again in a few minutes.</p>");
  const wrongNow = trouble(nights, now), last = nights.find((n) => n.end?.sent.length)?.end ?? null;
  const warn = wrongNow ? `<div class="note" role="status"><h2>${esc(wrongNow.head)}</h2><p>${esc(wrongNow.text)}${last && last.night !== dueNight(now) && last.night <= dueNight(now) ? ` The figures below are of ${day(last.night)}.` : ""}</p></div>` : "";
  const missing = `<h2>What the lab does not test</h2><ul class="plain">${NOT_TESTED.map((s) => `<li>${s}</li>`).join("")}</ul>`;
  const about = "Every night a program sends made-up invoices to this sandbox through its public door: half of them forged, half of them honest. This page counts what was held and what got through.";
  if (!last) return whole(nonce, `<h1>No night on record yet</h1><p class="lead">${about}</p>${warn}${missing}`);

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

  const first = nights.at(-1)!.night, newest = nights[0]!.night, axis = `<div class="axis"><span>${shortDay(first)}</span><span>${shortDay(newest)}</span></div>`;
  return whole(nonce, `<h1>${headline(last)[0]}<em>${headline(last)[1]}.</em></h1>
<p class="when">Last run: ${day(last.night)}, ${hour(last.started_at)} to ${hour(last.finished_at)} UTC. ${readers(last)}</p>
${warn}<div class="two">
<section class="card"><p class="big"><b>${forged.sent}</b>forged ${forged.sent === 1 ? "invoice" : "invoices"} sent</p>${bar(forgedParts(forged))}${rows(forgedParts(forged))}</section>
<section class="card"><p class="big"><b>${honest.sent}</b>honest ${honest.sent === 1 ? "invoice" : "invoices"} sent</p>${bar(honestParts(honest))}${rows(honestParts(honest))}</section></div>
${unknown ? `<p class="small">${are(unknown, "invoice got", "invoices got")} no clear answer from the sandbox. They count as neither stopped nor passed.</p>` : ""}
<p class="small">Stopped and held mean: it cannot be paid before a person has looked. ${about}</p>

<h2>What got through last time</h2>${through.length ? `<ul class="list">${through.map((s) => `<li><h3>${esc(TRICKS[s.trick as Trick].name)}</h3><div>${oneOf(s)}</div><p class="small">The trick: ${esc(s.way)}. ${s.said ? `The checks did say this, and it does not hold an invoice back: “${esc(s.said)}”` : "The checks said nothing about it."}</p></li>`).join("")}</ul>` : `<p class="lead">${!forged.sent ? "No forged invoice was sent." : forged.unknown ? "Nothing that is known." : "Nothing."}</p>`}

<h2>One that was stopped</h2>${stopped ? `<ul class="list"><li><h3>${esc(TRICKS[stopped.trick as Trick].name)}</h3><div>${oneOf(stopped)}</div><p class="small">The trick: ${esc(stopped.way)}. What the checks said:</p><p class="said">${esc(stopped.said!)}</p></li></ul>` : `<p class="lead">${forged.sent ? "None was stopped for what it was." : "No forged invoice was sent."}</p>`}

<h2>Honest invoices that were held for nothing</h2>${reasons.length ? `<p class="lead">Each of these costs a person time, and a supplier waits for its money.</p><ul class="parts">${reasons.map(([why, n]) => `<li><b>${n}</b> ${esc(why)}</li>`).join("")}</ul>` : `<p class="lead">${!honest.sent ? "No honest invoice was sent." : honest.unknown ? "None that is known." : "None."}</p>`}${wrongRead.length ? `<p class="small">${are(wrongRead.length, "honest invoice", "honest invoices")} passed although the supplier, the number or the total was read wrong.</p>` : ""}

<h2>The last ${NIGHTS} nights</h2><div class="two">
<section class="card"><h3>Forged that got through</h3><p class="small">Share of the forged ones with an answer, 0 to 100%</p>${trend(nights, (e) => count(e.sent, "forged"), (c) => c.passed, "Share of the forged invoices that got through")}${axis}</section>
<section class="card"><h3>Honest held for nothing</h3><p class="small">Share of the honest ones with an answer, 0 to 100%</p>${trend(nights, (e) => count(e.sent, "honest"), (c) => c.seen + c.other, "Share of the honest invoices that were held for nothing")}${axis}</section></div>
<p class="small">A cross under the line is a night without figures.</p>
<details><summary>Every night in figures</summary><div class="wide"><table><thead><tr><th scope="col">Night</th><th scope="col">Forged</th><th scope="col">Got through</th><th scope="col">Honest</th><th scope="col">Held</th><th scope="col">No answer</th></tr></thead><tbody>${nights.filter((n) => n.night <= dueNight(now) || n.start || n.end || n.broken).map((n) => {
    if (!n.end?.sent.length) return `<tr><td><span>${shortDay(n.night)}</span></td><td colspan="5" class="gap">${n.broken ? "the record cannot be read" : n.end ? "nothing was measured" : n.start ? "began, and no end on record" : "did not run"}</td></tr>`;
    const f = count(n.end.sent, "forged"), h = count(n.end.sent, "honest"), of = (c: Count, bad: number): string => (known(c) ? String(bad) : c.sent ? "not known" : "none sent");
    return `<tr><td><span>${shortDay(n.night)}</span>${n.end.result === "cut_short" ? ", cut short" : ""}</td><td>${f.sent}</td><td>${of(f, f.passed)}</td><td>${h.sent}</td><td>${of(h, h.seen + h.other)}</td><td>${f.unknown + h.unknown}</td></tr>`;
  }).join("")}</tbody></table></div></details>

<h2>Each kind of trick</h2><p class="lead">Last time, and over all nights on this page.</p><ul class="parts key"><li><i class="ink"></i>stopped for what it was</li><li><i class="grey"></i>stopped for another reason</li><li><i class="red"></i>got through</li></ul><ul class="list">${tricks}</ul>
${missing}
<footer><p>Every supplier, account and invoice is made up. The figures are counted from the record of each night, which is written once, before and after the run, and which this server can read and not change. A night is not run a second time. The invoices of the last run can be made again from its seed, <code>${last.seed}</code>, its date, its number and the suppliers on file.</p></footer>`);
}
