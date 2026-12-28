// The pilot desk's e-mail to the owner (15 Dec 2026, the owner: "someone fills in the form and it gets sent to my
// Outlook email"): Cloudflare's own Email Sending through the Worker's send_email binding PILOT_EMAIL
// (worker/wrangler.jsonc), no other provider and no key. The owner's address is the Worker secret PILOT_EMAIL_TO, never
// in the repository; on Cloudflare's free plan it must be a verified destination address of the account, so the binding
// can reach no one else. The sender is PILOT_EMAIL_FROM, an address on purseragent.com (default pilot@purseragent.com).
// Since 24 December 2026 it carries only what every other channel gets: the request's reference and the link to /inbox.
// No name, no address, no Reply-To and no file: the request and its sample invoice stay on the desk, where they are sealed
// and deleted in time, and not as a copy in a mailbox. The owner answers from /inbox (its Reply).
import { PILOT_CONFIRM_SUBJECT, PILOT_UNCONFIRMED_DAYS } from "../../src/business/pilotRequest.js";
import type { Notice, Delivery } from "../../src/ops/uptime.js";
import { passSealPng } from "./passSeal.js";
import { nameOnPass, PASS_SEAL_CID, pilotPassMail } from "./pilotPassMail.js";

/** What the send_email binding offers (the structured send() of Cloudflare's Email Sending Workers API). */
export interface SendEmailBinding {
  send(m: { to: string; from: { email: string; name: string }; subject: string; text: string; html?: string; replyTo?: string; attachments?: { content: Uint8Array; filename: string; type: string; disposition: "inline"; contentId: string }[] }): Promise<{ messageId?: string }>;
}
export const PILOT_MAIL_ENV = { binding: "PILOT_EMAIL", to: "PILOT_EMAIL_TO", from: "PILOT_EMAIL_FROM" } as const;
export const PILOT_MAIL_FROM_DEFAULT = "pilot@purseragent.com";
/** A plain address: no name, no angle brackets, no spaces, commas or line breaks (nothing a header could be built from). */
export const ADDRESS = /^[A-Za-z0-9._%+'-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z]{2,24}$/;

export type PilotMailSend = (n: Notice) => Promise<Delivery>;

const isBinding = (b: unknown): b is SendEmailBinding => typeof b === "object" && b !== null && typeof (b as { send?: unknown }).send === "function";

/** The mail channel when PILOT_EMAIL_TO is set: its sender, or its problem (names only, never a value). */
export function pilotMail(env: Record<string, unknown>, timeoutMs: number): { send: PilotMailSend | null; problems: string[] } {
  const v = (k: string) => (typeof env[k] === "string" ? (env[k] as string).trim() : "");
  const to = v(PILOT_MAIL_ENV.to), from = v(PILOT_MAIL_ENV.from) || PILOT_MAIL_FROM_DEFAULT, binding = env[PILOT_MAIL_ENV.binding];
  if (!to) return { send: null, problems: [] };
  if (!ADDRESS.test(to)) return { send: null, problems: [`${PILOT_MAIL_ENV.to} is not an e-mail address`] };
  if (!ADDRESS.test(from)) return { send: null, problems: [`${PILOT_MAIL_ENV.from} is not an e-mail address`] };
  if (!isBinding(binding)) return { send: null, problems: [`the send_email binding ${PILOT_MAIL_ENV.binding} is missing`] };
  const send: PilotMailSend = async (n) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        binding.send({ to, from: { email: from, name: "Purser pilot desk" }, subject: n.subject.replace(/[\r\n]+/g, " ").slice(0, 200), text: n.text }),
        new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error("timeout"), { code: "timeout" })), timeoutMs); }),
      ]);
      return { channel: "email", ok: true, status: 200, error: null };
    } catch (e) {
      // Only Cloudflare's error code (E_RECIPIENT_NOT_ALLOWED, E_SENDER_DOMAIN_NOT_AVAILABLE, ...), never the message.
      const code = (e as { code?: unknown })?.code;
      return { channel: "email", ok: false, status: 0, error: typeof code === "string" && /^[A-Za-z_]{1,60}$/.test(code) ? code : "send failed" };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
  return { send, problems: [] };
}

/**
 * The confirmation to the visitor (15 Dec 2026, the owner: "make the pilot request better"): one e-mail to the address
 * they gave, through the same binding (on Workers Paid, Email Sending reaches any recipient). Its words are fixed, as text
 * and, since 27 December 2026, as a page with the pilot pass on it (./pilotPassMail.ts). What varies is the reference, the
 * day, the seal (a drawing from the hash of the name and the address) and, when the person ticked it on the page and it is
 * a plain name, that name. Nothing else the visitor typed (no comment, no link) is in it, so the form cannot
 * be used to send someone else words or links. Replies go to pilot@purseragent.com (Email Routing, to the owner).
 * Sent once per stored request; the desk's limits (per address, per e-mail address, per day) and the bot check hold it.
 */
