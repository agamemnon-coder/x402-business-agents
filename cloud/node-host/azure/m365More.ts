// What Purser keeps of each mail from Outlook beside its way in (./m365Mail.ts has that): when each step was, what Microsoft had
// written of its sender, which invoices it brought, and which label stands on it (./m365Labels.ts). A row of ids, times and words
// of ours; no subject, no sender, no name. It goes with the mailbox, and when the company closes.
//
// The times are for two readers: the card, and the record of how long a mail really takes (../../../scripts/outlook-record.ts). Until that
// record exists nothing here or on the site says how fast this is. When an invoice was paid is the engine's own time, asked
// when somebody reads, and never written here.
import type { ExchangeSays } from "../../../src/lib/exchangeSays.js";
import type { EngineApi } from "../../src/engine/api.js";
import type { Sql } from "../../src/store.js";

export const MORE_TABLES = [
  `CREATE TABLE IF NOT EXISTS m365_mail_more (tenant_id TEXT NOT NULL, message_id TEXT NOT NULL, fetched_at TEXT, filed_at TEXT, told_at TEXT, sender TEXT, sender_why TEXT, invoices TEXT, here INTEGER NOT NULL DEFAULT 0,
    label TEXT, label_tries INTEGER NOT NULL DEFAULT 0, label_next INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, message_id)) WITHOUT ROWID`,
  "CREATE TABLE IF NOT EXISTS m365_labels (tenant_id TEXT PRIMARY KEY, on_at TEXT NOT NULL, on_by TEXT NOT NULL) WITHOUT ROWID",
];

/** Of one mail, for the card. `sender`: what Microsoft wrote of it, told and never gone by. */
export interface RecentMail { at: string; state: string; sender: ExchangeSays["said"] | null; sender_why: string | null; invoices: string[] }
/** One mail's times, for the record; null: not yet, or never. */
export interface MailTimes { found_at: string; fetched_at: string | null; filed_at: string | null; paid_at: string | null; told_at: string | null; state: string; sender: string | null; /** It brought nothing that was not here. */ here: boolean; invoices: { no: string; status: string; self: boolean }[] }

export const idsOf = (s: string | null): string[] => { try { const x = JSON.parse(s ?? "[]") as unknown; return Array.isArray(x) ? x.filter((i): i is string => typeof i === "string") : []; } catch { return []; } };

export class MailMore {
  constructor(private readonly d: { sql: Sql; engine: (tenantId: string) => EngineApi; now: () => Date }) {}
  private put(tenantId: string, id: string, set: Record<string, string | number | null>): Promise<unknown> {
    const names = Object.keys(set);
    return this.d.sql.run(`INSERT INTO m365_mail_more (tenant_id, message_id, ${names.join(", ")}) VALUES (?, ?, ${names.map(() => "?").join(", ")}) ON CONFLICT (tenant_id, message_id) DO UPDATE SET ${names.map((n) => `${n} = excluded.${n}`).join(", ")}`, [tenantId, id, ...Object.values(set)]);
  }
  fetched(tenantId: string, id: string, says: ExchangeSays): Promise<unknown> { return this.put(tenantId, id, { fetched_at: this.d.now().toISOString(), sender: says.said, sender_why: says.why }); }
  filed(tenantId: string, id: string, o: { invoices: readonly string[]; here: boolean }): Promise<unknown> { return this.put(tenantId, id, { filed_at: this.d.now().toISOString(), invoices: JSON.stringify(o.invoices), here: o.here ? 1 : 0, label_next: 0, label_tries: 0 }); }
  async forget(tenantId: string): Promise<void> { await this.d.sql.run("DELETE FROM m365_mail_more WHERE tenant_id = ?", [tenantId]); }

  async recent(tenantId: string, n = 5): Promise<RecentMail[]> {
    const rows = await this.d.sql.all<{ found_at: string; state: string; sender: ExchangeSays["said"] | null; sender_why: string | null; invoices: string | null }>(
      "SELECT m.found_at, m.state, x.sender, x.sender_why, x.invoices FROM m365_mail m JOIN m365_mail_more x ON x.tenant_id = m.tenant_id AND x.message_id = m.message_id WHERE m.tenant_id = ? AND x.fetched_at IS NOT NULL ORDER BY m.found_at DESC, m.message_id LIMIT ?", [tenantId, n]);
    return rows.map((r) => ({ at: r.found_at, state: r.state, sender: r.sender, sender_why: r.sender_why, invoices: idsOf(r.invoices) }));
  }

  /** The newest mails with their times, oldest first, with what the engine says of their invoices now. */
  async times(tenantId: string, n = 200): Promise<MailTimes[]> {
    const rows = await this.d.sql.all<{ found_at: string; fetched_at: string | null; filed_at: string | null; told_at: string | null; state: string; sender: string | null; here: number; invoices: string | null }>(
      "SELECT m.found_at, m.state, x.fetched_at, x.filed_at, x.told_at, x.sender, x.here, x.invoices FROM m365_mail m LEFT JOIN m365_mail_more x ON x.tenant_id = m.tenant_id AND x.message_id = m.message_id WHERE m.tenant_id = ? AND m.state <> 'before' ORDER BY m.found_at DESC, m.message_id LIMIT ?", [tenantId, n]);
    const ids = [...new Set(rows.flatMap((r) => idsOf(r.invoices)))], of = new Map(ids.length ? (await this.d.engine(tenantId).invoices({ ids })).map((i) => [i.id, i]) : []);
    return rows.reverse().map((r) => {
      const inv = idsOf(r.invoices).flatMap((i) => of.get(i) ?? []), paid = !r.here && inv.length > 0 && inv.every((i) => i.status === "paid" && i.paid_at) ? inv.map((i) => i.paid_at!).sort().at(-1)! : null;
      return { found_at: r.found_at, fetched_at: r.fetched_at, filed_at: r.filed_at, paid_at: paid, told_at: r.told_at, state: r.state, sender: r.sender, here: !!r.here, invoices: inv.map((i) => ({ no: i.invoice_no, status: i.status, self: !!i.self_paid })) };
    });
  }
}
