// The settings of "Send a forged invoice" on the page about the sandbox (./live.ts, infra/azure/services/live.md). None set: the
// part is off, and the page is as it was. Wrong or misspelled: the server does not start, and says which, never a value.
//
//   AZURE_LIVE_COMPANY   the short name of the one made-up company whose engine the visitors' invoices go to
//   AZURE_LIVE_DAY       optional: how many of them a day, all visitors together, 1 to 200; 40 without it
import { SettingsRefusedHere } from "../settings.js";

export interface LiveSettings { company: string; day: number }

type Env = Record<string, string | undefined>;
export const LIVE_COMPANY = "AZURE_LIVE_COMPANY", LIVE_DAY = "AZURE_LIVE_DAY";
export const DAY = { without: 40, most: 200 } as const;

/** `madeUp`: the companies the owner named as made up. No other company's engine is ever a stage. `page`: whether the page it stands on is on. */
export function readLiveSettings(env: Env, o: { madeUp: readonly string[]; page: boolean }): LiveSettings | null {
  const at = (n: string): string => env[n]?.trim() ?? "", problems: string[] = [];
  const set = Object.keys(env).filter((n) => n.startsWith("AZURE_LIVE_") && at(n)).sort();
  if (!set.length) return null;
  for (const n of set) if (n !== LIVE_COMPANY && n !== LIVE_DAY) problems.push(`${n} is no setting of the invoices a visitor sends`);
  const company = at(LIVE_COMPANY), day = at(LIVE_DAY) ? (/^\d{1,3}$/.test(at(LIVE_DAY)) ? Number(at(LIVE_DAY)) : NaN) : DAY.without;
  if (!company) problems.push(`${LIVE_COMPANY} is not set, and another setting of the invoices a visitor sends is`);
  else if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(company)) problems.push(`${LIVE_COMPANY} is not a company's short name`);
  else if (!o.madeUp.includes(company)) problems.push(`${LIVE_COMPANY} is not one of the companies named as made up (PURSER_AZURE_MADE_UP_COMPANIES)`);
  if (!(day >= 1 && day <= DAY.most)) problems.push(`${LIVE_DAY} is not a whole number from 1 to ${DAY.most}`);
  if (!o.page) problems.push(`${LIVE_COMPANY} is set and AZURE_ABOUT_PAGE is not: there is no page to send an invoice from`);
  if (problems.length) throw new SettingsRefusedHere(problems);
  return { company, day };
}
