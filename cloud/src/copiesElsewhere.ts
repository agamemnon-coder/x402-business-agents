// Copies outside Purser Cloud when a person or a company is erased (25 Dec 2026). Purser deletes its own; the bank, the
// message services, the model provider and the sealed off-site copy may still hold one. The list of those is made in the
// same write as the erasure (./privacy.ts eraseUser, closeTenant, leave), one row per place, with who asks there:
//
//   purser    Purser's own code, by the service's API: the WhatsApp messages at Twilio, one by one, by their number
//   itself    nobody: the service or Cloudflare drops it after its own period, and the row says on which day that is over
//   owner     Purser's owner, by the day on the row; closed only with what came of it and where the answer is (proof)
//   theirs    the company or the person: an account of their own (their Slack, their bookkeeping), Purser cannot ask for it
//   nothing   there is nothing to ask, and the row says why
//
// Rows that wait for the company's deletion (AFTER_PURGE) start on the day the purge ran, never before. The answer is read
// by the person or the company at one address (GET /v1/copies-elsewhere/{receipt}), is in the person's file (./personData.ts) and in
// the answer to leaving. No name, address or number of anyone is in a row, and none is taken as proof.
// Which services: ./whoGets.ts, for this company, read before its switches go. test/copies-elsewhere.test.ts holds the
// words below to that list, so a new service cannot be left out.
import { holdsAccountOrAddress } from "../../src/lib/personalData.js";
import { AZURE, readerRow, TEXT_CHECK, TRANSLATOR } from "./aiReader.js";
import REGISTER from "../../docs/compliance/third-parties.json" with { type: "json" };
import { twilioDelete, type AlertProviders } from "./alerts.js";
import { randomToken } from "./crypto.js";
import { egressAllowed } from "./egress.js";
import { logEvent } from "./log.js";
import type { Outbound } from "./monitor.js";
import type { Sql, SqlValue } from "./store.js";
import { type Deployment, whoGets } from "./whoGets.js";

export type Way = "purser" | "itself" | "owner" | "theirs" | "nothing";
export const OUTCOMES = ["erased", "none_found", "kept_by_law"] as const;
export type Outcome = (typeof OUTCOMES)[number] | "period_ended";
type Said = { en: string; nl: string };
/** `ask`: what the person or company reads. `todo`, for the way "owner": the same for Purser's owner, who has to do it. */
interface Ask { way: Way; ask: Said; todo?: Said }

const DAY_MS = 86_400_000;
const day = (now: Date, n = 0): string => new Date(now.getTime() + n * DAY_MS).toISOString().slice(0, 10);
/** Days Purser's owner has for a request: inside the month of GDPR Art. 12(3). */
export const OWNER_DAYS = 21;
/** Days Purser's code tries at a service before the owner is asked to do it. */
export const TRY_DAYS = 7;
/** Days until a copy that goes by itself is gone: Cloudflare's restore window (docs/ops/backup-and-restore.md) and Resend's log (its own page on limits, read 25 December 2026). */
export const ITSELF_DAYS = 30;
/** Days a finished list is kept: as long as the register of requests (docs/privacy/data-subject-requests.md). */
export const KEEP_DAYS = 365;
/** The messages of one company whose numbers are kept to delete, and how many are deleted in one run. */
const REFS_MAX = 20_000, PER_RUN = 100, NUMBERS_SHOWN = 50;

/** The two places that are no service in the register: Purser's own sealed copy, and those that sign that a log existed. */
export const OFFSITE = "offsite-copy", WITNESSES = "witnesses";
const OWN_NAMES: Readonly<Record<string, Said>> = {
  [OFFSITE]: { en: "Purser's sealed copy, kept elsewhere", nl: "Pursers verzegelde kopie, elders bewaard" },
  [WITNESSES]: { en: "Outside witnesses of the log", nl: "Getuigen van het logboek buiten Purser" },
};
/** Of a company: these can only be asked once its data is deleted here; until then Purser still needs or renews them. */
const AFTER_PURGE: ReadonlySet<string> = new Set(["cloudflare", AZURE, "airwallex", OFFSITE]);

