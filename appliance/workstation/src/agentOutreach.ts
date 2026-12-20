// The outreach squad's hard gates (ROADMAP-AGENTS P1 166 to 211), in code, before a person ever sees a draft:
//
//   - The suppression list is a hard gate: a hashed list (SHA-256 of the normalised address, never the address), and
//     a suppressed address can never be drafted to again, whatever an agent proposes (173). A "stop" reply puts the
//     address on it by code, before any model reads the reply (172).
//   - A lawful basis per contact, and the country's email rule: unknown country, no draft (167 to 170).
//   - An opt-out in every draft (170, 199); a draft without one is refused, not repaired.
//   - LinkedIn by hand only: LinkedIn's User Agreement forbids bots and automated messages, so a LinkedIn draft is
//     marked for the owner to send by hand; there is no channel that sends for it (176).
//   - Business contacts only: personal mail domains are refused (194). Per-day caps per channel and per domain (181).
//   - AI disclosure added by code (174); the draft's text is the model's, so it is data: parsed, control characters out.
//
// Nothing here sends. A checked draft's status is "waiting_for_review"; a person reviews it and sends it themselves.
import { createHash } from "node:crypto";
import { z } from "zod";

const Ref = z.string().regex(/^[A-Za-z0-9_.:/-]{1,120}$/);
export const CHANNELS = ["email", "linkedin_by_hand"] as const;
export type Channel = (typeof CHANNELS)[number];

/** Data minimisation (195): only these fields; anything else does not parse. */
export const Contact = z.strictObject({
  id: Ref,
  name: z.string().min(2).max(80),
  business_role: z.string().min(2).max(80),
  company: z.string().min(2).max(120),
  email: z.string().email().max(200).nullable(),
  linkedin: z.string().url().max(200).nullable(),
  country: z.string().regex(/^[A-Z]{2}$/),
  basis: z.enum(["consent", "legitimate_interest"]).nullable(),
  /** The written balancing test, for legitimate interest (GDPR Art. 6(1)(f)). */
  balancing_test: z.string().min(20).max(1000).nullable(),
  source: z.string().min(3).max(300),
});
export type Contact = z.infer<typeof Contact>;

export const Draft = z.strictObject({
  contact: Ref,
  channel: z.enum(CHANNELS),
  subject: z.string().max(140).nullable(),
  body: z.string().min(20).max(3000),
  /** Each personal touch's public source (185). */
  sources: z.array(z.string().url().max(300)).max(10),
});
export type Draft = z.infer<typeof Draft>;

/** The email rule per country (169, 170): EU and UK need prior consent for unsolicited email (the Dutch rule first,
 *  168); the US allows it with a working opt-out (CAN-SPAM). A country not here gets no email draft. */
