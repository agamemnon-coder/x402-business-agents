// The company's own records of who it talks to (22 Dec 2026, the owner: "we need a crm"): one record per company, made of
// what already exists. A lead on the Growth desk, a pilot request and a running pilot stay where they are stored; a record
// links them and adds only what has no other place: people the owner adds, calls, notes, files, a next step, a stage.
//
// Here is what needs no store: the words, the stage (from what happened, or as the owner set it), whether Purser may write
// to someone, search words, and the way out. The store is worker/src/crmDesk.ts. No model reads or writes any of it.
import { z } from "zod";
import type { Group, Words } from "./api.js";
import { contactRefusals, type Contact } from "../growth/rules.js";
import { PILOT_REPLY_WORKING_DAYS } from "../business/pilotRequest.js";
import { DAY_MS } from "./when.js";
import { STEPS, type Agreement, type FirmAnswers, type Help, type PilotCounts } from "./pilots.js";

export const CRM_PATH = "/api/company/records";
/** A file's download (GET ?id=, a random id): nothing of a company is in an address. */
export const CRM_FILE_PATH = "/api/company/file";
export const FILE_MAX_BYTES = 1_500_000, FILES_MAX = 20;
/** How recent the owner's sign-in must be for everything to leave at once. */
export const FRESH_MS = 5 * 60_000;
/** Set by the Worker from the owner's session, never by a caller (worker/src/inboxSession.ts). */
export const SIGNED_IN_HEADER = "x-purser-signed-in";

