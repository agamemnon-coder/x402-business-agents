// Secure messages between Purser OS users (X-591-128): end to end, post-quantum hybrid, keys on the device. A message is
// a signed item sealed to its recipient (./signcrypt.ts): X-Wing (X25519 AND ML-KEM-768) to the recipient's key, signed
// with Ed25519 AND ML-DSA-65 by the sender's. A relay carries only sealed envelopes; this module is the device's side.
//
// Contacts (ContactBook): a person's card is pinned under a name the first time it is added (trust on first use, shown
// as unverified) and verified by comparing the safety number with the person, on both screens or aloud: verify takes the
// number the user read and compares it, so a typo or a different key is refused, not accepted. A card with other keys
// under a pinned name is refused (key_changed); only replaceKeys, a deliberate act, swaps them, and the contact is then
// unverified again, the old fingerprint kept in its history.
//
// Inbox: a message is accepted only from a pinned contact, with both signature legs, addressed to this device's key, not
// seen before (its id), and dated within the replay window; anything else is refused with its reason. The message text
// is data: shown to the user, never run, never handed to a model as an instruction.

import { randomBytes } from "node:crypto";
import { z } from "zod";
import { cardJson, CardSchema, E2eRefused, fingerprint, openAndVerify, parseCard, safetyNumber, signAndSeal, type Identity, type PublicCard } from "./signcrypt.js";

export const MESSAGE_SPACE = "msg:purser-os";
export const MESSAGE_KIND = "message";
/** How long a message id is remembered, and how old a message may be: a replay window. */
export const REPLAY_WINDOW_MS = 30 * 24 * 3_600_000;
/** How far ahead of this device's clock a message may be dated. */
export const MAX_SKEW_MS = 5 * 60_000;

const Name = z.string().trim().min(1).max(80).regex(/^[^\0\n\r]+$/);
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const ContactSchema = z.strictObject({
  card: CardSchema,
  fingerprint: hex64,
  status: z.enum(["unverified", "verified"]),
  added_at: z.string().datetime(),
  verified_at: z.string().datetime().nullable(),
  history: z.array(z.strictObject({ fingerprint: hex64, replaced_at: z.string().datetime() })).max(100),
});
export type Contact = z.infer<typeof ContactSchema> & { name: string };
const BookSchema = z.strictObject({ format: z.literal("purser.contacts/v1"), contacts: z.record(z.string(), ContactSchema) });
export type BookJson = z.infer<typeof BookSchema>;

export class ContactBook {
  private constructor(private readonly book: BookJson) {}
  static empty(): ContactBook { return new ContactBook({ format: "purser.contacts/v1", contacts: {} }); }
  /** A book kept between runs (untrusted when read back): parsed, each card checked, each fingerprint recomputed. */
  static fromJSON(json: unknown): ContactBook {
    const r = BookSchema.safeParse(json);
    if (!r.success) throw new E2eRefused("malformed", `not a contact book: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}`);
    for (const [name, c] of Object.entries(r.data.contacts)) {
      if (fingerprint(parseCard(c.card)) !== c.fingerprint) throw new E2eRefused("bad_card", `the contact ${name} does not match its pinned fingerprint`);
    }
    return new ContactBook(r.data);
  }
  toJSON(): BookJson { return JSON.parse(JSON.stringify(this.book)) as BookJson; }

  /** Pins a person's card under a name (unverified until the safety numbers are compared). The same card again is a no-op. */
  add(nameIn: string, card: PublicCard, now = new Date()): Contact {
    const name = Name.parse(nameIn);
    const fp = fingerprint(card);
    const had = this.book.contacts[name];
    if (had) {
      if (had.fingerprint !== fp) throw new E2eRefused("key_changed", `${name} is pinned with other keys (${safetyNumber(had.fingerprint).slice(0, 17)}…): refused; if ${name} really has new keys, replace them deliberately and verify again`);
      return { name, ...had };
    }
    const other = Object.entries(this.book.contacts).find(([, c]) => c.fingerprint === fp);
    if (other) throw new E2eRefused("key_changed", `these keys are pinned already, as ${other[0]}`);
    this.book.contacts[name] = { card: cardJson(card), fingerprint: fp, status: "unverified", added_at: now.toISOString(), verified_at: null, history: [] };
    return { name, ...this.book.contacts[name]! };
  }

