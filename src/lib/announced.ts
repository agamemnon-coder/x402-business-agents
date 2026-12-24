// Changes told before they start (24 Dec 2026, governance; the data processing agreement, clause 6): a new service that
// gets a company's data, or a new Claude model that reads it. One list. From it come the notice every owner gets
// (cloud/src/announcedTold.ts), what Records and Agents show, and the log at /subprocessor-changes
// (docs/compliance/templates/subprocessor-changes.md, held equal to logRows by test/announced-changes.test.ts).
//
// How a change is made: add its line here at least `subprocessorNoticeDays` before it starts, and its row to that log.
// A new service may stand in the register from then on; a new model goes into the code on its first day, not before.
// The build fails when a service or a model is not in BASELINE and not announced (announceProblems, the same test).
// In an emergency (a service failed or became unsafe) a change may start sooner, with the reason said to everyone.
//
// No I/O, no secret: the Worker imports it as it is.
import { LEGAL_SETTINGS } from "./legalSettings.js";

export interface Announcement {
  /** A name of its own that never changes: it is how a company is told once. */
  id: string;
  what: "service" | "model";
  /** The new one: a service's id in docs/compliance/third-parties.json, or a model's id. */
  adds: string;
  /** What it replaces, in words a reader knows, or null when it only comes on top. */
  from: string | null;
  /** The new one in words a reader knows. */
  to: string;
  /** What changes for a company's data, one plain sentence in each language. */
  says: { en: string; nl: string };
  /** YYYY-MM-DD. */
  announced_on: string;
  starts_on: string;
  /** Only when it starts sooner than the notice time: why. */
  emergency?: { en: string; nl: string };
}

export const NOTICE_DAYS = LEGAL_SETTINGS.subprocessorNoticeDays;

/** Every change announced since the baseline, oldest first. Never an invented entry; a line that was told is never removed. */
export const ANNOUNCED: readonly Announcement[] = [];

/**
 * What was in use on 24 December 2026, before this list began. Never add to it: announce the change instead. (mozilla,
 * aws-kms and evidence-store were in use by then too, only on what a company set itself; the register named them late.)
 */
export const BASELINE = {
  services: ["airwallex", "anthropic", "aws-bedrock", "cloudflare-workers-ai", "cloudflare", "moneybird", "xero", "intuit", "exact", "microsoft", "google", "apple", "slack", "ntfy", "resend", "twilio", "google-cloud-kms", "mozilla", "aws-kms", "evidence-store"] as readonly string[],
  models: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"] as readonly string[],
} as const;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const at = (day: string): number => (DAY.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN);
const daysBetween = (a: string, b: string): number => (at(b) - at(a)) / 86_400_000;

/** What is wrong with the services and models in use against the list, each in one line; empty when all was told in time. Pure. */
export function announceProblems(use: { services: readonly string[]; models: readonly string[] }, today: string, list: readonly Announcement[] = ANNOUNCED, base: { services: readonly string[]; models: readonly string[] } = BASELINE): string[] {
  const out: string[] = [], ids = new Set<string>();
  for (const a of list) {
    if (ids.has(a.id)) out.push(`${a.id}: announced twice under one id`);
    ids.add(a.id);
    const notice = daysBetween(a.announced_on, a.starts_on);
    if (Number.isNaN(notice)) { out.push(`${a.id}: its days are not YYYY-MM-DD`); continue; }
    if (at(a.announced_on) > at(today)) out.push(`${a.id}: announced on a day still to come`);
    if (a.emergency) { if (Math.min(a.emergency.en.trim().length, a.emergency.nl.trim().length) < 20) out.push(`${a.id}: an emergency says why, in English and Dutch`); }
    else if (notice < NOTICE_DAYS) out.push(`${a.id}: starts ${notice} days after it was announced; the agreement says ${NOTICE_DAYS}`);
  }
  const told = (what: Announcement["what"], adds: string) => list.filter((a) => a.what === what && a.adds === adds);
  for (const s of use.services) if (!base.services.includes(s) && !told("service", s).length) out.push(`${s}: a new service that gets a company's data, and nobody was told`);
  for (const m of use.models) {
    if (base.models.includes(m)) continue;
    const a = told("model", m);
    if (!a.length) out.push(`${m}: a new model, and nobody was told`);
    else if (!a.some((x) => at(x.starts_on) <= at(today))) out.push(`${m}: used before ${a.map((x) => x.starts_on).sort()[0]}, the day it was said to start`);
  }
  return out;
}

/** The changes still to come (their first day included), soonest first. */
export const coming = (today: string, list: readonly Announcement[] = ANNOUNCED): Announcement[] => list.filter((a) => at(a.starts_on) >= at(today)).sort((a, b) => (a.starts_on < b.starts_on ? -1 : a.starts_on > b.starts_on ? 1 : 0));

/**
 * What a company still reads about: the changes to come, and for NOTICE_DAYS after its start one that began in an
 * emergency, without the usual time to know of it before. Soonest first.
 */
export const current = (today: string, list: readonly Announcement[] = ANNOUNCED): (Announcement & { began: boolean })[] =>
  [...list.filter((a) => a.emergency && at(a.starts_on) < at(today) && daysBetween(a.starts_on, today) <= NOTICE_DAYS), ...coming(today, list)].map((a) => ({ ...a, began: at(a.starts_on) < at(today) }));

/** The rows of the public log's table, newest first; "none yet" while nothing was announced. */
export const logRows = (list: readonly Announcement[] = ANNOUNCED): string[] => list.length
  ? [...list].sort((a, b) => (a.announced_on < b.announced_on ? 1 : -1)).map((a) => `| ${a.announced_on} | ${a.starts_on} | ${a.from ? `${a.from} becomes ${a.to}` : `New: ${a.to}`}. ${a.says.en}${a.emergency ? ` Sooner than ${NOTICE_DAYS} days: ${a.emergency.en}` : ""} | ${a.id} |`)
  : ["| *none yet* | | | |"];
