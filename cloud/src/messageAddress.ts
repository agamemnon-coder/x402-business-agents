// The places Purser posts a message to: one exact address rule per product, for the company's channels (./chatHooks.ts),
// its alert targets (./alerts.ts) and the runner's own notifications (../../src/integrations/). An address is checked
// when it is set and again before every message, on top of ./egress.ts: a stored one that no longer fits is never called.
//
// Read on 24 Dec 2026, each vendor's own documentation (nothing here was run against a real workspace):
//   Slack        https://hooks.slack.com/services/T…/B…/…                       docs.slack.dev, "Sending messages using incoming webhooks"
//   Teams        https://<env>.<nn>.environment.api.powerplatform.com/powerautomate/automations/direct/workflows/<id>/triggers/manual/paths/invoke?…
//                learn.microsoft.com, "Create an Incoming Webhook" (the Workflows app)
//   Google Chat  https://chat.googleapis.com/v1/spaces/<space>/messages?key=…&token=…
//                developers.google.com/workspace/chat/quickstart/webhooks
//   Discord      https://discord.com/api/webhooks/<id>/<token>                  docs.discord.com, "Webhook Resource"
//   Telegram     https://api.telegram.org/bot<token>/sendMessage                core.telegram.org/bots/api
// Refused although Purser once took them, because Microsoft switched them off: <tenant>.webhook.office.com (connectors,
// "retired in May 2026", same page) and *.logic.azure.com (flows' old addresses, "the old URLs stop working" from
// 30 Nov 2025: learn.microsoft.com, "Troubleshoot common problems with Power Automate triggers").
//
// Telegram has no webhook address to paste. The company enters its own bot's token and the chat's number separately;
// they are kept together as one JSON text (sealed like every address) and the address, which carries the token, is made
// only at the moment of sending. No function here puts an address or a token in an error.

import { egressProblem } from "./egress.js";

export const MESSAGE_PRODUCTS = ["slack", "teams", "googlechat", "discord", "telegram"] as const;
export type MessageProduct = (typeof MESSAGE_PRODUCTS)[number];
export const isMessageProduct = (s: string): s is MessageProduct => (MESSAGE_PRODUCTS as readonly string[]).includes(s);
export const PRODUCT_NAME: Record<MessageProduct, string> = { slack: "Slack", teams: "Microsoft Teams", googlechat: "Google Chat", discord: "Discord", telegram: "Telegram" };

/** An address that does not fit its product. The message says what fits and never repeats what was entered. */
export class AddressRefused extends Error {}

type UrlProduct = Exclude<MessageProduct, "telegram">;
const ALLOWED: Record<UrlProduct, { host: RegExp; path: RegExp; query: "none" | "any" | readonly string[] }> = {
  slack: { host: /^hooks\.slack\.com$/, path: /^\/services\/T[A-Z0-9]{2,20}\/B[A-Z0-9]{2,20}\/[A-Za-z0-9]{8,64}$/, query: "none" },
  teams: { host: /^[a-z0-9]{1,63}\.[a-z0-9]{1,8}\.environment\.api\.powerplatform\.com$/, path: /^\/powerautomate\/automations\/direct\/workflows\/[A-Za-z0-9]{8,64}\/triggers\/manual\/paths\/invoke$/, query: "any" },
  googlechat: { host: /^chat\.googleapis\.com$/, path: /^\/v1\/spaces\/[A-Za-z0-9_-]{4,64}\/messages$/, query: ["key", "token"] },
  discord: { host: /^discord\.com$/, path: /^\/api\/webhooks\/\d{15,22}\/[A-Za-z0-9_-]{40,120}$/, query: "none" },
};
const FITS: Record<UrlProduct, string> = {
  slack: "a Slack incoming webhook: https://hooks.slack.com/services/T…/B…/…",
  teams: "a Microsoft Teams webhook made with the Workflows app: https://….environment.api.powerplatform.com/powerautomate/automations/direct/workflows/…/triggers/manual/paths/invoke?…",
  googlechat: "a Google Chat webhook: https://chat.googleapis.com/v1/spaces/…/messages?key=…&token=…",
  discord: "a Discord webhook: https://discord.com/api/webhooks/…/…",
};