const own = (what: Said): Ask => ({ way: "theirs", ask: what });
const none = (en: string, nl: string): Ask => ({ way: "nothing", ask: { en, nl } });
const PUSH: Said = { en: "Purser sends no more messages there. Turn off notifications for Purser in the browser or phone to end it there too.", nl: "Purser stuurt daar niets meer heen. Zet meldingen van Purser uit in de browser of telefoon om het daar ook te stoppen." };
const SIGN_IN: Said = { en: "Purser no longer knows this account. Take Purser off the list of connected apps in that account.", nl: "Purser kent dit account niet meer. Haal Purser in dat account weg bij de gekoppelde apps." };
const BOOKS: Said = { en: "What Purser sent there is in the company's own bookkeeping. The company keeps or deletes it there.", nl: "Wat Purser daarheen stuurde staat in de eigen boekhouding van het bedrijf. Het bedrijf bewaart of verwijdert het daar." };
const CHAT: Said = { en: "The messages stand in the company's own channel. The company deletes them there.", nl: "De berichten staan in het eigen kanaal van het bedrijf. Het bedrijf verwijdert ze daar." };
const KEY = none("It holds a key, no data.", "Daar staat een sleutel, geen gegevens.");
const MODEL: Ask = { way: "owner",
  ask: { en: "Purser asks how long it keeps what Purser sent for this company, and to erase what is left.", nl: "Purser vraagt hoe lang het bewaart wat Purser voor dit bedrijf stuurde, en om de rest te wissen." },
  todo: { en: "Ask how long it keeps what Purser sent for this company, whether that time is over, and to erase what is left.", nl: "Vraag hoe lang het bewaart wat Purser voor dit bedrijf stuurde, of die tijd voorbij is, en om de rest te wissen." } };
const NO_ACCOUNT = none("It holds the company's invoices, not this person's account.", "Daar staan facturen van het bedrijf, niet het account van deze persoon.");
const both = (a: Ask): { person: Ask; company: Ask } => ({ person: a, company: a });

/** What is asked at each place, for a person and for a company. */
export const ASKS: Readonly<Record<string, { person: Ask; company: Ask }>> = {
  cloudflare: both({ way: "itself", ask: { en: "Cloudflare can put the database back to a moment in the last 30 days. After that the deleted data is out of its reach too.", nl: "Cloudflare kan de database terugzetten naar een moment in de laatste 30 dagen. Daarna kan ook Cloudflare niet meer bij de verwijderde gegevens." } }),
  airwallex: {
    person: own({ en: "It holds the company's payments and suppliers. Who opened the account there asks Airwallex: it answers for its own checks.", nl: "Daar staan de betalingen en leveranciers van het bedrijf. Wie daar het account opende, vraagt het aan Airwallex: dat antwoordt zelf over zijn eigen controles." }),
    company: { way: "owner",
      ask: { en: "Purser asks to close the company's account and cards there and to erase its suppliers, and which payments the law makes it keep, and until when.", nl: "Purser vraagt om het account en de kaarten van het bedrijf daar te sluiten en de leveranciers te wissen, en welke betalingen het volgens de wet moet bewaren, en tot wanneer." },
      todo: { en: "Ask to close the company's account and cards there and to erase its suppliers, and which payments the law makes it keep, and until when.", nl: "Vraag om het account en de kaarten van het bedrijf daar te sluiten en de leveranciers te wissen, en welke betalingen het volgens de wet moet bewaren, en tot wanneer." } },
  },
  anthropic: both(MODEL), "aws-bedrock": both(MODEL), [AZURE]: both(MODEL),
  [TEXT_CHECK]: both(none("It checks the text of an invoice and, as Microsoft writes, keeps none of it.", "Die controleert de tekst van een factuur en bewaart daar volgens Microsoft niets van.")),
  // Only a company's erasure takes the kept translations along: a person's leaves the company's invoices, and what belongs to them, where they are.
  [TRANSLATOR]: {
    person: none("It translates the words of an invoice and, as Microsoft writes, keeps none of them. What Purser kept of a translation stays with the company's invoice.", "Die vertaalt de woorden van een factuur en bewaart daar volgens Microsoft niets van. Wat Purser van een vertaling bewaarde, blijft bij de factuur van het bedrijf."),
    company: none("It translates the words of an invoice and, as Microsoft writes, keeps none of them. What Purser kept of a translation went along here.", "Die vertaalt de woorden van een factuur en bewaart daar volgens Microsoft niets van. Wat Purser van een vertaling bewaarde, ging hier mee."),
  },
  resend: both({ way: "itself", ask: { en: "Resend says it keeps sent e-mail 30 days. Purser sends nothing more there.", nl: "Resend zegt verstuurde e-mail 30 dagen te bewaren. Purser stuurt daar niets meer heen." } }),
  twilio: {
    person: own({ en: "WhatsApp alerts belong to a number, not to a person. An owner of the company takes this person's number out in Settings, Alerts.", nl: "WhatsApp-meldingen horen bij een nummer, niet bij een persoon. Een eigenaar van het bedrijf haalt het nummer van deze persoon weg bij Instellingen, Meldingen." }),
    company: { way: "purser", ask: { en: "Purser has Twilio delete each WhatsApp message it sent for the company.", nl: "Purser laat Twilio elk WhatsApp-bericht verwijderen dat het voor het bedrijf stuurde." } },
  },
  slack: both(own(CHAT)), ntfy: both(own(CHAT)),
  // Purser's messages in Teams, and the paid invoices it filed in a folder (cloud/node-host/azure/), are in the company's own Microsoft 365.
  microsoft: { person: own({ en: `Messages of Purser in this person's Teams stay there until the person or the company deletes them. ${SIGN_IN.en}`, nl: `Berichten van Purser in de Teams van deze persoon blijven daar tot die persoon of het bedrijf ze verwijdert. ${SIGN_IN.nl}` }),
    company: own({ en: `Messages in Teams and files in a folder at Microsoft stand in the company's own account. The company deletes them there. ${SIGN_IN.en}`, nl: `Berichten in Teams en bestanden in een map bij Microsoft staan in het eigen account van het bedrijf. Het bedrijf verwijdert ze daar. ${SIGN_IN.nl}` }) },
  google: both(own({ en: `${SIGN_IN.en} ${PUSH.en}`, nl: `${SIGN_IN.nl} ${PUSH.nl}` })),
  apple: both(own({ en: `${SIGN_IN.en} ${PUSH.en}`, nl: `${SIGN_IN.nl} ${PUSH.nl}` })),
  mozilla: both(own(PUSH)),
  moneybird: { person: NO_ACCOUNT, company: own(BOOKS) }, xero: { person: NO_ACCOUNT, company: own(BOOKS) },
  intuit: { person: NO_ACCOUNT, company: own(BOOKS) }, exact: { person: NO_ACCOUNT, company: own(BOOKS) },
  "google-cloud-kms": both(KEY), "aws-kms": both(KEY),
  "evidence-store": both(own({ en: "The company's own store. The company deletes the copy there, when its own locks allow it.", nl: "De eigen opslag van het bedrijf. Het bedrijf verwijdert de kopie daar, als de eigen vergrendeling dat toelaat." })),
  [OFFSITE]: {
    person: { way: "owner",
      ask: { en: "Purser deletes its copies from before the erasure. A new copy no longer has this account.", nl: "Purser verwijdert de kopieën van voor het wissen. In een nieuwe kopie staat dit account niet meer." },
      todo: { en: "Delete the copies made before the erasure; a new copy no longer has this person's account.", nl: "Verwijder de kopieën van voor het wissen; in een nieuwe kopie staat het account van deze persoon niet meer." } },
    company: { way: "owner",
      ask: { en: "Purser destroys the company's own key of this copy and deletes its copies of the database from before the deletion.", nl: "Purser vernietigt de eigen sleutel van het bedrijf bij deze kopie en verwijdert de kopieën van de database van voor de verwijdering." },
      todo: { en: "Destroy the company's own key of the sealed copy (npm run copy:forget), and delete the copies of the database made before the deletion.", nl: "Vernietig de eigen sleutel van het bedrijf bij de verzegelde kopie (npm run copy:forget), en verwijder de kopieën van de database van voor de verwijdering." } },
  },
  [WITNESSES]: both(none("They signed a number that proves a log existed. It holds no name, invoice or account.", "Zij tekenden een getal dat bewijst dat er een logboek was. Er staat geen naam, factuur of rekening in.")),
};

