// The breach desk's rules, as plain functions of what was recorded (no database, no clock of its own): the four
// questions, what they freeze, which clocks run, and the ONE next step. cloud/src/breach/ keeps the record and does the
// freezing; this file only decides, so a test can hold every decision.
import { holdsAccounts } from "../lib/personalData.js";
import { SUPERVISOR_HOURS, type Words } from "./law.js";

export const KINDS = ["our_device", "device", "api_key", "account", "supplier", "wrong_recipient", "unknown"] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_WORDS: Record<Kind, Words> = {
  our_device: { en: "A laptop or phone of Purser's is gone", nl: "Een laptop of telefoon van Purser is weg" },
  device: { en: "A customer's laptop or phone is gone", nl: "Een laptop of telefoon van een klant is weg" },
  api_key: { en: "An API key leaked", nl: "Een API-sleutel is gelekt" },
  account: { en: "Someone signed in who should not", nl: "Iemand logde in die dat niet mocht" },
  supplier: { en: "A supplier of ours was hacked", nl: "Een leverancier van ons is gehackt" },
  wrong_recipient: { en: "Data went to the wrong person", nl: "Gegevens gingen naar de verkeerde" },
  unknown: { en: "I do not know yet", nl: "Dat weet ik nog niet" },
};

export type Ongoing = "yes" | "no" | "unknown";
export interface Answers {
  kind: Kind;
  /** When it may have started (UTC); null: unknown, said as unknown everywhere. */
  since: string | null;
  /** The companies whose data it may be; "all", or null when nobody knows yet. */
  companies: readonly string[] | "all" | null;
  /** Purser's own data too (its site, pilot requests, its log): Purser is controller for it. */
  own_data: boolean;
  ongoing: Ongoing;
  /** The leaked key's public id (k…), never the key. */
  key_id?: string | null;
}

// ---- Freezing ---------------------------------------------------------------------------------------------------------

export const AUTO = ["platform_freeze", "end_sessions", "end_new_access", "revoke_key", "revoke_all_keys", "seal_evidence"] as const;
export type Auto = (typeof AUTO)[number];
export const MANUAL = ["replace_admin_key", "wipe_device", "sign_out_accounts", "rotate_supplier_secret", "ask_supplier", "ask_recipient", "customer_new_key", "customer_remove_passkey"] as const;
export type Manual = (typeof MANUAL)[number];

export const ACTION_WORDS: Record<Auto | Manual, Words> = {
  platform_freeze: { en: "Freeze the platform: nothing is written, approved or paid", nl: "Het platform bevriezen: niets wordt geschreven, goedgekeurd of betaald" },
  end_sessions: { en: "Sign everyone out at these companies", nl: "Iedereen bij deze bedrijven uitloggen" },
  end_new_access: { en: "Revoke the keys and open invitations made at these companies since it began (not known: the last 30 days)", nl: "De sleutels en open uitnodigingen intrekken die bij deze bedrijven zijn gemaakt sinds het begon (niet bekend: de laatste 30 dagen)" },
  revoke_key: { en: "Revoke the leaked key, and the keys it made", nl: "De gelekte sleutel intrekken, en de sleutels die ermee zijn gemaakt" },
  revoke_all_keys: { en: "Revoke every API key of these companies, as nobody knows which one leaked", nl: "Alle API-sleutels van deze bedrijven intrekken, omdat niemand weet welke lekte" },
  seal_evidence: { en: "Seal the security log of this period with a fingerprint", nl: "Het beveiligingslog van deze periode verzegelen met een vingerafdruk" },
  replace_admin_key: { en: "Take your admin key out of ADMIN_KEYS and deploy, then set up a new one. Until then a session on that laptop can stay open for up to eight hours.", nl: "Haal je beheersleutel uit ADMIN_KEYS en zet het live, en maak dan een nieuwe. Tot die tijd kan een sessie op die laptop nog acht uur open blijven." },
  wipe_device: { en: "Lock and wipe the device from another one (Find My, or its maker's own service)", nl: "Vergrendel en wis het apparaat vanaf een ander apparaat (Zoek mijn, of de dienst van de maker)" },
  sign_out_accounts: { en: "Sign that device out of your mail, GitHub and Cloudflare", nl: "Log dat apparaat uit bij je mail, GitHub en Cloudflare" },
  rotate_supplier_secret: { en: "Replace every key and password that supplier holds or gave us", nl: "Vervang elke sleutel en elk wachtwoord dat die leverancier heeft of ons gaf" },
  ask_supplier: { en: "Ask the supplier in writing: what was taken, of whom, from when to when", nl: "Vraag de leverancier schriftelijk: wat is gepakt, van wie, van wanneer tot wanneer" },
  ask_recipient: { en: "Ask whoever got it to delete it and to confirm that in writing", nl: "Vraag wie het kreeg om het te wissen en dat schriftelijk te bevestigen" },
  customer_new_key: { en: "Tell the customer to make a new key: theirs no longer works", nl: "Zeg de klant een nieuwe sleutel te maken: de oude werkt niet meer" },
  customer_remove_passkey: { en: "Call an owner at the customer: remove the passkey that was used, and every person, passkey and address they do not know", nl: "Bel een eigenaar bij de klant: verwijder de gebruikte passkey, en elke persoon, passkey en elk adres dat zij niet kennen" },
};

