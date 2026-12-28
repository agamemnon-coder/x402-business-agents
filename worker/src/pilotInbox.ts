// The pilot requests for Purser Cloud's admin page (28 Dec 2026, the owner: "inbox can be gone or added to admin"): a named
// entrypoint, PilotInbox, that only Purser Cloud's service binding reaches (cloud/wrangler.jsonc, PILOT_INBOX); no HTTP
// request can call it. It asks the desk (./pilotDesk.ts) with the inbox key, which stays in this Worker, and offers the
// list, one request's status or its confirmation once more, what became of that mail, one sample invoice, and one erased. The
// other desks behind the inbox key (Growth, the company's records) are not reachable from here. Who may ask is Purser
// Cloud's rule: a platform admin (cloud/src/adminKeys.ts); the requests themselves stay stored here, sealed, and only here.
import { PILOT_INVOICE_PATH, PILOT_REQUESTS_ADMIN_PATH, PILOT_SUBJECT_PATH } from "../../src/business/pilotRequest.js";

/** What the desk answered: its status and its JSON, or a sample invoice's bytes. */
export interface PilotInboxAnswer { status: number; body: unknown; file?: ArrayBuffer }
export type DeskFetch = (req: Request) => Promise<Response>;
const REFERENCE = /^PR-[A-Z0-9]{10}$/, STATUSES = ["new", "replied", "done", "spam"];
const wrong = (error: string): PilotInboxAnswer => ({ status: 400, body: { error } });

/** One question to the desk: a fixed path and a body made here, never the caller's own. Pure but for `desk`. */
export async function askDesk(desk: DeskFetch, key: string, a: unknown): Promise<PilotInboxAnswer> {
  const { op, reference, status, delivery } = (a ?? {}) as { op?: unknown; reference?: unknown; status?: unknown; delivery?: unknown };
  const ask = async (path: string, body?: object): Promise<PilotInboxAnswer> => {
    const r = await desk(new Request(`https://relay.internal${path}`, {
      method: body ? "POST" : "GET", headers: { authorization: `Bearer ${key}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
    }));
    return (r.headers.get("content-type") ?? "").startsWith("application/pdf") ? { status: r.status, body: null, file: await r.arrayBuffer() } : { status: r.status, body: await r.json().catch(() => null) };
  };
  if (op === "list") return ask(PILOT_REQUESTS_ADMIN_PATH);
  if (typeof reference !== "string" || !REFERENCE.test(reference)) return wrong("reference: such as PR-ABCDEFGHJK");
  switch (op) {
    case "status": return typeof status === "string" && STATUSES.includes(status) ? ask(PILOT_REQUESTS_ADMIN_PATH, { reference, status }) : wrong("status is new, replied, done or spam");
    case "confirm": return ask(PILOT_REQUESTS_ADMIN_PATH, { reference, confirm: true });
    // Checked by the desk itself (PilotDeliveryBody): what the mail service said became of a confirmation.
    case "delivery": return ask(PILOT_REQUESTS_ADMIN_PATH, { reference, delivery });
    case "invoice": return ask(`${PILOT_INVOICE_PATH}?ref=${reference}`);
    case "erase": return ask(PILOT_SUBJECT_PATH, { action: "erase", reference });
    default: return wrong("no such question");
  }
}
