// The settings of the open company (./openCompany.ts, infra/azure/services/openCompany.md): a made-up company that does its own
// administration where anybody can watch. None set: the part is off, and the page is as it was. Wrong or misspelled: the server does
// not start, and says which, never a value.
//
//   AZURE_OPEN_COMPANY   the short name of the one made-up company that the invoices are made for
//   AZURE_OPEN_DAY       optional: how many of them a day, 1 to 12; 12 without it
import { SettingsRefusedHere } from "../settings.js";

export interface OpenCompanySettings { company: string; day: number }

type Env = Record<string, string | undefined>;
export const OPEN_COMPANY = "AZURE_OPEN_COMPANY", OPEN_DAY = "AZURE_OPEN_DAY";
/** The most a day. With it a company is full after some five weeks (./openCompanyDay.ts KEPT). */
export const MOST_A_DAY = 12;

/** `madeUp`: the companies the owner named as made up; `page`: whether the page it stands on is on; `others`: the companies of the other parts that send invoices, which each have one of their own. */
export function readOpenCompanySettings(env: Env, o: { madeUp: readonly string[]; page: boolean; others: readonly string[] }): OpenCompanySettings | null {
  const at = (n: string): string => env[n]?.trim() ?? "", problems: string[] = [];
  const set = Object.keys(env).filter((n) => n.startsWith("AZURE_OPEN_") && at(n)).sort();
  if (!set.length) return null;
  for (const n of set) if (n !== OPEN_COMPANY && n !== OPEN_DAY) problems.push(`${n} is no setting of the open company`);
  const company = at(OPEN_COMPANY), day = at(OPEN_DAY) ? (/^\d{1,2}$/.test(at(OPEN_DAY)) ? Number(at(OPEN_DAY)) : NaN) : MOST_A_DAY;
  if (!company) problems.push(`${OPEN_COMPANY} is not set, and another setting of the open company is`);
  else if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(company)) problems.push(`${OPEN_COMPANY} is not a company's short name`);
  else if (!o.madeUp.includes(company)) problems.push(`${OPEN_COMPANY} is not one of the companies named as made up (PURSER_AZURE_MADE_UP_COMPANIES)`);
  else if (o.others.includes(company)) problems.push(`${OPEN_COMPANY} is the company of another part that sends invoices: each needs one of its own`);
  if (!(day >= 1 && day <= MOST_A_DAY)) problems.push(`${OPEN_DAY} is not a whole number from 1 to ${MOST_A_DAY}`);
  if (!o.page) problems.push(`${OPEN_COMPANY} is set and AZURE_ABOUT_PAGE is not: there is no page to watch it on`);
  if (problems.length) throw new SettingsRefusedHere(problems);
  return { company, day };
}
