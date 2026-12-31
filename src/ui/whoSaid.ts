// "Who said what" about one invoice (31 Dec 2026; docs/who-said-what.md): the readers, Purser's checks, the Checker, the
// Coder, the Payer and a person, each with their last word, in the order it happened; what did not count, and who overruled
// it. Pure: events in, at most SAID_MAX lines out. Nothing in the engine reads it, and it decides nothing.
//
// Three rules hold it:
//   - No line without its record. A step that wrote no event has no line, and nothing takes its place. Where the log holds
//     none of them, `recorded` is false; nobody is then said to have agreed.
//   - No quarrel that was none. A word is overruled only where the row itself says so (`overridden`, `plan_stands`,
//     `overridden_by` of a coding, a reading that was not used). A rule beside an action that stood is no quarrel.
//   - Only what publicEvent lets out (src/engine/events.ts) comes in. The rows themselves hold whole account numbers, what a
//     model wrote and who a person was: none of it is here, and people stand by their role.
import { readIsAi } from "../lib/aiMark.js";
import type { EngineEvent } from "../engine/events.js";

export type Lang = "en" | "nl";
export type Voice = "reader" | "own_reader" | "stronger_reader" | "second_reader" | "checks" | "checker" | "coder" | "payer" | Signer;
/** Who a person is, as far as the record or the company says it: never a name. */
export type Signer = "owner" | "cfo" | "person";
export interface SaidLine {
  who: Voice; name: string;
  /** A code for a program, and the same in a word or two for a person. */
  verdict: string; word: string;
  /** One or two sentences more; empty when the word says it all. */
  says: string;
  /** False: it did not count. */
  used: boolean;
  /** Purser's own code put another answer in its place. */
  overruled_by?: "checks";
  /** The rule or the finding by its code, for a specialist. */
  rule?: string;
  /** What the Checker wrote as its reason (masked, its first sentence): a model's words, to show in quotes and as text. */
  own_words?: string;
  /** Asked more than once: how often. */
  times?: number;
  at: string;
}
export interface WhoSaid { recorded: boolean; /** Every voice said yes, and there were two at least. */ agreed: boolean; /** Something was overruled, or two readings differed. */ disputed: boolean; lines: SaidLine[] }
export interface SaidOptions {
  lang: Lang;
  /** The checks' reason in the words the first screen says it in, for these codes. */
  reason(codes: readonly string[]): string;
  /** In which role a payment was signed, by the number of the row that says so. */
  signer(seq: number): Signer;
  /**
   * What the invoice is held for as it stands: by code (the findings' codes, and the reason in words), and whether the
   * Checker's own word is among it. The row of the checks is written once, when the invoice comes in; a copy that arrives
   * later, a correction, an added supplier or an owner's go-ahead change this and write no such row. Absent: not known.
   */
  now?: { codes: readonly string[]; why: string; checker: boolean };
  /** The scan's finding as the invoice carries it: it names the fields that differ. */
  scan?: string;
}

/** Every voice at once: three of reading, the checks, three agents and one person is one more, and a scan has no stronger reader. */
export const SAID_MAX = 7;

