// The report a pilot ends with (24 Dec 2026): two pages and an annex, for the director who decides and has never opened the
// portal. Page 1: what Purser did with their own invoices, with the month as a drawing. Page 2: the moments that
// mattered, what went wrong, and what comes next. Annex: every payment, who decided, its fingerprint, and how a stranger
// checks it. Every figure is one of ./keepsFacts.ts; the words are ./keepsWords.ts.
//
// Pure: no I/O. Deterministic: the same facts, the same file. It is a tagged PDF with its own letters (./keepsPage.ts).
import { createHash } from "node:crypto";
import { heldLongest, HOWS, isLargestPaid, isLate, largest, momentsOf, PAID, tallOf, type How, type KeepFacts, type KeepRow, type Moment } from "./keepsFacts.js";
import { localDay } from "./localDay.js";
import { even, KeepSheet, LINE, PAGE, SOFT } from "./keepsPage.js";
import { amountOf, amountsOf, byCurrency, cap, day, join, KEEP_WORDS, lasted, reasonOf } from "./keepsWords.js";
import { clip, grouped, INK, safe, span, TEAL, widthOf, wrap, type Lang, type Type } from "./savingsPdf.js";

const { l: L, r: R, main: M, foot: FOOT } = PAGE;
const BODY: Type = { size: 11 }, LEAD = 16.5, SMALL: Type = { size: 8.5, color: SOFT }, /** A note a reader needs: small, never grey. */ NOTE: Type = { size: 9.5 }, H2: Type = { size: 19, track: -12 }, H3: Type = { size: 14, cut: "strong", track: -6 };
/** Where the annex sets why an invoice was not paid. */
const WHY = L + 262;

/** The red of the product, dark enough to stay the darkest row in a grey print. */
const ALARM = "#971d06";
/** The annex's running text. */
const O: Type = { size: 9.5 };
/** A fingerprint is set to one width, so that two under each other can be compared: the letters move apart by what theirs is short. */
const FP = 274, fingerprint = (fp: string): Type => { const t: Type = { size: 7, color: SOFT, tab: true }; return { ...t, track: (FP - widthOf(fp, t)) / fp.length / t.size * 1000 }; };
/** How much air page 2 has, and how many reasons it lists: the first that fits. */
const AIRS = [[1, 5], [.8, 5], [.6, 5], [.4, 5], [.2, 5], [.2, 4], [0, 3], [0, 2]] as const;

/** Sent, whatever came of it: what the annex lists as a payment. */
const wasSent = (r: KeepRow): boolean => PAID.has(r.how) || r.how === "failed";

/** The fingerprint of the figures: over every fact this report is drawn from, so over every figure, name and day it prints. */
export function reportHash(f: KeepFacts): string {
  return createHash("sha256").update(JSON.stringify(["purser/pilot-report/v2", f])).digest("hex");
}

