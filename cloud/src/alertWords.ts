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
    // A name of any script: a chat app links an internationalised domain too.
    .replace(/(?<![\p{L}\p{M}\p{N}])(?:[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}-]{0,61}[\p{L}\p{M}\p{N}])?\.)+\p{L}[\p{L}\p{M}]{1,23}(?![\p{L}\p{M}\p{N}])(?:\/\S*)?/gu, "(link removed)");
}
/**
 * Outside words on one line, with no invisible character, none of `markup`, and the full stops of other scripts that a
 * link may be written with as plain ones. It goes before noLinks, never after (24 Dec 2026): what it takes out may be
 * all that keeps the pieces of a link apart.
 */
export const flattened = (s: string, markup: RegExp): string => s.replace(/[\p{Zl}\p{Zp}\r\n\t\u0085]+/gu, " ").replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "").replace(markup, "").replace(/[\u3002\uff0e\uff61\u2024\ufe52]/g, ".");
/** Words from an invoice as they go into a message: no links, one line, no markup a chat app would act on, at most `n` characters. */
// P15-011: the payee and the reason pass the alert channel's data-loss rule (../../src/lib/dlp.ts) last, after the
// markup is stripped: no credential, full account, card number, e-mail address or phone number reaches Slack, Teams,
// ntfy, WhatsApp or an inbox in them.
// What a reader does not see, and the markup, go before the links are looked for: either could split an address so that
// noLinks does not know it, and be gone afterwards. A line end is a space.
export const plain = (s: string, n = 80) => clip(dlpText("alert", noLinks(flattened(s, /[<>*_~`|[\]]/g)).trim()), n);