export const STAGES = ["found", "written", "talking", "pilot_asked", "pilot_runs", "customer", "no"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_WORDS: Record<Stage, Words> = {
  found: { en: "Found", nl: "Gevonden" }, written: { en: "Written to", nl: "Aangeschreven" }, talking: { en: "Talking", nl: "In gesprek" },
  pilot_asked: { en: "Asked for a pilot", nl: "Pilot gevraagd" }, pilot_runs: { en: "Pilot runs", nl: "Pilot loopt" }, customer: { en: "Customer", nl: "Klant" }, no: { en: "No", nl: "Nee" },
};

/** What happened, for the stage; `set`: the owner chose it. "pilot_ended" leaves them talking. */
export interface Happened { at: number; stage: Exclude<Stage, "customer"> | "customer" | "pilot_ended"; set?: true }
/**
 * The stage, from what happened in order: it moves up by itself, never down, except when a pilot ends. "No" holds until they
 * come back themselves (an answer, a call, a request, a pilot); a message from Purser does not undo it. The owner's choice
 * stands until something later moves it on.
 */
export function stageOf(happened: readonly Happened[]): Stage {
  let now: Stage = "found";
  for (const h of [...happened].sort((a, b) => a.at - b.at)) {
    if (h.stage === "pilot_ended") { if (now === "pilot_runs") now = "talking"; } else if (h.set || h.stage === "no") now = h.stage;
    else if (now === "no" ? STAGES.indexOf(h.stage) >= STAGES.indexOf("talking") : STAGES.indexOf(h.stage) > STAGES.indexOf(now)) now = h.stage;
  }
  return now;
}

export interface PersonView {
  id: string; name: string; role: string; address: string; channel: Contact["channel"] | null;
  /** Where Purser has them from, in words. */
  found: Words; found_where: string;
  may_write: { ok: boolean; why: Words };
  /** What the owner typed about the address, to correct it with; only on a person they added. */
  typed?: Pick<Contact, "found" | "legal_form" | "quote">;
  held: { why: Words; /** ISO; null: as long as the pilot or contract runs, and the written term after it. */ until: string | null };
}
export type RowKind = "found" | "draft" | "sent" | "answer" | "call" | "note" | "file" | "request" | "stage" | "pilot_start" | "pilot_end" | "step" | "counts";
export interface TimelineRow { id: string; at: string; kind: RowKind; title: Words; text?: string; message?: string; file?: { name: string; size: number; url: string } }
export interface NextStep { text: Words; at: string | null; by: "owner" | "agent"; group: Group; /** Where it is done: this page, or a part of the desk. */ go: "record" | "growth" }
export interface CompanyRow { id: string; name: string; stage: Stage; next: NextStep | null }
export interface CompanyRecord extends CompanyRow {
  host: string; people: PersonView[]; timeline: TimelineRow[];
  /** What it is linked to: the lead's id and the requests' references. */
  lead: string | null; requests: string[]; pilot: { started: string; ended: string | null; day: number | null } | null; until: string | null;
  /** What the Pilots agent has ready to send, and its sheet for the call; null when there is nothing to do. */
  help: Help | null; call: Words[];
  /** What the owner typed from the company's own progress page; null: unknown. */
  counts: PilotCounts | null;
  /** What the owner asked at the first talk; a question without an answer is open. */
  firm: FirmAnswers; agreement: Agreement | null;
}
export interface CrmList {
  now: string; seal_key_missing: boolean; companies: CompanyRow[];
  /** Rows sealed under a key this Worker does not have: counted, never shown. */
  unreadable: number;
  /** Whether everything may leave now, and until when; null: sign in again first. */
  out_until: string | null; audit: { at: string; what: string; n: number }[];
}

const Id = z.string().regex(/^CO-[A-HJ-NP-Z2-9]{8}$/), PersonId = z.string().regex(/^(?:PE-[A-HJ-NP-Z2-9]{8}|lead:GL-[A-HJ-NP-Z2-9]{8}|request:PR-[A-Z0-9]{10})$/), Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => Number.isFinite(Date.parse(d)));
const Count = z.number().int().min(0).max(100_000);
const line = (max: number) => z.string().trim().max(max).transform((s) => s.replace(/\s+/g, " "));
export const CrmAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("open"), id: Id }),
  z.strictObject({ action: z.literal("find"), words: z.string().trim().min(1).max(200) }),
  z.strictObject({ action: z.literal("add"), name: line(120).refine((s) => s.length > 0), website: z.string().trim().max(500), address: line(254) }),
  z.strictObject({ action: z.literal("stage"), id: Id, stage: z.enum(STAGES) }),
  z.strictObject({ action: z.literal("next"), id: Id, text: line(200), at: Day.nullable() }),
  z.strictObject({ action: z.literal("person"), id: Id, person: PersonId.nullable(), name: line(120), role: line(120), channel: z.enum(["email", "linkedin", "phone"]), address: line(254), found: z.enum(["website", "kvk", "linkedin", "invited"]), found_where: line(300), legal_form: z.enum(["company", "person", "unknown"]), /** The words with which their page asks for offers. */ quote: line(500).optional() }),
  // The message is read once for a request to stop; it stays only with `keep`.
  z.strictObject({ action: z.literal("note"), id: Id, kind: z.enum(["answer", "call", "note"]), text: line(300), message: z.string().max(10_000).optional(), keep: z.boolean().optional(), /** The owner's own word on a line that may ask to stop: without it nothing is changed and they are asked. */ stop: z.boolean().optional() }),
  z.strictObject({ action: z.literal("forget"), id: Id, row: z.string().regex(/^(?:EV|FI)-[A-HJ-NP-Z2-9]{8}$/) }),
  z.strictObject({ action: z.literal("file"), id: Id, name: line(200), data: z.string().max(Math.ceil(FILE_MAX_BYTES / 3) * 4 + 4) }),
  z.strictObject({ action: z.literal("pilot"), id: Id, state: z.enum(["start", "end"]), day: Day }),
  z.strictObject({ action: z.literal("did"), id: Id, step: z.enum(STEPS) }),
  z.strictObject({ action: z.literal("firm"), id: Id, bookkeeping: line(200), direct_debit: line(300), g_account: line(200), second_person: line(200) }),
  z.strictObject({ action: z.literal("agreement"), id: Id, state: z.enum(["none", "sent", "signed"]), version: line(60), date: Day.nullable(), price_cents: z.number().int().min(0).max(10_000_000).nullable(), price_from: Day.nullable() }),
  z.strictObject({ action: z.literal("counts"), id: Id, invoices: Count, for_cfo: Count, stopped: Count, first_minutes: Count.nullable() }),
  z.strictObject({ action: z.literal("person_export"), id: Id, person: PersonId }),
  z.strictObject({ action: z.literal("person_erase"), id: Id, person: PersonId }),
  z.strictObject({ action: z.literal("stop"), id: Id }),
  z.strictObject({ action: z.literal("erase"), id: Id }),
  z.strictObject({ action: z.literal("out"), format: z.enum(["csv", "json"]) }),
]);
export type CrmAction = z.infer<typeof CrmAction>;

// ── May Purser write to them ──

