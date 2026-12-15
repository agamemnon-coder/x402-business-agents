// The pilot desk's e-mail to the owner (15 Dec 2026, the owner: "someone fills in the form and it gets sent to my
// Outlook email"): Cloudflare's own Email Sending through the Worker's send_email binding PILOT_EMAIL
// (worker/wrangler.jsonc), no other provider and no key. The owner's address is the Worker secret PILOT_EMAIL_TO, never
// in the repository; on Cloudflare's free plan it must be a verified destination address of the account, so the binding
// can reach no one else. The sender is PILOT_EMAIL_FROM, an address on purseragent.com (default pilot@purseragent.com).
// Reply-To is the visitor's work e-mail, so the owner answers with Reply; it is sent only when it is a plain address
// (the form's zod check, then ADDRESS here), and the visitor's name goes only into the body as text, never a header.
import type { Notice, Delivery } from "../../src/ops/uptime.js";

/** What the send_email binding offers (the structured send() of Cloudflare's Email Sending Workers API). */
export interface SendEmailBinding {
  send(m: { to: string; from: { email: string; name: string }; subject: string; text: string; replyTo?: string; attachments?: { content: string; filename: string; type: string; disposition: "attachment" }[] }): Promise<{ messageId?: string }>;
}
export const PILOT_MAIL_ENV = { binding: "PILOT_EMAIL", to: "PILOT_EMAIL_TO", from: "PILOT_EMAIL_FROM" } as const;
export const PILOT_MAIL_FROM_DEFAULT = "pilot@purseragent.com";
/** A plain address: no name, no angle brackets, no spaces, commas or line breaks (nothing a header could be built from). */
export const ADDRESS = /^[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z]{2,24}$/;

/** A file for the owner's e-mail only (the sample invoice): its name and bytes. */
export interface MailFile { name: string; bytes: Uint8Array }
export type PilotMailSend = (n: Notice, replyTo?: string, file?: MailFile) => Promise<Delivery>;
/** Bytes as base64, in chunks (a 2 MB file would overflow one String.fromCharCode call). */
export function base64Of(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const isBinding = (b: unknown): b is SendEmailBinding => typeof b === "object" && b !== null && typeof (b as { send?: unknown }).send === "function";

/** The mail channel when PILOT_EMAIL_TO is set: its sender, or its problem (names only, never a value). */
export function pilotMail(env: Record<string, unknown>, timeoutMs: number): { send: PilotMailSend | null; problems: string[] } {
  const v = (k: string) => (typeof env[k] === "string" ? (env[k] as string).trim() : "");
  const to = v(PILOT_MAIL_ENV.to), from = v(PILOT_MAIL_ENV.from) || PILOT_MAIL_FROM_DEFAULT, binding = env[PILOT_MAIL_ENV.binding];
  if (!to) return { send: null, problems: [] };
  if (!ADDRESS.test(to)) return { send: null, problems: [`${PILOT_MAIL_ENV.to} is not an e-mail address`] };
  if (!ADDRESS.test(from)) return { send: null, problems: [`${PILOT_MAIL_ENV.from} is not an e-mail address`] };
  if (!isBinding(binding)) return { send: null, problems: [`the send_email binding ${PILOT_MAIL_ENV.binding} is missing`] };
  const send: PilotMailSend = async (n, replyTo, file) => {
    const reply = replyTo && ADDRESS.test(replyTo) ? replyTo : undefined;
    const text = reply ? `${n.text}\n\nReply to this e-mail to answer them: it goes to ${reply}.` : n.text;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        binding.send({ to, from: { email: from, name: "Purser pilot desk" }, subject: n.subject.replace(/[\r\n]+/g, " ").slice(0, 200), text, ...(reply ? { replyTo: reply } : {}), ...(file ? { attachments: [{ content: base64Of(file.bytes), filename: file.name, type: "application/pdf", disposition: "attachment" as const }] } : {}) }),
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
 * they gave, through the same binding (on Workers Paid, Email Sending reaches any recipient). Its words are fixed: the
 * reference is the only thing in it that varies, and nothing the visitor typed (no name, no comment), so the form cannot
 * be used to send someone else words or links. Replies go to pilot@purseragent.com (Email Routing, to the owner).
 * Sent once per stored request; the desk's limits (per address, per e-mail address, per day) and the bot check hold it.
 */
export const PILOT_CONFIRM_REPLY_TO = "pilot@purseragent.com";
export const PILOT_CONFIRM_SUBJECT = "Your Purser pilot request {ref}";
export const PILOT_CONFIRM_TEXT = [
  "Thank you: your request for the 30-Day Founding Partner Pilot has arrived.",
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
export type PilotConfirmSend = (to: string, reference: string, days: number) => Promise<Delivery>;

/** The confirmation sender when the binding is there; null otherwise (the request is stored and the owner told all the same). */
export function pilotConfirm(env: Record<string, unknown>, timeoutMs: number): PilotConfirmSend | null {
  const binding = env[PILOT_MAIL_ENV.binding];
  const from = (typeof env[PILOT_MAIL_ENV.from] === "string" ? (env[PILOT_MAIL_ENV.from] as string).trim() : "") || PILOT_MAIL_FROM_DEFAULT;
  if (!isBinding(binding) || !ADDRESS.test(from)) return null;
  return async (to, reference, days) => {
    if (!ADDRESS.test(to) || !/^PR-[A-Z0-9]{10}$/.test(reference)) return { channel: "email", ok: false, status: 0, error: "not sent: address or reference" };
    const fill = (t: string) => t.split("{ref}").join(reference).split("{days}").join(String(days));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        binding.send({ to, from: { email: from, name: "Purser" }, subject: fill(PILOT_CONFIRM_SUBJECT), text: fill(PILOT_CONFIRM_TEXT), replyTo: PILOT_CONFIRM_REPLY_TO }),
        new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error("timeout"), { code: "timeout" })), timeoutMs); }),
      ]);
      return { channel: "email", ok: true, status: 200, error: null };
    } catch (e) {
      const code = (e as { code?: unknown })?.code;
      return { channel: "email", ok: false, status: 0, error: typeof code === "string" && /^[A-Za-z_]{1,60}$/.test(code) ? code : "send failed" };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
}
