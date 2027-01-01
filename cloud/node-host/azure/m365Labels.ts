// The answer on the mail itself (1 Jan 2027): a category in Outlook that says how far Purser is with it. Off until an owner asks for
// it, for a mailbox that is only for invoices, because it takes a right that Purser otherwise does not have: Microsoft only gives
// Mail.ReadWrite for the whole mailbox. Purser uses it for one thing, and asks for nothing that sends mail.
//
//   - a label is one of the fixed words below, in the company's language; nothing of the mail or its invoice is ever in one
//   - it says what the company's engine says at that moment. "paid" only once the payment is settled and booked: a payment that was
//     sent, or of which nobody knows yet, is "on its way". So a label may come late, and is never ahead
//   - what other people put on the mail stays. Purser takes away and adds only these very words. What stands on a mail is read for
//     that and for nothing else: no label, whoever put it there, changes what Purser does with an invoice
//   - before each write it is asked whether the company is still connected and still wants it. After that nothing is written,
//     and what stands there stays
//   - a label that could not be written holds up no invoice: it is tried again later
import { z } from "zod";
import { bankSaid } from "../../src/billState.js";
import { logEvent } from "../../src/log.js";
import type { EngineApi, InvoiceView } from "../../src/engine/api.js";
import type { Sql } from "../../src/store.js";
import { GraphRefused, idIn, type Graph } from "./m365Graph.js";
import { idsOf } from "./m365More.js";

export const LABELS = {
  reading: ["Purser: reading", "Purser: leest"],
  waits: ["Purser: waits for you", "Purser: wacht op jou"],
  sign: ["Purser: sign", "Purser: tekenen"],
  way: ["Purser: payment on its way", "Purser: betaling onderweg"],
  paid: ["Purser: paid", "Purser: betaald"],
  stopped: ["Purser: stopped", "Purser: gestopt"],
  here: ["Purser: was here already", "Purser: was er al"],
} as const satisfies Record<string, readonly [string, string]>;
export type Label = keyof typeof LABELS;
const OURS: ReadonlySet<string> = new Set(Object.values(LABELS).flat());

/** What is said of a mail by its invoices, the one that asks most of a person first; null: nothing is known of them. */
export function labelOf(invoices: readonly (Pick<InvoiceView, "status" | "proposal"> & Partial<Pick<InvoiceView, "own_bank" | "unmatched_lines">>)[]): Label | null {
  const each = invoices.map((i): Label => {
    // What the company's own bank said goes before the file's own state, as in every other answer (../../src/billState.ts).
    const bank = bankSaid(i);
    if (i.status === "paid" || bank === "paid") return "paid";
    if (bank) return "waits";
    if (i.status === "waiting_cfo") return i.proposal?.status === "PENDING_APPROVAL" ? "sign" : ["APPROVED", "EXECUTING", "EXECUTED"].includes(i.proposal?.status ?? "") ? "way" : "waits";
    // Rejected, or paid another way as a person said: Purser does nothing more with it.
    return i.status === "blocked" || i.status === "rejected" || i.status === "paid_elsewhere" ? "stopped" : "waits";
  });
  return (["stopped", "waits", "sign", "way", "paid"] as const).find((l) => each.includes(l)) ?? null;
}

/** What is asked about no more. "paid" is not among them: a payment can come back from the bank, and then the mail must not say so any longer. */
const LAST: readonly (Label | "none")[] = ["here", "none"];
const FOLLOWED_MS = 30 * 86_400_000, MOST_FOLLOWED = 200, MOST_OPEN = 2_000, PAID_AT_LEAST = 20, MOST_WRITES = 40, MOST_TRIES = 8, MINUTE = 60_000;
const Mail = z.object({ "@odata.etag": z.string().max(500).optional(), categories: z.array(z.string().max(1000)).max(1000).nullish() });
const AS_KEPT = { prefer: 'IdType="ImmutableId"' };

export class Labels {
  constructor(private readonly d: { sql: Sql; engine: (tenantId: string) => EngineApi; now: () => Date }) {}
  /** Up to which paid mail was looked at last, by company. Only here: after a restart the turn begins anew. */
  private readonly paidFrom = new Map<string, string>();
  async on(tenantId: string): Promise<boolean> { return !!(await this.d.sql.first("SELECT 1 AS x FROM m365_labels WHERE tenant_id = ?", [tenantId])); }
  async start(tenantId: string, by: string): Promise<void> { await this.d.sql.run("INSERT OR IGNORE INTO m365_labels (tenant_id, on_at, on_by) VALUES (?, ?, ?)", [tenantId, this.d.now().toISOString(), by]); }
  async stop(tenantId: string): Promise<boolean> { return (await this.d.sql.run("DELETE FROM m365_labels WHERE tenant_id = ?", [tenantId])).changes === 1; }

