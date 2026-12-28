// The end report on paper (28 Dec 2026): the figures of ./endReport.ts in the words of the page (./consoleReport.ts), for a
// colleague or an accountant. One page when the invoices fit under the figures, two when they do not, never three: what does
// not fit is counted and said. Set on the pilot's own paper (./keepsPage.ts): white A4, our letters, tagged.
//
// Pure: no I/O. The same figures, the same file. A figure no record holds is a dash. No price of Purser's is on it: none is set.
import { REPORT_WORDS } from "./consoleReport.js";
import { TODAY_WORDS } from "./consoleToday.js";
import type { EndFacts, EndRow } from "./endReport.js";
import { PAID } from "./keepsFacts.js";
import { even, KeepSheet, LINE, PAGE, SOFT } from "./keepsPage.js";
import { amountOf, amountsOf, day } from "./keepsWords.js";
import { clip, grouped, INK, safe, savedHeadline, wrap, type Lang, type Type } from "./savingsPdf.js";

const { l: L, r: R, foot: FOOT } = PAGE, ALARM = "#971d06", ROW = 17;
const BODY: Type = { size: 10.5 }, SMALL: Type = { size: 8.5, color: SOFT }, H2: Type = { size: 15, cut: "strong", track: -8 }, CELL: Type = { size: 9.2 }, HEAD: Type = { size: 8.5, cut: "strong" };
const W = {
  en: { made: "Made {day}, from Purser's own records.", supplier: "Supplier", how: "How it ended", amount: "Amount", checked: "Checked in", work: "Purser's work", waited: "Waited for you", tokens: "Tokens", cost: "Claude", cut: "{n} more invoices are counted above and listed in Purser.", page: "Page {n} of {of}", no_name: "Your company" },
  nl: { made: "Gemaakt op {day}, uit de eigen gegevens van Purser.", supplier: "Leverancier", how: "Hoe het afliep", amount: "Bedrag", checked: "Controle", work: "Werk van Purser", waited: "Wachtte op jou", tokens: "Tokens", cost: "Claude", cut: "Nog {n} facturen zijn hierboven geteld en staan in Purser.", page: "Pagina {n} van {of}", no_name: "Je bedrijf" },
} as const;
const fill = (t: string, v: Record<string, string | number>): string => t.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));

