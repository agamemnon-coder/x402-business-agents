// Who reads a whole bank account number (P11-001, ASVS 5.0 V8.2.3: rights per field; 26 Dec 2026). A company may have many
// readers, and most of them only need to know which account is meant: its last four say that. So one function decides, and
// the router (./app.ts) runs it over every answer a caller gets, whichever route made it:
//   whole      an owner, the CFO, the accountant and the AP clerk signed in, and a key that administers or feeds the books;
//   last four  a viewer, and every key that only reads (an auditor's, a connector's, a laptop's, a proposing agent's).
// It works on JSON and on text (CSV). A paper itself, an invoice's PDF as the supplier sent it, stays as it came: it is the
// company's record, and whoever may open it reads what is printed on it. A route that hands out terms with a whole account of
// the company's own keeps its own, stricter gate (./auth.ts ownAccountGate).
import { accountsMasked, accountsMaskedJson } from "../../src/lib/personalData.js";
import type { Caller } from "./auth.js";

/** Whether this caller reads whole account numbers; anyone it does not name reads the last four. */
export function readsWholeAccounts(c: Pick<Caller, "kind" | "role" | "scopes">): boolean {
  if (c.kind === "session") return c.role === "owner" || c.role === "cfo" || c.role === "accountant" || c.role === "clerk";
  return c.scopes.has("admin") || c.scopes.has("sync");
}

/** Letters and digits as an IBAN starts: an answer without them holds none, and is handed on as it is. */
const MAY_HOLD = /[A-Za-z]{2}\d{2}/;

/** This cloud's own agent card, asked for with a supplier's key (./a2aCounterparty.ts): it is signed as it stands, and the one account in it is the made-up one of the example that every card shows. */
const isCard = (j: unknown): boolean => {
  const card = (j as { result?: { protocolVersion?: unknown; skills?: unknown; "x-purser-counterparty"?: unknown } } | null)?.result;
  return typeof card?.protocolVersion === "string" && Array.isArray(card.skills) && typeof card["x-purser-counterparty"] === "object";
};

/** The answer as this caller may read it. */
export async function accountsFor(res: Response, c: Pick<Caller, "kind" | "role" | "scopes"> | null): Promise<Response> {
  if (!c || readsWholeAccounts(c) || !res.body) return res;
  const type = (res.headers.get("content-type") ?? "").toLowerCase(), isJson = /^application\/(?:[\w.+-]+\+)?json\b/.test(type);
  if (!isJson && !/^text\/(?:csv|plain)\b/.test(type)) return res;
  const text = await res.text();
  let out = text;
  if (MAY_HOLD.test(text)) {
    if (isJson) {
      try { const j = JSON.parse(text) as unknown; if (!isCard(j)) out = JSON.stringify(accountsMaskedJson(j)); } catch { out = accountsMasked(text); }
    } else out = accountsMasked(text);
  }
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  return new Response(out, { status: res.status, statusText: res.statusText, headers });
}
