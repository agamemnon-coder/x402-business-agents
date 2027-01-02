// "Connect your mailbox" (1 Jan 2027; docs/integrations/email-forwarding.md): whether the company's own mailbox hands its invoices
// on to the company's address at Purser yet, and what became of the last one. The card (./mailboxCard.ts) asks this every few
// seconds while an owner sets up the rule, so it turns by itself when the first mail comes in.
//
// It reads and says; nothing decides by it. No sender, no subject, no file's name is in the answer. Who sent the mail is in the
// stored, encrypted message and is judged here again from the same bytes the engine was given (./mailAuth.ts), so nothing of it
// is kept twice. What Microsoft wrote when the mail came into its mailbox (../../src/lib/exchangeSays.ts) is told beside that, and
// holds or lifts nothing.
import { exchangeSays, type ExchangeSays } from "../../src/lib/exchangeSays.js";
import { forwardingConfirmation, forwardingConfirmations } from "./mail.js";
import { HANDED_ON, envelopeShown, fromAddressOf, senderAuthOf, TRUSTED_AUTHSERV } from "./mailAuth.js";
import type { Blobs, Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

/** reading: on its way through Purser. in: it brought an invoice. no_invoice: it brought none. waits: kept, for a reason its page says. refused: not taken in. */
export type MailboxMail = "reading" | "in" | "no_invoice" | "waits" | "refused";
export interface LastMail {
  id: string; at: string; state: MailboxMail;
  /** Whether the sender could be shown, as Cloudflare checked it: what an invoice's hold goes by. Null: the stored mail is not there. */
  sender: boolean | null;
  /** The mailbox that handed it on, where the envelope shows one; null: straight from the sender, or not told. */
  through: "outlook" | "gmail" | null;
  /** What Microsoft wrote of the sender, for a mail that came through a mailbox of theirs. Look only. */
  microsoft: ExchangeSays["said"] | null;
  /** The sender and that mailbox are at the same mail service, so a forged mail would look the same (../../src/lib/mailAuth.ts onlyHandedOn). */
  same_service: boolean;
}
export interface MailboxState { address: string; /** When the first one came in. */ first_at: string | null; last: LastMail | null; /** Gmail's code, while no mail came in since. */ gmail_code: { code: string; gmail: string } | null }

interface Row { id: string; received_at: string; status: string; note: string | null; filed: number | null; blob_key: string }
/** Of Gmail's own "Forwarding Confirmation" messages at most so many are passed over to find a real one. */
const LOOKED_AT = 5;

const stateOf = (r: Row): MailboxMail => (r.status === "queued" ? (r.note ? "waits" : "reading") : r.status === "refused" ? "refused" : r.filed === 0 ? "no_invoice" : "in");

type Way = Pick<LastMail, "sender" | "through" | "microsoft" | "same_service">;
/** What a mail's own fields say of its way here. */
export function wayOf(raw: Uint8Array): Way {
  const auth = senderAuthOf(raw), by = envelopeShown(raw) ?? "", through = /\+srs=/.test(by) ? "outlook" : /\+caf_=/.test(by) ? "gmail" : null;
  return { sender: auth.verdict === "pass", same_service: auth.why === HANDED_ON, through, microsoft: through === "outlook" ? exchangeSays(raw, [TRUSTED_AUTHSERV]).said : null };
}

/** A mail's way never changes (its id is its hash), and the card asks every few seconds: what was read once is not fetched and opened again here. */
const WAYS = new Map<string, Way | "gmail_code">(), MOST_WAYS = 500;
async function wayOnce(blobs: Blobs, tenantId: string, r: Row): Promise<Way | "gmail_code" | null> {
  const key = `${tenantId}/${r.id}`, had = WAYS.get(key);
  if (had) return had;
  const raw = await blobs.get(r.blob_key).catch(() => null);
  if (!raw) return null;
  const way = forwardingConfirmation(raw, fromAddressOf(raw) ?? "") ? "gmail_code" as const : wayOf(raw);
  if (WAYS.size >= MOST_WAYS) WAYS.delete(WAYS.keys().next().value!);
  WAYS.set(key, way);
  return way;
}

export async function mailboxState(sql: Sql, blobs: Blobs, tenantId: string, address: string, now: Date): Promise<MailboxState> {
  const db = new TenantDb(sql, tenantId), codes = await forwardingConfirmations(db, now);
  const rows = await sql.all<Row>("SELECT id, received_at, status, note, filed, blob_key FROM inbound_mail WHERE tenant_id = ? ORDER BY received_at DESC, id LIMIT ?", [tenantId, LOOKED_AT]);
  let last: LastMail | null = null;
  for (const r of rows) {
    const way = await wayOnce(blobs, tenantId, r);
    // Gmail's message with the code is no invoice mail: it says that the address is known, not that the rule works.
    if (way === "gmail_code") continue;
    last = { id: r.id, at: r.received_at, state: stateOf(r), ...(way ?? { sender: null, through: null, microsoft: null, same_service: false }) };
    break;
  }
  const first = last && await sql.first<{ at: string }>("SELECT MIN(received_at) AS at FROM inbound_mail WHERE tenant_id = ? AND (status <> 'done' OR filed IS NULL OR filed > 0 OR id = ?)", [tenantId, last.id]);
  return { address, first_at: first?.at ?? null, last, gmail_code: codes[0] && (!last || codes[0].at > last.at) ? { code: codes[0].code, gmail: codes[0].gmail } : null };
}