const W = {
  en: {
    name: { reader: "Reader", own_reader: "Purser's own reader", stronger_reader: "Stronger reader", second_reader: "Second reader", checks: "Purser's checks", checker: "Checker", coder: "Coder", payer: "Payer", owner: "An owner", cfo: "The CFO", person: "A person" },
    read: "Read it", unread: "Could not read it", again: "Read it again", same: "The same", differ: "Different", differ_own: "Not twice the same", no_answer: "No answer",
    not_match: "Not used: it did not match the document.", newer: "Not used: a stronger reader read it again.", stood_in: "Purser's own reader stood in.", took: "This reading was used.",
    read_off: "It read {f} differently.", read_off_own: "It read {f} differently the second time.", off: "It read something else.", off_own: "The two readings were not the same.", and: " and ",
    fields: { vendor: "the supplier", supplier: "the supplier", iban: "the account", account: "the account", total: "the total", amount: "the amount", currency: "the currency", invoice_no: "the invoice number", reference: "the reference", due_date: "the due date", doc_kind: "the kind of document" },
    nothing: "Nothing found", stop: "Stop", then: "When it came in: {r} Not any more.",
    pay: "Pay", ask_cfo: "Ask the CFO", hold: "Stop", reject: "Reject", stricter: "Purser's checks were stricter.", decided: "Purser's checks decided.",
    above_alone_limit: "It is above the amount Purser may pay alone.", no_alone_limit: "No limit is set to pay alone, so a person signs.", alone_limit_other_currency: "The limit to pay alone is in another currency.", amount_unreadable: "The amount could not be read.", scan_needs_person: "A person signs a scan.", invalid_action: "It gave no answer that can be followed.",
    account: "Ledger account {a}", own_booking: "Its own booking", by_code: "Purser's code chose it.", refused: "Refused by code, which chose account {a}.", refused_0: "Refused by code.",
    bank_local: "Bank transfer", bank_swift: "International transfer", plan: "Purser used its own plan.", held: "Purser's code held it.",
    corrected: "Corrected", typed: "Filled in", carry_on: "Carry on", ended: "This no longer counts: the invoice changed, or something else came up.", no: "Do not pay", signed: "Signed", not_signed: "Not signed",
    "proposal.cancelled": "This no longer counts: the payment was cancelled.", "proposal.expired": "This no longer counts: the payment ran out of time.", "proposal.needs_reapproval": "This no longer counts: it needs a new signature.",
    months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  },
  nl: {
    name: { reader: "Lezer", own_reader: "Pursers eigen lezer", stronger_reader: "Sterkere lezer", second_reader: "Tweede lezer", checks: "Controles van Purser", checker: "Controleagent", coder: "Boeker", payer: "Betaalagent", owner: "Een eigenaar", cfo: "De CFO", person: "Iemand" },
    read: "Las hem", unread: "Kon hem niet lezen", again: "Las hem opnieuw", same: "Hetzelfde", differ: "Anders", differ_own: "Niet twee keer hetzelfde", no_answer: "Geen antwoord",
    not_match: "Niet gebruikt: het klopte niet met het document.", newer: "Niet gebruikt: een sterkere lezer las hem opnieuw.", stood_in: "Pursers eigen lezer nam het over.", took: "Deze lezing is gebruikt.",
    read_off: "Die las {f} anders.", read_off_own: "Die las {f} de tweede keer anders.", off: "Die las iets anders.", off_own: "De twee lezingen waren niet gelijk.", and: " en ",
    fields: { vendor: "de leverancier", supplier: "de leverancier", iban: "de rekening", account: "de rekening", total: "het totaal", amount: "het bedrag", currency: "de valuta", invoice_no: "het factuurnummer", reference: "het kenmerk", due_date: "de vervaldatum", doc_kind: "het soort document" },
    nothing: "Niets gevonden", stop: "Tegenhouden", then: "Toen hij binnenkwam: {r} Nu niet meer.",
    pay: "Betalen", ask_cfo: "Vraag de CFO", hold: "Tegenhouden", reject: "Afwijzen", stricter: "Controles van Purser waren strenger.", decided: "De controles van Purser beslisten.",
    above_alone_limit: "Het is meer dan Purser zelf mag betalen.", no_alone_limit: "Er is geen limiet om zelf te betalen, dus tekent iemand.", alone_limit_other_currency: "De limiet om zelf te betalen is in een andere valuta.", amount_unreadable: "Het bedrag was niet te lezen.", scan_needs_person: "Bij een scan tekent iemand.", invalid_action: "Het antwoord was niet te volgen.",
    account: "Grootboek {a}", own_booking: "Zijn eigen boeking", by_code: "Pursers code koos die.", refused: "Geweigerd door code, die rekening {a} koos.", refused_0: "Geweigerd door code.",
    bank_local: "Bankoverschrijving", bank_swift: "Overschrijving naar het buitenland", plan: "Purser gebruikte zijn eigen plan.", held: "Pursers code hield het tegen.",
    corrected: "Verbeterd", typed: "Ingevuld", carry_on: "Doorgaan", ended: "Dit telt niet meer: de factuur veranderde, of er kwam iets anders op.", no: "Niet betalen", signed: "Getekend", not_signed: "Niet getekend",
    "proposal.cancelled": "Dit telt niet meer: de betaling is geannuleerd.", "proposal.expired": "Dit telt niet meer: de tijd voor deze betaling is om.", "proposal.needs_reapproval": "Dit telt niet meer: er is een nieuwe handtekening nodig.",
    months: ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"],
  },
} as const;
type Field = keyof (typeof W)["en"]["fields"];
/** What ends a signature before the payment ran (src/policy/approvals.ts). */
const ENDS = ["proposal.cancelled", "proposal.expired", "proposal.needs_reapproval"] as const;
const LIMITS = ["above_alone_limit", "no_alone_limit", "alone_limit_other_currency", "amount_unreadable", "scan_needs_person", "invalid_action"] as const;