  /** On the mail, beside what others put there; "none" takes Purser's own away. */
  private async write(tenantId: string, g: Graph, messageId: string, label: Label | "none", stands: () => Promise<boolean>): Promise<boolean> {
    const nl = (await this.d.sql.first<{ language: string }>("SELECT language FROM tenants WHERE id = ?", [tenantId]))?.language === "nl", word = label === "none" ? [] : [LABELS[label][nl ? 1 : 0]], at = `/me/messages/${idIn(messageId)}`;
    for (const again of [false, true]) {
      const m = await g.json(`${at}?$select=categories`, Mail, { headers: AS_KEPT }), had = m.categories ?? [], want = [...had.filter((c) => !OURS.has(c)), ...word];
      if (want.length === had.length && want.every((c, i) => c === had[i])) return true;
      // Reading it took a while: asked again in the moment before it is changed.
      if (!(await stands())) return false;
      try {
        await g.json(at, z.unknown(), { method: "PATCH", json: { categories: want }, headers: { ...AS_KEPT, ...(m["@odata.etag"] ? { "if-match": m["@odata.etag"] } : {}) } });
        return true;
      } catch (e) { if (again || !(e instanceof GraphRefused && (e.kind === "changed" || e.kind === "taken"))) throw e; }
    }
    return false;
  }

  /** Says it on the mail when that is wanted and it is not there yet. Never throws; true: Microsoft said "later" to the whole account. */
  async say(tenantId: string, g: Graph, messageId: string, label: Label | "none", stands: () => Promise<boolean>): Promise<boolean> {
    try {
      const had = await this.d.sql.first<{ label: string | null; label_next: number; label_tries: number }>("SELECT label, label_next, label_tries FROM m365_mail_more WHERE tenant_id = ? AND message_id = ?", [tenantId, messageId]);
      if (had?.label === label || (had && had.label_next > this.d.now().getTime()) || !(await this.on(tenantId)) || !(await stands())) return false;
      try { if (!(await this.write(tenantId, g, messageId, label, async () => (await this.on(tenantId)) && await stands()))) return false; } catch (e) {
        if (!(e instanceof GraphRefused)) throw e;
        const n = (had?.label_tries ?? 0) + 1, gone = e.kind === "not_found" || n >= MOST_TRIES;
        await this.d.sql.run("INSERT INTO m365_mail_more (tenant_id, message_id, label_tries, label_next) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id, message_id) DO UPDATE SET label_tries = excluded.label_tries, label_next = excluded.label_next",
          [tenantId, messageId, n, gone ? Number.MAX_SAFE_INTEGER : this.d.now().getTime() + Math.max(e.waitMs, Math.min(2 ** n, 60) * MINUTE)]);
        logEvent("warn", "m365_label_failed", { tenant: tenantId, kind: e.kind, status: e.status }, this.d.now());
        return e.status === 429;
      }
      await this.d.sql.run("INSERT INTO m365_mail_more (tenant_id, message_id, label, label_tries, label_next, told_at) VALUES (?, ?, ?, 0, 0, ?) ON CONFLICT (tenant_id, message_id) DO UPDATE SET label = excluded.label, label_tries = 0, label_next = 0, told_at = excluded.told_at", [tenantId, messageId, label, label === "reading" ? null : this.d.now().toISOString()]);
    } catch (e) { logEvent("error", "m365_label_broke", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, this.d.now()); }
    return false;
  }

  /** The mails of the last month whose invoices may stand elsewhere by now: somebody signed, a payment settled, a check was ended. */
  async follow(tenantId: string, g: Graph, stands: () => Promise<boolean>): Promise<void> {
    if (!(await this.on(tenantId))) return;
    const now = this.d.now().getTime();
    type Row = { message_id: string; label: Label | null; invoices: string | null; here: number };
    const since = new Date(now - FOLLOWED_MS).toISOString(), which = "SELECT message_id, label, invoices, here FROM m365_mail_more WHERE tenant_id = ? AND filed_at >= ? AND label_next <= ?";
    // What is still open first: its label is the one somebody waits for. A paid one only changes when the payment comes back, so those
    // have the places that are left, in turns where there are more of them.
    const open = await this.d.sql.all<Row>(`${which} AND (label IS NULL OR label NOT IN (${[...LAST, "paid"].map(() => "?").join(", ")})) ORDER BY filed_at DESC, message_id LIMIT ?`, [tenantId, since, now, ...LAST, "paid", MOST_OPEN]);
    const left = Math.max(MOST_FOLLOWED - open.length, PAID_AT_LEAST), from = this.paidFrom.get(tenantId) ?? "";
    const paid = await this.d.sql.all<Row>(`${which} AND label = 'paid' ORDER BY message_id <= ?, message_id LIMIT ?`, [tenantId, since, now, from, left]);
    if (paid.length) this.paidFrom.set(tenantId, paid.at(-1)!.message_id);
    const rows = [...open, ...paid];
    const ids = [...new Set(rows.flatMap((r) => idsOf(r.invoices)))];
    if (!rows.length) return;
    let of: Map<string, InvoiceView>;
    try { of = new Map(ids.length ? (await this.d.engine(tenantId).invoices({ ids })).map((i) => [i.id, i]) : []); } catch (e) {
      logEvent("warn", "m365_label_engine_away", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, this.d.now());
      return;
    }
    let writes = 0;
    for (const r of rows) {
      const mine = idsOf(r.invoices), found = mine.flatMap((i) => of.get(i) ?? []);
      // One that brought no invoice, or of which the engine does not know one (any more): nothing is said of it, and "reading" goes.
      const label = r.here ? "here" as const : (found.length === mine.length ? labelOf(found) : null) ?? (r.label ? "none" as const : null);
      if (!label || label === r.label) continue;
      if (++writes > MOST_WRITES || await this.say(tenantId, g, r.message_id, label, stands)) return;
    }
  }
}