/** What the answers freeze, and what only a person can do. Shown before the owner starts it, and done when they do. */
export function freezePlan(a: Pick<Answers, "kind" | "ongoing" | "companies" | "key_id">): { auto: Auto[]; manual: Manual[] } {
  const stillOn = a.ongoing !== "no", some = a.companies === "all" || !!a.companies?.length;
  const auto = new Set<Auto>(), manual: Manual[] = [];
  // Who had a session may have made a key or an invitation to come back with: signing out alone leaves those open.
  const signOut = () => { auto.add("end_sessions"); auto.add("end_new_access"); };
  switch (a.kind) {
    case "our_device": auto.add("platform_freeze"); if (some) signOut(); manual.push("wipe_device", "replace_admin_key", "sign_out_accounts"); break;
    case "device": if (some) signOut(); manual.push("wipe_device", "customer_remove_passkey"); break;
    case "api_key": if (a.key_id) auto.add("revoke_key"); else if (some) auto.add("revoke_all_keys"); manual.push("customer_new_key", "customer_remove_passkey"); break;
    case "account": if (some) signOut(); manual.push("customer_remove_passkey"); break;
    case "supplier": if (stillOn) auto.add("platform_freeze"); manual.push("rotate_supplier_secret", "ask_supplier"); break;
    case "wrong_recipient": if (stillOn) auto.add("platform_freeze"); manual.push("ask_recipient"); break;
    case "unknown": if (stillOn) auto.add("platform_freeze"); if (some) signOut(); break;
  }
  auto.add("seal_evidence");
  return { auto: [...auto], manual };
}

// ---- The record -------------------------------------------------------------------------------------------------------

export type Risk = "unlikely" | "risk" | "high";
/** Each thing that happened in a case, in order. Only added to, never changed. */
export type Event = { n: number; at: string; by: string } & (
  | { kind: "opened"; answers: Answers; drill: boolean }
  | { kind: "froze"; action: Auto; ok: boolean; count: number | null; note: string | null }
  | { kind: "lifted" }
  | { kind: "done"; action: Manual }
  | { kind: "fact"; text: string; state: "known" | "unknown"; share: boolean }
  | { kind: "company"; tenant: string }
  | { kind: "own_data" }
  | { kind: "counted"; tenant: string; impact: unknown }
  | { kind: "aware"; certain: "yes" | "not_yet"; since: string; reason: string }
  | { kind: "no_breach"; reason: string }
  | { kind: "decision"; about: "supervisor" | "people"; report: boolean; risk: Risk; reason: string }
  | { kind: "told"; who: "company" | "supervisor" | "people"; tenant: string | null; when: string; how: "mail" | "phone" | "form" | "letter"; ref: string | null }
  | { kind: "shown"; tenant: string; sha256: string }
  | { kind: "stopped"; when: string }
  | { kind: "closed"; reason: string }
  | { kind: "reopened"; reason: string }
);
export type EventKind = Event["kind"];
type Of<K extends EventKind> = Extract<Event, { kind: K }>;