/** The rules' sentences about a contact (src/growth/rules.ts contactRefusals) in Dutch, by how each begins. */
const REFUSED_NL: readonly (readonly [string, string])[] = [
  ["Add where to write first", "Vul eerst in waar je kunt schrijven: het adres, en waar je het vond."],
  ["Say when and how they invited", "Schrijf op wanneer en hoe ze om contact vroegen: daar kun je naar gevraagd worden."],
  ["That is an e-mail address", "Dat is een e-mailadres: kies e-mail, dan vraagt Purser om de toestemming die een mail nodig heeft."],
  ["That is not an e-mail address", "Dat is geen e-mailadres."],
  ["Look up the legal form", "Zoek eerst de rechtsvorm op in het Handelsregister: een eenmanszaak, vof of maatschap telt als een persoon."],
  ["The trade register does not say", "Het Handelsregister zegt niet dat ze om aanbiedingen vragen. Geef de pagina op hun eigen site die dat zegt, met de woorden."],
  ["A first sales e-mail needs consent", "Voor een eerste verkoopmail is toestemming nodig, ook aan een bv: neem de woorden over waarmee hun pagina om aanbiedingen vraagt. Een adres alleen, ook info@, is geen toestemming."],
  ["Those words do not ask for offers", "Die woorden vragen niet om aanbiedingen aan hen te sturen. Neem de zin over die dat wel doet, of mail ze niet."],
  ["That is not a phone number", "Dat is geen telefoonnummer."],
  ["An eenmanszaak, vof or maatschap counts as a person: call", "Een eenmanszaak, vof of maatschap telt als een persoon. Bel ze alleen met hun toestemming. Schrijf op wanneer en hoe ze die gaven."],
  ["An eenmanszaak, vof or maatschap", "Een eenmanszaak, vof of maatschap telt als een persoon: schrijf alleen als ze zelf om contact vroegen."],
  ["That looks like a person's own address", "Dit lijkt iemands eigen adres. Gebruik het adres dat het bedrijf voor aanbiedingen publiceert, of schrijf alleen als ze om contact vroegen."],
  ["An address from LinkedIn", "Een adres van LinkedIn is niet door het bedrijf voor contact gepubliceerd."],
  ["Give the page on", "Geef de pagina op hun eigen site waar het adres staat. Raad nooit een adres."],
];
export const inDutch = (why: string): string | null => REFUSED_NL.find(([en]) => why.startsWith(en))?.[1] ?? null;
export function mayWrite(c: Contact | null, host: string, asked: boolean, stopped: boolean | null): PersonView["may_write"] {
  if (stopped === null) return { ok: false, why: { en: "Your do-not-contact list cannot be read, so write to nobody.", nl: "Je lijst van wie niet benaderd wil worden is niet te lezen. Schrijf dus niemand." } };
  if (stopped) return { ok: false, why: { en: "They asked you to stop.", nl: "Ze vroegen je te stoppen." } };
  if (asked) return { ok: true, why: { en: "Yes: they asked for a pilot. Write about that.", nl: "Ja: ze vroegen een pilot aan. Schrijf daarover." } };
  const no = contactRefusals(c && c.address ? c : null, host)[0];
  return no ? { ok: false, why: { en: `Not yet. ${no.why}`, nl: `Nog niet. ${inDutch(no.why) ?? no.why}` } } : { ok: true, why: { en: "Yes.", nl: "Ja." } };
}

// ── The next step ──

/** `n` working days (Monday to Friday) after a moment. */
export function workingDays(from: number, n: number): number {
  let t = from;
  for (let left = n; left > 0;) { t += DAY_MS; const d = new Date(t).getUTCDay(); if (d !== 0 && d !== 6) left--; }
  return t;
}
export type LeadWaits = "reply" | "follow_up" | "draft" | "write" | "contact" | "decide" | null;
const LEAD_NEXT: Record<Exclude<LeadWaits, null>, { text: Words; group: Group }> = {
  reply: { text: { en: "Write back: they answered", nl: "Schrijf terug: ze antwoordden" }, group: "person" },
  draft: { text: { en: "Read the message and send it yourself", nl: "Lees het bericht en verstuur het zelf" }, group: "other" },
  follow_up: { text: { en: "Write the follow-up", nl: "Schrijf het vervolgbericht" }, group: "other" },
  write: { text: { en: "Write the first message", nl: "Schrijf het eerste bericht" }, group: "other" },
  contact: { text: { en: "Find where to write", nl: "Zoek uit waar je kunt schrijven" }, group: "other" },
  decide: { text: { en: "Decide whether they fit", nl: "Besluit of ze passen" }, group: "other" },
};
/** The next step the desk proposes when the owner set none: someone who waits first. */
export function proposed(o: { stage: Stage; waits: LeadWaits; followUpFrom: string | null; asked: { received_at: string } | null }): NextStep | null {
  if (o.asked) return { text: { en: "Answer the pilot request", nl: "Beantwoord de pilotaanvraag" }, at: new Date(workingDays(Date.parse(o.asked.received_at), PILOT_REPLY_WORKING_DAYS)).toISOString(), by: "agent", group: "person", go: "record" };
  if (o.stage === "no" || o.stage === "customer" || o.stage === "pilot_runs") return null;
  if (o.waits) return { ...LEAD_NEXT[o.waits], at: null, by: "agent", go: "growth" };
  return o.followUpFrom ? { text: { en: "Wait for their answer, then write the follow-up", nl: "Wacht op antwoord, schrijf dan het vervolgbericht" }, at: o.followUpFrom, by: "agent", group: "other", go: "growth" } : null;
}

