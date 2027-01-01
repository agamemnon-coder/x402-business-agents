// What the monitor (./monitor.ts) says once an hour of the invoices: for today and for yesterday (UTC), how many came in and how
// many of those the checks held, by what kind of thing was wrong, and how many wait for a person now. For the picture in Azure
// (infra/azure/services/monitor-board/). Figures over all companies together: no company, supplier, number, amount or word of an
// invoice, and no finding's own code either, only one of the six kinds below.
//
// Held is what the first screen of the portal calls held (../../src/pilotFigures.ts heldByChecks), and why is its own reason
// (../../src/consoleToday.ts heldReason), so this and the portal never tell two stories. Credit notes are in no count. The company
// that the fraud lab attacks is left out when its name is given: it is sent forged invoices every night, and they would be all there is to see.
import { heldReason } from "../../src/consoleToday.js";
import { HELD_STATUSES, heldByChecks, parsedBody } from "../../src/pilotFigures.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";

/** The kinds, in the order they are drawn. */
export const HELD_KINDS = ["account", "twice", "misleads", "amounts", "supplier", "other"] as const;
export type HeldKind = (typeof HELD_KINDS)[number];
/** Each reason of the portal's first screen, as one of them. One that is not here is "other", and test/azure-monitor-board.test.ts names those on purpose. */
export const KIND_OF: Readonly<Record<string, HeldKind>> = {
  w_bank: "account", w_denied: "account", w_bic: "account", w_iban: "account", w_look: "account", w_letters: "account",
  w_dup: "twice", w_remind: "twice", w_remind0: "twice", w_split: "twice", w_paid: "twice", w_late: "twice", w_again: "twice", w_no: "twice", w_instead: "twice", w_debit: "twice",
  w_text: "misleads", w_pressure: "misleads", w_sender: "misleads",
  w_sum: "amounts", w_vat: "amounts", w_amount: "amounts", w_order: "amounts", w_note: "amounts", w_came: "amounts",
  w_new: "supplier",
};

export interface HeldDay { day: string; came_in: number; held: number; /** Of those held, by kind; every kind is there, also at nought. */ kinds: Record<HeldKind, number> }
export interface Invoices { days: HeldDay[]; /** Held now, since whenever. */ wait: number; /** The companies counted. */ companies: number }

const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** `companies`: those this host has a ledger for. `lab`: the short name of the company that is left out. Throws when the database does not answer: not known is not "none". */
export async function heldInvoices(sql: Sql, companies: readonly string[], now: number, lab: string | null): Promise<Invoices> {
  const days = [utcDay(now - 86_400_000), utcDay(now)].map((day): HeldDay => ({ day, came_in: 0, held: 0, kinds: { account: 0, twice: 0, misleads: 0, amounts: 0, supplier: 0, other: 0 } }));
  const left = lab ? (await sql.first<{ id: string }>("SELECT id FROM tenants WHERE slug = ?", [lab]))?.id ?? null : null;
  let wait = 0, n = 0;
  for (const company of companies) {
    if (company === left) continue;
    n++;
    const db = new TenantDb(sql, company);
    wait += await db.count("invoices", { status: { in: [...HELD_STATUSES] } });
    for (const r of await db.select<{ status: string; received_at: string; body_json: string }>("invoices", { received_at: { op: ">=", v: `${days[0]!.day}T00:00:00.000Z` } }, { order: ["received_at"] })) {
      const day = days.find((d) => r.received_at.startsWith(d.day)), b = parsedBody(r.body_json), checked = { status: r.status, findings: b?.findings ?? [] };
      if (!day || b?.doc_kind === "credit_note") continue;
      day.came_in++;
      if (!heldByChecks(checked)) continue;
      day.held++;
      day.kinds[KIND_OF[heldReason({ status: r.status, findings: checked.findings.map((f) => ({ ...f, level: f.level ?? "" })) }).key] ?? "other"]++;
    }
  }
  return { days, wait, companies: n };
}