export interface CaseState {
  id: string; drill: boolean; opened_at: string; answers: Answers;
  companies: string[]; own_data: boolean; ongoing: Ongoing; stopped_at: string | null;
  frozen: Partial<Record<Auto, Of<"froze">>>; platform_frozen: boolean;
  manual: { action: Manual; done_at: string | null }[];
  facts: Of<"fact">[];
  aware_at: string | null; not_yet: Of<"aware"> | null; no_breach: Of<"no_breach"> | null;
  counted: Record<string, Of<"counted">>; told: Record<string, Of<"told">>; shown: Record<string, Of<"shown">>;
  supervisor: { decision: Of<"decision"> | null; told: Of<"told"> | null };
  people: { decision: Of<"decision"> | null; told: Of<"told"> | null };
  closed: Of<"closed"> | null;
}

/** The case as its events leave it. The same events always give the same state. */
export function stateOf(id: string, events: readonly Event[]): CaseState {
  const first = events[0];
  if (first?.kind !== "opened") throw new Error("a case starts with its opening");
  const a = first.answers;
  const s: CaseState = { id, drill: first.drill, opened_at: first.at, answers: a, companies: [], own_data: a.own_data, ongoing: a.ongoing, stopped_at: null, frozen: {}, platform_frozen: false,
    manual: freezePlan(a).manual.map((action) => ({ action, done_at: null })), facts: [], aware_at: null, not_yet: null, no_breach: null, counted: {}, told: {}, shown: {},
    supervisor: { decision: null, told: null }, people: { decision: null, told: null }, closed: null };
  for (const e of events) {
    // The last try counts: a company added later whose sign-out failed must not hide behind an earlier success. A
    // freeze that stood already (its note says so) is not this case's to lift, nor is a practice one.
    if (e.kind === "froze") { s.frozen[e.action] = e; if (e.action === "platform_freeze" && e.ok && e.note === null) s.platform_frozen = true; }
    else if (e.kind === "lifted") s.platform_frozen = false;
    else if (e.kind === "done") { const m = s.manual.find((x) => x.action === e.action); if (m) m.done_at = e.at; }
    else if (e.kind === "fact") s.facts.push(e);
    else if (e.kind === "company") { if (!s.companies.includes(e.tenant)) s.companies.push(e.tenant); }
    else if (e.kind === "own_data") s.own_data = true;
    else if (e.kind === "counted") s.counted[e.tenant] = e;
    // The first moment of being sure starts the clock; a later "sure" never moves it.
    else if (e.kind === "aware") { if (e.certain === "yes") { s.aware_at = s.aware_at && s.aware_at < e.since ? s.aware_at : e.since; s.not_yet = null; s.no_breach = null; } else if (!s.aware_at) s.not_yet = e; }
    else if (e.kind === "no_breach") s.no_breach = e;
    else if (e.kind === "decision") s[e.about].decision = e;
    else if (e.kind === "told") { if (e.who === "company") s.told[e.tenant!] ??= e; else s[e.who].told ??= e; }
    else if (e.kind === "shown") s.shown[e.tenant] = e;
    else if (e.kind === "stopped") { s.ongoing = "no"; s.stopped_at = e.when; }
    else if (e.kind === "closed") s.closed = e;
    else if (e.kind === "reopened") { s.closed = null; s.no_breach = null; }
  }
  return s;
}

// ---- The clocks -------------------------------------------------------------------------------------------------------

export interface Clock {
  id: "customers" | "supervisor" | "people";
  rule: string;
  /** Not started: nobody is reasonably certain yet, so nothing counts from anything. */
  started: string | null;
  /** The last moment, where the law gives one; null where it says "without undue delay" and no number. */
  due: string | null;
  /** What it would be if the clock had started when the case was opened: the safe reading while nobody is sure. */
  safe_due: string | null;
  done: string | null;
  waiting: number;
  state: "waiting" | "running" | "late" | "done" | "decided_no";
}

const HOUR = 3_600_000;
const plus = (iso: string, h: number) => new Date(Date.parse(iso) + h * HOUR).toISOString();

