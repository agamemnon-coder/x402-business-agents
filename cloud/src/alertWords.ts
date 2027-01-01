// Words from an invoice as they go into a message: one rule for the alerts (./alerts.ts) and the mails (./keepsMail.ts).
import { dlpText } from "../../src/lib/dlp.js";

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** For a pattern that takes a word whole, so a long one is read once: a link where it found one, else the word as it is. */
const LINK = (all: string, found?: string): string => (found === undefined ? all : "(link removed)");
/**
 * No link of anyone else's reaches a message (final review S3): a payee's name and the reason come from an invoice, which
 * anyone can send, and a link in them would sit beside Purser's own. Web addresses, e-mail addresses and anything shaped
 * like a domain are taken out; the only link an alert carries is the approval page's.
 */
export function noLinks(s: string): string {
  return s.replace(/\b(?:https?|ftp):\/\/\S+/gi, "(link removed)").replace(/\bwww\.\S+/gi, "(link removed)")
    .replace(/\b[\w.+-]+(@[\w-]+(?:\.[\w-]+)+)?/g, LINK)
    // A name of any script: a chat app links an internationalised domain too.
    .replace(/(?<![\p{L}\p{M}\p{N}])(?:[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}-]{0,61}[\p{L}\p{M}\p{N}])?\.)+(\p{L}[\p{L}\p{M}]{1,23}(?![\p{L}\p{M}\p{N}]))(?:\/\S*)?|(?<![\p{L}\p{M}\p{N}])(?:[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}-]{0,61}[\p{L}\p{M}\p{N}])?\.)+/gu, LINK);
}
/** The names HTML has for the signs a link or markup is written with, and for what nobody sees. */
const SIGNS: Readonly<Record<string, string>> = {
  period: ".", colon: ":", sol: "/", bsol: "\\", commat: "@", quest: "?", equals: "=", num: "#", percnt: "%", amp: "&", AMP: "&", lowbar: "_", UnderBar: "_", hyphen: "-", dash: "-", plus: "+", ast: "*", midast: "*", excl: "!", comma: ",", semi: ";", dollar: "$",
  lt: "<", LT: "<", gt: ">", GT: ">", quot: "\"", QUOT: "\"", apos: "'", grave: "`", DiacriticalGrave: "`", lpar: "(", rpar: ")", lsqb: "[", lbrack: "[", rsqb: "]", rbrack: "]", lcub: "{", lbrace: "{", rcub: "}", rbrace: "}", verbar: "|", vert: "|", VerticalLine: "|", Hat: "^",
  nbsp: " ", NonBreakingSpace: " ", Tab: " ", NewLine: " ", shy: "", zwj: "", zwnj: "", lrm: "", rlm: "", ZeroWidthSpace: "", NoBreak: "", ApplyFunction: "", af: "", InvisibleTimes: "", it: "", InvisibleComma: "", ic: "",
};
/** A backslash before a sign: Markdown leaves it out and shows the sign. */
const ESCAPE = /\\(?=[!-/:-@[-`{-~])/g;
/** An ampersand that HTML would still take for the beginning of a sign: it gets a space after it, so it shows as it is written ("R& D; Services"). */
const STILL_A_SIGN = /&(?=#|[A-Za-z][A-Za-z0-9]*;|(?:amp|AMP|lt|LT|gt|GT|quot|QUOT|nbsp|shy))/g;
/**
 * The signs of HTML written out (31 Dec 2026). A mail, a Teams card and whatever a flow writes show "&#46;" as a full stop, so
 * "evil&#46;com" is judged as the link it becomes there, and not as the harmless text it looks like here.
 */
const signs = (s: string): string => s.replace(/&#(?:[xX]([0-9a-fA-F]+)|(\d+));?|&([A-Za-z]+);/g, (all: string, hex?: string, dec?: string, name?: string) => {
  if (name !== undefined) return Object.hasOwn(SIGNS, name) ? SIGNS[name]! : all;
  const n = hex ? parseInt(hex, 16) : Number(dec);
  return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "\ufffd";
});
/**
 * Outside words on one line, with no invisible character, none of `markup`, and the full stops of other scripts that a
 * link may be written with as plain ones, and the signs of HTML and Markdown as what they show. It goes before noLinks, never after (24 Dec 2026): what it takes out may be
 * all that keeps the pieces of a link apart.
 */
export function flattened(s: string, markup: RegExp): string {
  // Until nothing changes: what one step takes out or writes out may complete what another looks for.
  for (let i = 0, was = ""; s !== was && i < 12; i++) {
    was = s;
    s = signs(s).replace(/[\p{Zl}\p{Zp}\r\n\t\u0085]+/gu, " ").replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "").replace(markup, "").replace(/[\u3002\uff0e\uff61\u2024\ufe52]/g, ".").replace(ESCAPE, "");
  }
  return s.replace(STILL_A_SIGN, "& ");
}
/** The same for a name that stands in a sentence of Purser's own (./guardWords.ts shownName): the marks go before the links are looked for. */
/**
 * A company may be called what it is found under ("bol.com", "Booking.com B.V."): "(link removed)" told nobody who is paid. The whole of a
 * name, with at most its legal form behind it, is written with a blank after each dot: no app makes a link of that. All else goes as it went.
 */
const DOMAIN_NAME = /^((?!www\.)(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.){1,3}\p{L}{2,24})((?: (?:B\.?V\.?|N\.?V\.?|V\.?O\.?F\.?|GmbH|AG|SE|Ltd\.?|Limited|LLC|Inc\.?|S\.?A\.?|S\.?A\.?R\.?L\.?))?)$/iu;
const named = (s: string): string => { const m = DOMAIN_NAME.exec(s.trim()); return m ? `${m[1]!.replace(/\./g, ". ")}${m[2]!}` : noLinks(s); };
export const nameWords = (s: string): string => noLinks(flattened(s, /[<>*_~`|[\]{}"\u201c\u201d]/g));
/** Words from an invoice as they go into a message: no links, one line, no markup a chat app would act on, at most `n` characters. */
// P15-011: the payee and the reason pass the alert channel's data-loss rule (../../src/lib/dlp.ts) last, after the
// markup is stripped: no credential, full account, card number, e-mail address or phone number reaches Slack, Teams,
// ntfy, WhatsApp or an inbox in them.
// What a reader does not see, and the markup, go before the links are looked for: either could split an address so that
// noLinks does not know it, and be gone afterwards. A line end is a space.
export const plain = (s: string, n = 80) => clip(dlpText("alert", named(flattened(s, /[<>*_~`|[\]]/g)).trim()), n);
