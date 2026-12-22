// Ask Purser inside a company, without a model (22 Dec 2026, the pilot walk): what waits, what is held and why, what was
// spent at or paid to a supplier, VAT, the limit and who can see it, read by code and said in one short answer, in
// English or Dutch, with its source. Every read goes through a TenantDb of the caller's tenant (set by the route from
// the session, never from the request), so it holds this company's records only; the demo company is never read here,
// also not when nothing is found. It reads; it cannot pay, approve or change anything. A supplier's name or number is
// shown as text the supplier wrote; no other invoice text is repeated.
import { spendBy } from "../claude/insight.js";
import { TODAY_WORDS, WHY } from "../consoleToday.js";
import { pilotMoney } from "../pilot.js";
import { listInvoices, oneInvoice, report } from "../read.js";
import type { Sql } from "../store.js";
import { TenantDb } from "../tenant.js";
import type { AskContext } from "./context.js";
import type { AskLang } from "./plain.js";

export interface OwnCtx { sql: Sql; tenantId: string; owner: boolean; now: Date; origin: string }
/** The step a person sees above the answer, in Dutch. */
const LABELS_NL: Record<string, string> = { "Read one invoice": "Eén factuur gelezen", "Read the VAT summary": "Het btw-overzicht gelezen", "Read the limit": "De limiet gelezen", "Read who has access": "Gelezen wie toegang heeft", "Read spend by supplier": "Uitgaven per leverancier gelezen", "Read your invoices": "Je facturen gelezen" };

export interface OwnAnswer { text: string; source: { title: string; url: string }; tool: string; label: string }

interface Inv { id: string; vendor?: string; invoice_no?: string; currency?: string; total?: string; due_date?: string; status?: string; paid_at?: string | null; findings?: { code?: string; level?: string; signals?: { code: string }[] }[] }

const HELD = new Set(["needs_review", "needs_vendor", "blocked"]);
const TO_SIGN = "waiting_cfo";
const DONE = new Set(["paid", "rejected", "cancelled", "void", "duplicate"]);

