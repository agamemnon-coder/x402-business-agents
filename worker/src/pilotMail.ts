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
  send(m: { to: string; from: { email: string; name: string }; subject: string; text: string; replyTo?: string }): Promise<{ messageId?: string }>;
}
export const PILOT_MAIL_ENV = { binding: "PILOT_EMAIL", to: "PILOT_EMAIL_TO", from: "PILOT_EMAIL_FROM" } as const;
export const PILOT_MAIL_FROM_DEFAULT = "pilot@purseragent.com";
/** A plain address: no name, no angle brackets, no spaces, commas or line breaks (nothing a header could be built from). */
export const ADDRESS = /^[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z]{2,24}$/;

export type PilotMailSend = (n: Notice, replyTo?: string) => Promise<Delivery>;

const isBinding = (b: unknown): b is SendEmailBinding => typeof b === "object" && b !== null && typeof (b as { send?: unknown }).send === "function";

/** The mail channel when PILOT_EMAIL_TO is set: its sender, or its problem (names only, never a value). */
export function pilotMail(env: Record<string, unknown>, timeoutMs: number): { send: PilotMailSend | null; problems: string[] } {
  const v = (k: string) => (typeof env[k] === "string" ? (env[k] as string).trim() : "");
  const to = v(PILOT_MAIL_ENV.to), from = v(PILOT_MAIL_ENV.from) || PILOT_MAIL_FROM_DEFAULT, binding = env[PILOT_MAIL_ENV.binding];
  if (!to) return { send: null, problems: [] };
  if (!ADDRESS.test(to)) return { send: null, problems: [`${PILOT_MAIL_ENV.to} is not an e-mail address`] };
  if (!ADDRESS.test(from)) return { send: null, problems: [`${PILOT_MAIL_ENV.from} is not an e-mail address`] };
  if (!isBinding(binding)) return { send: null, problems: [`the send_email binding ${PILOT_MAIL_ENV.binding} is missing`] };
  const send: PilotMailSend = async (n, replyTo) => {
    const reply = replyTo && ADDRESS.test(replyTo) ? replyTo : undefined;
    const text = reply ? `${n.text}\n\nReply to this e-mail to answer them: it goes to ${reply}.` : n.text;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        binding.send({ to, from: { email: from, name: "Purser pilot desk" }, subject: n.subject.replace(/[\r\n]+/g, " ").slice(0, 200), text, ...(reply ? { replyTo: reply } : {}) }),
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