const providerNames = new Map((REGISTER as { providers: { id: string; name: string }[] }).providers.map((p) => [p.id, p.name]));
const nameOf = (service: string, nl: boolean): string => OWN_NAMES[service]?.[nl ? "nl" : "en"] ?? providerNames.get(service) ?? service;

interface Row { tenant_id: string; about: string; service: string; id: string; receipt: string; way: Way; made_at: string; from_on: string | null; due_on: string | null; refs: string; done_at: string | null; done_by: string | null; outcome: Outcome | null; proof: string | null }
/** The messages at the message service: how many there were, how many it did not have (any more), and the numbers of the ones left. */
interface Refs { n: number; gone: number; left: string[] }
const refsOf = (s: string): Refs => { try { const r = JSON.parse(s) as Partial<Refs>; return { n: r.n ?? 0, gone: r.gone ?? 0, left: (r.left ?? []).filter((x) => typeof x === "string") }; } catch { return { n: 0, gone: 0, left: [] }; } };
/** The numbers of the WhatsApp messages sent for a company, from one moment on. */
const numbersOf = async (sql: Sql, tenantId: string, since = ""): Promise<string[]> =>
  (await rowsOf<{ v: string }>(sql, "SELECT provider_ref AS v FROM alert_deliveries WHERE tenant_id = ? AND channel = 'whatsapp' AND provider_ref IS NOT NULL AND updated_at >= ? ORDER BY created_at LIMIT ?", [tenantId, since, REFS_MAX])).map((r) => r.v);

