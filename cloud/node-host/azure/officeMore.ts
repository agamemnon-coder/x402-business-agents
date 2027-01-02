// What Word and PowerPoint do more, for the person whose account is tied (./teamsOutlook.ts, infra/azure/services/teams.md): in Word a letter to the
// supplier of an invoice that is held, to set at the cursor; in PowerPoint one slide with the month, from the very figures of the monthly
// report in Purser (../../src/monthlyDigest.ts). Both only read. The sentences are written here, no model writes them; Purser sends nothing.
//
// A letter names the invoice and asks one question. It names no account, also not the one that is wrong: whoever answers it could be the one who
// changed it, so the letter says that the supplier is called on a number the company already had. For an invoice that speaks to an AI, or whose
// supplier only looks like one on file, there is no letter: nobody knows who would read it.
import { withinRate } from "../../src/auth.js";
import type { ROUTES } from "../../src/app.js";
import { plain } from "../../src/alertWords.js";
import { localDay } from "../../src/localDay.js";
import { buildDigest, monthOf } from "../../src/monthlyDigest.js";
import { TenantDb } from "../../src/tenant.js";
import { officeSay } from "./officeWords.js";
import { heldOf, reasonOf, type Held, type Reason } from "./teamsReason.js";
import { json, type Ctx, type OutlookDeps, type Pane } from "./teamsOutlook.js";
import { paymentsOf, rowOf } from "./teamsView.js";
import { dayWords, money, type Lang } from "./teamsWords.js";

type Route = (typeof ROUTES)[number];
const READS = 20, LETTERS = 20, DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface Letter { supplier: string; amount: string; why: string; text: string }
/** The letter about one held invoice; null: none is written. */
export function letterOf(h: Held, r: Reason, o: { lang: Lang; company: string; today: string }): string | null {
  const { lang: l } = o, nl = l === "nl", x = h.reading, no = plain(x.invoice_no, 40), day = DAY.test(x.issue_date) ? dayWords(x.issue_date, "0000", l) : "", total = /^\d/.test(x.total) ? money(x.total, x.currency, l) : "";
  if (r.kind === "words" || r.kind === "names" || !no) return null;
  const which = nl ? `uw factuur ${no}${day ? ` van ${day}` : ""}${total ? `, ${total}` : ""}` : `your invoice ${no}${day ? ` of ${day}` : ""}${total ? `, ${total}` : ""}`;
  const ask = r.kind === "account" ? (nl ? "Op deze factuur staat een ander rekeningnummer dan wij van u kennen. Wij bellen u hierover op een telefoonnummer dat wij al hadden. Stuur ons geen rekeningnummer in een mail: dat gebruiken wij niet." : "This invoice names another bank account than the one we know of you. We call you about it on a telephone number we already had. Please send us no account number by mail: we do not use it.")
    : r.kind === "sum" && r.known && r.here ? (nl ? `De bedragen op de factuur kloppen niet. Samen is het ${r.known.big}, en de factuur vraagt ${r.here.big}. Wilt u ons een verbeterde factuur sturen?` : `The amounts on the invoice do not add up. Together they are ${r.known.big}, and the invoice asks ${r.here.big}. Would you send us a corrected invoice?`)
      : r.kind === "copy" ? (nl ? "Deze factuur lijkt op een die wij al van u hebben. Is het dezelfde, of een nieuwe levering?" : "This invoice looks like one we already have from you. Is it the same one, or a new delivery?")
        : null;
  if (!ask) return null;
  return nl ? `Geachte heer, mevrouw,\n\nWij hebben ${which} ontvangen en houden de betaling nog even vast.\n\n${ask}\n\nZodra dit duidelijk is, gaat de factuur verder.\n\nMet vriendelijke groet,\n${o.company}`
    : `Dear Sir or Madam,\n\nWe have received ${which} and hold the payment for now.\n\n${ask}\n\nOnce this is clear the invoice goes on.\n\nKind regards,\n${o.company}`;
}

/** The month on one slide. `big`: the sum paid, or while nothing is paid what is held; `facts`: what became of the rest, as a number and its words. */
export interface MonthAnswer { month: string; big: string; line: string; facts: { n: string; words: string }[]; foot: string }

