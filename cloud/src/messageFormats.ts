// What Purser says when it tells someone, in one set of words for every channel (Slack, Teams, Google Chat, Discord,
// Telegram, WhatsApp, ntfy, e-mail) and in each product's own message format, in English and Dutch.
//
// A message only TELLS. It has one button, "Open Purser", which opens a page on Purser's own origin; the CFO signs there
// with Face ID. No message has a button that acts, a reply word, a code or a token, and nobody can answer one: Purser
// takes no updates from these products here.
//
// Words from outside (a supplier's name, a reason that came from an invoice) pass supplierWords first: one line, no
// markup, no link, no mention, no account number (../../src/lib/dlp.ts). Each format then escapes for its own product
// as well, so a name that is an instruction, a link or a mention stays plain text.
//
// The formats, read in each vendor's own documentation on 24 Dec 2026 (built, not tested live):
//   Slack        Block Kit; outside words in plain_text, which Slack never parses; `text` with & < > escaped
//                (docs.slack.dev, "Formatting message text")
//   Teams        an Adaptive Card with Action.OpenUrl, at most 28 KB (learn.microsoft.com, "Create an Incoming Webhook")
//   Google Chat  cardsV2 with an openLink button, at most 32 KB; text widgets read a subset of HTML, so & < > are escaped
//                (developers.google.com/workspace/chat/format-messages)
//   Discord      one embed whose title and last line are the link, with allowed_mentions { parse: [] }. No link button:
//                a webhook a person makes "cannot send interactive components", and Discord lists buttons among them
//                (docs.discord.com, "Execute Webhook" and "Component Reference")
//   Telegram     sendMessage without parse_mode, link previews off, one inline keyboard button with a url
//                (core.telegram.org/bots/api#sendmessage)

import { dlpText } from "../../src/lib/dlp.js";
import type { BusinessEvent } from "./connections.js";
import type { MessageProduct } from "./messageAddress.js";

export type Lang = "en" | "nl";
export const langOf = (v: unknown): Lang => (v === "nl" ? "nl" : "en");

/** One message, before any product's format. */
export interface Message { title: string; lines: string[]; button?: { label: string; url: string }; foot?: string }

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

/**
 * Words from an invoice as they go into a message: one line, no invisible characters, no markup, mention, hashtag or
 * command a chat app would act on, no links, at most `n` characters. The markup goes before the links are looked for, so
 * taking a character out never leaves a link behind. P15-011: the alert channel's data-loss rule (../../src/lib/dlp.ts)
 * runs last: no credential, full account, card number, e-mail address or phone number is left in them.
 */
