// Invoices mailed by a sender a pilot company does not know yet (24 Dec 2026, security review). Anyone may write to
// <slug>@<MAIL_DOMAIN>, and passing SPF, DKIM and DMARC says only that a mail really is from its own domain, so a
// stranger's free mailbox could file a hundred invoices and use up the pilot's hundred. Now the company's own quota
// (../pilot.ts) counts only mail that is shown to be its own:
//
//   its own    the sender checks passed, and the address is a member's of the company, at the company's own domain (its
//              identity check, ../pilotKyb.ts), or one whose earlier e-mail brought an invoice the company has paid
//              (src/engine/host.ts knownMailSender)
//   a new one  everything else, a real new supplier's first invoice too: filed, read, checked and shown as before, not
//              counted against the quota but within a small allowance a day, of which one sender's domain gets a part.
//              Senders whose checks did not pass share one part, since their address is anyone's to type.
//
// Past the allowance that e-mail is refused with the reason on its row; the company's own uploads and its known
// suppliers' mail are never touched by it. An ordinary company, which has no quota, is not limited here: as before.
import { domainMatches } from "../../../src/compliance/kyb.js";
import { bump } from "../auth.js";
import { sha256Hex } from "../crypto.js";
import type { EngineApi } from "../engine/api.js";
import { fromAddressOf, type SenderAuth } from "../mailAuth.js";
import { companyMode } from "../pilot.js";
import { kybOf } from "../pilotKyb.js";
import type { Sql } from "../store.js";

/** Invoices a UTC day from senders the company does not know yet, all together and from one domain. */
export const NEW_SENDERS_A_DAY = { invoices: 50, one_sender: 10 } as const;
export const NEW_SENDERS_FULL = `new_sender: today's invoices by e-mail from senders this company has not paid before are used (${NEW_SENDERS_A_DAY.invoices} in all, ${NEW_SENDERS_A_DAY.one_sender} from one sender), so nothing of this e-mail was filed. Upload its invoice, or ask the sender to send it again tomorrow. The company's own invoices still come in as before`;

/** The day's allowance, for one e-mail of a new sender. */
export interface NewSender {
  /** One place for the e-mail; false when the day's are used. */
  take(): Promise<boolean>;
  /** The further invoices it filed. They are filed already: counted, up to the sender's own part. */
  more(invoices: number): Promise<void>;
  /** The place back: nothing new was filed. */
  giveBack(): Promise<void>;
}

/** Whether the mail is shown to be the company's own; the day's allowance for it when it is not; null when it is, or when no quota stands. */
export async function newSender(env: { sql: Sql; engine: (tenantId: string) => EngineApi }, tenantId: string, raw: Uint8Array, auth: SenderAuth, now: Date): Promise<NewSender | null> {
  if (((await companyMode(env.sql, tenantId))?.invoice_quota ?? null) === null) return null;
  const from = auth.verdict === "pass" ? fromAddressOf(raw) : null;
  if (from) {
    if (await env.sql.first("SELECT id FROM users WHERE tenant_id = ? AND lower(email) = ? AND erased_at IS NULL", [tenantId, from])) return null;
    const kyb = await kybOf(env.sql, tenantId);
    if (kyb && domainMatches(from.split("@")[1]!, kyb.company_domain)) return null;
    if (await env.engine(tenantId).knownMailSender(from)) return null;
  }
  // One owner's subdomains share his part: the last two labels, so a.co.uk and b.co.uk share one too.
  const who = from ? from.split("@")[1]!.split(".").slice(-2).join(".") : "not shown";
  const day = Math.floor(now.getTime() / 86_400_000) * 86_400;
  const all = `mailnew:${tenantId}`, one = `${all}:${(await sha256Hex(who)).slice(0, 24)}`;
  const count = (bucket: string, n: number) => bump(env.sql, bucket, day, n);
  let taken = false;
  return {
    async take() {
      // Counted first, then checked, so many at once cannot all see the same room (as ../mail.ts counts).
      if ((await count(one, 1)) > NEW_SENDERS_A_DAY.one_sender) { await count(one, -1); return false; }
      if ((await count(all, 1)) > NEW_SENDERS_A_DAY.invoices) { await count(all, -1); await count(one, -1); return false; }
      return (taken = true);
    },
    async more(invoices) {
      if (invoices <= 0) return;
      const was = (await count(one, invoices)) - invoices;
      const add = Math.min(invoices, Math.max(0, NEW_SENDERS_A_DAY.one_sender - was));
      if (add > 0) await count(all, add);
    },
    async giveBack() {
      if (!taken) return;
      taken = false;
      await count(all, -1); await count(one, -1);
    },
  };
}