export const EMAIL_RULE: Readonly<Record<string, "consent" | "opt_out">> = {
  NL: "consent", BE: "consent", DE: "consent", FR: "consent", LU: "consent", AT: "consent", IE: "consent", ES: "consent", IT: "consent", PT: "consent",
  DK: "consent", SE: "consent", FI: "consent", PL: "consent", CZ: "consent", GB: "consent", US: "opt_out",
};
/** Personal mail domains: no outreach to private addresses (194). */
export const PERSONAL_DOMAINS = ["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "gmx.de", "gmx.net", "web.de", "ziggo.nl", "kpnmail.nl", "hetnet.nl", "planet.nl", "xs4all.nl"];
/** An opt-out the reader can use: unsubscribe, opt out, reply "stop", afmelden. */
export const OPT_OUT_RE = /\b(unsubscribe|opt[- ]?out|afmelden|abmelden)\b|reply\s+["“']?stop["”']?/i;
export const AI_DISCLOSURE = "Drafted with AI help; reviewed and sent by a person.";
/** Daily caps, set low by default (181). */
export const CAPS = { email: 20, linkedin_by_hand: 10, per_domain: 5 } as const;

const norm = (address: string) => address.trim().toLowerCase();
/** SHA-256 of the normalised address with a purpose prefix: the list never holds an address. */
export const suppressionHash = (address: string) => createHash("sha256").update(`purser/suppress/v1|${norm(address)}`).digest("hex");

export interface Suppression { has: (address: string) => boolean; add: (address: string) => void; hashes: () => string[] }
export function createSuppression(hashes: readonly string[] = []): Suppression {
  const set = new Set(hashes.filter((h) => /^[0-9a-f]{64}$/.test(h)));
  return { has: (a) => set.has(suppressionHash(a)), add: (a) => { set.add(suppressionHash(a)); }, hashes: () => [...set].sort() };
}

/** A reply's text, by code, before any model reads it (172): a stop, unsubscribe or objection suppresses the sender. */
export function handleReply(from: string, text: unknown, list: Suppression): { suppressed: boolean } {
  const t = typeof text === "string" ? text.slice(0, 20_000) : "";
  if (/\b(stop|unsubscribe|opt[- ]?out|remove me|afmelden|niet meer|object(?:ion)?)\b/i.test(t)) { list.add(from); return { suppressed: true }; }
  return { suppressed: false };
}

export type OutreachRefusal = { ok: false; code: "bad_draft" | "bad_contact" | "wrong_contact" | "suppressed" | "no_basis" | "needs_consent" | "country_unknown" | "personal_address" | "no_address" | "no_opt_out" | "rate_limited"; reason: string };
export interface Reviewed {
  contact: string; channel: Channel; subject: string | null; body: string; sources: string[];
  status: "waiting_for_review";
  /** Who sends: a person, by email from their own mailbox, or by hand on LinkedIn. Never this code. */
  send: "person" | "person_by_hand_on_linkedin";
  checks: string[];
}

// eslint-disable-next-line no-control-regex -- control characters out of model text
const text = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ");

/**
 * Check one outreach draft against the hard gates. `today` is what was already drafted today (domain per draft), for
 * the caps. Success is a draft waiting for a person's review; every refusal names its rule.
 */
export function checkOutreach(rawDraft: unknown, rawContact: unknown, list: Suppression, today: readonly { channel: Channel; domain: string | null }[] = []): { ok: true; draft: Reviewed } | OutreachRefusal {
  const d = Draft.safeParse(rawDraft);
  if (!d.success) return { ok: false, code: "bad_draft", reason: "the draft does not fit its schema (the model's output is data)" };
  const c = Contact.safeParse(rawContact);
  if (!c.success) return { ok: false, code: "bad_contact", reason: "the contact record does not fit: name, business role, company, contact, country, basis, source only" };
  const k = c.data, x = d.data;
  if (x.contact !== k.id) return { ok: false, code: "wrong_contact", reason: "the draft names another contact" };
  // The suppression list first, for every address the contact has: suppressed anywhere, no draft anywhere.
  if ((k.email && list.has(k.email)) || (k.linkedin && list.has(k.linkedin))) return { ok: false, code: "suppressed", reason: "this contact is on the suppression list: they can never be drafted to again" };
  if (!k.basis) return { ok: false, code: "no_basis", reason: "no lawful basis on the contact record, so no draft" };
  if (k.basis === "legitimate_interest" && !k.balancing_test) return { ok: false, code: "no_basis", reason: "legitimate interest needs its written balancing test" };
  let domain: string | null = null;
  if (x.channel === "email") {
    if (!k.email) return { ok: false, code: "no_address", reason: "the contact has no business email" };
    domain = norm(k.email).split("@")[1] ?? null;
    if (!domain || PERSONAL_DOMAINS.includes(domain)) return { ok: false, code: "personal_address", reason: "a personal mail address: business contacts only" };
    const rule = EMAIL_RULE[k.country];
    if (!rule) return { ok: false, code: "country_unknown", reason: `no email rule for ${k.country} yet, so no draft` };
    if (rule === "consent" && k.basis !== "consent") return { ok: false, code: "needs_consent", reason: `unsolicited email to ${k.country} needs prior consent` };
  } else if (!k.linkedin) return { ok: false, code: "no_address", reason: "the contact has no LinkedIn profile link" };
  if (!OPT_OUT_RE.test(x.body)) return { ok: false, code: "no_opt_out", reason: "every draft carries an opt-out (unsubscribe, or reply \"stop\")" };
  const sameChannel = today.filter((t) => t.channel === x.channel).length;
  if (sameChannel >= CAPS[x.channel]) return { ok: false, code: "rate_limited", reason: `the ${x.channel === "email" ? "email" : "LinkedIn"} cap of ${CAPS[x.channel]} drafts a day is reached` };
  if (domain && today.filter((t) => t.domain === domain).length >= CAPS.per_domain) return { ok: false, code: "rate_limited", reason: `the cap of ${CAPS.per_domain} drafts a day to one domain is reached` };
  const body = `${text(x.body).trim()}\n\n${AI_DISCLOSURE}`;
  return {
    ok: true,
    draft: {
      contact: k.id, channel: x.channel, subject: x.subject ? text(x.subject) : null, body, sources: [...x.sources], status: "waiting_for_review",
      send: x.channel === "email" ? "person" : "person_by_hand_on_linkedin",
      checks: ["not suppressed", `basis: ${k.basis}`, ...(x.channel === "email" ? [`email rule ${k.country}: ${EMAIL_RULE[k.country]}`] : ["LinkedIn: by hand only"]), "opt-out present", "within the daily caps", "AI disclosure added"],
    },
  };
}
