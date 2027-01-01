// "I paid this at my own bank" (24 Dec 2026): closing a bill as already paid another way, and opening it again. The engine
// does the work on the caller's own company's ledger (src/ap/paidElsewhere.ts); these routes say who may ask: a signed-in
// person who handles invoices (the ap scope), in their own passkey session (../stepUp.ts SESSION_WRITE_ROUTES), never a key,
// an agent or a model. Neither pays: a bill opened again is signed by the CFO whatever its amount (src/ap/checkerCore.ts).
// Beside them, what a person says of a credit note (accept-credit): the same people, the same session, and no payment.
// Shadow mode reads a closed bill as one the company paid in its own process (../valueRoutes.ts shadowOf).
// And "This draft was deleted at the bank" (1 Jan 2027), an owner's alone: it frees bills that were held, and only where the bank
// itself finds no such batch at that moment (src/payouts/draftDeleted.ts). It pays nothing: every rule and signature applies again.
import { z } from "zod";
import { AuthError } from "../auth.js";
import type { EngineApi } from "./api.js";
import type { EngineCtx, EngineKit, EngineRoute } from "./routes.js";

export const PaidElsewhereBody = z.object({ how: z.enum(["card", "direct_debit", "own_bank"]), paid_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
/** A credit note is accepted with how it was checked with the supplier: anyone who can mail the inbox can write one in a supplier's name. */
export const AcceptCreditBody = z.object({ note: z.string().trim().min(3).max(300) }).strict();
/** The batch is named by its id at Airwallex, as the page shows it. */
export const DraftDeletedBody = z.object({ batch_id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/) }).strict();
export const ReopenBody = z.object({ note: z.string().trim().min(3).max(300) }).strict();

function person(c: EngineCtx, what: string): string {
  const who = c.caller!;
  if (who.kind !== "session" || !who.user) throw new AuthError(403, `only a signed-in person ${what}; a key, an agent or a model cannot`);
  if (who.via) throw new AuthError(403, `a Google, Microsoft, GitHub or Apple sign-in reads only: sign in with your passkey first (only a signed-in person ${what})`);
  return who.user;
}

export function outsideRoutes<C extends EngineCtx>(kit: EngineKit<C>, on: (run: (c: C, engine: EngineApi) => Promise<Response>) => (c: C) => Promise<Response>): EngineRoute<C>[] {
  const { json, err } = kit;
  // Looked up before the body is read: a bill of another company is not there, whatever was sent.
  const known = async (c: C, e: EngineApi): Promise<Response | null> => ((await e.invoice(c.params[0]!)) ? null : err(404, "no such invoice in this company"));
  const refused = (r: { code: string; reason: string }) => err(r.code === "not_found" ? 404 : 409, r.reason);
  return [
    { method: "POST", path: "/v1/engine/invoices/{id}/paid-elsewhere", summary: "Say a bill was already paid another way (a signed-in owner or AP clerk; never a key, an agent or a model): { how: card, direct_debit or own_bank, paid_on? (YYYY-MM-DD, today or earlier) }. Purser never pays it; it stays in the books as a settled cost and a later copy is still held as a double. 409 once a payment of it is filed, signed, under way or made, and for a bill that looks like a copy. One exception: a bill whose payment may have been paid and can never be seen to have ended, once nothing of it runs and its signed time is over (or it was never signed); its payout stays as it is, is still looked up, and is still told. Answers { invoice, already }.", need: "ap", run: on(async (c, e) => {
      const by = person(c, "says a bill was paid another way");
      const none = await known(c, e);
      if (none) return none;
      const b = await kit.body(c, PaidElsewhereBody, 1_000);
      const out = await e.outside({ person: by, invoice_id: c.params[0]!, act: "close", how: b.how, paid_on: b.paid_on ?? null });
      if (!out.ok) return refused(out);
      return json(200, { invoice: out.invoice, already: out.already });
    }) },
    { method: "POST", path: "/v1/engine/invoices/{id}/paid-elsewhere/reopen", summary: "Open a bill again that was closed as already paid another way (a signed-in owner or AP clerk; never a key, an agent or a model): { note } (3 to 300 characters), kept with the bill. It goes through every check again, and the CFO signs its payment whatever the amount. Pays nothing. Answers { invoice }.", need: "ap", run: on(async (c, e) => {
      const by = person(c, "opens a closed bill again");
      const none = await known(c, e);
      if (none) return none;
      const b = await kit.body(c, ReopenBody, 2_000);
      const out = await e.outside({ person: by, invoice_id: c.params[0]!, act: "reopen", note: b.note });
      if (!out.ok) return refused(out);
      return json(200, { invoice: out.invoice });
    }) },
    { method: "POST", path: "/v1/engine/invoices/{id}/draft-deleted", summary: "Say that the batch at Airwallex that holds this bill back was a draft, and was deleted there (a signed-in owner only; never an AP clerk, a key, an agent or a model): { batch_id }. Accepted only when Airwallex finds no batch under that id at that moment, its whole list does not show it, and it has no transfer for its payments; anything else, and no answer, refuses (409) with the reason. Pays nothing: what was held for that batch may be paid again under every rule, limit and signature", need: "ap", run: on(async (c, e) => {
      const by = person(c, "says that a draft was deleted at the bank");
      if (c.caller!.role !== "owner") throw new AuthError(403, "only an owner of this company says that a draft was deleted at the bank");
      const none = await known(c, e);
      if (none) return none;
      const b = await kit.body(c, DraftDeletedBody, 1_000);
      const out = await e.outside({ person: by, invoice_id: c.params[0]!, act: "draft_deleted", batch_id: b.batch_id });
      if (!out.ok) return refused(out);
      return json(200, { invoice: out.invoice, already: out.already });
    }) },
    { method: "POST", path: "/v1/engine/invoices/{id}/accept-credit", summary: "Accept a credit note (a signed-in owner or AP clerk; never a key, an agent or a model): { note } (3 to 300 characters), how it was checked with the supplier. It is booked as less cost and less VAT to reclaim, and set against what that supplier is owed. It pays nothing and changes no payment: a bill is still paid as it was signed. 409 for a document that is no credit note, one that was rejected or blocked, one without a number or a supplier, and one that was accepted already under another id. To refuse one: do-not-pay, which also takes an accepted one out of the books. Answers { invoice, already }.", need: "ap", run: on(async (c, e) => {
      const by = person(c, "accepts a credit note");
      const none = await known(c, e);
      if (none) return none;
      const b = await kit.body(c, AcceptCreditBody, 2_000);
      const out = await e.acceptCredit({ person: by, invoice_id: c.params[0]!, note: b.note });
      if (!out.ok) return refused(out);
      return json(200, { invoice: out.invoice, already: out.already });
    }) },
  ];
}