interface Row { id: string; vendor: string; invoice_no: string; due_date: string; currency: string; total: string; status: string; body_json: string }
export function moreRoutes(d: OutlookDeps, pane: Pane): Route[] {
  const { sql, origin } = d;
  const asked = async (c: Ctx, run: (t: { tenant: string; role: "owner" | "cfo"; lang: Lang; company: string }) => Promise<unknown>): Promise<Response> => {
    const t = await pane.person(c);
    if (t instanceof Response) return t;
    const l = pane.lang(c, t);
    if (!(await withinRate(sql, `teams-sheet:${t.tenant_id}:${t.user_id}`, c.now, { windowSec: 60, max: READS }))) return json(429, { code: "limit", say: officeSay(l, "busy", { n: READS }) });
    const company = plain((await sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [t.tenant_id]))?.name ?? "", 80);
    return json(200, await run({ tenant: t.tenant_id, role: t.role, lang: l, company }));
  };
  return [
    { method: "GET", path: "/v1/teams/outlook/letters", summary: `For Word: a letter to the supplier of each invoice that is held for something the supplier can answer: { letters: [{ supplier, amount, why, text }] }, ${LETTERS} at most. Written by code; it names no bank account, and Purser sends nothing. Authorization as on /v1/teams/outlook/me. It only reads.`, need: "public", run: (c) => asked(c, async (t) => {
      const today = localDay(c.now.toISOString()), db = new TenantDb(sql, t.tenant), held = (await paymentsOf(sql, { tenantId: t.tenant, role: t.role }, c.now)).items.filter((p) => p.state === "stopped" && p.why.today?.startsWith("w_")), letters: Letter[] = [];
      for (let i = 0; i < held.length && letters.length < LETTERS; i += 60) {
        const rows = new Map((await db.select<Row>("invoices", { id: { in: held.slice(i, i + 60).map((p) => p.id) } })).map((r) => [r.id, r]));
        for (const p of held.slice(i, i + 60)) {
          const r = rows.get(p.id);
          if (!r || letters.length >= LETTERS) continue;
          let body: Record<string, unknown>;
          try { body = JSON.parse(r.body_json) as Record<string, unknown>; } catch { continue; }
          const h = heldOf(r, body), why = reasonOf(h, t.lang), text = why ? letterOf(h, why, { lang: t.lang, company: t.company, today }) : null, row = rowOf(p, { now: c.now, lang: t.lang, origin });
          if (why && text) letters.push({ supplier: row.supplier, amount: row.amount, why: why.why, text });
        }
      }
      return { letters };
    }) },
    { method: "GET", path: "/v1/teams/outlook/month", summary: "For PowerPoint: this month so far in a few words and numbers, from the monthly report's own reading (GET /v1/records/digests): { month, big, line, facts, foot }. No supplier, account or person is in it. Authorization as on /v1/teams/outlook/me. It only reads.", need: "public", run: (c) => asked(c, async (t): Promise<MonthAnswer> => {
      const m = monthOf(c.now), g = await buildDigest(sql, t.tenant, m), l = t.lang, name = new Intl.DateTimeFormat(l === "nl" ? "nl-NL" : "en-GB", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${m}-15T12:00:00Z`)), sums = Object.entries(g.paid_total).map(([cur, a]) => money(a, cur, l));
      return {
        month: name,
        // Nothing paid yet: then that is not said in the largest letters there are, as a nought; what is true now leads.
        big: sums.join(" + ") || officeSay(l, g.still === 1 ? "p_none1" : g.still ? "p_none" : "p_quiet", { n: g.still }), line: sums.length ? officeSay(l, g.paid.length === 1 ? "p_paid1" : "p_paid", { n: g.paid.length, m: name }) : officeSay(l, "p_zero", { m: name }),
        facts: [{ n: String(g.held.length), words: officeSay(l, "p_held") }, { n: String(g.turned_down), words: officeSay(l, "p_down") }, { n: String(g.still), words: officeSay(l, "p_still") }],
        foot: `${officeSay(l, "x_asof", { t: dayWords(localDay(c.now.toISOString()), localDay(c.now.toISOString()), l) })}. ${officeSay(l, "p_test")}`,
      };
    }) },
  ];
}
