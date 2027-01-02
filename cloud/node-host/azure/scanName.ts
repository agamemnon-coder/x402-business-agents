// The supplier's name as it stands on a held scan, beside the name on file, for the person who settles it (src/ap/scanName.ts).
// Only here: no other reader than Azure's says where on the page a name stands. It comes with the readers (./parts.ts).
//
//   GET /v1/scan-name/invoices/{id}   { png, read, on_file }; 404 where there is nothing to show, and the same 404 for another
//                                     company's invoice, one that is not held, and a document that is gone or does not open
//
// The picture is a piece of the document. So it is for a signed-in person who may open that document, the document is opened
// first each time, and it is kept by nobody on the way. It decides nothing: what ends a hold is what always did.
import { ROUTES } from "../../src/app.js";
import { AuthError, withinRate } from "../../src/auth.js";
import { MORE_IN_CONSOLE } from "../../src/console.js";
import { invoiceDocument } from "../../src/read.js";
import { TenantDb } from "../../src/tenant.js";
import { SCAN_NAME_CSS, withScanName } from "./scanNameView.js";

type Route = (typeof ROUTES)[number];
const json = (status: number, v: unknown): Response => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
/** How often one person may ask in a minute. */
export const LOOKS = { windowSec: 60, max: 60 } as const;

export const SCAN_NAME_ROUTE: Route = {
  method: "GET", path: "/v1/scan-name/invoices/{id}", need: "read",
  summary: "Of the sandbox on Microsoft Azure: the supplier's name as it stands on a held scan, cut out of its page: { png (base64), read, on_file }, to lay beside the name on file. For a signed-in person who may open the document; 404 where there is none to show.",
  run: async (c) => {
    const p = c.caller!, id = c.params[0]!, none = (): Response => json(404, { error: "no name to show", code: "not_there" });
    if (p.kind !== "session" || !p.user) throw new AuthError(403, "only a signed-in person looks at a piece of a document");
    if (!/^[\w.:-]{1,64}$/.test(id)) return none();
    if (!(await withinRate(c.env.sql, `scan-name:${p.tenantId}:${p.user}`, c.now, LOOKS))) return json(429, { error: "too many requests; wait a minute", code: "limit" });
    const doc = await invoiceDocument(new TenantDb(c.env.sql, p.tenantId), id);
    // Opened, and not only looked for: with the company's key gone no piece of it is shown either.
    const there = doc && await c.env.blobs.get(doc.blob_key).catch(() => null);
    if (!there || !c.env.engine) return none();
    const got = await c.env.engine(p.tenantId).scanName(id);
    return got ? json(200, got) : none();
  },
};

/** Switches it on in this process, once, before the first request. */
export function startScanName(): { stop(): Promise<void> } {
  const before = MORE_IN_CONSOLE.invoice;
  ROUTES.push(SCAN_NAME_ROUTE);
  MORE_IN_CONSOLE.invoice = withScanName(before);
  MORE_IN_CONSOLE.css += SCAN_NAME_CSS;
  return { stop: async () => {
    const at = ROUTES.indexOf(SCAN_NAME_ROUTE);
    if (at >= 0) ROUTES.splice(at, 1);
    MORE_IN_CONSOLE.invoice = before; MORE_IN_CONSOLE.css = MORE_IN_CONSOLE.css.replace(SCAN_NAME_CSS, "");
  } };
}
