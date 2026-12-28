// The security headers of the pages Purser serves on this machine (the dashboard, the payables, approvals, books and
// vault pages, and `npm run judge`): the same baseline as both Workers (worker/src/core.ts withSiteBaseline,
// cloud/src/baseHeaders.ts), on every answer: a refused host, a file, JSON and an error too. A page sets its own CSP
// over the one here, which lets nothing load or run. No HSTS: these answer over http on loopback only.
import type { Express, NextFunction, Request, Response } from "express";
import { TT_NONE_CSP } from "../ui/trustedTypes.js";

export const LOCAL_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; ${TT_NONE_CSP}`,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "publickey-credentials-get=(self), publickey-credentials-create=(self), camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "cache-control": "no-store",
};

/** First in the app, before the host is checked: every answer after it carries the baseline. */
export function localBaseline(_req: Request, res: Response, next: NextFunction): void {
  res.set(LOCAL_HEADERS);
  next();
}

/**
 * Last in the app: an address it does not know, and an error no route caught (a body that is not JSON). Express's own
 * pages for these drop every header above and, outside production, show the stack.
 */
export function localEnd(app: Express): void {
  app.use((_req: Request, res: Response) => { res.status(404).type("text/plain").send("not found"); });
  app.use((err: Error & { status?: number }, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) { next(err); return; }
    const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 500;
    res.status(status).type("text/plain").send(`error: ${err.message}`);
  });
}