// ── Search ──

const flat = (s: string): string => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const words = (s: string): string[] => flat(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** What a record is found by: every word of its names and addresses, and each word's beginnings from three letters on. */
export function searchWords(texts: readonly string[]): string[] {
  const out = new Set<string>();
  for (const w of texts.flatMap(words)) { for (let n = 3; n < Math.min(w.length, 20); n++) out.add(w.slice(0, n)); out.add(w.slice(0, 20)); }
  return [...out].slice(0, 600);
}
/** What the owner typed, as the words to look for; each must be found. */
export const askedWords = (q: string): string[] => [...new Set(words(q).map((w) => w.slice(0, 20)))].slice(0, 10);

// ── The way out ──

/**
 * How every record leaves at once: a name, a media type and the bytes. There are two, both files on the owner's own
 * device. A link to an outside CRM would be a third, and there is none: it would send people's data to another company.
 */
export interface WayOut { file: string; type: string; give: (records: readonly CompanyRecord[], at: string) => string }
/** A cell as CSV: quoted, and with a quote before what a spreadsheet would run as a formula. */
const cell = (v: string | null): string => `"${(/^[\s]*[=+\-@\t\r]/.test(v ?? "") ? `'${v}` : v ?? "").replace(/"/g, '""')}"`;
export const WAYS_OUT: Record<"csv" | "json", WayOut> = {
  csv: {
    file: "purser-companies.csv", type: "text/csv; charset=utf-8",
    give: (records) => `\ufeff${[["company", "website", "stage", "next_step", "next_step_on", "person", "role", "address", "found", "found_where", "may_write", "held_because", "held_until"],
      ...records.flatMap((r) => (r.people.length ? r.people : [null]).map((p) => [r.name, r.host, r.stage, r.next?.text.en ?? "", r.next?.at?.slice(0, 10) ?? "", p?.name ?? "", p?.role ?? "", p?.address ?? "", p?.found.en ?? "", p?.found_where ?? "", p ? (p.may_write.ok ? "yes" : "no") : "", p?.held.why.en ?? "", (p?.held.until ?? "").slice(0, 10)])),
    ].map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`,
  },
  json: { file: "purser-companies.json", type: "application/json; charset=utf-8", give: (records, at) => `${JSON.stringify({ format: "purser-companies/v1", generated_at: at, companies: records }, null, 1)}\n` },
};

// ── After one person was erased ──

/** What a record still holds then. `name`: the name the record still has; it can be the person's too, so it is always said. */
export interface Stays { lines: number; files: number; messages: number; answers: number; next: boolean; name: string }
const listed = (parts: string[], and: string): string => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} ${and} ${parts.at(-1)!}` : parts[0] ?? "");
/** The answer to an erasure: never "Erased" alone while words stay that may name the person. Null: the whole record
 * went. `email`: they had an e-mail address, so the other records can be asked for it. */
export function erasedWords(s: Stays | null, email: boolean): Words {
  const all: Words = email ? { en: " Another record can hold them too: an erasure by e-mail address looks in every one.", nl: " Een ander bedrijf kan ze ook noemen: wissen op e-mailadres zoekt in alles." } : { en: "", nl: "" };
  if (!s) return { en: `Erased, with the whole record.${all.en}`, nl: `Gewist, met het hele bedrijf.${all.nl}` };
  const n = (k: number, en: readonly [string, string], nl: readonly [string, string]): Words[] => (k ? [{ en: `${k} ${en[k === 1 ? 0 : 1]}`, nl: `${k} ${nl[k === 1 ? 0 : 1]}` }] : []);
  const parts = [...n(s.lines, ["line", "lines"], ["regel", "regels"]), ...n(s.files, ["file", "files"], ["bestand", "bestanden"]), ...n(s.messages, ["kept message", "kept messages"], ["bewaard bericht", "bewaarde berichten"]), ...n(s.answers, ["answer", "answers"], ["antwoord", "antwoorden"]), ...(s.next ? [{ en: "the next step", nl: "de volgende stap" }] : [])];
  const name: Words = s.name ? { en: ` The record stays, as ${s.name}.`, nl: ` Het bedrijf blijft staan, als ${s.name}.` } : { en: "", nl: "" };
  if (!parts.length) return { en: `Erased.${name.en}${all.en}`, nl: `Gewist.${name.nl}${all.nl}` };
  return {
    en: `Erased.${name.en} Still on this record: ${listed(parts.map((p) => p.en), "and")}. They may name the person. Read them, and erase what does.${all.en}`,
    nl: `Gewist.${name.nl} Nog bij dit bedrijf: ${listed(parts.map((p) => p.nl), "en")}. Daar kan de naam in staan. Lees ze na en wis wat de persoon noemt.${all.nl}`,
  };
}