export async function pilotReport(f: KeepFacts, lang: Lang): Promise<Buffer> {
  const w = KEEP_WORDS[lang], named = safe(f.company, 80), company = /[\p{L}\p{N}]/u.test(named) ? named : w.no_name, hash = reportHash(f);
  const sheet = () => new KeepSheet(`${w.title}: ${company}`, lang, new Date(f.as_of));
  let s = sheet();
  const sum = (r: KeepRow) => (r.cents === null ? "–" : amountOf(r.cents, r.currency, lang)), who = (r: KeepRow) => safe(r.supplier, 60) || "–", no = (r: KeepRow) => safe(r.invoice_no, 40) || "–";
  const annex = annexPages();
  const pages = 2 + annex.length;
  let page = 0;

  // Page 2 is one page whatever the month held: set on a sheet that is thrown away first, closer until it fits.
  const [air, reasons] = AIRS.find(([a, k]) => { const kept = s; s = sheet(); const end = second(a, k); s = kept; return end <= FOOT - 24; }) ?? AIRS[AIRS.length - 1]!;
  page = 0;
  first();
  second(air, reasons);
  annex.forEach((p, i) => annexPage(p, i));
  return s.finish();

  function start(): void {
    s.page(); page++;
    s.deco(() => {
      if (page === 1) { s.feather(L - 2, 47, 17); s.text("Purser", L + 20, 60.5, { size: 13, cut: "strong", track: -8 }); }
      else s.text(`${page > 2 ? `${w.annex} · ` : ""}${w.title}`, L, 60.5, SMALL);
      s.text(clip(company, 260, SMALL), R, 60.5, { ...SMALL, align: "right" });
      s.text(w.page(page, pages), R, FOOT, { ...SMALL, align: "right" });
      if (page > 1) s.text("Purser", L, FOOT, { ...SMALL, cut: "strong" }); 
    });
  }

  // ---- Page 1 ----

  function first(): void {
    start();
    const held = f.rows.filter((r) => r.held).length, sure = !f.by.unsaid.n && !f.by.bank.n && !f.rows.some((r) => r.alone && (r.how !== "waiting" || r.stand === "unfinished" || r.bounced));
    const head = w.headline(f.all.n, f.by.alone.n, held, f.for_nothing.length, sure), waits = f.rows.filter((r) => r.how === "waiting" && r.held && !f.for_nothing.includes(r)).length, stopped = f.by.stopped.n;
    const heldOf = f.for_nothing.length && f.for_nothing.length * 4 >= f.all.n && f.for_nothing.length + stopped + waits === held && held > f.for_nothing.length ? w.held_of(held, f.for_nothing.length, stopped, waits) : "";
    // A line a sentence, as large as the longer one allows; one that is too long for that wraps.
    let size = 36;
    while (size > 27 && head.some((h) => widthOf(h, { size, track: -24 }) > R - L)) size -= .5;
    const lines = head.flatMap((h) => wrap(h, R - L, { size, track: -24 }));
    s.say("H1", () => { s.lines(lines, L - 2, 132, { size, track: -24 }, size * 1.15); });
    let y = 132 + (lines.length - 1) * size * 1.15;
    const filed = f.rows.filter((x) => x.own_bank).length;
    const about = [`${span({ from: localDay(f.period.from), to: localDay(f.period.to) }, lang)}.`, f.basis === "yours" && f.all.n ? (filed ? w.own_file(filed) : w.own) : w.test, f.basis === "practice" && f.all.n ? w.practice_only : "", f.partial ? w.partial(f.all.n) : ""].filter(Boolean).join(" ");
    y = s.para(about, L, y + 32, 440, { size: 11.5, color: SOFT }, 17);

    // The statement stands at the foot; the drawing takes what is left between.
    const rows = HOWS.filter((h) => f.by[h].n > 0), curs = Object.keys(f.all.cents).sort(byCurrency);
    const LH = 19, extra = (h: How | null) => Math.max(0, Object.keys((h ? f.by[h] : f.all).cents).length - 1) * 12.5;
    const time = f.told && f.by.alone.n ? w[f.basis === "yours" ? "time" : "time_practice"](w.told_inv(f.told.invoices, w[f.told.invoices_per]), w.told_h(String(f.told.hours).replace(".", lang === "nl" ? "," : "."), f.told.hours === 1, w[f.told.hours_per]), f.by.alone.n, f.all.n) : "";
    const notes = [heldOf, f.by.checked.n ? w.checked(f.by.checked.n) : "", f.planted?.missed.length ? `${w.wrong_planted_h(f.planted.missed.length, f.planted.sent)} ${w.see_missed}` : "", f.rows.some(wasSent) && !filed ? `${w.to_test}${f.basis === "yours" ? ` ${w.pay_real}` : ""}` : "", f.credits.n ? w.credits(f.credits.n, join(amountsOf(f.credits.cents, lang), lang === "nl" ? "en" : "and")) : "", f.all.unread ? w.unread(f.all.unread) : ""].filter(Boolean).join(" ");
    const TIME: Type = { size: 11 }, timeLines = time ? even(time, R - M, TIME) : [], noteLines = notes ? even(notes, R - M, BODY) : [];
    const below = (noteLines.length ? noteLines.length * LEAD + 6 : 0) + (timeLines.length ? timeLines.length * LEAD + 18 : 0);
    const table = 20 + rows.reduce((a, h) => a + LH + extra(h), 0) + LH + 8 + extra(null), top = FOOT - 34 - below - table;

    if (f.all.n) drawing(y + 26, top - 56);
    if (f.all.n) statement(rows, curs, top, LH);
    let at = top + table + 10;
    if (noteLines.length) { s.say("P", () => { s.lines(noteLines, M, at + 8, BODY, LEAD); }); at += noteLines.length * LEAD + 6; }
    if (timeLines.length) s.say("P", () => { s.lines(timeLines, M, at + 12, TIME, LEAD); });
  }

  function statement(rows: readonly How[], curs: readonly string[], top: number, LH: number): void {
    const N = R - 124;
    s.within("Table", () => {
      s.within("TR", () => {
        s.say("TH", () => { s.text(w.invoices, N, top + 8, { ...SMALL, align: "right" }); }, { scope: "Column" });
        s.say("TH", () => { s.text(w.amount, R, top + 8, { ...SMALL, align: "right" }); }, { scope: "Column" });
      });
      let y = top + 16;
      const line = (label: string, n: number, cents: Record<string, number>, strong: boolean, color: string) => {
        s.deco(() => s.rule(M, R, y, strong ? .9 : .35, strong ? INK : LINE));
        const o: Type = { size: 11, cut: strong || color === ALARM ? "strong" : "text", color }, list = curs.filter((c) => cents[c] !== undefined);
        s.within("TR", () => {
          s.say("TH", () => { s.text(label, M, y + 13.5, o); }, { scope: "Row" });
          s.say("TD", () => { s.text(grouped(n, lang), N, y + 13.5, { ...o, tab: true, align: "right" }); });
          s.say("TD", () => { list.forEach((c, i) => { s.text(amountOf(cents[c]!, c, lang), R, y + 13.5 + i * 12.5, { ...o, tab: true, align: "right" }); }); if (!list.length) s.text("–", R, y + 13.5, { ...o, align: "right" }); });
        });
        y += LH + Math.max(0, list.length - 1) * 12.5;
      };
      for (const h of rows) line(w.how.row[h], f.by[h].n, f.by[h].cents, false, h === "stopped" ? ALARM : INK);
      line(w.all, f.all.n, f.all.cents, true, INK);
    });
    // What the lines are, beside them: the key to the drawing above.
    s.deco(() => { let y = top + 16; for (const h of rows) { reedOf({ how: h }, M - 17, h === "stopped" ? y + 2 : y + 17, 4, 15, [80, 20]); y += LH + Math.max(0, Object.keys(f.by[h].cents).length - 1) * 12.5; } });
  }

  function reedOf(r: Pick<KeepRow, "how">, x: number, y: number, half: number, tall: number, h: readonly number[]): void {
    if (r.how === "alone" || r.how === "unsaid" || r.how === "bank" || r.how === "elsewhere") s.reed(x, y, half, tall, "lines", TEAL, h);
    else if (r.how === "signed") s.reed(x, y, half, tall, "solid", INK, h);
    else if (r.how === "stopped") s.reed(x, y, half, -tall, "solid", ALARM, h);
    else if (r.how === "cleared") s.reed(x, y, half, tall, "empty", INK, h);
    else s.reed(x, y, half, tall, ["refused", "aside", "failed"].includes(r.how) ? "struck" : "dashed", r.how === "failed" ? ALARM : r.how === "refused" ? INK : SOFT, h);
  }

  /** The month: one shape an invoice, in the order they came in; what was stopped hangs below the line. */
  function drawing(top: number, bottom: number): void {
    const n = f.rows.length, share = new Map(tallOf(f.rows).map((t, i) => [f.rows[i]!, t])), hang = f.rows.filter((r) => r.how === "stopped");
    const hung = Math.max(0, ...hang.map((r) => share.get(r)!)), stood = Math.max(.2, ...f.rows.filter((r) => r.how !== "stopped").map((r) => share.get(r)!));
    const LABEL = 26, room = bottom - top - LABEL - (hang.length ? LABEL : 14), unit = Math.min(n <= 4 ? 230 : 260, room / (stood + hung)), base = bottom - (hang.length ? LABEL : 14) - unit * hung;
    const step = (R - L) / n, half = Math.min(18, step * .62), x0 = L + step / 2;
    const x = (i: number) => x0 + i * step, tall = (r: KeepRow) => Math.max(5, unit * share.get(r)!);
    const parts = HOWS.filter((h) => f.by[h].n).map((h) => `${f.by[h].n} ${w.how.tag[h]}`).join(", ");
    s.say("Figure", () => {
      f.rows.forEach((r, i) => reedOf(r, x(i), base, half, tall(r), [...createHash("sha256").update(r.terms_sha256 ?? r.id).digest()]));
      s.rule(L, R, base, .6);
      // Its largest payment and its largest stop by name; a date where a new week begins.
      const named = (rs: readonly KeepRow[]) => { const r = largest(rs); return r && r.cents !== null ? { r, i: f.rows.indexOf(r) } : undefined; }, up = named(f.rows.filter((r) => r.how !== "stopped")), down = named(hang);
      const label = (o: { r: KeepRow; i: number } | undefined, y: number, color: string) => {
        if (!o) return;
        const a = clip(who(o.r), 170, { ...SMALL, cut: "strong" }), b = `${sum(o.r)}, ${w.how.tag[o.r.how]}`, at = (t: string, k: Type) => { const wide = widthOf(t, k); return Math.max(L, Math.min(R - wide, x(o.i) - wide / 2)); };
        s.text(`${a} `, at(a, { ...SMALL, cut: "strong" }), y, { ...SMALL, cut: "strong", color }); s.text(b, at(b, SMALL), y + 11, { ...SMALL, color });
      };
      label(up, base - (up ? tall(up.r) : 0) - 18, INK);
      label(down, base + (down ? tall(down.r) : 0) + 14, ALARM);
    }, { alt: w.picture_alt(n, parts) });
    s.say("Caption", () => { s.lines([w.picture, [hang.length ? w.below : "", Object.keys(f.all.cents).length > 1 ? w.drawn : ""].filter(Boolean).join(" ")].filter(Boolean), L, bottom + 18, NOTE, 13); });
  }

  // ---- Page 2 ----

  function second(air: number, reasons: number): number {
    start();
    const moments = momentsOf(f);
    let y = s.para(w.moments[moments.length]!, L - 1, 112, R - L, { size: 28, track: -20 }, 32, "H1") + 27 + 17 * air;
    if (!moments.length) y = s.para(w.quiet(f.rows.some((r) => r.signature)), M, y, R - M, BODY, LEAD) + 34 * air;
    for (const m of moments) y = moment(m, y, moments.length === 1 && air === 1) + 22 + 14 * air;
    // A stopped invoice that is none of the three is named too, so that page 1's count can be followed.
    const told = new Set(moments.flatMap((m) => (m.kind === "busy" ? [] : [m.row]))), more = f.rows.filter((r) => r.how === "stopped" && !told.has(r));
    if (more.length) y = s.para(w.also_stopped(join(more.slice(0, 3).map((r) => `${who(r)} ${no(r)}, ${sum(r)} (${reasonOf(r.code, lang)[0].toLowerCase()})`), lang === "nl" ? "en" : "and") + (more.length > 3 ? ", …" : "")), M, y - 4 * air, R - M, NOTE, 13) + 20 + 16 * air;
    y = wrong(y + 22 - 10 * air, reasons) + 37 + 13 * air;
    // What comes next: no price is on record, so none is named.
    s.deco(() => s.rule(L, R, y - 26, .35, LINE));
    s.para(w.on, L, y, M - L - 12, H3, 17.5, "H2");
    const ends = f.pilot_ends ? (f.pilot_ends > f.as_of ? w.ends(day(f.pilot_ends, lang)) : w.ended(day(f.pilot_ends, lang))) : "";
    y = s.para([ends, w.price].filter(Boolean).join(" "), M, y, R - M, BODY, LEAD) + LEAD;
    return s.para(w.talk, M, y, R - M, { ...BODY, cut: "strong" }, LEAD);
  }

  function moment(m: Moment, y: number, alone: boolean): number {
    const seal = m.kind === "signed" && m.row.decided?.method === "passkey" && m.row.terms_sha256, wide = seal && !alone ? R - M - 118 : R - M;
    const at = m.kind === "busy" ? m.day : m.kind === "signed" ? m.row.decided?.at ?? m.row.received_at : m.row.received_at;
    const [head, text] = said(m);
    s.say("P", () => { s.text(`${day(at, lang).replace(/ \d{4}$/, "")} `, L, y, { size: 11, color: SOFT }); });
    const hy = s.para(head, M, y, wide, H3, 18, "H2");
    let end = s.para(text, M, hy + 19, wide, BODY, LEAD);
    // The one moment of a small month has the room: its seal stands under it, large.
    if (seal && alone) { s.say("Figure", () => s.seal(seal, M + 80, end + 112, 84), { alt: w.seal }); end += 206; }
    else if (seal) { s.say("Figure", () => s.seal(seal, R - 47, y + 36, 50), { alt: w.seal }); end = Math.max(end, y + 78); }
    return end;
  }
  function said(m: Moment): [string, string] {
    if (m.kind === "busy") {
      const cents: Record<string, number> = {};
      for (const r of m.rows) if (r.cents !== null) cents[r.currency] = (cents[r.currency] ?? 0) + r.cents;
      return [w.busy_h(m.rows.length), w.busy(join(amountsOf(cents, lang), lang === "nl" ? "en" : "and"), new Set(m.rows.map((r) => r.supplier)).size)];
    }
    const r = m.row, because = reasonOf(r.code, lang)[1];
    if (m.kind === "signed") {
      const waited = r.decided && r.asked_at ? Date.parse(r.decided.at) - Date.parse(r.asked_at) : null;
      return [w.signed_h(isLargestPaid(f, r)), [w.signed(sum(r), who(r), no(r)), waited !== null && waited >= 60_000 ? w.signed_after(lasted(waited, lang)) : w.signed_plain, r.decided?.method === "passkey" && r.terms_sha256 ? w.seal : ""].filter(Boolean).join(" ")];
    }
    if (m.kind === "for_nothing") return [w.nothing_h(lasted(waitOf(r), lang)), w.nothing(no(r), who(r), sum(r), because)];
    const end = r.turned_down ? w.end_down : w.end_wait;
    if (r.account) return [w.stopped_h.account, `${w.stopped_account(no(r), who(r), sum(r), r.account.asked, r.account.on_file)} ${end}`];
    if (r.copy_of && (r.code === "duplicate" || r.code === "possible_duplicate")) return [w.stopped_h.twice, `${w.stopped_twice(no(r), who(r), sum(r), safe(r.copy_of.invoice_no, 40), r.copy_of.paid_at ? day(r.copy_of.paid_at, lang) : null)} ${end}`];
    return [w.stopped_h.other, `${w.stopped_other(no(r), who(r), sum(r), because)} ${w.end_other(r.turned_down)}`];
  }
  function waitOf(r: KeepRow): number { return r.let_go_at ? Date.parse(r.let_go_at) - Date.parse(r.received_at) : 0; }

  function wrong(y: number, reasons: number): number {
    s.deco(() => s.rule(L, R, y - 26, .35, LINE));
    s.para(w.wrong, L, y, M - L - 12, H3, 17.5, "H2");
    const n = f.for_nothing.length, longest = heldLongest(f)[0], late = f.rows.filter(isLate), missed = f.planted?.missed ?? [];
    // Money that did not arrive comes before everything else.
    const back = f.rows.filter((r) => r.bounced);
    if (back.length) {
      y = s.para(w.wrong_back_h(back.length), M, y, R - M, { ...BODY, cut: "strong", color: ALARM }, LEAD);
      y = s.para([...back.slice(0, 3).map((r) => w.wrong_back(who(r), no(r), sum(r), w.back[r.bounced!.kind], r.bounced!.at ? day(r.bounced!.at, lang) : "", PAID.has(r.how) || r.how === "bank")), back.length > 3 ? w.wrong_back_more(back.length - 3) : ""].filter(Boolean).join(" "), M, y + LEAD, R - M, BODY, LEAD) + LEAD + 8;
    }
    // What got past the checks is not one sentence among others either.
    if (f.planted && missed.length) {
      const kinds = [...new Set(missed)].map((k) => (Object.hasOwn(w.fraud, k) ? w.fraud[k]! : w.fraud_other));
      y = s.para(w.wrong_planted_h(missed.length, f.planted.sent), M, y, R - M, { ...BODY, cut: "strong", color: ALARM }, LEAD);
      y = s.para(w.wrong_planted(join(kinds, lang === "nl" ? "en" : "and"), missed.length, f.planted.paid, f.planted.person), M, y + LEAD, R - M, BODY, LEAD) + LEAD + 8;
    }
    const unfinished = f.rows.filter((r) => r.stand === "unfinished").length, open = f.rows.filter((r) => r.how === "waiting" && r.held && r.let_go_at === null).length;
    const bad = [unfinished ? w.wrong_unfinished(unfinished) : "", n ? w.wrong_held(n, longest?.let_go_at ? lasted(waitOf(longest), lang) : null) : "", f.corrected ? w.wrong_corrected(f.corrected) : "", late.length ? w.wrong_late(late.length, late.filter((r) => r.let_go_at).length) : "", !n && open ? w.wrong_open(open) : ""].filter(Boolean);
    // Each of these is said only when the rows can show it: a payment without a due date could have been late.
    const ontime = !late.length && f.late_known, read = !f.corrected, nothing = !bad.length && !missed.length && !back.length && ontime, clean = nothing ? w.wrong_none : ontime && read ? w.wrong_clean.both : ontime ? w.wrong_clean.late : read ? w.wrong_clean.read : "";
    const p = f.planted, tried = p ? p.sent - p.unknown - p.idle - p.released : 0;
    const about = [f.by.checked.n ? w.wrong_unpaid(f.by.checked.n, f.all.n) : "", ...(!p ? [w.not_planted] : [!missed.length && tried > 0 ? w.right_planted(tried) : "", p.released ? w.planted_let_go(p.released) : "", p.unknown ? w.planted_unknown(p.unknown) : "", p.idle ? w.planted_idle(p.idle) : ""])];
    let at = s.para([...bad, clean, ...about].filter(Boolean).join(" "), M, y, R - M, BODY, LEAD);
    if (late.length) at = s.para(w.late(join(late.slice(0, 3).map((r) => `${who(r)} ${no(r)}`), lang === "nl" ? "en" : "and") + (late.length > 3 ? " …" : "")), M, at + 21, R - M, NOTE, 13);
    if (n < 3) {
      for (const x of f.for_nothing) at = s.para(w.wrong_one(who(x), no(x), sum(x), reasonOf(x.code, lang)[0].toLowerCase()), M, at + 21, R - M, NOTE, 13);
      return at;
    }
    // More than a few: by reason, the most first, so that it can be put right.
    const by = new Map<string, KeepRow[]>();
    for (const r of f.for_nothing) { const k = reasonOf(r.code, lang)[0]; by.set(k, [...(by.get(k) ?? []), r]); }
    // None is left out: what does not fit is one line together.
    const sorted = [...by].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1)), list: [string, KeepRow[]][] = sorted.length <= reasons ? sorted : [...sorted.slice(0, reasons - 1), [w.other_reasons, sorted.slice(reasons - 1).flatMap((x) => x[1])]];
    at += 21;
    s.within("Table", () => {
      const N = R - 104;
      s.within("TR", () => { s.say("TH", () => { s.text(w.wrong_why, M, at, SMALL); }, { scope: "Column" }); s.say("TH", () => { s.text(w.invoices, N, at, { ...SMALL, align: "right" }); }, { scope: "Column" }); s.say("TH", () => { s.text(w.longest, R, at, { ...SMALL, align: "right" }); }, { scope: "Column" }); });
      at += 6;
      for (const [k, rs] of list) {
        s.deco(() => s.rule(M, R, at, .35, LINE));
        const wait = Math.max(...rs.map(waitOf));
        s.within("TR", () => {
          s.say("TH", () => { s.text(k, M, at + 12.5, BODY); }, { scope: "Row" });
          s.say("TD", () => { s.text(grouped(rs.length, lang), N, at + 12.5, { ...BODY, tab: true, align: "right" }); });
          s.say("TD", () => { s.text(wait ? lasted(wait, lang) : "–", R, at + 12.5, { ...BODY, align: "right" }); });
        });
        at += 18;
      }
    });
    return at;
  }

  // ---- The annex ----

  /** The one limit all payments Purser made alone were within: said once, above them. None when there is more than one. */
  function commonLimit(): string | null { const all = new Set(f.rows.filter((r) => r.decided?.by === "code").map((r) => r.decided!.limit)); return all.size === 1 ? limitOf([...all][0]!) : null; }
  type Item = { kind: "paid" | "rest"; row: KeepRow } | { kind: "head"; of: "paid" | "rest" } | { kind: "none" } | { kind: "notes" } | { kind: "check" };
  /** What stands behind the figures of page 1, for who wants to know. */
  function notes(): string {
    const released = f.rows.filter((r) => r.how === "cleared"), signedToo = released.filter((r) => r.decided?.by === "person").length, copied = f.rows.filter((r) => r.copy && wasSent(r)).length;
    return [signedToo ? w.signed_too(signedToo, released.length) : "", copied ? w.copied(copied, f.rows.filter((r) => wasSent(r) && !r.copy).length) : "", f.practice ? w.practice_left(f.practice) : "", f.all.n ? w.days : ""].filter(Boolean).join(" ");
  }
  /** What an entry of the annex takes, as annexPage() and check() set it. */
  function heightOf(i: Item): number {
    if (i.kind === "paid") return 31;
    if (i.kind === "rest") return 18;
    if (i.kind === "none") return 42;
    if (i.kind === "notes") return 40 + 13.5 * even(notes(), R - L, O).length;
    if (i.kind === "head") return i.of === "paid" ? 86 : 74;
    return 28 + 24 + w.checks.reduce((a, t) => a + (even(t[1]!, R - M, O).length - 1) * 13.5 + (t[2] ? 17 : 0) + 22.5, 0) + 6;
  }
  function annexPages(): Item[][] {
    const paid = f.rows.filter(wasSent).sort((a, b) => ((a.paid_at ?? "") < (b.paid_at ?? "") ? -1 : 1)), rest = f.rows.filter((r) => !wasSent(r));
    const items: Item[] = [{ kind: "head", of: "paid" }, ...(paid.length ? paid.map((row): Item => ({ kind: "paid", row })) : [{ kind: "none" } as Item]), ...(rest.length ? [{ kind: "head", of: "rest" } as Item, ...rest.map((row): Item => ({ kind: "rest", row }))] : []), ...(notes() ? [{ kind: "notes" } as Item] : []), { kind: "check" }];
    const out: Item[][] = [[]];
    let y = 92;
    items.forEach((i, k) => {
      const need = heightOf(i) + (i.kind === "head" ? heightOf(items[k + 1]!) : 0);
      if (y + need > FOOT - 26 && out[out.length - 1]!.length) { out.push([]); y = 92 + (i.kind === "paid" || i.kind === "rest" ? heightOf({ kind: "head", of: i.kind }) : 0); }
      out[out.length - 1]!.push(i); y += heightOf(i);
    });
    return out;
  }
  function annexPage(items: readonly Item[], index: number): void {
    start();
    let y = 92, i = 0;
    while (i < items.length) {
      const it = items[i]!;
      if (it.kind === "check") { check(y); return; }
      if (it.kind === "notes") { s.para(notes(), L, s.para(w.notes, L, y + (y > 92 ? 28 : 18), R - L, H2, 22, "H2") + 22, R - L, O, 13.5); y += heightOf(it); i++; continue; }
      const of = it.kind === "head" ? it.of : it.kind === "none" ? "paid" : it.kind, more = it.kind !== "head";
      if (y > 92) y += 16;
      s.para(`${of === "paid" ? w.every : w.rest}${more ? ` (${w.more})` : ""}`, L, y + 18, R - L, H2, 22, index === 0 && i === 0 ? "H1" : "H2");
      if (it.kind === "head") {
        i++;
        if (of === "paid" && items[i]?.kind === "paid") { s.para(w.every_t(commonLimit()), L, y + 40, R - L, NOTE, 13); y += 28; }
      }
      y += 40;
      if (items[i]?.kind === "none") { s.para(w.every_none, L, y + 4, R - L, BODY, LEAD); y += 24 + 18; i++; continue; }
      s.within("Table", () => {
        const th = (t: string, x: number, right = false) => s.say("TH", () => { s.text(t, x, y + 4, { ...SMALL, align: right ? "right" : "left" }); }, { scope: "Column" });
        s.within("TR", () => { th(of === "paid" ? w.c_paid : w.c_in, L); th(of === "paid" ? w.c_who : w.c_who2, L + 52); if (of === "rest") th(w.c_why, WHY); th(w.amount, R, true); });
        y += 18;
        while (i < items.length) {
          const x = items[i]!;
          if (x.kind !== of) break;
          s.deco(() => s.rule(L, R, y - 7, .35, LINE));
          (of === "paid" ? paidRow : restRow)((x as { row: KeepRow }).row, y);
          y += heightOf(x); i++;
        }
        s.deco(() => s.rule(L, R, y - 7, .35, LINE));
      });
    }
  }
  function dayCell(iso: string | null, y: number): void { s.say("TD", () => { s.text(iso ? day(iso, lang).replace(/^(\d+ \p{L}{3})\p{L}*.*$/u, "$1") : "–", L, y + 5, { size: 9, tab: true }); }); }
  function paidRow(r: KeepRow, y: number): void {
    const o: Type = { size: 9 }, freed = r.how === "cleared" ? ` · ${w.how.tag.cleared}${r.let_go_by && r.let_go_by !== r.decided?.name ? `, ${w.freed(safe(r.let_go_by, 40))}` : ""}` : "";
    const tag = r.bounced ? ` · ${w.back[r.bounced.kind]}` : "";
    // Purser's own payments say nothing more when the limit is said above.
    const by = !r.decided ? w.by_none : r.decided.by === "code" ? (commonLimit() ? "" : w.by_code(limitOf(r.decided.limit))) : w.by_person(safe(r.decided.name, 50), r.decided.method === "passkey");
    s.within("TR", () => {
      dayCell(r.paid_at, y);
      s.say("TD", () => {
        const a = clip(who(r), 170, { ...o, cut: "strong" }), x = L + 52 + s.text(`${a}  `, L + 52, y + 5, { ...o, cut: "strong" });
        s.text(`${clip(`${no(r)}${r.copy ? ` · ${w.copy}` : ""}${tag}${freed}`, R - 76 - x, o)} `, x, y + 5, o);
        const t: Type = { size: 7, color: SOFT }, fp = r.terms_sha256 ?? w.no_fp;
        // Whole, always: a fingerprint with a digit missing is none.
        const room = R - L - 60 - FP;
        s.text(`${clip([safe(r.proposal ?? "", 24), by].filter(Boolean).join(" · "), room, t)} `, L + 52, y + 16.5, t);
        if (r.terms_sha256) s.text(fp, R - FP, y + 16.5, fingerprint(fp)); else s.text(fp, R, y + 16.5, { ...t, align: "right" });
      });
      s.say("TD", () => { s.text(sum(r), R, y + 5, { ...o, tab: true, align: "right" }); });
    });
  }
  function limitOf(t: string | null): string | null { const m = /^([A-Z]{3}) (\d+)(?:\.(\d{2}))?$/.exec(t ?? ""); return m ? amountOf(Number(m[2]) * 100 + Number(m[3] ?? 0), m[1]!, lang) : null; }
  function restRow(r: KeepRow, y: number): void {
    const o: Type = { size: 9 }, why = r.how === "checked" ? `${cap(w.how.tag.checked)}: ${w.pay_real}` : r.stand ? cap(w.stand[r.stand]) : r.how === "waiting" && !r.code ? cap(w.sign) : r.code && r.how !== "bank" ? `${cap(w.how.tag[r.how])}: ${reasonOf(r.code, lang)[0].toLowerCase()}` : cap(w.how.tag[r.how]);
    s.within("TR", () => {
      dayCell(r.received_at, y);
      s.say("TD", () => {
        const a = clip(who(r), 150, { ...o, cut: "strong" }), x = L + 52 + s.text(`${a}  `, L + 52, y + 5, { ...o, cut: "strong" });
        s.text(`${clip(no(r), WHY - 8 - x, o, true)} `, x, y + 5, o); s.text(clip(why, R - 62 - WHY, o), WHY, y + 5, { ...o, color: r.how === "stopped" ? ALARM : INK });
      });
      s.say("TD", () => { s.text(sum(r), R, y + 5, { ...o, tab: true, align: "right" }); });
    });
  }
  function check(y: number): void {
    const o = O;
    let at = s.para(w.check, L, y + (y > 92 ? 28 : 18), R - L, H2, 22, "H2") + 24;
    for (const [label, t, command] of w.checks) {
      s.para(label!, L, at, M - L - 14, { ...o, cut: "strong" }, 13.5, "H3");
      at = s.para(t!, M, at, R - M, o, 13.5);
      if (command) at = s.para(command, M, at + 17, R - M, { ...o, cut: "strong" }, 13.5, "Code");
      at += 22.5;
    }
    at += 6;
    s.say("P", () => { s.text(`${w.figures} `, L, at, SMALL); s.text(hash, R - FP, at, fingerprint(hash)); });
  }
}