/** The fields a scan's finding says were read differently (src/ap/scan.ts scanFinding): only names Purser itself has for them. */
export function scanDiffers(detail: string): { first: Field[]; second: Field[] } {
  const pick = (re: RegExp): Field[] => [...new Set((re.exec(detail)?.[1] ?? "").split(",").map((x) => x.trim().replace(/ /g, "_")).filter((x): x is Field => Object.hasOwn(W.en.fields, x)))];
  return { first: pick(/\btwo readings differ on ([^;]*?)(?:, and the independent second reader|;|$)/), second: pick(/\bdoes not agree on ([^;]*?)(?:;|$)/) };
}

const READING = /^(?:claude|azure|own)(?:_ai)?\.(read|fallback)$/;
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const codesOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const one = (s: string, a: string) => s.replace("{a}", a);

export function whoSaid(events: readonly EngineEvent[], o: SaidOptions): WhoSaid {
  const w = W[o.lang], lines: (SaidLine & { seq: number })[] = [];
  const E = [...events].sort((a, b) => a.seq - b.seq);
  const all = (name: string) => E.filter((e) => e.event === name), last = (name: string) => all(name).at(-1);
  const put = (who: Voice, e: EngineEvent, l: Omit<SaidLine, "who" | "name" | "says" | "used" | "at"> & { says?: string; used?: boolean }, seq = e.seq) => { lines.push({ who, name: w.name[who], says: "", used: true, ...l, at: e.ts, seq }); };
  const day = (v: unknown): string => { const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(text(v)), name = m && w.months[Number(m[1]) - 1]; return name ? `${Number(m[2])}\u00a0${name}` : ""; };
  const stop = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

  // ── Reading ──
  /** The last reading under this task's name: read, or asked and not used. */
  const task = (re: RegExp) => E.filter((e) => READING.test(e.event) && re.test(e.subject ?? "")).at(-1), read = (e: EngineEvent | undefined) => !!e && READING.exec(e.event)?.[1] === "read";
  const first = task(/^ap\.read:/), scan = task(/^ap\.scan:forward:/);
  // A document that was read once more later starts over: what a stronger or a second reader said before that is of the reading before.
  const since = (e: EngineEvent | undefined, start: EngineEvent | undefined) => (e && start && e.seq < start.seq ? undefined : e);
  const again = since(task(/^ap\.reread:/), first), twice = since(task(/^ap\.scan:reverse:/), scan), second = since(task(/^ap\.scan:second:/), scan);
  const checks = last("ap.checks"), failed = codesOf(checks?.fields["failed"]), noted = codesOf(checks?.fields["noted"]), received = last("ap.received");
  const refused = last("ap.reading_escalated"), unused = last("ap.reading_not_used"), off = scanDiffers(o.scan ?? "");
  const list = (f: readonly Field[]) => { const n = [...new Set(f.map((x) => w.fields[x]))]; return n.length > 1 ? `${n.slice(0, -1).join(", ")}${w.and}${n.at(-1)!}` : n[0] ?? ""; };
  const after = (e: EngineEvent | undefined, than: EngineEvent) => !!e && e.seq > than.seq;
  if (read(first)) {
    const no = after(refused, first!);
    put("reader", first!, no || after(again, first!) ? { verdict: "read", word: w.read, used: false, overruled_by: "checks", says: no ? w.not_match : w.newer } : { verdict: "read", word: w.read });
  } else if (read(scan)) {
    // Two looks by the same reader that differ are its own; only then is no second reader asked (src/ap/scan.ts).
    const own = read(twice) && !second && failed.includes("read_from_scan") && off.first.length > 0;
    put("reader", scan!, own ? { verdict: "differ", word: w.differ_own, says: w.read_off_own.replace("{f}", list(off.first)) } : { verdict: "read", word: w.read });
  } else if (first ?? scan ?? (received && received.fields["read_by"] && !readIsAi(received.fields["read_by"]) ? received : undefined)) {
    const e = (first ?? scan ?? received)!, none = failed.includes("no_text") || failed.includes("text_not_read");
    put("own_reader", e, none ? { verdict: "unread", word: w.unread } : { verdict: "read", word: w.read }, e === received ? 0 : e.seq);
  }
  if (again) {
    const no = after(unused, again), says = w.stood_in;
    if (!read(again)) put("stronger_reader", again, { verdict: "no_answer", word: w.no_answer, used: false, says: no ? says : "" });
    else put("stronger_reader", again, no ? { verdict: "read", word: w.again, used: false, overruled_by: "checks", says: `${w.not_match} ${says}` } : { verdict: "read", word: w.again, says: w.took });
  }
  if (second) {
    if (!read(second)) put("second_reader", second, { verdict: "no_answer", word: w.no_answer, used: false });
    else if (noted.includes("read_from_scan")) put("second_reader", second, { verdict: "same", word: w.same });
    else if (failed.includes("read_from_scan")) put("second_reader", second, { verdict: "differ", word: w.differ, says: off.second.length ? w.read_off.replace("{f}", list(off.second)) : w.off });
    else put("second_reader", second, { verdict: "read", word: w.again });
  }

  // ── Purser's checks, and the three agents ──
  // What holds it now goes before what the row of its arrival says; where that is over, the row is told as of then.
  const now = o.now?.codes ?? failed, told = now.length ? now : failed, held = checks && told.length ? stop(now.length && o.now ? o.now.why : o.reason(told)) : "";
  if (checks) {
    // Held for something new: it stands where the log says the invoice was held, where it says so.
    const later = now.some((x) => !failed.includes(x)) ? all("ap.status").filter((e) => e.seq > checks.seq && ["blocked", "needs_review", "needs_vendor"].includes(text(e.fields["status"]))).at(-1) : undefined;
    put("checks", later ?? checks, !held ? { verdict: "nothing", word: w.nothing } : { verdict: "stop", word: w.stop, rule: told.join(", "), ...(now.length ? { says: held } : { used: false, says: w.then.replace("{r}", held) }) });
  }
  /** Why code was stricter, in plain words; not said again when the line of the checks says it. */
  const why = (rule: string) => ((LIMITS as readonly string[]).includes(rule) ? w[rule as (typeof LIMITS)[number]] : stop(o.reason([rule])));
  /** The last word of an agent, and how often it was asked: an answer that was used again carries the same request. */
  const agent = (name: string): { e: EngineEvent; times?: number } | null => {
    const rows = all(name), e = rows.at(-1), n = new Set(rows.map((r) => text(r.fields["request_id"]) || String(r.seq))).size;
    return e ? { e, ...(n > 1 ? { times: n } : {}) } : null;
  };
  const c = agent("ap.checker_decided");
  if (c) {
    // What it said against the invoice stands through a later answer, and through none (src/ap/checkerAgent.ts standingWords, lastChecked).
    const own = all("ap.checker_decided").filter((e) => e.fields["source"] !== "fallback"), against = own.filter((e) => ["hold", "reject"].includes(text(e.fields["action"])) || e.fields["overridden_by"] === "invalid_action").at(-1);
    if (against && (o.now?.checker || against === own.at(-1))) c.e = against;
    const f = c.e.fields, action = text(f["action"]), rule = text(f["overridden_by"]), t = c.times ? { times: c.times } : {};
    if (f["source"] === "fallback") put("checker", c.e, { verdict: "no_answer", word: w.no_answer, used: false, says: w.decided, ...t });
    else if (["pay", "ask_cfo", "hold", "reject"].includes(action) || f["overridden"] === true) {
      const known = action as "pay" | "ask_cfo" | "hold" | "reject", said = text(f["reason"]);
      put("checker", c.e, { verdict: action || "none", word: w[known] ?? w.no_answer, ...(said ? { own_words: said } : {}), ...(f["overridden"] === true ? { used: false, overruled_by: "checks" as const, says: rule && !told.includes(rule) && why(rule) !== held ? `${w.stricter} ${why(rule)}` : w.stricter, ...(rule ? { rule } : {}) } : {}), ...t });
    }
  }
  const k = agent("ap.coded");
  if (k) {
    const f = k.e.fields, a = text(f["account"]), rule = text(f["overridden_by"]);
    if (rule) put("coder", k.e, { verdict: "account", word: w.own_booking, used: false, overruled_by: "checks", rule, says: a ? one(w.refused, a) : w.refused_0 });
    // Without a refusal this row names whose choice it was: the agent's, or code's (also when it books as a person did before).
    else if (a) put("coder", k.e, { verdict: "account", word: one(w.account, a), ...(f["source"] === "claude" ? {} : { says: w.by_code }) });
  }
  const p = agent("ap.payer_proposed");
  if (p) {
    const f = p.e.fields, rail = text(f["rail"]), word = [rail === "bank_swift" ? w.bank_swift : rail === "bank_local" ? w.bank_local : "", day(f["pay_on"])].filter(Boolean).join(", "), own = f["plan_stands"] === true, no = own || f["overridden"] === true, t = p.times ? { times: p.times } : {};
    if (f["source"] === "fallback") put("payer", p.e, { verdict: "no_answer", word: w.no_answer, used: false, says: w.plan, ...t });
    // The rule beside a plan that was not used is the reason only where the proposal itself was held.
    else if (word) put("payer", p.e, { verdict: "plan", word, ...(no ? { used: false, overruled_by: "checks" as const, says: own ? w.plan : w.held, ...(f["overridden"] === true && text(f["overridden_by"]) ? { rule: text(f["overridden_by"]) } : {}) } : {}), ...t });
  }

  // ── A person, by role ──
  const people: (SaidLine & { seq: number })[] = [], act = (who: Signer, e: EngineEvent | undefined, verdict: string, word: string, more: Partial<SaidLine> = {}) => { if (e) people.push({ who, name: w.name[who], verdict, word, says: "", used: true, ...more, at: e.ts, seq: e.seq }); };
  const fixed = last("ap.corrected"), go = last("ap.hold_cleared"), over = go && all("ap.hold_clearance_ended").some((e) => e.seq > go.seq && e.fields["clearance_id"] === go.fields["clearance_id"]);
  act("person", fixed, "corrected", fixed?.fields["typed"] === true ? w.typed : w.corrected);
  // Only an owner can end a hold, with their passkey (POST /v1/engine/invoices/{id}/hold-cleared).
  act("owner", go, "carry_on", w.carry_on, over ? { used: false, says: w.ended } : {});
  // A no to its payment moves the invoice too: one act, told by its own row below.
  act("person", last("ap.do_not_pay") ?? (last("proposal.rejected") ? [] : all("ap.status")).filter((e) => e.fields["status"] === "rejected" && e.actor === "human").at(-1), "no", w.no);
  const decided = E.filter((e) => e.event === "proposal.approved" || e.event === "proposal.rejected").at(-1);
  if (decided) {
    const yes = decided.event === "proposal.approved", end = yes && ENDS.findLast((x) => all(x).some((e) => e.seq > decided.seq));
    act(o.signer(decided.seq), decided, yes ? "signed" : "not_signed", yes ? w.signed : w.not_signed, end ? { used: false, says: w[end] } : {});
  }
  people.sort((a, b) => a.seq - b.seq);
  lines.push(...people.slice(-Math.max(1, SAID_MAX - lines.length)));

  lines.sort((a, b) => a.seq - b.seq);
  const out = lines.map(({ seq: _seq, ...l }): SaidLine => l), voices = out.filter((l) => !["owner", "cfo", "person"].includes(l.who)), said = (v: string) => out.some((l) => l.verdict === v);
  const disputed = out.some((l) => l.overruled_by !== undefined || l.verdict === "differ");
  return { recorded: out.length > 0, disputed, agreed: voices.length > 1 && voices.some((l) => l.verdict === "nothing") && out.every((l) => l.used) && !disputed && !["hold", "reject", "stop", "unread", "no", "not_signed", "corrected", "carry_on"].some(said), lines: out };
}