/** The money as a person reads it: "EUR 1,850.00", in Dutch "€ 1.850,00" (EUR) with its own separators. */
function amount(cur: string, v: string | number, lang: AskLang): string {
  const n = typeof v === "number" ? v / 100 : Number(v);
  if (!Number.isFinite(n)) return `${cur} ${String(v)}`;
  return `${cur === "EUR" ? "€" : cur}\u00a0${n.toLocaleString(lang === "nl" ? "nl-NL" : "en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
const day = (iso: string, lang: AskLang) => { const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`); return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(lang === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "long", timeZone: "UTC" }); };
/** A supplier's own words as one plain line: no markup, no link, no citation of its own. */
const name = (s: unknown) => String(s ?? "").replace(/[[\]*`<>|]/g, " ").replace(/https?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim().slice(0, 60) || "?";

/** Why an invoice is held, in one line: the same rule and words as the home page (../consoleToday.ts heldWhy). */
function why(i: Inv, lang: AskLang): string {
  const W = TODAY_WORDS[lang] as unknown as Record<string, string>;
  const all = i.findings ?? [], hard = all.filter((f) => f && f.level !== "warn" && f.level !== "info"), use = hard.length ? hard : all;
  const code = use.flatMap((f) => f.signals ?? []).some((s) => s.code === "bank_details_changed") ? "bank_details_changed" : use[0]?.code;
  if (!code && i.status === "needs_vendor") return W.w_new!;
  return W[(code && WHY[code]) || "w_person"]!;
}
const line = (i: Inv, lang: AskLang) => `${name(i.vendor)} ${name(i.invoice_no)}, ${amount(i.currency ?? "EUR", i.total ?? "0", lang)}`;

/** Five are named; how many more there are is said, never left out. */
const rest = (l: readonly unknown[], nl: boolean) => (l.length > 5 ? `\n- ${nl ? `en nog ${l.length - 5}` : `and ${l.length - 5} more`}` : "");

/** The company's invoices, all of them up to a bound a small firm does not reach (then the answer says so). */
const MAX = 1_000;
async function invoices(db: TenantDb): Promise<{ items: Inv[]; more: boolean }> {
  const items: Inv[] = [];
  let cursor: string | null = null;
  do {
    const p = await listInvoices(db, new URLSearchParams({ limit: "200", ...(cursor ? { cursor } : {}) })) as { items: Inv[]; next_cursor: string | null };
    items.push(...p.items); cursor = p.next_cursor;
  } while (cursor && items.length < MAX);
  return { items, more: cursor !== null };
}

const Q = {
  thisOne: /\b(this|that|it|deze|dit|die|hem)\b/i,
  why: /\b(why|waarom|held|hold|blocked|stopped|vastgehouden|geblokkeerd|tegengehouden|status)\b/i,
  waits: /\b(wait|waits|waiting|to sign|to approve|need(s)? me|to do|open|wacht|wachten|te tekenen|moet ik (nog )?(tekenen|doen)|te doen)\b/i,
  late: /\b(overdue|late|due|te laat|vervallen|verlopen|vervalt)\b/i,
  vat: /\b(vat|btw|input tax|voorbelasting)\b/i,
  limit: /\b(limits?|limiet(en)?|maximum|maximaal|at most|hoogstens)\b/i,
  people: /\bwho\b.{0,30}\b(see|access|open|read|sign|approve)\b|\bwie\b.{0,40}\b(zien|toegang|openen|lezen|tekenen|bij|inzien)\b|\b(access|toegang)\b/i,
  spend: /\b(spend|spent|spending|uitgegeven|uitgaf|besteed|uitgaven)\b/i,
  paid: /\b(paid|pay|payment|betaald|betaling|betaal)\b/i,
  month: /\b(this month|deze maand)\b/i,
};

/** The suppliers a question names: those whose name shares a telling word with it. */
function named(question: string, items: readonly Inv[]): string[] {
  const words = new Set(question.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2));
  const GENERIC = new Set(["the", "van", "der", "den", "het", "een", "and", "bedrijf", "company", "gmbh", "ltd", "invoice", "factuur", "group", "groep"]);
  return [...new Set(items.map((i) => i.vendor ?? "").filter(Boolean))].filter((v) => v.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.length > 2 && !GENERIC.has(w) && words.has(w)));
}

/** The answer code reads from the company's own records, or null when the question asks for none of them. */
export async function ownAnswer(ctx: OwnCtx, question: string, lang: AskLang, context: AskContext | null): Promise<OwnAnswer | null> {
  const db = new TenantDb(ctx.sql, ctx.tenantId), nl = lang === "nl";
  const src = (title: string, titleNl: string, hash: string) => ({ title: nl ? titleNl : title, url: `${ctx.origin.replace(/\/$/, "")}/#/${hash}` });
  const from = (tool: string, label: string, source: OwnAnswer["source"], text: string): OwnAnswer => ({ text, source, tool, label: nl ? LABELS_NL[label] ?? label : label });
  const invs = src("Your invoices", "Je facturen", "invoices");

  // One invoice: by the number Purser gave it, or the one on the page the person has open.
  const idIn = /\b(AP-[A-Z0-9-]{1,40})\b/i.exec(question)?.[1]?.toUpperCase() ?? (context?.kind === "invoice" && context.id && (Q.thisOne.test(question) || Q.why.test(question)) && !Q.limit.test(question) ? context.id : null);
  if (idIn) {
    const i = await oneInvoice(db, idIn) as Inv | null;
    if (!i) return from("get_invoice", "Read one invoice", invs, nl ? `Er is geen factuur ${idIn} in je bedrijf [1].` : `There is no invoice ${idIn} in your company [1].`);
    const at = src(`Invoice ${i.id}`, `Factuur ${i.id}`, `invoices/${encodeURIComponent(i.id)}`);
    const said = i.paid_at || i.status === "paid" ? (nl ? "Hij is betaald, met testgeld." : "It is paid, with test money.")
      : i.status === TO_SIGN ? (nl ? "Hij wacht op een handtekening. Open hem, controleer hem en teken hem daar." : "It waits for a signature. Open it, check it and sign it there.")
        : HELD.has(i.status ?? "") ? (nl ? `Hij wordt vastgehouden: ${why(i, lang)}. Er wordt niets betaald.` : `It is held: ${why(i, lang)}. Nothing is paid.`)
          : i.status === "ready" ? (nl ? "Alle controles zijn in orde. Hij is nog niet ter ondertekening gestuurd." : "Every check passed. It is not sent for signing yet.")
            : (nl ? "Er wacht niets op jou bij deze factuur." : "Nothing waits for you on this one.");
    return from("get_invoice", "Read one invoice", at, `${line(i, lang)}. ${said} [1]`);
  }

  if (Q.vat.test(question)) {
    const quarter = `${ctx.now.getUTCFullYear()}Q${Math.floor(ctx.now.getUTCMonth() / 3) + 1}`;
    const r = await report(db, "vat", new URLSearchParams({ quarter }), ctx.now) as Record<string, unknown>;
    const input = Number(r.input_5b_cents ?? 0), owed = Number(r.owed_5a_cents ?? 0), open = Number(r.uncoded_lines ?? 0);
    const missing = open ? (nl ? ` ${open} ${open === 1 ? "regel heeft" : "regels hebben"} nog geen btw-code, dus dit bedrag is niet compleet.` : ` ${open} ${open === 1 ? "line has" : "lines have"} no VAT code yet, so this figure is not complete.`) : "";
    return from("vat_summary", "Read the VAT summary", src("Your books, VAT", "Je boeken, btw", "books"), nl
      ? `Dit kwartaal (${quarter}) staat er ${amount("EUR", input, lang)} aan btw om terug te vragen en ${amount("EUR", owed, lang)} om af te dragen [1].${missing} Het is een overzicht uit je boeken, geen aangifte.`
      : `This quarter (${quarter}) your books hold ${amount("EUR", input, lang)} of VAT to claim back and ${amount("EUR", owed, lang)} to pay [1].${missing} It is an overview, not a return.`);
  }

  if (Q.limit.test(question)) {
    const last = (await db.select<{ event: string; payload_json: string }>("audit_rows", { subject: "ap.alone_eur" }, { order: ["seq"], desc: true, limit: 1 }))[0];
    let alone: string | null;
    // Only a signed change counts as a limit (src/policy/aloneLimit.ts); a setting written any other way is none.
    try { const to = last?.event === "policy.changed" ? (JSON.parse(last.payload_json) as { to?: unknown }).to : null; alone = typeof to === "string" && Number(to) > 0 ? to : null; } catch { alone = null; }
    const m = await pilotMoney(ctx.sql, ctx.tenantId, ctx.now);
    const cap = m ? (nl ? ` In de pilot is één betaling hoogstens ${amount("EUR", m.invoice_max_cents, lang)} aan testgeld.` : ` In the pilot one payment is at most ${amount("EUR", m.invoice_max_cents, lang)} of test money.`) : "";
    return from("cfo_policy", "Read the limit", src("Settings", "Instellingen", "settings"), (alone
      ? (nl ? `Tot ${amount("EUR", alone, lang)} mag Purser zelf betalen. Daarboven is jouw handtekening nodig [1].` : `Purser may pay up to ${amount("EUR", alone, lang)} by itself. Above that it needs your signature [1].`)
      : (nl ? "Purser mag niets zelf betalen: elke betaling heeft een handtekening nodig [1]." : "Purser may pay nothing by itself: every payment needs a signature [1].")) + cap);
  }

  if (Q.people.test(question)) {
    const at = src("Settings, People", "Instellingen, Mensen", "settings");
    if (!ctx.owner) return from("people", "Read who has access", at, nl ? "Alleen mensen die een eigenaar uitnodigde. Een eigenaar ziet bij Instellingen, Mensen wie dat zijn [1]." : "Only people an owner invited. An owner sees who they are under Settings, People [1].");
    const ROLE: Record<string, [string, string]> = { owner: ["owner", "eigenaar"], cfo: ["may sign", "mag tekenen"], accountant: ["accountant, reads only", "boekhouder, leest alleen"], viewer: ["reads only", "leest alleen"] };
    const all = (await db.select<{ display_name: string; role: string; deactivated_at: string | null }>("users", {}, { order: ["created_at"], limit: 50 })).filter((u) => !u.deactivated_at);
    const list = all.slice(0, 8).map((u) => `- ${name(u.display_name)}: ${(ROLE[u.role] ?? [u.role, u.role])[nl ? 1 : 0]}`).join("\n");
    return from("people", "Read who has access", at, `${nl ? `${all.length === 1 ? "Eén persoon kan" : `${all.length} mensen kunnen`} je bedrijf openen [1]:` : `${all.length === 1 ? "One person" : `${all.length} people`} can open your company [1]:`}\n${list}`);
  }

  const { items, more } = await invoices(db);
  const bound = more ? (nl ? ` Ik keek naar de eerste ${MAX} facturen.` : ` I looked at the first ${MAX} invoices.`) : "";
  const spend = Q.spend.test(question), paid = Q.paid.test(question);
  if (spend || paid) {
    const who = named(question, items), monthly = Q.month.test(question), since = `${ctx.now.toISOString().slice(0, 7)}-01`;
    const when = monthly ? (nl ? " deze maand" : " this month") : "";
    // A supplier was named that is not on file: say so, before any total. A name starts with a capital, past the first word.
    const asked = who.length ? null : [...question.matchAll(/(?<=\S\s+)(\p{Lu}[\p{L}\p{N}&'-]+(?:\s+(?:\p{Lu}[\p{L}\p{N}&'-]*|BV|B\.V\.))*)/gu)].map((m) => m[1]!).find((w) => !/^(Purser|Face|AI|EUR|BTW|VAT|ID)\b/.test(w)) ?? null;
    if (who.length || spend || asked) {
      const r = await spendBy(db, "supplier", monthly ? since : null, null) as { items: { label: string; currency: string; amount: string; count: number }[]; totals: Record<string, string> };
      const at = src("Your payments", "Je betalingen", "transactions");
      if (!who.length) {
        if (asked) return from("spend_breakdown", "Read spend by supplier", at, nl ? `Je hebt geen leverancier met de naam ${name(asked)} [1].` : `You have no supplier called ${name(asked)} [1].`);
        const t = Object.entries(r.totals).map(([c, v]) => amount(c, v, lang)).join(" + ");
        return from("spend_breakdown", "Read spend by supplier", at, t ? (nl ? `Er is${when} ${t} betaald, met testgeld [1].\n` : `${t} was paid${when}, with test money [1].\n`) + r.items.slice(0, 5).map((i) => `- ${name(i.label)}: ${amount(i.currency, i.amount, lang)}`).join("\n")
          : nl ? `Er is${when} niets betaald [1].` : `Nothing was paid${when} [1].`);
      }
      const parts = who.slice(0, 3).map((v) => {
        const got = r.items.filter((i) => i.label.toLowerCase() === v.toLowerCase() && Number(i.amount) > 0);
        const open = items.filter((i) => i.vendor === v && !i.paid_at && !DONE.has(i.status ?? ""));
        const o = open.length ? (nl ? ` Nog open: ${open.slice(0, 3).map((i) => `${name(i.invoice_no)} (${amount(i.currency ?? "EUR", i.total ?? "0", lang)})`).join(", ")}.` : ` Still open: ${open.slice(0, 3).map((i) => `${name(i.invoice_no)} (${amount(i.currency ?? "EUR", i.total ?? "0", lang)})`).join(", ")}.`) : "";
        if (got.length) return (nl ? `${got.map((g) => amount(g.currency, g.amount, lang)).join(" + ")} betaald aan ${name(v)}${when}, met testgeld [1].` : `${got.map((g) => amount(g.currency, g.amount, lang)).join(" + ")} was paid to ${name(v)}${when}, with test money [1].`) + o;
        return (spend ? (nl ? `Er is${when} niets betaald aan ${name(v)} [1].` : `Nothing was paid to ${name(v)}${when} [1].`) : nl ? `Nog niet: er is${when} niets betaald aan ${name(v)} [1].` : `Not yet: nothing was paid to ${name(v)}${when} [1].`) + o;
      });
      return from("spend_breakdown", "Read spend by supplier", at, parts.join("\n"));
    }
  }

  const today = ctx.now.toISOString().slice(0, 10);
  if (Q.late.test(question)) {
    const late = items.filter((i) => !i.paid_at && !DONE.has(i.status ?? "") && (i.due_date ?? "9999") < today);
    if (!late.length) return from("list_invoices", "Read your invoices", invs, (nl ? "Er is geen factuur te laat [1]." : "No invoice is overdue [1].") + bound);
    return from("list_invoices", "Read your invoices", invs, `${nl ? `${late.length === 1 ? "Eén factuur is" : `${late.length} facturen zijn`} te laat [1]:` : `${late.length === 1 ? "One invoice is" : `${late.length} invoices are`} overdue [1]:`}\n${late.slice(0, 5).map((i) => `- ${line(i, lang)}, ${nl ? "verviel" : "was due"} ${day(i.due_date!, lang)}`).join("\n")}${rest(late, nl)}${bound}`);
  }
  if (Q.why.test(question) || Q.waits.test(question)) {
    const sign = items.filter((i) => i.status === TO_SIGN), held = items.filter((i) => HELD.has(i.status ?? ""));
    const out: string[] = [];
    if (sign.length && !(/\b(held|vastgehouden|blocked|geblokkeerd)\b/i.test(question))) out.push(`${nl ? `${sign.length === 1 ? "Eén factuur wacht" : `${sign.length} facturen wachten`} op een handtekening [1]:` : `${sign.length === 1 ? "One invoice waits" : `${sign.length} invoices wait`} for a signature [1]:`}\n${sign.slice(0, 5).map((i) => `- ${line(i, lang)}`).join("\n")}${rest(sign, nl)}`);
    if (held.length) out.push(`${nl ? `${held.length === 1 ? "Eén factuur wordt" : `${held.length} facturen worden`} vastgehouden [1]:` : `${held.length === 1 ? "One invoice is" : `${held.length} invoices are`} held [1]:`}\n${held.slice(0, 5).map((i) => `- ${line(i, lang)}: ${why(i, lang)}`).join("\n")}${rest(held, nl)}`);
    if (!out.length) out.push(!items.length ? (nl ? "Er wacht niets op je. Je hebt nog geen facturen [1]." : "Nothing waits for you. You have no invoices yet [1].") : nl ? "Er wacht niets op je en er wordt niets vastgehouden [1]." : "Nothing waits for you and nothing is held [1].");
    return from("list_invoices", "Read your invoices", invs, out.join("\n") + bound);
  }
  return null;
}