/** Rows, or none where this deployment has not made that table yet. */
async function rowsOf<T extends object>(sql: Sql, q: string, params: SqlValue[]): Promise<T[]> {
  try { return await sql.all<T>(q, params); } catch (e) { if (/no such table/i.test(e instanceof Error ? e.message : String(e))) return []; throw e; }
}

/** Whether an account at Microsoft was ever tied or connected, by this person or by anyone here: the company's own security events say it (cloud/node-host/azure/teams.ts, m365.ts). */
const microsoftUsed = (sql: Sql, tenantId: string, person: string | null): Promise<object[]> =>
  rowsOf(sql, `SELECT 1 AS n FROM security_events WHERE tenant_id = ? AND kind IN ('teams.tied', 'm365.connected')${person ? " AND json_extract(detail_json, '$.person') = ?" : ""} LIMIT 1`, [tenantId, ...(person ? [person] : [])]);

/** The places that may hold something of this company (or of this person in it): what is on now, and what it used before. */
async function placesOf(sql: Sql, tenantId: string, person: string | null, d: Deployment): Promise<string[]> {
  const all = await whoGets(sql, tenantId, d), on = new Set(all.filter((p) => p.group !== "off").map((p) => p.id));
  const sent = await rowsOf<{ v: string }>(sql, "SELECT DISTINCT channel AS v FROM alert_deliveries WHERE tenant_id = ? AND status = 'sent'", [tenantId]);
  const by: Record<string, string> = { whatsapp: "twilio", email: d.mail === "cloudflare" ? "cloudflare" : "resend", slack: "slack", teams: "microsoft", ntfy: "ntfy" };
  for (const s of sent) if (by[s.v]) on.add(by[s.v]!);
  // Purser in Teams, or Microsoft 365: also when it was ended since, for the messages and the files are still there.
  if ((await microsoftUsed(sql, tenantId, null)).length) on.add("microsoft");
  // Switched off since, but it read for this company before.
  if (!on.has(readerRow()) && (await rowsOf(sql, "SELECT 1 AS n FROM claude_reads WHERE tenant_id = ? AND reader = 'claude' LIMIT 1", [tenantId])).length) on.add(readerRow());
  if (person) {
    // Sign-in and push services are a person's own: only the ones this person used.
    const signs = new Set((await rowsOf<{ v: string }>(sql, "SELECT DISTINCT provider AS v FROM identity_links WHERE tenant_id = ? AND user_id = ?", [tenantId, person])).map((r) => r.v));
    const hosts = (await rowsOf<{ v: string }>(sql, "SELECT endpoint AS v FROM headless_push_subs WHERE tenant_id = ? AND user_id = ?", [tenantId, person])).map((r) => r.v);
    const PUSH_AT: Record<string, string> = { microsoft: "notify.windows.com", google: "fcm.googleapis.com", apple: "push.apple.com", mozilla: "updates.push.services.mozilla.com" };
    for (const [id, host] of Object.entries(PUSH_AT)) if (signs.has(id) || hosts.some((h) => h === host || h.endsWith(`.${host}`))) on.add(id); else on.delete(id);
    if ((await microsoftUsed(sql, tenantId, person)).length) on.add("microsoft");
    if (!(await sql.first<{ email: string | null }>("SELECT email FROM users WHERE tenant_id = ? AND id = ?", [tenantId, person]))?.email) on.delete("resend");
  }
  return [...all.map((p) => p.id).filter((id) => on.has(id)), OFFSITE, WITNESSES];
}

export interface CopyList { receipt: string; stmts: { sql: string; params: SqlValue[] }[] }

/**
 * The list for one erasure, as statements for the erasure's own write: both are there, or neither. `about`: 'company', or
 * the person's id. A list that exists already is kept as it is.
 */
