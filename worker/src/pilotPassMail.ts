// The pilot pass in the confirmation mail (27 Dec 2026, the owner: "they should get a confirmation e-mail with that nice
// Purser pilot card of our own"): the card of the request form (../../src/redesign/pilotPass.ts), light or dark as the
// reader's device is, with the seal of this very request (./passSeal.ts) as a picture inside the mail. The same words as the text beside it.
//
// Built for mailboxes and for screen readers: tables that say they are only layout, one heading, a described picture, inline
// colours with a dark set beside them, no script, no font or picture to fetch and no counter, so opening it
// tells nobody anything; the only links are Purser's own. The pass says "Requested, not yet confirmed", as on the page:
// nothing is granted by it, and nothing on it is a signature. The name is on it only when the person ticked that on the
// page, and only when it is a name: letters, no web address, six words at most (nameOnPass), so the form cannot be used
// to send somebody else a message.
import { PASS_REQUESTED, PASS_TITLE } from "../../src/redesign/pilotPass.js";

const MONTHS = "January February March April May June July August September October November December".split(" ");
/** "27 December 2026" in UTC. */
export const passDay = (at: Date): string => `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`;
/** The picture's name inside the mail. */
export const PASS_SEAL_CID = "purser-pilot-seal";

/** A name that may stand on the pass, or null: letters with a name's own signs, two to sixty, six words at most, nothing a mailbox would make a link of. */
export function nameOnPass(name: string): string | null {
  const n = name.trim().replace(/\s+/g, " ");
  return /^\p{L}[\p{L}\p{M}'’ .-]{1,59}$/u.test(n) && n.split(" ").length <= 6 && !/\.\p{L}|\.\./u.test(n) ? n : null;
}

const FONT = "font-family:'Mona Sans',Inter,'Segoe UI',Helvetica,Arial,sans-serif";
/** The mail's colours, light and dark: [light, dark]. The light ones stand on the elements themselves; the dark ones come in where the mailbox follows the device. Each text on its ground is 4.5:1 or more (the test). */
export const PASS_COLOURS = {
  page: ["#eef4f4", "#0a141e"], card: ["#ffffff", "#091c2a"], line: ["#c6d3d6", "#2c4458"], ink: ["#0b1c2c", "#f2f6f8"], soft: ["#46596a", "#a9bcc8"], link: ["#00655f", "#5fd6cb"], button: ["#0b1c2c", "#f2f6f8"], on_button: ["#ffffff", "#0b1c2c"],
} as const;
type Colour = keyof typeof PASS_COLOURS;
const l = (c: Colour) => PASS_COLOURS[c][0];
/** Each class with its dark colours. Outlook writes data-ogsc on what it darkens itself: the same rules reach it there. */
const DARK = ([[".p-page", "background-color", "page"], [".p-card", "background-color", "card"], [".p-line", "border-color", "line"], [".p-ink", "color", "ink"], [".p-soft", "color", "soft"], [".p-link", "color", "link"], [".p-btn", "background-color", "button"], [".p-btn a", "color", "on_button"]] as const);
const STYLE = `:root{color-scheme:light dark;supported-color-schemes:light dark}@media (prefers-color-scheme:dark){${DARK.map(([k, prop, c]) => `${k}{${prop}:${PASS_COLOURS[c][1]}!important}`).join("")}}${DARK.map(([k, prop, c]) => `[data-ogsc] ${k}{${prop}:${PASS_COLOURS[c][1]}!important}`).join("")}`;

const fact = (k: string, v: string, w: string, mono = false) => `<td valign="top" width="${w}" style="width:${w};padding:0 6px 0 0;${FONT}"><div class="p-soft" style="font-size:13px;line-height:18px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:${l("soft")}">${k}</div><div class="p-ink" style="padding-top:3px;font-size:15px;line-height:22px;font-weight:600;white-space:nowrap;color:${l("ink")}${mono ? ";font-family:ui-monospace,Menlo,Consolas,monospace;font-size:14px" : ""}">${v}</div></td>`;
const row = (cells: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${cells}</tr></table>`;

/** The one button of the mail. */
const button = (href: string, words: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="p-btn" align="center" bgcolor="${l("button")}" style="background-color:${l("button")};border-radius:14px"><a href="${href.replace(/&/g, "&amp;")}" style="display:block;padding:16px 24px;${FONT};font-size:16px;line-height:22px;font-weight:600;color:${l("on_button")};text-decoration:none">${words}</a></td></tr></table>`;

/** The mail as a page. `reference` is the desk's own (PR- and ten signs), refused before it comes here when it is not; `name` went through nameOnPass. */
export function pilotPassMail(m: { reference: string; at: Date; days: number; name: string | null; link?: string }): string {
  const p = (t: string, extra = "", c: "ink" | "soft" = "ink") => `<p class="p-${c}" style="margin:0 0 14px;${FONT};font-size:16px;line-height:25px;color:${l(c)};${extra}">${t}</p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>Your Purser pilot request</title><style>${STYLE}</style></head>
<body class="p-page" style="margin:0;padding:0;background-color:${l("page")}">
<table role="presentation" class="p-page" width="100%" cellpadding="0" cellspacing="0" bgcolor="${l("page")}" style="background-color:${l("page")}"><tr><td align="center" style="padding:36px 14px 40px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px">
<tr><td align="center" style="padding:0 4px 26px"><h1 class="p-ink" style="margin:0 0 8px;${FONT};font-size:27px;line-height:34px;font-weight:700;letter-spacing:-.02em;color:${l("ink")}">${m.link ? "Is this your e-mail address?" : "Your request has arrived"}</h1>
<p class="p-soft" style="margin:0;${FONT};font-size:16px;line-height:24px;color:${l("soft")}">${m.link ? "Confirm it, and your request is in." : "This is your pilot pass."}</p>${m.link ? `<div style="padding-top:20px">${button(m.link, "Confirm my address")}</div>` : ""}</td></tr>
<tr><td class="p-card p-line" bgcolor="${l("card")}" style="background-color:${l("card")};border:1px solid ${l("line")};border-radius:18px;padding:8px">
<table role="presentation" class="p-line" width="100%" cellpadding="0" cellspacing="0" style="border:1px dashed ${l("line")};border-radius:12px;border-collapse:separate"><tr><td style="padding:20px 18px 18px">
${row(`<td class="p-ink" valign="middle" style="${FONT};font-size:22px;line-height:28px;font-weight:700;letter-spacing:-.02em;white-space:nowrap;color:${l("ink")}">${PASS_TITLE}</td><td class="p-soft" valign="middle" align="right" style="padding-left:10px;${FONT};font-size:13px;line-height:18px;font-weight:600;color:${l("soft")}">${PASS_REQUESTED.replace(", ", ",<br>")}</td>`)}
<div style="text-align:center;padding:14px 0 10px"><img src="cid:${PASS_SEAL_CID}" width="248" height="248" alt="Your own seal: two rings of fine lines, drawn from your name and e-mail address" style="display:inline-block;width:248px;height:248px;border:0"></div>
${m.name ? `<div class="p-ink" style="padding:0 0 16px;text-align:center;${FONT};font-size:18px;line-height:25px;font-weight:600;color:${l("ink")}">${m.name.replace(/'/g, "&#39;")}</div>` : ""}
${row(fact("Length", "30 days", "34%") + fact("Cost", "Free", "30%") + fact("Money", "Test money", "36%"))}
<div class="p-line" style="margin:14px 0;border-top:1px solid ${l("line")};font-size:0;line-height:0">&nbsp;</div>
${row(fact("Reference", m.reference, "52%", true) + fact("Date", passDay(m.at), "48%"))}
</td></tr></table></td></tr>
<tr><td style="padding:30px 6px 0">
${p(`${m.link ? "Once you confirmed it, a person" : "Thank you. A person"} from Purser replies within ${m.days} working days, from this address. To add anything, reply to this e-mail.`)}
${m.link ? "" : p("While you wait, try it yourself with test invoices and test money.", "margin-bottom:22px;")}
${m.link ? "" : button("https://purseragent.com/try", "Try Purser now")}
<div class="p-line" style="margin:30px 0 16px;border-top:1px solid ${l("line")};font-size:0;line-height:0">&nbsp;</div>
${p("Did you not ask for this? Then ignore this e-mail: nothing else will be sent.", "font-size:15px;line-height:23px;", "soft")}
${p(`Purser · <a class="p-link" href="https://purseragent.com" style="color:${l("link")};text-decoration:underline">purseragent.com</a>`, "margin:0;font-size:15px;", "soft")}
</td></tr></table></td></tr></table></body></html>`;
}
