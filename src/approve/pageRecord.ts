// The approval page integrity record (src/approve/integrity.ts): what docs/evidence/approval-page.json holds, made from
// the code as it is. The relay's three phone pages exactly as the Worker serves them, and Purser Cloud's console and approval
// screen (where an owner or CFO approves in the browser) with their nonces and what the deployment sets to placeholders.
// `npm run approval-page-record` writes it; test/approval-page-integrity.test.ts fails when the committed file differs.

import { approveViewCsp, approveViewPage } from "../../cloud/src/approveView.js";
import { consoleCsp, consolePage } from "../../cloud/src/console.js";
import { phonePages } from "../relay/assets.js";
import { NONCE_PLACEHOLDER, normaliseConsole, sha256Hex, type PageRecord } from "./integrity.js";

export const RECORD_WHAT = "SHA-256 of each approval page's served HTML (script and stylesheet inline) and its Content-Security-Policy, from the code at this commit. Purser Cloud's console and approval screen: nonces and what the deployment sets in the config tag (origin, RP id, mail domain, trial, sign-in providers, demo company, alerts) set to placeholders first; the check prints those. Check a live page: npm run verify-approval-page -- <url>.";

/** Any deployment: normaliseConsole takes its values out. */
const EXAMPLE = { origin: "https://app.example.invalid", rpId: "app.example.invalid" } as const;

/** The record, from the code as it is (or from another phone script and stylesheet, for a test). */
export function approvalPageRecord(o: { client?: string; css?: string } = {}): PageRecord {
  const phone = o.client !== undefined || o.css !== undefined ? phonePages(o.client, o.css) : phonePages();
  const relay = (name: "approve" | "enrol" | "policy", path: string) => ({ name, path, served_by: "relay" as const, sha256: sha256Hex(phone[name].page), csp: phone[name].csp, build: phone[name].build });
  const console = normaliseConsole(consolePage(NONCE_PLACEHOLDER, { ...EXAMPLE, mailDomain: "", engine: true, trial: false, idps: [], guest: false, tells: { email: false, push: false } }), consoleCsp(NONCE_PLACEHOLDER));
  const screen = normaliseConsole(approveViewPage(NONCE_PLACEHOLDER, EXAMPLE), approveViewCsp(NONCE_PLACEHOLDER));
  return {
    what: RECORD_WHAT,
    pages: [
      relay("approve", "/approve/*"),
      relay("enrol", "/enrol"),
      relay("policy", "/policy"),
      { name: "cloud-console", path: "/", served_by: "cloud", sha256: sha256Hex(console.html), csp: console.csp },
      { name: "cloud-approve", path: "/approve/*", served_by: "cloud", sha256: sha256Hex(screen.html), csp: screen.csp },
    ],
  };
}

export const recordText = (r: PageRecord) => `${JSON.stringify(r, null, 2)}\n`;
