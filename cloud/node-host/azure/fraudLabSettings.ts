// The fraud lab's settings (./fraudLab.ts). Two programs read them: the server, which shows the page and only reads the records,
// and the job that attacks (./fraudLabJob.ts). None set: the part is off. Half set, wrong or misspelled: neither starts, and it
// says which setting and what is wrong with it, never a value.
//
//   AZURE_FRAUDLAB_RECORDS    both: the container the nights are kept in, https://<account>.blob.core.windows.net/<container>
//   AZURE_FRAUDLAB_IDENTITY   both: the client id of the managed identity of the program that reads this
//   AZURE_FRAUDLAB_ORIGIN     the job: the sandbox it attacks, and nothing else. Azure's own address of the app
//   AZURE_FRAUDLAB_COMPANY    the job: the short name of the company made for the lab alone
//   AZURE_FRAUDLAB_KEY        the job: an API key of that company (from the vault)
//   AZURE_FRAUDLAB_INVOICES   the job, optional: how many a night, an even number from 18 to 60; 20 without it
//   AZURE_FRAUDLAB_COST       the job, optional: the most that one night may cost in AI, in whole US cents; 0 without it, and then
//                             it sends nothing to a sandbox in which an AI reads
//   AZURE_FRAUDLAB_SHIELD     the job, optional: "on" where the part "shield" is on in the sandbox (./shield.ts). It changes nothing of
//                             what is sent; the night's record then says so, or the page would call it a night of code alone
import { isLiveHost, SettingsRefusedHere } from "../settings.js";
import { NIGHT } from "./fraudLabInvoices.js";
import { CONTAINER } from "./fraudLabRecord.js";

type Env = Record<string, string | undefined>;
const BOTH = ["AZURE_FRAUDLAB_RECORDS", "AZURE_FRAUDLAB_IDENTITY"] as const;
const JOB = ["AZURE_FRAUDLAB_ORIGIN", "AZURE_FRAUDLAB_COMPANY", "AZURE_FRAUDLAB_KEY"] as const, JOB_MAY = ["AZURE_FRAUDLAB_INVOICES", "AZURE_FRAUDLAB_COST", "AZURE_FRAUDLAB_SHIELD"] as const;
const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** The most a night may ever be allowed to cost: five dollars. */
const COST_MOST = 500;

export interface FraudLabSettings { records: string; identity: string }
export interface FraudLabJobSettings extends FraudLabSettings { origin: string; company: string; key: string; invoices: number; costCents: number; shield: boolean }

function shared(env: Env, known: readonly string[]): { at: (n: string) => string; problems: string[]; any: boolean } {
  const at = (n: string): string => env[n]?.trim() ?? "", set = Object.keys(env).filter((n) => n.startsWith("AZURE_FRAUDLAB_") && at(n)).sort(), problems: string[] = [];
  for (const n of set) if (!known.includes(n)) problems.push(`${n} is no setting of the fraud lab here`);
  if (set.length) {
    if (at("AZURE_FRAUDLAB_RECORDS") && !CONTAINER.test(at("AZURE_FRAUDLAB_RECORDS"))) problems.push("AZURE_FRAUDLAB_RECORDS is not a container of Azure's (https://<account>.blob.core.windows.net/<container>)");
    if (at("AZURE_FRAUDLAB_IDENTITY") && !GUID.test(at("AZURE_FRAUDLAB_IDENTITY"))) problems.push("AZURE_FRAUDLAB_IDENTITY is not the client id of a managed identity");
  }
  return { at, problems, any: set.length > 0 };
}

/** The server's: null when the part is off. */
export function readFraudLabSettings(env: Env): FraudLabSettings | null {
  const { at, problems, any } = shared(env, BOTH);
  if (!any) return null;
  for (const n of BOTH) if (!at(n)) problems.push(`${n} is not set, and another setting of the fraud lab is`);
  if (problems.length) throw new SettingsRefusedHere(problems);
  return { records: at("AZURE_FRAUDLAB_RECORDS"), identity: at("AZURE_FRAUDLAB_IDENTITY") };
}

/** Why this address is not one the lab may attack, or null. */
export function originRefused(origin: string): string | null {
  let u: URL;
  try { u = new URL(origin); } catch { return "is not an address"; }
  // Said first: this is the one that must never happen.
  if (isLiveHost(u.hostname)) return "is one of Purser's live addresses, and the lab never goes there";
  if (u.origin !== origin) return "is not a plain address without a path";
  // Only what Azure itself names: a name of one's own can be made to point anywhere, later too.
  if (u.protocol === "https:" && !u.port && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.azurecontainerapps\.io$/.test(u.hostname)) return null;
  // The same program on a developer's own machine.
  if (u.protocol === "http:" && /^(?:localhost|127\.0\.0\.1)$/.test(u.hostname)) return null;
  return "is not the address Azure gave the app (https://....azurecontainerapps.io)";
}

/** The job's. It has no "off": who starts it means it. */
export function readFraudLabJobSettings(env: Env): FraudLabJobSettings {
  const { at, problems } = shared(env, [...BOTH, ...JOB, ...JOB_MAY]);
  for (const n of [...BOTH, ...JOB]) if (!at(n)) problems.push(`${n} is not set`);
  const origin = at("AZURE_FRAUDLAB_ORIGIN"), bad = origin && originRefused(origin);
  if (bad) problems.push(`AZURE_FRAUDLAB_ORIGIN ${bad}`);
  if (at("AZURE_FRAUDLAB_COMPANY") && !/^[a-z0-9][a-z0-9-]{1,40}$/.test(at("AZURE_FRAUDLAB_COMPANY"))) problems.push("AZURE_FRAUDLAB_COMPANY is not a company's short name");
  if (at("AZURE_FRAUDLAB_KEY") && !/^pck_[A-Za-z0-9_-]{20,200}$/.test(at("AZURE_FRAUDLAB_KEY"))) problems.push("AZURE_FRAUDLAB_KEY is not an API key of a company");
  const whole = (n: string, or: number): number => (at(n) ? (/^\d{1,4}$/.test(at(n)) ? Number(at(n)) : NaN) : or), invoices = whole("AZURE_FRAUDLAB_INVOICES", 20), costCents = whole("AZURE_FRAUDLAB_COST", 0);
  if (!(invoices >= NIGHT.least && invoices <= NIGHT.most && invoices % 2 === 0)) problems.push(`AZURE_FRAUDLAB_INVOICES is not an even number from ${NIGHT.least} to ${NIGHT.most}`);
  if (!(costCents <= COST_MOST)) problems.push(`AZURE_FRAUDLAB_COST is not a whole number of US cents, at most ${COST_MOST}`);
  if (at("AZURE_FRAUDLAB_SHIELD") && at("AZURE_FRAUDLAB_SHIELD") !== "on") problems.push("AZURE_FRAUDLAB_SHIELD is not \"on\"");
  if (problems.length) throw new SettingsRefusedHere(problems);
  return { records: at("AZURE_FRAUDLAB_RECORDS"), identity: at("AZURE_FRAUDLAB_IDENTITY"), origin, company: at("AZURE_FRAUDLAB_COMPANY"), key: at("AZURE_FRAUDLAB_KEY"), invoices, costCents, shield: at("AZURE_FRAUDLAB_SHIELD") === "on" };
}
