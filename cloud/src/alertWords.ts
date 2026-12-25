// Words from an invoice as they go into a message: one rule for the alerts (./alerts.ts) and the mails (./keepsMail.ts).
import { dlpText } from "../../src/lib/dlp.js";

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/**
 * No link of anyone else's reaches a message (final review S3): a payee's name and the reason come from an invoice, which
 * anyone can send, and a link in them would sit beside Purser's own. Web addresses, e-mail addresses and anything shaped
 * like a domain are taken out; the only link an alert carries is the approval page's.
 */
export function noLinks(s: string): string {
  return s.replace(/\b(?:https?|ftp):\/\/\S+/gi, "(link removed)").replace(/\bwww\.\S+/gi, "(link removed)")
    .replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "(link removed)")
    .replace(/\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}\b(?:\/\S*)?/gi, "(link removed)");
}
/** Words from an invoice as they go into a message: no links, one line, no markup a chat app would act on, at most `n` characters. */
// P15-011: the payee and the reason pass the alert channel's data-loss rule (../../src/lib/dlp.ts) last, after the
// markup is stripped: no credential, full account, card number, e-mail address or phone number reaches Slack, Teams,
// ntfy, WhatsApp or an inbox in them.
// What a reader does not see goes first: control and direction characters, zero-width ones and the two Unicode line ends
// could split an address so that noLinks does not know it, or turn the words around it. A line end is a space.
// The markup goes before the links are looked for as well: a mark inside an address would hide it, and be gone afterwards.
const UNSEEN = /\p{Cf}|\u034F|\u115F|\u1160|\u17B4|\u17B5|\u3164|\uFFA0|\p{Variation_Selector}|(?![\t\n\r])\p{Cc}/gu;
export const plain = (s: string, n = 80) => clip(dlpText("alert", noLinks(s.replace(/[\r\n\t\u0085\u2028\u2029]+/g, " ").replace(UNSEEN, "").replace(/[<>*_~`|[\]]/g, "")).trim()), n);
