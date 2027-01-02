// One invoice for the person whose Microsoft account is tied (./teams.ts GET /v1/teams/mine/{id}): the invoice as Purser read it, what the
// checks said, and why it is held, to look at (./teamsReason.ts). It is what the same person reads of it on the invoice's page in Purser
// (GET /v1/invoices/{id}, the right to read), and less: no note, no document, no VAT number, no person's name; of an account its last four.
// Every query carries the company's id (../../src/tenant.ts). A sentence of the document's stands in quotes, cut and without a link.
import { plain } from "../../src/alertWords.js";
import { localDay } from "../../src/localDay.js";
import type { SignedNote } from "../../../src/policy/signedNote.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import { readByModel } from "../../../src/lib/readBy.js";
import { checkRows, copySides, ending, findingsOf, heldOf, reasonOf, type CheckRow, type Reason, type Side } from "./teamsReason.js";
import { paymentsOf, rowOf, whyWords, type Payment, type Person, type State, type TabRow } from "./teamsView.js";
import { dayWords, localClock, money, word, type Lang, type RowWord } from "./teamsWords.js";

/** The invoice as the sheet of ./officeLook.ts takes it, in words; what was not read is not on it. `ai`: a model read it, and the sheet says so (EU AI Act Art. 50). */
export interface Paper { title: string; from: string; facts: [label: string, value: string, key: string][]; rows: [string, string][]; total: [string, string]; to: [string, string] | null; note: string; ai: boolean; wrong: string; sign: "waits" | ""; tag: { icon: string; label: string } }
export interface Note { sha: string; signatures: "passkey" | "passkey,pq"; amount: string; payee: string; invoice: string; due: string; account: string; at: string; check: string; /** The same in the page's own language. */ says: string }
export interface Why { why: string; next: string; known: Side | null; here: Side | null; quotes: { text: string; where: string }[]; note: string }
export interface OneAnswer { lang: Lang; id: string; row: TabRow; paper: Paper; checks: CheckRow[]; checks_h: string; /** What a signed payment leaves (../../../src/policy/signedNote.ts), for the seal and the note of ./officeLook.ts; null while nobody signed it, for one Purser paid alone, and for one that is held. */ note: Note | null; reason: Why | null; /** Where the checks do not hold it: what there is to say besides its state. */ says: string; foot: string }

interface Row { id: string; vendor: string; invoice_no: string; due_date: string; currency: string; total: string; status: string; doc_sha256: string; body_json: string }
const parsed = (raw: string): Record<string, unknown> => { try { const v = JSON.parse(raw) as unknown; return v && typeof v === "object" ? v as Record<string, unknown> : {}; } catch { return {}; } };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A sentence of a document's: no markup, no link, no account but its last four, and cut. */
const sentence = (t: string): string => plain(t.slice(0, 2_000).replace(/<\/?[a-z][^<>]{0,200}>/gi, ""), 180);
const TAG: Record<State, string> = { waits: "feather", ready: "check", stopped: "x", unsure: "triangle-alert", sent_back: "triangle-alert", signed: "check", paid: "check", ended: "x" };
const TAGS = { account: "t_account", names: "t_names", sum: "t_sum", copy: "t_copy", words: "t_words", plain: "stopped" } as const satisfies Record<Reason["kind"], RowWord>;
const STATES: Partial<Record<string, "r_paid" | "r_no" | "r_waits">> = { paid: "r_paid", paid_elsewhere: "r_paid", rejected: "r_no", waiting_cfo: "r_waits", ready: "r_waits" };

export async function invoiceAnswer(sql: Sql, p: Person, id: string, o: { now: Date; lang: Lang; origin: string; /** The engine's note of a payment, when it was signed. */ signed?: (proposalId: string) => Promise<SignedNote | null> }): Promise<OneAnswer | null> {
  const db = new TenantDb(sql, p.tenantId), r = await db.one<Row>("invoices", { id });
  if (!r) return null;
  // Where it stands, by the very rules of the list.
  const pay = (await paymentsOf(sql, p, o.now, [id], true)).items.find((x) => x.id === id);
  if (!pay) return null;
  const pid = parsed(r.body_json).proposal_id, note = (pay.state === "signed" || pay.state === "paid") && typeof pid === "string" && o.signed ? await o.signed(pid) : null;
  return { ...await sheetOf(db, r, pay, o), row: rowOf(pay, o), note: note && note.test_money ? noteOf(note, o) : null };
}

/** The note's own words are English on every page, since it can be printed and shared (../../src/consoleNote.ts); the line under it is the page's. It says it is test money, so one that is not has none. */
function noteOf(n: SignedNote, o: { now: Date; lang: Lang }): Note {
  const today = localDay(o.now.toISOString()), at = new Date(n.signed_at), when = (l: Lang) => `${dayWords(localDay(n.signed_at), today, l)}, ${localClock(at)}`, tail = ` · ${n.payee}`, no = n.invoice_no ?? "";
  return { sha: n.terms_sha256, signatures: n.signatures.includes("post_quantum") ? "passkey,pq" : "passkey", amount: money(n.amount, n.currency, "en"), payee: plain(n.payee), invoice: plain(no.endsWith(tail) ? no.slice(0, -tail.length) : no, 40), due: n.due ? dayWords(n.due, today, "en") : "",
    account: /^[0-9A-Z]{4}$/.test(n.account_ending ?? "") ? n.account_ending! : "", at: when("en"), check: "Check it on this payment's page in Purser", says: word(o.lang, n.signatures.includes("post_quantum") ? "n_signed_pq" : "n_signed", { t: when(o.lang) }) };
}