export function supplierWords(s: string, n = 80): string {
  const bare = s.replace(/[\r\n\t\u2028\u2029]+/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/[。．｡]/g, ".")
    .replace(/[<>*_~`|[\]\\@＠#＃]/g, "").replace(/(^|\s)\/+(?=\w)/g, "$1");
  const unlinked = noLinks(bare).replace(/\b[a-z][a-z0-9+.-]{1,20}:\/\/\S*/gi, "(link removed)")
    .replace(/(?<![\p{L}\p{N}])(?=\S*[^ -~\s])(?:[\p{L}\p{N}-]{2,}\.)+\p{L}{2,24}(?:\/\S*)?/gu, "(link removed)");
  return clip(dlpText("alert", unlinked.trim()), n);
}

const WORDS = {
  en: {
    waits: "A payment waits for you", open: "Open Purser", why: "Why", to: "to", invoice: "Invoice", due: "due",
    foot: "This message cannot approve anything. Only Face ID in Purser approves.",
    paid: "Payment paid", paidLine: (i: string, a: string, p: string | undefined) => `Invoice ${i} was paid: ${a}${p ? ` (approved by the CFO as ${p})` : ""}.`,
    reopened: "Payment reopened", reopenedLine: (i: string, a: string) => `Invoice ${i}, ${a}, no longer counts as paid. The bank says the money came back, or a line on the statement needs a look.`,
    other: "Something changed in Purser", otherLine: "Open Purser to see what.",
    closed: (y: string) => `Books closed for ${y}`, closedLine: (y: string, e: string, d: string) => `The year-end closing entry for ${y} is in the ledger (entry ${e}, ${d}).`,
    test: "Purser is connected here", testLine: "You will see here when a payment waits for you.", testFoot: "Nothing posted here can approve a payment. Only Face ID in Purser can.",
  },
  nl: {
    waits: "Er wacht een betaling op jou", open: "Open Purser", why: "Waarom", to: "aan", invoice: "Factuur", due: "te betalen uiterlijk",
    foot: "Dit bericht keurt niets goed. Dat kan alleen met Face ID in Purser.",
    paid: "Betaling gedaan", paidLine: (i: string, a: string, p: string | undefined) => `Factuur ${i} is betaald: ${a}${p ? ` (door de CFO goedgekeurd als ${p})` : ""}.`,
    reopened: "Betaling heropend", reopenedLine: (i: string, a: string) => `Factuur ${i}, ${a}, telt niet meer als betaald. Volgens de bank is het geld teruggekomen, of een regel op het afschrift moet je even bekijken.`,
    other: "Er is iets veranderd in Purser", otherLine: "Open Purser om te zien wat.",
    closed: (y: string) => `Boeken afgesloten voor ${y}`, closedLine: (y: string, e: string, d: string) => `De afsluitboeking van ${y} staat in het grootboek (boeking ${e}, ${d}).`,
    test: "Purser is hier verbonden", testLine: "Je ziet hier wanneer er een betaling op jou wacht.", testFoot: "Niets wat hier staat kan een betaling goedkeuren. Dat kan alleen met Face ID in Purser.",
  },
} as const;
const MONTHS = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  nl: ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"],
} as const;

/** 2026-11-16 → 16 November 2026; anything else as it is, made plain. */
function dayWords(iso: string, lang: Lang): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const month = m ? MONTHS[lang][Number(m[2]) - 1] : undefined;
  return m && month ? `${Number(m[3])} ${month} ${m[1]}` : supplierWords(iso, 20);
}
const TEST_MONEY = "[TEST MONEY] ";
const money = (currency: string, amount: string) => `${supplierWords(currency, 8)} ${supplierWords(amount, 24)}`;

/** A payment that waits. `payee` and `why` only where the rules allow them: a person's alert, never a channel post. */
export interface Waiting { invoice_id: string; amount: string; currency: string; due_date: string; link: string; test_money: boolean; payee?: string; why?: string }

export function waitingMessage(w: Waiting, lang: Lang): Message {
  const t = WORDS[lang];
  return {
    title: `${w.test_money ? TEST_MONEY : ""}${t.waits}`,
    lines: [
      `${money(w.currency, w.amount)}${w.payee ? ` ${t.to} ${supplierWords(w.payee)}` : ""}`,
      `${t.invoice} ${supplierWords(w.invoice_id, 64)}${w.due_date ? `, ${t.due} ${dayWords(w.due_date, lang)}` : ""}`,
      ...(w.why ? [`${t.why}: ${supplierWords(w.why, 200)}`] : []),
    ],
    button: { label: t.open, url: w.link }, foot: t.foot,
  };
}

/** A payment's own page on Purser's origin, or the list when the id is not one a link can carry plainly. */
export const paymentPage = (origin: string, invoiceId: string | undefined): string =>
  (invoiceId && /^[A-Za-z0-9_.:-]{1,64}$/.test(invoiceId) ? `${origin}/#/invoices/${encodeURIComponent(invoiceId)}` : `${origin}/#/invoices`);

/** A business event for a company's channel, from its safe fields only (./chatHooks.ts chatSafe): never a payee. */
export function eventMessage(e: BusinessEvent, lang: Lang, origin: string, testMoney: boolean): Message {
  const t = WORDS[lang], d = e.data, tag = testMoney ? TEST_MONEY : "";
  if (e.type === "approval.needed") return waitingMessage({ invoice_id: d.invoice_id ?? "", amount: d.amount ?? "", currency: d.currency ?? "", due_date: d.due_date ?? "", link: paymentPage(origin, d.invoice_id), test_money: testMoney }, lang);
  const own = d.link?.startsWith(`${origin}/`) ? d.link : null;
  if (e.type === "payment.paid") {
    return { title: `${tag}${t.paid}`, lines: [t.paidLine(supplierWords(d.invoice_id ?? "", 64), money(d.currency ?? "", d.amount ?? ""), d.proposal_id ? supplierWords(d.proposal_id, 64) : undefined)],
      ...(own ? { button: { label: t.open, url: paymentPage(origin, d.invoice_id) } } : {}) };
  }
  if (e.type === "payment.reopened") {
    return { title: `${tag}${t.reopened}`, lines: [t.reopenedLine(supplierWords(d.invoice_id ?? "", 64), money(d.currency ?? "", d.amount ?? ""))],
      ...(own ? { button: { label: t.open, url: paymentPage(origin, d.invoice_id) } } : {}) };
  }
  // A kind this file has no words for yet says only that something changed, never something that did not happen.
  if (e.type !== "books.closed") return { title: t.other, lines: [t.otherLine], button: { label: t.open, url: `${origin}/` } };
  const year = supplierWords(d.year ?? "", 8);
  return { title: t.closed(year), lines: [t.closedLine(year, supplierWords(d.entry_id ?? "", 20), supplierWords(d.posting_date ?? "", 20))], ...(own ? { button: { label: t.open, url: own } } : {}) };
}

/** The owner's "Send a test": no company, no payment, so it may go to a place that still waits out its first day. */
export function testMessage(lang: Lang, origin: string): Message {
  const t = WORDS[lang];
  return { title: t.test, lines: [t.testLine], button: { label: t.open, url: `${origin}/` }, foot: t.testFoot };
}

/** Purser's own plain words (a confirmation, a removal): no button. */
export const plainMessage = (m: { subject: string; text: string }): Message => ({ title: m.subject, lines: m.text.split("\n") });

/** The message as plain text: WhatsApp, ntfy and the e-mail's text part. */
export const messageText = (m: Message): string =>
  [m.title, ...m.lines, ...(m.button ? [`${m.button.label}: ${m.button.url}`] : []), ...(m.foot ? [m.foot] : [])].join("\n");

const html = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The e-mail's HTML part: the same words and one button. No image, no style sheet, nothing loaded, nothing counted. */
export function messageHtml(m: Message, lang: Lang): string {
  const p = (s: string) => `<p style="margin:0 0 12px">${html(s)}</p>`;
  const button = m.button?.url.startsWith("https://")
    ? `<p style="margin:24px 0"><a href="${html(m.button.url)}" style="display:inline-block;padding:12px 24px;border-radius:8px;background:#111827;color:#ffffff;text-decoration:none">${html(m.button.label)}</a></p>` : "";
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${html(m.title)}</title></head><body style="margin:0;padding:24px;font:16px/1.5 sans-serif;color:#111827;background:#ffffff"><h1 style="margin:0 0 16px;font-size:20px">${html(m.title)}</h1>${m.lines.map(p).join("")}${button}${m.foot ? p(m.foot) : ""}</body></html>`;
}

// --- Each product's own format ---------------------------------------------------------------------------------------

/** Escapes everything but a web address: by here only Purser's own can be left (supplierWords took the others out). */
const outsideLinks = (s: string, f: (x: string) => string) => s.split(/(https:\/\/[^\s<>"]+)/).map((x, i) => (i % 2 ? x : f(x))).join("");
const slackText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Teams' TextBlock reads a little Markdown and nothing else. */
const teamsText = (s: string) => outsideLinks(s, (x) => x.replace(/[\\*_~`[\]]/g, "\\$&"));
/** Discord: Markdown escaped, and no @ or < that could begin a mention. */
const discordText = (s: string) => outsideLinks(s, (x) => x.replace(/[\\*_~`|[\]]/g, "\\$&").replace(/@/g, "@\u200b").replace(/</g, "\\<")).replace(/^(\s*)([#>-])/gm, "$1\\$2");
const cardUrl = (m: Message) => (m.button?.url.startsWith("https://") ? m.button : undefined);

function slack(m: Message): Record<string, unknown> {
  const b = cardUrl(m);
  const plain = (text: string, n: number) => ({ type: "plain_text", text: clip(text, n), emoji: false });
  const words = m.lines.join("\n") || " ";
  // Purser's own notice with an address in it and no button (a pilot's receipt): mrkdwn, escaped, so it can be opened.
  const body = !b && words.includes("https://") ? { type: "mrkdwn", text: clip(slackText(words), 3000) } : plain(words, 3000);
  return {
    text: slackText(`${m.title}: ${m.lines.join(" · ")}`), unfurl_links: false, unfurl_media: false,
    blocks: [
      // A header holds 150 characters; a longer title (what a person signed) is shown whole, never cut.
      { type: m.title.length <= 150 ? "header" : "section", text: plain(m.title, m.title.length <= 150 ? 150 : 3000) },
      { type: "section", text: body },
      ...(b ? [{ type: "actions", elements: [{ type: "button", text: plain(b.label, 75), url: b.url }] }] : []),
      ...(m.foot ? [{ type: "section", text: plain(m.foot, 3000) }] : []),
    ],
  };
}

function teams(m: Message): Record<string, unknown> {
  const b = cardUrl(m);
  const block = (text: string, o: Record<string, unknown> = {}) => ({ type: "TextBlock", text: teamsText(text), wrap: true, ...o });
  return { type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content: {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.5",
    body: [block(m.title, { weight: "Bolder", size: "Medium" }), ...m.lines.map((l) => block(l)), ...(m.foot ? [block(m.foot)] : [])],
    ...(b ? { actions: [{ type: "Action.OpenUrl", title: b.label, url: b.url }] } : {}),
  } }] };
}

function googleChat(m: Message): Record<string, unknown> {
  const b = cardUrl(m);
  const text = (s: string) => ({ textParagraph: { text: slackText(s) } });
  return { fallbackText: m.title.replace(/[<>]/g, ""), cardsV2: [{ cardId: "purser", card: {
    header: { title: m.title },
    sections: [{ widgets: [
      { textParagraph: { text: m.lines.map(slackText).join("<br>") || " " } },
      ...(b ? [{ buttonList: { buttons: [{ text: b.label, onClick: { openLink: { url: b.url } } }] } }] : []),
      ...(m.foot ? [text(m.foot)] : []),
    ] }],
  } }] };
}

function discord(m: Message): Record<string, unknown> {
  const b = cardUrl(m), title = discordText(m.title), fits = title.length <= 256;
  return { allowed_mentions: { parse: [] }, embeds: [{
    ...(fits ? { title, ...(b ? { url: b.url } : {}) } : {}),
    description: clip([...(fits ? [] : [title]), ...m.lines.map(discordText), ...(b ? [`**[${b.label}](${b.url})**`] : []), ...(m.foot ? [discordText(m.foot)] : [])].join("\n"), 4096),
  }] };
}

function telegram(m: Message): Record<string, unknown> {
  const b = cardUrl(m);
  return { text: clip([m.title, ...m.lines, ...(m.foot ? ["", m.foot] : [])].join("\n"), 4096), link_preview_options: { is_disabled: true },
    ...(b ? { reply_markup: { inline_keyboard: [[{ text: b.label, url: b.url }]] } } : {}) };
}

const FORMATS: Record<MessageProduct, (m: Message) => Record<string, unknown>> = { slack, teams, googlechat: googleChat, discord, telegram };
/** The message as one product takes it. */
export const formatFor = (product: MessageProduct, m: Message): Record<string, unknown> => FORMATS[product](m);