export function clocksOf(s: CaseState, now: string): Clock[] {
  const out: Clock[] = [];
  if (s.no_breach) return out;
  if (s.companies.length) {
    const left = s.companies.filter((t) => !s.told[t]);
    const last = s.companies.map((t) => s.told[t]?.when ?? "").sort().pop() || null;
    out.push({ id: "customers", rule: "gdpr-33-2", started: s.aware_at, due: null, safe_due: null, done: left.length ? null : last, waiting: left.length, state: !left.length ? "done" : s.aware_at ? "running" : "waiting" });
  }
  if (s.own_data) {
    const due = s.aware_at ? plus(s.aware_at, SUPERVISOR_HOURS) : null, told = s.supervisor.told?.when ?? null, no = s.supervisor.decision && !s.supervisor.decision.report;
    out.push({ id: "supervisor", rule: "gdpr-33-1", started: s.aware_at, due, safe_due: due ? null : plus(s.opened_at, SUPERVISOR_HOURS), done: told, waiting: told || no ? 0 : 1,
      state: told ? "done" : no ? "decided_no" : !due ? "waiting" : now > due ? "late" : "running" });
    const pno = s.people.decision && !s.people.decision.report, ptold = s.people.told?.when ?? null;
    out.push({ id: "people", rule: "gdpr-34", started: s.aware_at, due: null, safe_due: null, done: ptold, waiting: ptold || pno ? 0 : 1, state: ptold ? "done" : pno ? "decided_no" : s.aware_at ? "running" : "waiting" });
  }
  return out;
}

// ---- The one next step ------------------------------------------------------------------------------------------------

export interface Step { code: "retry_freeze" | "whose" | "count" | "aware" | "tell_company" | "decide_supervisor" | "file_supervisor" | "decide_people" | "tell_people" | "manual" | "stop" | "lift" | "close" | "none"; say: Words; tenant?: string; action?: Auto | Manual }

const addedPasskeys = (e: Of<"counted"> | undefined): number => (e?.impact as { left_behind?: { passkeys?: number } } | undefined)?.left_behind?.passkeys ?? 0;

/** Hours before the supervisor's last moment at which that notice goes before everything else. */
export const SUPERVISOR_FIRST_HOURS = 24;

/** One step: the first thing not done, the harm first, then the people who must know, then the tidying. */
export function nextStep(s: CaseState, now: string): Step {
  if (s.closed) return { code: "none", say: { en: "This case is closed. Reopen it when something new comes up.", nl: "Deze zaak is gesloten. Open haar weer als er iets nieuws is." } };
  const failed = Object.values(s.frozen).find((f) => !f.ok);
  if (failed) return { code: "retry_freeze", action: failed.action, say: { en: `This did not work, try it again: ${ACTION_WORDS[failed.action].en}.`, nl: `Dit lukte niet, probeer het opnieuw: ${ACTION_WORDS[failed.action].nl}.` } };
  // The device or key itself, before any paper.
  const urgent = s.manual.find((m) => !m.done_at && (m.action === "wipe_device" || m.action === "replace_admin_key" || m.action === "rotate_supplier_secret"));
  if (urgent) return { code: "manual", action: urgent.action, say: ACTION_WORDS[urgent.action] };
  if (s.no_breach) return tidy(s) ?? { code: "close", say: { en: "Close the case. Your reason is on record.", nl: "Sluit de zaak. Je reden is vastgelegd." } };
  if (!s.companies.length && !s.own_data) return { code: "whose", say: { en: "Say whose data it may be: a company, or Purser's own.", nl: "Zeg van wie de gegevens kunnen zijn: een bedrijf, of Purser zelf." } };
  const uncounted = s.companies.find((t) => !s.counted[t]);
  if (uncounted) return { code: "count", tenant: uncounted, say: { en: "Count what could be reached at this company.", nl: "Tel wat er bij dit bedrijf te bereiken was." } };
  // A passkey added in the period signs in again whatever was signed out, and only the customer can remove it.
  const back = s.manual.find((m) => !m.done_at && m.action === "customer_remove_passkey");
  if (back && s.companies.some((t) => addedPasskeys(s.counted[t]) > 0)) return { code: "manual", action: back.action, say: { en: "A passkey was added in this period. Call an owner at the customer now and have it removed if they do not know it: it can sign in again.", nl: "In deze periode is een passkey toegevoegd. Bel nu een eigenaar bij de klant en laat hem verwijderen als zij hem niet kennen: daarmee kan iemand weer inloggen." } };
  if (!s.aware_at) return { code: "aware", say: s.not_yet
    ? { en: "You were not sure yet. Look at the counts and decide again: was personal data touched?", nl: "Je was nog niet zeker. Kijk naar de aantallen en beslis opnieuw: zijn persoonsgegevens geraakt?" }
    : { en: "Decide: are you reasonably certain that personal data was touched? That moment starts the clocks.", nl: "Beslis: weet je redelijk zeker dat persoonsgegevens zijn geraakt? Vanaf dat moment lopen de klokken." } };
  const sup = clocksOf(s, now).find((c) => c.id === "supervisor");
  const supStep = (): Step | null => !sup || sup.done || sup.state === "decided_no" ? null
    : !s.supervisor.decision ? { code: "decide_supervisor", say: { en: "Decide whether to report Purser's own data to the AP. Not reporting needs your reason. In doubt, report.", nl: "Beslis of je Pursers eigen gegevens bij de AP meldt. Niet melden vraagt je reden. Bij twijfel: melden." } }
      : { code: "file_supervisor", say: sup.state === "late"
        ? { en: "The 72 hours have passed. File the AP's form now, with the reason for the delay.", nl: "De 72 uur zijn voorbij. Vul nu het formulier van de AP in, met de reden van de vertraging." }
        : { en: "File the AP's form. A preliminary notice is enough; save its number.", nl: "Vul het formulier van de AP in. Een voorlopige melding is genoeg; bewaar het nummer." } };
  if (sup?.due && Date.parse(sup.due) - Date.parse(now) < SUPERVISOR_FIRST_HOURS * HOUR) { const x = supStep(); if (x) return x; }
  const untold = s.companies.find((t) => !s.told[t]);
  if (untold) return { code: "tell_company", tenant: untold, say: { en: "Tell this customer now, with what you know. The rest can follow.", nl: "Licht deze klant nu in, met wat je weet. De rest kan volgen." } };
  const x = supStep(); if (x) return x;
  if (s.own_data && !s.people.decision) return { code: "decide_people", say: { en: "Decide whether the people themselves must be told. At a high risk, yes.", nl: "Beslis of de mensen zelf het moeten horen. Bij een hoog risico: ja." } };
  if (s.own_data && s.people.decision?.report && !s.people.told) return { code: "tell_people", say: { en: "Send the message to the people concerned.", nl: "Stuur het bericht aan de betrokken mensen." } };
  return tidy(s) ?? { code: "close", say: { en: "Write what you learned and close the case.", nl: "Schrijf op wat je leerde en sluit de zaak." } };
}

