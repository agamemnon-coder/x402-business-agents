// The page of Purser's pane in Outlook, Word, Excel and PowerPoint (./teamsOutlook.ts): one press hands in the document that is open or
// the invoice of the mail beside it, and a pile of files or mails goes in one after the other; then the checks and the verdict, in
// Purser's own look (./officeLook.ts). Its script is ./officePaneJs.ts. Every word it gets is set as text, a file's name too. Nothing on it
// approves or pays, and its own policy forbids it a passkey: signing is a link to the invoice in Purser.
//
// The one script that is not Purser's is Microsoft's own for add-ins. Microsoft serves it from this address only and renews it there, and it
// fetches the part for the program it runs in from beside itself, so no hash can hold it: the policy holds it to that one address, and to
// the two Trusted Types policies it makes. Its telemetry, and whatever else it would load or ask, is refused.
//   https://learn.microsoft.com/en-us/office/dev/add-ins/develop/referencing-the-javascript-api-for-office-library-from-its-cdn (2 December 2026)
import { DOCUMENT_MAX_BYTES } from "../../src/engine/routes.js";
import { OFFICE_CSS, officeJs, officeTokens } from "./officeLook.js";
import { PANE_CSS, PANE_JS } from "./officePaneJs.js";
import { PAGE } from "./officeWords.js";
import { js, OUTLOOK_FRAMES } from "./teamsTab.js";
import type { Lang } from "./teamsWords.js";

const OFFICE_HOST = "https://officeapis.public.onecdn.static.microsoft";
/** Where Excel finds Purser's functions, and the list of them. */
export const CELLS_JS = "/v1/teams/excel/cells.js", CELLS_JSON = "/v1/teams/excel/cells.json";
export const OFFICE_JS = `${OFFICE_HOST}/1/office.js`;

/** Which programs may show the page: Outlook, at the addresses Microsoft names; or Word, Excel and PowerPoint. */
export type PaneFor = "outlook" | "office";
/**
 * Where Word, Excel and PowerPoint run in a browser: Microsoft's new shared address, that of the programs themselves, and what stands round
 * them (SharePoint, Microsoft 365). Microsoft publishes no list for add-ins; a page of another site in one of these has no Office around it and shows nothing.
 */
const PROGRAM_FRAMES = "https://*.cloud.microsoft https://*.officeapps.live.com https://*.sharepoint.com https://*.office.com https://*.microsoft365.com";

export const paneHeaders = (nonce: string, of: PaneFor = "outlook"): Record<string, string> => ({
  "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-robots-tag": "noindex",
  "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}' ${OFFICE_HOST}; style-src 'nonce-${nonce}'; font-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors ${of === "outlook" ? OUTLOOK_FRAMES : PROGRAM_FRAMES}; require-trusted-types-for 'script'; trusted-types officejs officejs-domparser`,
  // Browsers read frame-ancestors and leave this one aside; without it the cloud would add DENY (../../src/baseHeaders.ts).
  "x-frame-options": "ALLOW-FROM https://outlook.office.com/",
  "permissions-policy": "publickey-credentials-get=(), publickey-credentials-create=(), camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=(), clipboard-write=()",
});

/** `lang`: before the program said its own. `cells`: the page Excel keeps running for Purser's functions, pane open or not (./officeCellsJs.ts). */
export function panePage(o: { origin: string; nonce: string; lang: Lang; cells?: boolean }): string {
  const w = PAGE[o.lang];
  return `<!doctype html><html lang="${o.lang}" data-theme="default"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${w.title}</title><style nonce="${o.nonce}">${officeTokens()}${OFFICE_CSS}${PANE_CSS}</style>
<script nonce="${o.nonce}" src="${OFFICE_JS}"></script>${o.cells ? `\n<script nonce="${o.nonce}" src="${o.origin}${CELLS_JS}"></script>` : ""}</head>
<body><main id="main" aria-busy="true"><h1 class="of-h">${w.busy}</h1></main><p id="said" class="vh" role="status"></p><p id="over" class="over" hidden></p>
<script nonce="${o.nonce}">${officeJs(["file-check", "layout-dashboard", "receipt"])}${PANE_JS.replace("__WORDS__", () => js(PAGE)).replace("__ORIGIN__", () => js(o.origin)).replace("__MOST__", () => String(DOCUMENT_MAX_BYTES))}</script></body></html>`;
}