async function sheetOf(db: TenantDb, r: Row, pay: Payment, o: { now: Date; lang: Lang; origin: string }): Promise<Omit<OneAnswer, "row" | "note">> {
  const { lang: l } = o, today = localDay(o.now.toISOString()), body = parsed(r.body_json), h = heldOf(r, body), read = h.reading, raw = findingsOf(body.findings);
  const said = r.doc_sha256 ? await db.select<{ event: string; payload_json: string }>("audit_rows", { subject: r.doc_sha256, event: { in: ["ap.checks", "document.injection_flagged", "ap.hidden_text"] } }, { order: ["seq"], desc: true, limit: 20 }) : [];
  const last = (event: string): Record<string, unknown> | null => { const x = said.find((s) => s.event === event); return x ? parsed(x.payload_json) : null; };
  const ran = last("ap.checks"), passed = ran && Array.isArray(ran.passed) ? ran.passed.filter((c): c is string => typeof c === "string") : null;
  const credit = h.doc_kind === "credit_note", amount = (a: string) => (/^\d/.test(a) ? money(credit ? `-${a}` : a, read.currency, l) : "");
  const last4 = (read.iban || read.account_number || (typeof body.iban_last4 === "string" ? body.iban_last4 : "")).replace(/[^A-Za-z0-9]/g, "").slice(-4), readBy = typeof body.read_by === "string" ? body.read_by : null, ai = readBy !== null && readByModel(readBy);
  const day = (d: string) => (DAY.test(d) ? dayWords(d, today, l) : "");
  // Only while it is held for what was found; once a person decided on it, where its payment stands is the reason.
  const reason = pay.state === "stopped" && pay.why.today?.startsWith("w_") ? reasonOf(h, l) : null, quotes: Why["quotes"] = [];
  let { known = null, here = null } = reason ?? {};
  if (reason?.kind === "words") {
    const list = (x: Record<string, unknown> | null, k: string) => (Array.isArray(x?.[k]) ? x[k] as { excerpt?: unknown; page?: unknown }[] : []);
    for (const [items, where] of [[list(last("ap.hidden_text"), "runs"), "r_hidden"], [list(last("document.injection_flagged"), "findings"), "r_open"]] as const) for (const x of items) {
      const t = typeof x?.excerpt === "string" ? sentence(x.excerpt) : "";
      if (t && quotes.length < 2 && !quotes.some((q) => q.text.includes(t) || t.includes(q.text))) quotes.push({ text: t, where: word(l, where) });
    }
    // An older record, or one of a runner's: the finding quotes it itself.
    const own = /"([^"]{12,})"/.exec(h.findings.find((f) => f.code === "hidden_text")?.detail ?? "")?.[1];
    if (!quotes.length && own) quotes.push({ text: sentence(own), where: word(l, "r_hidden") });
  }
  if (reason?.kind === "copy" && reason.of) {
    const other = await db.one<Row>("invoices", { id: reason.of });
    if (other) {
      const b = parsed(other.body_json), x = heldOf(other, b).reading;
      ({ known, here } = copySides({ invoice_no: other.invoice_no, total: other.total, currency: other.currency, issue_date: x.issue_date, state: word(l, STATES[other.status] ?? "r_there") }, h, today, l));
    }
  }
  const facts: [string, string, string][] = [[word(l, "p_no"), plain(read.invoice_no, 40), "number"], [word(l, "p_date"), day(read.issue_date), "date"], [word(l, "p_due"), day(read.due_date), "due"]];
  const rows: [string, string][] = [[word(l, "p_net"), amount(read.subtotal)], [word(l, "p_tax"), amount(read.tax)]];
  const paper: Paper = {
    title: word(l, credit ? "p_credit" : "p_invoice"), from: plain(read.vendor) || word(l, "supplier"), facts: facts.filter(([, v]) => v), rows: rows.filter(([, v]) => v), total: [word(l, "p_total"), amount(read.total) || "-"],
    to: last4 ? [word(l, "p_to"), ending(last4)] : null, note: word(l, ai ? "p_ai" : "p_read"), ai, wrong: reason?.mark ?? "", sign: pay.state === "waits" ? "waits" : "",
    tag: { icon: TAG[pay.state], label: reason ? word(l, TAGS[reason.kind]) : word(l, pay.label) },
  };
  // What holds it first, in the words of the label: the whole sentence stands above it already.
  // Red is for what is refused: of one that is not held, a finding is something to know.
  const found = (raw ? checkRows(passed, raw, l) : []).map((c): CheckRow => (c.is === "stop" && pay.state !== "stopped" ? { ...c, is: "look" } : c)), first = reason && reason.kind !== "plain" ? found.find((c) => `${c.text}.` === reason.why) : undefined;
  const checks = first ? [{ ...first, text: paper.tag.label }, ...found.filter((c) => c !== first)] : found;
  return {
    lang: l, id: r.id, paper, checks, checks_h: word(l, "p_checks"), says: reason || pay.why.own === "passed" ? "" : `${whyWords(pay.why, l)}.`, foot: word(l, "foot_tab"),
    reason: reason ? { why: reason.why, next: reason.next, known, here, quotes, note: quotes.length ? word(l, "r_data") : "" } : null,
  };
}