  /** Marks a contact verified when the safety number the user compared with the person is this contact's (spaces ignored). */
  verify(name: string, comparedNumber: string, now = new Date()): Contact {
    const c = this.get(name);
    if (!c) throw new E2eRefused("unknown_sender", `no contact ${name}`);
    const typed = comparedNumber.replace(/\s+/g, "");
    if (!/^\d{60}$/.test(typed) || typed !== safetyNumber(c.fingerprint).replace(/\s+/g, "")) throw new E2eRefused("unverified", `the number compared is not ${name}'s safety number: ${name} stays unverified (check it with them again)`);
    this.book.contacts[name] = { ...this.book.contacts[name]!, status: "verified", verified_at: now.toISOString() };
    return this.get(name)!;
  }

  /** Replaces a contact's keys, deliberately (they reinstalled, a new device): unverified again, the old fingerprint kept. */
  replaceKeys(name: string, card: PublicCard, now = new Date()): Contact {
    const c = this.book.contacts[name];
    if (!c) throw new E2eRefused("unknown_sender", `no contact ${name}`);
    const fp = fingerprint(card);
    if (fp === c.fingerprint) return this.get(name)!;
    this.book.contacts[name] = { card: cardJson(card), fingerprint: fp, status: "unverified", added_at: c.added_at, verified_at: null, history: [...c.history, { fingerprint: c.fingerprint, replaced_at: now.toISOString() }].slice(-100) };
    return this.get(name)!;
  }

  remove(name: string): void { delete this.book.contacts[name]; }
  get(name: string): Contact | null { const c = this.book.contacts[name]; return c ? { name, ...c } : null; }
  byFingerprint(fp: string): Contact | null {
    const hit = Object.entries(this.book.contacts).find(([, c]) => c.fingerprint === fp);
    return hit ? { name: hit[0], ...hit[1] } : null;
  }
}

const Body = z.strictObject({ subject: z.string().max(200), text: z.string().max(100_000) });
export type MessageBody = z.infer<typeof Body>;

/** Seals a message to a contact. With requireVerified, a contact whose safety number was never compared is refused. */
export function sealMessage(me: Identity, book: ContactBook, to: string, body: MessageBody, o: { now?: Date; requireVerified?: boolean } = {}): Uint8Array {
  const c = book.get(to);
  if (!c) throw new E2eRefused("unknown_sender", `no contact ${to}: add their card first`);
  if (o.requireVerified && c.status !== "verified") throw new E2eRefused("unverified", `${to} is not verified: compare safety numbers first`);
  return signAndSeal(me, parseCard(c.card), Body.parse(body), { purpose: "secure-message", space: MESSAGE_SPACE, kind: MESSAGE_KIND, id: randomBytes(16).toString("hex"), now: o.now ?? new Date() });
}

export interface Received { id: string; from: string; verified: boolean; at: string; subject: string; text: string }

/** A device's inbox: what it accepted, and the ids it has seen within the replay window. */
export class Inbox {
  private readonly seen = new Map<string, number>();
  constructor(private readonly me: Identity, private readonly book: ContactBook) {}

  /** Opens a message: from a pinned contact, both signature legs, to this key, new, dated within the window; or refused. */
  open(bytes: Uint8Array, now = new Date()): Received {
    const o = openAndVerify(this.me, bytes, { purpose: "secure-message", space: MESSAGE_SPACE, kind: MESSAGE_KIND, pinned: (fp) => { const c = this.book.byFingerprint(fp); return c ? parseCard(c.card) : null; } });
    const body = Body.safeParse(o.inner.body);
    if (!body.success) throw new E2eRefused("malformed", "the message does not parse");
    const at = Date.parse(o.inner.at);
    for (const [id, t] of this.seen) if (t < now.getTime() - REPLAY_WINDOW_MS) this.seen.delete(id);
    if (at > now.getTime() + MAX_SKEW_MS) throw new E2eRefused("malformed", "the message is dated in the future");
    if (at < now.getTime() - REPLAY_WINDOW_MS) throw new E2eRefused("replay", "the message is older than the replay window: refused");
    const key = `${o.fingerprint}:${o.inner.id}`;
    if (this.seen.has(key)) throw new E2eRefused("replay", "this message was received already");
    this.seen.set(key, at);
    const from = this.book.byFingerprint(o.fingerprint)!;
    return { id: o.inner.id, from: from.name, verified: from.status === "verified", at: o.inner.at, subject: body.data.subject, text: body.data.text };
  }
}