/** A pasted webhook address, checked for its product: the normalised address, or AddressRefused with what would fit. */
export function webhookAddress(product: UrlProduct, raw: string): string {
  const v = raw.trim();
  const problem = egressProblem(v);
  if (problem) throw new AddressRefused(problem === "not a URL" ? FITS[product] : problem);
  // A pasted address holds plain characters only: no escape, dot segment, backslash or control character that a parser
  // could read as another path than the person sees.
  if (/[\\\s]|\/\.{1,2}(?:\/|$|\?)|%2e|%2f|%5c/i.test(v.split("?")[0]!)) throw new AddressRefused(FITS[product]);
  const u = new URL(v);
  if (u.hash) throw new AddressRefused("no #fragment in the webhook URL");
  const host = u.hostname.toLowerCase();
  if (product === "teams" && /(^|\.)webhook\.office\.com$/.test(host)) throw new AddressRefused("Microsoft retired these webhook.office.com addresses in May 2026. Make a Microsoft Teams webhook with the Workflows app and paste its URL");
  if (product === "teams" && /(^|\.)logic\.azure\.com$/.test(host)) throw new AddressRefused("Microsoft switched these old logic.azure.com addresses off on 30 November 2025. Open the Microsoft Teams webhook's workflow and copy its new URL");
  const a = ALLOWED[product];
  if (!a.host.test(host) || !a.path.test(u.pathname)) throw new AddressRefused(FITS[product]);
  if (a.query === "none" && u.search) throw new AddressRefused(`${FITS[product]}, with nothing after it`);
  if (Array.isArray(a.query)) {
    const keys = [...u.searchParams.keys()].sort();
    if (keys.join() !== a.query.join() || ![...u.searchParams.values()].every((x) => /^[A-Za-z0-9_=-]{8,200}$/.test(x))) throw new AddressRefused(FITS[product]);
  }
  return u.toString();
}

const BOT_TOKEN = /^\d{5,16}:[A-Za-z0-9_-]{30,64}$/;
const CHAT_ID = /^-?[1-9]\d{0,15}$/;

/** A Telegram bot's token and a chat's number, checked and joined into the one text that is sealed. */
export function telegramAddress(botToken: string, chatId: string): string {
  const bot_token = botToken.trim(), chat_id = chatId.trim();
  if (!BOT_TOKEN.test(bot_token)) throw new AddressRefused("the bot token as BotFather gave it: numbers, a colon, then letters and numbers");
  // A name (@channel) is refused: only a public channel or group has one, and anyone can read those.
  if (chat_id.startsWith("@")) throw new AddressRefused("the chat's number, not its @name: a chat with a name is public, and anyone can read it");
  if (!CHAT_ID.test(chat_id)) throw new AddressRefused("the chat's number, like 123456789, or -1001234567890 for a group");
  return JSON.stringify({ bot_token, chat_id });
}

function telegramParts(stored: string): { bot_token: string; chat_id: string } {
  let v: unknown;
  try { v = JSON.parse(stored); } catch { throw new AddressRefused("not a Telegram bot token and chat number"); }
  const { bot_token, chat_id } = (typeof v === "object" && v !== null ? v : {}) as { bot_token?: unknown; chat_id?: unknown };
  if (typeof bot_token !== "string" || typeof chat_id !== "string" || !BOT_TOKEN.test(bot_token) || !CHAT_ID.test(chat_id)) throw new AddressRefused("not a Telegram bot token and chat number");
  return { bot_token, chat_id };
}

/** What a person entered: a webhook URL, or for Telegram the bot's token and the chat's number. The text to seal. */
export function enteredAddress(product: MessageProduct, e: { url?: string | undefined; bot_token?: string | undefined; chat_id?: string | undefined }): string {
  if (product === "telegram") {
    if (e.url !== undefined || e.bot_token === undefined || e.chat_id === undefined) throw new AddressRefused("for Telegram: your bot's token (bot_token) and the chat's number (chat_id), each in its own field");
    return telegramAddress(e.bot_token, e.chat_id);
  }
  if (e.url === undefined || e.bot_token !== undefined || e.chat_id !== undefined) throw new AddressRefused(FITS[product]);
  return webhookAddress(product, e.url);
}

/** Whether a stored address still fits its product. A false one is never called. */
export function addressFits(product: MessageProduct, stored: string): boolean {
  try { if (product === "telegram") telegramParts(stored); else webhookAddress(product, stored); return true; } catch { return false; }
}

/** What may be shown of a stored address: its host (the rest is a password for the channel). */
export function addressHost(product: MessageProduct, stored: string): string | null {
  if (product === "telegram") return "api.telegram.org";
  try { return new URL(stored).hostname; } catch { return null; }
}

/** The address to call and what the product needs beside the message; AddressRefused when the stored one does not fit. */
export function requestAddress(product: MessageProduct, stored: string): { url: string; extra: Record<string, string> } {
  if (product === "telegram") {
    const { bot_token, chat_id } = telegramParts(stored);
    return { url: `https://api.telegram.org/bot${bot_token}/sendMessage`, extra: { chat_id } };
  }
  const url = webhookAddress(product, stored);
  // wait=true: without it Discord answers before the message is kept, and a lost one is not an error ("Execute Webhook").
  return { url: product === "discord" ? `${url}?wait=true` : url, extra: {} };
}