export const PILOT_CONFIRM_REPLY_TO = "pilot@purseragent.com";
export { PILOT_CONFIRM_SUBJECT };
export const PILOT_CONFIRM_TEXT = [
  "Thank you: your request for the 30-day pilot has arrived.",
  "",
  "Reference: {ref}",
  "",
  "A person from Purser replies within {days} working days, from this address. To add anything, reply to this e-mail.",
  "",
  "While you wait, try it yourself with test money: https://purseragent.com/try",
  "",
  "Did you not ask for this? Then ignore this e-mail: nothing else will be sent.",
  "",
  "Purser · purseragent.com",
].join("\n");
/** `pass`: the name as it was sent, for the seal, and whether it may stand on the pass. */
/** `more.link`: the button that confirms the address; `more.again`: this address asked before, and that request stands. */
export type PilotConfirmSend = (to: string, reference: string, days: number, pass?: { name: string; show: boolean }, more?: { link?: string; again?: boolean }) => Promise<Delivery>;
/** The words with a button in them: the address counts once it is pressed. */
export const PILOT_CONFIRM_ASK = [
  "You asked for a pilot of Purser. Is this your e-mail address?",
  "",
  "Open this link and press the button to confirm it:",
  "{link}",
  "",
  "Then a person from Purser replies within {days} working days, from this address. Without it, the request is deleted after {keep} days.",
  "",
  "Reference: {ref}",
  "",
  "Did you not ask for this? Then ignore this e-mail: nothing else will be sent.",
  "",
  "Purser · purseragent.com",
].join("\n");
/** The words to an address that asked before: nothing new was stored. */
export const PILOT_AGAIN_TEXT = [
  "You asked for a pilot of Purser before, and that request stands. There is no need to send another one.",
  "",
  "Reference: {ref}",
  "",
  "To add anything, reply to this e-mail. Did you already get a link? Then log in with your passkey: https://app.purseragent.com",
  "",
  "Did you not ask for this? Then ignore this e-mail.",
  "",
  "Purser · purseragent.com",
].join("\n");

/** The confirmation sender when the binding is there; null otherwise (the request is stored and the owner told all the same). */
export function pilotConfirm(env: Record<string, unknown>, timeoutMs: number, now: () => Date = () => new Date()): PilotConfirmSend | null {
  const binding = env[PILOT_MAIL_ENV.binding];
  const from = (typeof env[PILOT_MAIL_ENV.from] === "string" ? (env[PILOT_MAIL_ENV.from] as string).trim() : "") || PILOT_MAIL_FROM_DEFAULT;
  if (!isBinding(binding) || !ADDRESS.test(from)) return null;
  return async (to, reference, days, pass, more) => {
    if (!ADDRESS.test(to) || !/^PR-[A-Z0-9]{10}$/.test(reference)) return { channel: "email", ok: false, status: 0, error: "not sent: address or reference" };
    if (more?.link !== undefined && !/^https:\/\/purseragent\.com\/[A-Za-z0-9/?=&_.-]{1,200}$/.test(more.link)) return { channel: "email", ok: false, status: 0, error: "not sent: address or reference" };
    const fill = (t: string) => t.split("{ref}").join(reference).split("{days}").join(String(days)).split("{keep}").join(String(PILOT_UNCONFIRMED_DAYS)).split("{link}").join(more?.link ?? "");
    const words = more?.again ? PILOT_AGAIN_TEXT : more?.link ? PILOT_CONFIRM_ASK : PILOT_CONFIRM_TEXT;
    // The pass and its seal; should the drawing ever fail, the words still go.
    const card = pass ? await passSealPng(pass.name, to).then((content) => ({ html: pilotPassMail({ reference, at: now(), days, ...(more?.link ? { link: more.link } : {}), name: pass.show ? nameOnPass(pass.name) : null }), attachments: [{ content, filename: "purser-pilot-seal.png", type: "image/png", disposition: "inline" as const, contentId: PASS_SEAL_CID }] }), () => ({})) : {};
    const once = async (extra: object): Promise<Delivery> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          binding.send({ to, from: { email: from, name: "Purser" }, subject: fill(PILOT_CONFIRM_SUBJECT), text: fill(words), replyTo: PILOT_CONFIRM_REPLY_TO, ...extra }),
          new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error("timeout"), { code: "timeout" })), timeoutMs); }),
        ]);
        return { channel: "email", ok: true, status: 200, error: null };
      } catch (e) {
        // A TypeError is a call the service never took (developers.cloudflare.com/email-service/api/send-emails/workers-api).
        const code = e instanceof TypeError ? "E_MALFORMED" : (e as { code?: unknown })?.code;
        return { channel: "email", ok: false, status: 0, error: typeof code === "string" && /^[A-Za-z_]{1,60}$/.test(code) ? code : "send failed" };
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    };
    // A mail with its picture that the service refused by code never left: the words alone may still go. One whose answer was
    // lost may have gone, so it is not sent again.
    const first = await once(card);
    return !first.ok && "html" in card && /^E_[A-Z_]+$/.test(first.error ?? "") && !/RECIPIENT|SUPPRESSED|LIMIT/.test(first.error ?? "") ? once({}) : first;
  };
}