export async function copyList(sql: Sql, tenantId: string, about: "company" | { person: string }, now: Date, d: Deployment = {}): Promise<CopyList> {
  const person = about === "company" ? null : about.person, key = person ? `person:${person}` : "company", receipt = `c${randomToken(24).replace(/[^A-Za-z0-9]/g, "x")}`;
  const stmts: CopyList["stmts"] = [];
  for (const service of await placesOf(sql, tenantId, person, d)) {
    const { way } = ASKS[service]![person ? "person" : "company"], waits = !person && AFTER_PURGE.has(service);
    let refs = "";
    if (way === "purser") {
      const left = await numbersOf(sql, tenantId);
      refs = JSON.stringify({ n: left.length, gone: 0, left } satisfies Refs);
    }
    stmts.push(rowOf({ tenantId, key, service, receipt, way, now, waits, refs }));
  }
  return { receipt, stmts };
}
const rowOf = (r: { tenantId: string; key: string; service: string; receipt: string; way: Way; now: Date; waits: boolean; refs: string }): { sql: string; params: SqlValue[] } =>
  ({ sql: "INSERT OR IGNORE INTO copies_elsewhere (tenant_id, about, service, id, receipt, way, made_at, from_on, due_on, refs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    params: [r.tenantId, r.key, r.service, `ce_${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`, r.receipt, r.way, r.now.toISOString(), r.waits ? null : day(r.now), r.waits ? null : dueOn(r.way, r.now), r.refs] });
const dueOn = (way: Way, now: Date): string | null => (way === "itself" ? day(now, ITSELF_DAYS) : way === "owner" ? day(now, OWNER_DAYS) : way === "purser" ? day(now, TRY_DAYS) : null);

/**
 * Before the purge deletes a company's rows: a company that left before this list existed gets one now. One that has a
 * list gets the WhatsApp messages sent since it was made (the confirmation of a payment that was still under way): their
 * numbers go with this purge. Messages of the last minutes before it may be asked for twice; the service then has them no more.
 */
export async function listBeforePurge(sql: Sql, tenantId: string, now: Date): Promise<void> {
  const list = await rowsOf<Row>(sql, `SELECT ${COLS} FROM copies_elsewhere WHERE tenant_id = ? AND about = 'company' ORDER BY rowid`, [tenantId]);
  if (!list.length) { await sql.batch((await copyList(sql, tenantId, "company", now)).stmts); return; }
  const at = list.find((r) => r.service === "twilio"), before = refsOf(at?.refs ?? ""), known = new Set(before.left);
  const late = (await numbersOf(sql, tenantId, new Date(Date.parse(list[0]!.made_at) - 600_000).toISOString())).filter((x) => !known.has(x));
  if (!late.length) return;
  const refs = JSON.stringify({ n: before.n + late.length, gone: before.gone, left: [...before.left, ...late] } satisfies Refs);
  if (!at) { const r = rowOf({ tenantId, key: "company", service: "twilio", receipt: list[0]!.receipt, way: "purser", now, waits: false, refs }); await sql.run(r.sql, r.params); return; }
  await sql.run("UPDATE copies_elsewhere SET way = 'purser', refs = ?, due_on = ?, done_at = NULL, done_by = NULL, outcome = NULL, proof = NULL WHERE id = ?", [refs, dueOn("purser", now), at.id]);
}
/** With the purge's last write: what waited for the deletion starts today. */
export const startAfterPurge = (tenantId: string, now: Date): { sql: string; params: SqlValue[] }[] => (["itself", "owner"] as const).map((way) =>
  ({ sql: "UPDATE copies_elsewhere SET from_on = ?, due_on = ? WHERE tenant_id = ? AND about = 'company' AND from_on IS NULL AND way = ?", params: [day(now), dueOn(way, now), tenantId, way] }));

const WAY_WORDS: Readonly<Record<Way, Said>> = {
  purser: { en: "Purser does this", nl: "Purser doet dit" }, itself: { en: "Goes by itself", nl: "Gaat vanzelf weg" }, owner: { en: "Purser asks for it", nl: "Purser vraagt erom" },
  theirs: { en: "Not Purser's account", nl: "Geen account van Purser" }, nothing: { en: "Nothing to ask", nl: "Niets te vragen" },
};
const OUTCOME_WORDS: Readonly<Record<Outcome, Said>> = {
  erased: { en: "Erased", nl: "Gewist" }, none_found: { en: "Nothing found there", nl: "Daar niets gevonden" }, kept_by_law: { en: "Kept because the law says so", nl: "Bewaard omdat de wet het zegt" }, period_ended: { en: "Its period is over", nl: "De termijn is voorbij" },
};
export interface CopyLine { place: string; way: Way; who: string; what: string; by: string | null; done_on: string | null; came_of_it: string | null; proof: string | null }
/** What Purser itself wrote down as proof, in the reader's language; the owner's words stay as they were written. */
function proofOf(r: Row, nl: boolean): string | null {
  if (r.done_by !== "purser") return r.proof;
  if (r.way === "itself") return nl ? `De termijn eindigde op ${r.due_on}` : `Its period ended on ${r.due_on}`;
  const { n, gone } = refsOf(r.refs);
  if (!n) return nl ? "Purser had daar geen bericht heen gestuurd" : "Purser had sent no message there";
  return nl ? `${n} ${n === 1 ? "bericht" : "berichten"}: Twilio verwijderde er ${n - gone} en had er ${gone} niet meer` : `${n} ${n === 1 ? "message" : "messages"}: Twilio deleted ${n - gone} and no longer had ${gone}`;
}
/** What is asked: the words of the place, or, where the service did not do what Purser's code asked, how many are left there. `todo`: as Purser's owner has to do it; without it, as who left reads it. */
function whatOf(r: Row, nl: boolean, todo = false): string {
  const left = r.service === "twilio" && r.way === "owner" && !r.done_at ? refsOf(r.refs).left.length : 0;
  if (left) return nl ? `Twilio verwijderde ${left} van de WhatsApp-berichten niet die Purser voor het bedrijf stuurde. ${todo ? "Verwijder ze in het logboek van Twilio, of vraag het Twilio." : "Purser verwijdert ze daar met de hand, of vraagt het Twilio."}` : `Twilio did not delete ${left} of the WhatsApp messages Purser sent for the company. ${todo ? "Delete them in Twilio's log, or ask Twilio to." : "Purser deletes them there by hand, or asks Twilio to."}`;
  const a = ASKS[r.service]?.[r.about === "company" ? "company" : "person"];
  return (todo && a?.todo ? a.todo : a?.ask)?.[nl ? "nl" : "en"] ?? "";
}
const lineOf = (r: Row, nl: boolean): CopyLine => {
  const l = nl ? "nl" : "en", waits = r.from_on === null;
  return { place: nameOf(r.service, nl), way: r.way, who: WAY_WORDS[r.service === OFFSITE ? "purser" : r.way][l], what: whatOf(r, nl),
    by: r.due_on ?? (waits ? (nl ? "Begint na de verwijdering bij Purser" : "Starts after the deletion at Purser") : null), done_on: r.done_at?.slice(0, 10) ?? null, came_of_it: r.outcome ? OUTCOME_WORDS[r.outcome][l] : null, proof: proofOf(r, nl) };
};
const COLS = "tenant_id, about, service, id, receipt, way, made_at, from_on, due_on, refs, done_at, done_by, outcome, proof";
export interface CopyAnswer { about: "person" | "company"; asked_on: string; receipt: string; open: number; items: CopyLine[] }
const answer = (rows: Row[], nl: boolean): CopyAnswer | null => rows.length === 0 ? null
  : { about: rows[0]!.about === "company" ? "company" : "person", asked_on: rows[0]!.made_at.slice(0, 10), receipt: rows[0]!.receipt, open: rows.filter((r) => !r.done_at && ["purser", "itself", "owner"].includes(r.way)).length, items: rows.map((r) => lineOf(r, nl)) };
/** One erasure's list, for this company; null when there is none. */
export const copiesOf = async (sql: Sql, tenantId: string, about: "company" | { person: string }, nl = false): Promise<CopyAnswer | null> =>
  answer(await rowsOf<Row>(sql, `SELECT ${COLS} FROM copies_elsewhere WHERE tenant_id = ? AND about = ? ORDER BY rowid`, [tenantId, about === "company" ? "company" : `person:${about.person}`]), nl);
/** The same, for whoever holds its address: places, days and what came of it, never whose. */
export const copiesByReceipt = async (sql: Sql, receipt: string, nl = false): Promise<CopyAnswer | null> =>
  /^c[A-Za-z0-9]{20,64}$/.test(receipt) ? answer(await rowsOf<Row>(sql, `SELECT ${COLS} FROM copies_elsewhere WHERE receipt = ? ORDER BY rowid`, [receipt]), nl) : null;

/** What Purser's owner still has to ask, the first due first: the company by its address, a person by their id. */
export async function copiesToAsk(sql: Sql, now: Date, nl = false): Promise<{ id: string; company: string; person: string | null; place: string; what: string; due_on: string | null; late: boolean; since: string }[]> {
  const rows = await rowsOf<Row & { slug: string | null }>(sql, `SELECT ${COLS.split(", ").map((x) => `c.${x}`).join(", ")}, t.slug FROM copies_elsewhere c LEFT JOIN tenants t ON t.id = c.tenant_id WHERE c.way = 'owner' AND c.done_at IS NULL AND c.from_on IS NOT NULL AND c.from_on <= ? AND c.${NOT_HELD} ORDER BY c.due_on, c.id LIMIT 200`, [day(now)]);
  // The numbers of messages left at the service: for the owner alone, who needs them to find those there.
  const numbers = (r: Row): string => { const { left } = refsOf(r.refs); return left.length ? ` ${left.slice(0, NUMBERS_SHOWN).join(", ")}${left.length > NUMBERS_SHOWN ? ` +${left.length - NUMBERS_SHOWN}` : ""}` : ""; };
  return rows.map((r) => ({ id: r.id, company: r.slug ?? r.tenant_id, person: r.about === "company" ? null : r.about.slice("person:".length), place: nameOf(r.service, nl), what: `${whatOf(r, nl, true)}${numbers(r)}`, due_on: r.due_on, late: r.due_on !== null && r.due_on < day(now), since: r.made_at.slice(0, 10) }));
}

/** An address, an account number or a phone number, also as people type them: a proof says where the answer is, never whom it is about. A day is no phone number; a name alone is not recognised. */
export const namesSomeone = (s: string): boolean => /@/.test(s) || holdsAccountOrAddress(s) || /\b[A-Z]{2}\d{2}[A-Z0-9 ]{10,}/.test(s) || /\+\d[\d ()-]{7,}/.test(s) || /(?<![\d-])(?!\d\d[ -]\d\d[ -]\d{4})0[1-9](?:[ -]?\d){8}(?!\d)/.test(s);
/** The owner closes one row with what came of it and where the answer is. Null: no such open row of theirs. */
export async function closeCopy(sql: Sql, id: string, a: { outcome: (typeof OUTCOMES)[number]; proof: string }, by: string, now: Date): Promise<CopyLine | null> {
  const done = await sql.run("UPDATE copies_elsewhere SET done_at = ?, done_by = ?, outcome = ?, proof = ?, refs = '' WHERE id = ? AND way = 'owner' AND done_at IS NULL AND from_on IS NOT NULL AND from_on <= ?", [now.toISOString(), by, a.outcome, a.proof, id, day(now)]);
  if (!done.changes) return null;
  return lineOf((await sql.first<Row>(`SELECT ${COLS} FROM copies_elsewhere WHERE id = ?`, [id]))!, false);
}

/** Under a legal hold nothing is asked or deleted elsewhere either, until it is released. */
const NOT_HELD = "tenant_id NOT IN (SELECT tenant_id FROM legal_holds)";
export interface CopiesEnv { sql: Sql; outbound?: Outbound | undefined; alerts?: AlertProviders | undefined; operatorNtfy?: { url: string; token?: string } | undefined }

/** Has the message service delete what is left, a part each run; past its days the owner is asked instead. */
export async function deleteAtServices(env: CopiesEnv, now: Date): Promise<{ deleted: number; done: number; to_owner: number }> {
  const out = { deleted: 0, done: 0, to_owner: 0 }, { sql } = env, cfg = env.alerts?.twilio;
  for (const r of await rowsOf<Row>(sql, `SELECT ${COLS} FROM copies_elsewhere WHERE way = 'purser' AND done_at IS NULL AND ${NOT_HELD} ORDER BY made_at LIMIT 5`, [])) {
    const { n, gone: before, left: had } = refsOf(r.refs), left = [...had], kept: string[] = [];
    let gone = before;
    if (cfg && env.outbound) for (let i = 0; i < PER_RUN && left.length; i++) {
      const said = await twilioDelete(cfg, env.outbound, left[0]!);
      if (said === "away") break;
      const sid = left.shift()!;
      // One it will not delete goes to the back: the others do not wait for it.
      if (said === "kept") { kept.push(sid); continue; }
      out.deleted++;
      if (said === "gone") gone++;
    }
    left.push(...kept);
    // Written only on what this run read: another one at the same moment is not written over (`refs = ?`).
    const refs = JSON.stringify({ n, gone, left } satisfies Refs);
    if (left.length === 0) {
      const done: Row = { ...r, refs, done_by: "purser" }, outcome: Outcome = n > gone ? "erased" : "none_found";
      out.done += (await sql.run("UPDATE copies_elsewhere SET refs = ?, done_at = ?, done_by = 'purser', outcome = ?, proof = ? WHERE id = ? AND done_at IS NULL AND refs = ?", [refs, now.toISOString(), outcome, proofOf(done, false), r.id, r.refs])).changes;
    } else if (r.due_on !== null && r.due_on < day(now)) {
      if (!(await sql.run("UPDATE copies_elsewhere SET way = 'owner', due_on = ?, refs = ? WHERE id = ? AND done_at IS NULL AND refs = ?", [day(now, OWNER_DAYS - TRY_DAYS), refs, r.id, r.refs])).changes) continue;
      logEvent("error", "copies_elsewhere_service_failed", { tenant: r.tenant_id, service: r.service, left: left.length }, now);
      out.to_owner++;
    } else if (refs !== r.refs) await sql.run("UPDATE copies_elsewhere SET refs = ? WHERE id = ? AND done_at IS NULL AND refs = ?", [refs, r.id, r.refs]);
  }
  return out;
}

/** The daily job: what went by itself is closed on its day, the owner is reminded, and lists done a year ago go. */
export async function runCopiesElsewhere(env: CopiesEnv, now: Date): Promise<{ deleted: number; done: number; to_owner: number; ended: number; due: number }> {
  const { sql } = env, today = day(now), at = await deleteAtServices(env, now);
  const ended = (await sql.run("UPDATE copies_elsewhere SET done_at = ?, done_by = 'purser', outcome = 'period_ended', proof = 'its period ended on ' || due_on WHERE way = 'itself' AND done_at IS NULL AND from_on IS NOT NULL AND due_on < ?", [now.toISOString(), today])).changes;
  // Three days before the day and after it, once in three days, until it is done.
  const due = (await sql.run(`UPDATE copies_elsewhere SET reminded_at = ? WHERE way = 'owner' AND done_at IS NULL AND from_on IS NOT NULL AND due_on <= ? AND COALESCE(reminded_at, '') <= ? AND ${NOT_HELD}`, [now.toISOString(), day(now, 3), new Date(now.getTime() - 3 * DAY_MS + 3_600_000).toISOString()])).changes;
  if (due) {
    logEvent("warn", "copies_elsewhere_due", { due }, now);
    const topic = env.operatorNtfy;
    if (topic?.url && env.outbound && egressAllowed(topic.url)) {
      const headers: Record<string, string> = { "content-type": "text/plain; charset=utf-8", title: "Purser: copies elsewhere to have erased", tags: "wastebasket", ...(topic.token ? { authorization: `Bearer ${topic.token}` } : {}) };
      try { await env.outbound(topic.url, { method: "POST", redirect: "manual", headers, body: `${due} to ask before their day. They are on the Companies page (#/platform).` }); } catch { logEvent("warn", "copies_elsewhere_ping_failed", {}, now); }
    }
  }
  await sql.run("DELETE FROM copies_elsewhere WHERE receipt IN (SELECT receipt FROM copies_elsewhere GROUP BY receipt HAVING SUM(CASE WHEN way IN ('purser', 'itself', 'owner') AND done_at IS NULL THEN 1 ELSE 0 END) = 0 AND MAX(COALESCE(done_at, made_at)) < ?)", [new Date(now.getTime() - KEEP_DAYS * DAY_MS).toISOString()]);
  return { ...at, ended, due };
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (x) => `&#${x.charCodeAt(0)};`);
export const copiesPath = (receipt: string): string => `/v1/copies-elsewhere/${receipt}`;
/** The answer as a page of its own: no script, nothing loaded, never whose it is. */
export function copiesPage(a: CopyAnswer, nl: boolean): Response {
  // The lines Purser cannot do (an account of the company's or the person's own): never counted as done.
  const own = a.items.filter((i) => i.way === "theirs").length;
  const w = nl
    ? { h: "Kopieën buiten Purser", p: a.about === "person" ? "Je account bij Purser is gewist. Andere diensten kunnen nog een kopie hebben. Per dienst staat hier wat er gebeurt." : "Het bedrijf is weg bij Purser. Andere diensten kunnen nog een kopie hebben. Per dienst staat hier wat er gebeurt.", open: a.open ? `Pursers deel is nog niet klaar: ${a.open}` : "Pursers deel is klaar", own: `Bij ${own} kan Purser het niet doen. Daar staat wat er nodig is.`, by: "Uiterlijk", done: "Klaar op", proof: "Bewijs", asked: "Begonnen op", other: "English" }
    : { h: "Copies outside Purser", p: a.about === "person" ? "Your account at Purser was erased. Other services may still have a copy. This says what happens at each one." : "The company has left Purser. Other services may still have a copy. This says what happens at each one.", open: a.open ? `Purser's part is not finished: ${a.open}` : "Purser's part is done", own: `Purser cannot do ${own} of these. Each says what to do.`, by: "By", done: "Done on", proof: "Proof", asked: "Started on", other: "Nederlands" };
  const item = (i: CopyLine) => `<li><h2>${esc(i.place)}</h2><p>${esc(i.what)}</p><p><b>${esc(i.who)}</b>${i.done_on ? `. ${w.done} ${i.done_on}: ${esc((i.came_of_it ?? "").toLowerCase())}` : !i.by ? "" : /^\d/.test(i.by) ? `. ${w.by}: ${esc(i.by)}` : `. ${esc(i.by)}`}</p>${i.proof ? `<p>${w.proof}: ${esc(i.proof)}</p>` : ""}</li>`;
  const html = `<!doctype html><html lang="${nl ? "nl" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${w.h}</title><style>:root{color-scheme:light dark}body{font:17px/1.5 system-ui,sans-serif;max-width:42rem;margin:0 auto;padding:24px 20px;overflow-wrap:anywhere}h1{font-size:28px;line-height:1.2;margin:16px 0}h2{font-size:19px;margin:0}p{margin:6px 0}ul{list-style:none;padding:0}li{border-top:1px solid;padding:16px 0}</style></head><body><main><p><a href="?lang=${nl ? "en" : "nl"}">${w.other}</a></p><h1>${w.h}</h1><p>${w.p}</p><p><b>${esc(w.open)}</b>. ${w.asked} ${a.asked_on}.</p>${own ? `<p>${w.own}</p>` : ""}<ul>${a.items.map(item).join("")}</ul></main></body></html>`;
  return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY", "x-robots-tag": "noindex", vary: "accept, accept-language", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" } });
}