function tidy(s: CaseState): Step | null {
  const m = s.manual.find((x) => !x.done_at);
  if (m && !s.no_breach) return { code: "manual", action: m.action, say: ACTION_WORDS[m.action] };
  if (s.ongoing !== "no" && !s.no_breach) return { code: "stop", say: { en: "Say when it stopped, once you know that it did.", nl: "Zeg wanneer het stopte, zodra je dat weet." } };
  if (s.platform_frozen) return { code: "lift", say: { en: "The platform is still frozen. Lift it when it is safe: customers can do nothing until then.", nl: "Het platform is nog bevroren. Hef dat op als het veilig is: tot die tijd kunnen klanten niets doen." } };
  return null;
}

/** Why a case may not be closed yet, as codes; empty: it may. */
export function openEnds(s: CaseState): string[] {
  const o: string[] = [];
  if (s.no_breach) { if (s.platform_frozen) o.push("platform_frozen"); return o; }
  if (!s.aware_at) o.push("not_decided_if_breach");
  if (s.companies.some((t) => !s.told[t])) o.push("company_not_told");
  if (s.own_data && !s.supervisor.told && (!s.supervisor.decision || s.supervisor.decision.report)) o.push("supervisor_open");
  if (s.own_data && !s.people.told && (!s.people.decision || s.people.decision.report)) o.push("people_open");
  if (s.ongoing !== "no") o.push("not_stopped");
  if (s.platform_frozen) o.push("platform_frozen");
  return o;
}

/** What looks like a person's data in a note: an e-mail address, an account number, a phone number, or a key. Null: nothing found. A name cannot be found by code, so the form says so. */
export function personalIn(text: string): "email" | "iban" | "phone" | "key" | null {
  if (/[^\s@]+@[^\s@]+\.[^\s@]{2,}/.test(text)) return "email";
  if (/\b(?:pck|pcs|pak|pas|pau|whsec|sk)[_.-][A-Za-z0-9_-]{6,}/.test(text)) return "key";
  if (/\b[A-Za-z]{2}\d{2}(?:[ ]?[A-Za-z0-9]){11,30}\b/.test(text) || holdsAccounts(text)) return "iban";
  if (/(?<![\d-])(?:\+|00?)[1-9](?:[ ()-]?\d){7,12}(?!\d)/.test(text)) return "phone";
  return null;
}
