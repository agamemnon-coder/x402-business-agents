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
export const plain = (s: string, n = 80) => clip(dlpText("alert", noLinks(s).replace(/[\r\n\t]+/g, " ").replace(/[<>*_~`|[\]]/g, "").trim()), n);
