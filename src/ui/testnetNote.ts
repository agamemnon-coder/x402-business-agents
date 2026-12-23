// Alta's testnet no longer returns the transactions our records name (22 Dec 2026): eth_getTransactionByHash was asked for
// every one the site links and answered null each time (TESTNET_READ, the record of that read). The records stay as they were written; every page that links one
// of these transactions says so once, so that nobody reads the links as something they can look up today.

export const TESTNET_READ = "docs/evidence/alta-testnet-2026-12-22.json";
/** The one sentence, dated: what the records hold, and what the network answers. */
export const TESTNET_NOTE = "Alta's testnet no longer returned these transactions when we asked on 22 December 2026. They are shown as our records kept them; the explorer links may find nothing.";

const TX_LINK = /href="https:\/\/testnet\.metalntwx\.com\/(?:tx|address)\//;

/** The same explorer as a script or its data writes it: at the start of a quoted text. */
const DRAWN_LINK = /["'`]https:\/\/testnet\.metalntwx\.com\//;

/** A page's body with the sentence at the end of its main, when it links such a transaction or account (`also`: the page's
 * script and data, which draw such links themselves on /replay). */
export function withTestnetNote(body: string, also = ""): string {
  if (!TX_LINK.test(body) && !DRAWN_LINK.test(also)) return body;
  const at = body.lastIndexOf("</main>");
  if (at < 0) throw new Error("a page that links a testnet transaction has no main to say so in");
  return `${body.slice(0, at)}<p class="wrap tnote" role="note" id="testnet-note" data-rec="${TESTNET_READ}">${TESTNET_NOTE.replace(/'/g, "&#39;")}</p>\n${body.slice(at)}`;
}