/** How long, in the largest unit that says it: the page's own rule (./consoleReport.ts rpLasts). */
export function lastsOf(ms: number, lang: Lang): string {
  const nl = lang === "nl", s = Math.round(ms / 1000);
  if (ms < 9950) { const x = (Math.max(ms, ms ? 50 : 0) / 1000).toFixed(1).replace(/\.0$/, ""); return `${nl ? x.replace(".", ",") : x} s`; }
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`;
  const m = Math.round(ms / 60_000);
  return m < 2880 ? `${Math.floor(m / 60)}${nl ? " u" : " h"}${m % 60 ? ` ${m % 60} min` : ""}` : `${Math.round(ms / 86_400_000)}${nl ? " dagen" : " days"}`;
}
/** Millionths of a dollar, rounded up: the page's own rule (rpUsd). */
export function usdOf(m: number, lang: Lang): string {
  const d = m >= 1e6 ? 2 : 4, s = m ? (Math.ceil(m / 10 ** (6 - d)) / 10 ** d).toFixed(d) : "0";
  return `$${lang === "nl" ? s.replace(".", ",") : s}`;
}
/** The whole of it in one sentence: the page's own rule (rpSays). */
export function saysOf(f: Pick<EndFacts, "ended" | "invoices">, lang: Lang): string {
  const w = REPORT_WORDS[lang], e = f.ended, n = f.invoices.total;
  const xs = [e.alone ? fill(w.alone, { n: e.alone }) : "", e.signed ? fill(w.signed, { n: e.signed }) : "", e.stopped ? fill(e.stopped === 1 ? w.stopped1 : w.stopped, { n: e.stopped }) : "", e.waiting ? fill(e.waiting === 1 ? w.waiting1 : w.waiting, { n: e.waiting }) : ""].filter(Boolean);
  const l = xs.length > 1 ? `${xs.slice(0, -1).join(", ")} ${w.and} ${xs.at(-1)!}` : xs[0] ?? "";
  return `${fill(n === 1 ? w.n1 : w.n, { n: grouped(n, lang) })} ${l ? `${l[0]!.toUpperCase()}${l.slice(1)}.` : w.nothing}`;
}
/** What became of one invoice, in the page's words, and why it was held, when it was. */
const endOf = (r: EndRow, lang: Lang): string => { const w = REPORT_WORDS[lang]; return r.how === "alone" ? w.s_alone : r.how === "signed" ? w.s_signed : w[`e_${r.how}`]; };
const whyOf = (r: EndRow, lang: Lang): string => (r.why ? `${(TODAY_WORDS[lang] as unknown as Record<string, string>)[r.why]?.replace("{id}", r.of) ?? ""}.` : "").replace(/^\.$/, "");
const tall = (r: EndRow): number => (r.why ? ROW + 11 : ROW);

export async function endReportPdf(f: EndFacts, lang: Lang): Promise<Buffer> {
  const w = REPORT_WORDS[lang], x = W[lang], named = safe(f.company, 80), company = /[\p{L}\p{N}]/u.test(named) ? named : x.no_name, n = (v: number) => grouped(v, lang);
  let s = new KeepSheet(`${w.t}: ${company}`, lang, new Date(f.as_of)), page = 0, pages = 1;
  const start = (): void => {
    s.page(); page++;
    s.deco(() => {
      s.feather(L - 2, 40, 16); s.text("Purser", L + 19, 52.5, { size: 12.5, cut: "strong", track: -8 });
      s.text(clip(company, 260, SMALL), R, 52.5, { ...SMALL, align: "right" });
      s.text(`${w.t} · ${w.s_test}`, L, FOOT, SMALL); s.text(fill(x.page, { n: page, of: pages }), R, FOOT, { ...SMALL, align: "right" });
    });
  };
  /** Figures beside each other, each with what it is and one small line. */
  const figures = (y: number, list: readonly { v: string; label: string; small?: string }[], slots: number): number => {
    const width = (R - L) / slots; let low = y;
    list.forEach((g, i) => { const at = L + i * width, V: Type = { size: 21, cut: "strong", track: -22 }; s.say("P", () => { s.text(`${g.v} `, at, y, V); const ls = wrap(g.label, width - 16, BODY); s.lines(ls, at, y + 16, BODY, 13); let end = y + 16 + (ls.length - 1) * 13; if (g.small) { const t = wrap(g.small, width - 16, SMALL); s.lines(t, at, end + 13, SMALL, 11); end += 13 + (t.length - 1) * 11; } low = Math.max(low, end); }); });
    return low;
  };
  const heading = (t: string, y: number): number => { s.deco(() => s.rule(L, R, y - 24, .4, LINE)); return s.para(t, L, y, R - L, H2, 18, "H2"); };
  const note = (t: string, y: number): number => (t ? s.para(t, L, y, R - L, { size: 9.5, color: SOFT }, 13) : y - 13);

  /** Everything but the list; answers where it ends. */
  const summary = (): number => {
    start();
    const HERO: Type = { size: 25, cut: "strong", track: -20 }, lines = even(saysOf(f, lang), R - L, HERO);
    s.say("H1", () => { s.lines(lines, L - 1, 98, HERO, 30); });
    let y = 98 + (lines.length - 1) * 30;
    const I = f.invoices, kinds = [I.practice ? fill(I.practice === 1 ? w.s_prac1 : w.s_prac, { n: I.practice }) : "", I.own ? fill(I.own === 1 ? w.s_own1 : w.s_own, { n: I.own }) : ""].filter(Boolean).join(", ");
    y = note([fill(x.made, { day: day(f.as_of, lang) }), I.total ? `${kinds}.` : w.none_p, `${w.s_test}.`, I.credits ? fill(I.credits === 1 ? w.credits1 : w.credits, { n: I.credits }) : "", I.partial ? fill(w.part, { n: n(I.total) }) : ""].filter(Boolean).join(" "), y + 22);
    const money = ([[w.s_paid, f.paid, INK], [w.s_stopped, f.stopped, ALARM]] as const).filter(([, m]) => m.n);
    if (money.length) y += 6;
    for (const [label, m, color] of money) { y += 18; s.say("P", () => { s.text(`${label} `, L, y, { ...BODY, color }); s.text(amountsOf(m.cents, lang).join(" · "), L + 110, y, { ...BODY, cut: "strong", tab: true, color }); }); }
    if (!I.total) return y;

    const T = f.time, C = f.claude, S = f.saved, took = (t: typeof T.checked, label: string, small?: string) => (t ? [{ v: lastsOf(t.middle_ms, lang), label, small: small ?? fill(w.quick, { x: lastsOf(t.quickest_ms, lang) }) }] : []);
    y = heading(w.time_h, y + 48);
    const times = [...took(T.checked, w.t_checked), ...took(T.paid, w.t_paid), ...took(T.waited, w.t_waited, w.t_own)];
    if (times.length) y = figures(y + 28, times, 3);
    y = note([times.length ? w.mid : "", T.unknown ? fill(T.unknown === 1 ? w.unknown1 : w.unknown, { n: T.unknown }) : ""].filter(Boolean).join(" "), y + 20);

    y = heading(w.ai_h, y + 46);
    if (C.calls) {
      y = figures(y + 28, [{ v: usdOf(C.cost_usd_micros, lang), label: w.total, ...(C.each_usd_micros === null ? {} : { small: `${usdOf(C.each_usd_micros, lang)} ${w.each}` }) }, { v: n(C.input), label: w.in }, { v: n(C.output), label: w.out }, { v: n(C.calls), label: C.calls === 1 ? w.calls1 : w.calls }], 4);
      y = note([fill(w.ai_p, { day: day(`${C.prices_read}T12:00:00Z`, lang) }), C.rest.calls ? fill(C.rest.calls === 1 ? w.rest1 : w.rest, { n: n(C.rest.calls) }) : "", C.partial ? w.ai_part : ""].filter(Boolean).join(" "), y + 20);
    } else y = note(w.ai_no, y + 18);

    // Only from the company's own two answers; without them it is not on the paper at all.
    const mins = (m: number) => { const h = savedHeadline(m, lang); return `${h.figure} ${h.unit}`.trim(); }, saves = [S.month_minutes !== null ? { v: mins(S.month_minutes), label: w.save_month } : null, S.own_minutes !== null ? { v: mins(S.own_minutes), label: w.save_own } : null, S.practice_minutes !== null ? { v: mins(S.practice_minutes), label: w.save_prac } : null].filter((v) => v !== null);
    if (S.told && saves.length) {
      y = figures(heading(w.save_h, y + 46) + 28, saves, 3);
      y = note([fill(w.save_p, { m: String(S.by_hand_minutes).replace(".", lang === "nl" ? "," : ".") }), w.save_sign, S.month_minutes === null ? w.save_no : ""].filter(Boolean).join(" "), y + 20);
    }
    return y;
  };

  // The columns, from the right: what Claude cost, its tokens, the wait, the work, the checks, the amount.
  const COL = { cost: R, tokens: R - 44, waited: R - 86, work: R - 143, checked: R - 189, amount: R - 244 }, HOW = L + 94, AMOUNT_W = 51;
  const list = (rows: readonly EndRow[], top: number, left: number): void => {
    let y = heading(w.list_h, top) + 22;
    const t = (ms: number | null) => (ms === null ? "–" : lastsOf(ms, lang)), figure = (v: string, at: number, o: Type = {} as Type) => s.say("TD", () => { s.text(v, at, y, { ...CELL, tab: true, align: "right", ...o }); });
    s.within("Table", () => {
      s.within("TR", () => {
        const head = (v: string, at: number, right = true) => s.say("TH", () => { const ls = wrap(v, right ? 52 : 90, HEAD); ls.forEach((l, i) => s.text(l, at, y - (ls.length - 1 - i) * 10, { ...HEAD, align: right ? "right" : "left" })); }, { scope: "Column" });
        head(x.supplier, L, false); head(x.how, HOW, false); head(x.amount, COL.amount); head(x.checked, COL.checked); head(x.work, COL.work); head(x.waited, COL.waited); head(x.tokens, COL.tokens); head(x.cost, COL.cost);
      });
      y += 6;
      for (const r of rows) {
        s.deco(() => s.rule(L, R, y, .3, LINE)); y += 12; const bad = r.how === "stopped", o: Type = { ...CELL, color: bad ? ALARM : INK };
        s.within("TR", () => {
          s.say("TH", () => { s.text(clip(safe(r.supplier, 60) || "–", HOW - L - 8, CELL), L, y, CELL); }, { scope: "Row" });
          s.say("TD", () => { s.text(clip(safe(endOf(r, lang), 120), COL.amount - AMOUNT_W - HOW - 6, o), HOW, y, o); });
          figure(r.cents === null ? "–" : amountOf(r.cents, r.currency, lang), COL.amount); figure(t(r.checked_ms), COL.checked); figure(t(r.work_ms), COL.work); figure(PAID.has(r.how) ? t(r.waited_ms) : "–", COL.waited);
          figure(r.claude.calls ? n(r.claude.input + r.claude.output) : "–", COL.tokens); figure(r.claude.calls ? usdOf(r.claude.cost_usd_micros, lang) : "–", COL.cost);
        });
        const why = whyOf(r, lang);
        if (r.why) { y += 11; s.say("P", () => { s.text(clip(why, R - HOW, SMALL), HOW, y, { ...SMALL, color: bad ? ALARM : INK }); }); }
        y += ROW - 12;
      }
    });
    if (left) note(fill(x.cut, { n: n(left) }), y + 14);
  };

  const end = summary(), rows = f.rows, height = (xs: readonly EndRow[]) => 22 + 6 + xs.reduce((a, r) => a + tall(r), 0), room = FOOT - 24;
  if (!rows.length) return s.finish();
  if (!f.more && end + 48 + height(rows) <= room) { list(rows, end + 48, 0); return s.finish(); }
  // A second page, so the first one says so too: set again from the start. The newest that fit are listed.
  s = new KeepSheet(`${w.t}: ${company}`, lang, new Date(f.as_of)); page = 0; pages = 2; summary(); start();
  let from = 0;
  while (98 + height(rows.slice(from)) + (from || f.more ? 24 : 0) > room) from++;
  list(rows.slice(from), 98, f.invoices.total - rows.length + from);
  return s.finish();
}
