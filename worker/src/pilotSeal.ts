// The pilot desk's personal data sealed at rest, when the owner has set PILOT_SEAL_KEY (21 Dec 2026, the owner: "more
// privacy"). A pilot request's sample invoice (pilot_files.data: a supplier invoice, with names, addresses and bank
// details in it) and its optional fields (pilot_extra: a phone number, where the person is based, a comment) are then
// stored in the Durable Object's SQLite only as AES-256-GCM ciphertext. Each row has its own key, derived with
// HKDF-SHA-256 from the secret and the row's reference, table and column; the authenticated data binds the ciphertext
// to that same place (and, for a file, to its SHA-256), so a value copied to another row or column, or changed by one
// bit, is refused, never served.
//
// Only a dedicated secret seals (review, 21 Dec): PILOT_SEAL_KEY, at least SEAL_KEY_MIN characters. Never the relay
// token: rotating that token would make every sealed value unreadable for good. Without a usable key nothing is
// sealed, nothing stored plain is rewritten, and the desk says so where the owner reads it (PilotDesk.sealStatus).
//
// Rotation without loss: set the new key as PILOT_SEAL_KEY and the old one as PILOT_SEAL_KEY_PREVIOUS. A value names
// the key that sealed it by a short id (KEY_ID_BYTES of a SHA-256 over the key, never the key), so either key opens
// what it sealed, and the hourly sweep re-seals the previous key's values under the new one, a few rows a run, each
// opened again and compared before the old value is replaced. Remove PILOT_SEAL_KEY_PREVIOUS once the desk reports
// none left under it (docs/security/key-management.md).
//
// The Growth desk (./growthDesk.ts) seals its companies, contacts, drafts and messages the same way.
//
// Since 22 December 2026 the request itself is sealed too (pilot_who: the name, the e-mail address, the file's name and what
// an older row says), and the owner's records of companies (./crmDesk.ts). What must be found again is found by a keyed
// fingerprint (fingerprints below: HMAC-SHA-256 under a key derived from the same secret), never by the plain word.
//
// Pure WebCrypto: no Node module, so the Worker and the tests share it. Never logs a value, a key or a secret.

/** The shortest PILOT_SEAL_KEY used; a shorter one seals nothing, and the desk says so. */
export const SEAL_KEY_MIN = 32;
const LABEL = "purser/pilot-seal/v2";
/** The first bytes of a sealed file ("PSL2"): never the first bytes of a PDF ("%PDF-"), so old and new rows tell apart. */
export const SEALED_FILE_MAGIC = new Uint8Array([0x50, 0x53, 0x4c, 0x32]);
/** The prefix of a sealed text column; the key's id follows, then ":" and the sealed bytes. */
export const SEALED_TEXT_PREFIX = "psl2:";
/**
 * The prefix of a text stored unsealed (no PILOT_SEAL_KEY) that would otherwise start like a sealed one or like this
 * prefix itself (re-review, 21 Dec): a visitor's "psl2:…" is stored as "pslp:psl2:…", so it is never taken for a seal
 * and reads back as written.
 */
export const UNSEALED_TEXT_PREFIX = "pslp:";
/** A text as stored without a key: as it came, unless it starts like a seal or like UNSEALED_TEXT_PREFIX. */
export const storedUnsealed = (v: string | null | undefined): string | null =>
  v === null || v === undefined ? null : v.startsWith(SEALED_TEXT_PREFIX) || v.startsWith(UNSEALED_TEXT_PREFIX) ? UNSEALED_TEXT_PREFIX + v : v;

/** How many bytes of SHA-256("purser/pilot-seal/kid" || key) name a key in a sealed value. */
const KEY_ID_BYTES = 4;
/** How many characters of a sealed text name its key: the mark, the key id in hex and a colon. */
export const SEALED_TEXT_HEAD = SEALED_TEXT_PREFIX.length + KEY_ID_BYTES * 2 + 1;

/** Where a value lives: its table, column and the row's reference (a pilot request's, or a Growth desk row's id); a file adds its SHA-256. */
export interface SealPlace { table: "pilot_files" | "pilot_extra" | "pilot_who" | "crm_companies" | "crm_people" | "crm_events" | "crm_files" | "company_ideas" | "growth_leads" | "growth_drafts" | "growth_sent" | "growth_blocked"; column: string; ref: string; sha256?: string }

export class SealRefused extends Error {}
/** Sealed under a key this Worker does not have now: nothing was changed, and it opens again once that key is set back. */
export class SealKeyMissing extends SealRefused {}

const enc = new TextEncoder();
/** A copy on its own ArrayBuffer, as WebCrypto's types ask. */
const own = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b);
const aad = (p: SealPlace): Uint8Array<ArrayBuffer> => own(enc.encode(`${LABEL}\n${p.table}\n${p.column}\n${p.ref}\n${p.sha256 ?? ""}`));
const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

/** The key as the desk may use it: trimmed, and only when it is long enough. */
const usable = (s: string | undefined): string | null => {
  const t = s?.trim() ?? "";
  return t.length >= SEAL_KEY_MIN ? t : null;
};

interface Key { id: string; root: Promise<CryptoKey>; print: Promise<CryptoKey> | null }

async function keyId(secret: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`purser/pilot-seal/kid\n${secret}`))).subarray(0, KEY_ID_BYTES));
}

export class PilotSealer {
  private readonly current: string | null;
  private readonly previous: string | null;
  private keys: Promise<{ current: Key | null; previous: Key | null }> | null = null;
  /** Why nothing is sealed, or null when PILOT_SEAL_KEY is usable. Names the setting, never a value. */
  readonly problem: string | null;

  constructor(secrets: { seal?: string | undefined; previous?: string | undefined }) {
    this.current = usable(secrets.seal);
    const prev = usable(secrets.previous);
    this.previous = prev && prev !== this.current ? prev : null;
    this.problem = this.current ? null : secrets.seal?.trim()
      ? `PILOT_SEAL_KEY is shorter than ${SEAL_KEY_MIN} characters: names, e-mail addresses, sample invoices and optional fields are stored unsealed`
      : "PILOT_SEAL_KEY is not set: names, e-mail addresses, sample invoices and optional fields are stored unsealed";
  }

  /** Whether new values are sealed (a usable PILOT_SEAL_KEY). */
  get on(): boolean { return this.current !== null; }

  private loadKeys(): Promise<{ current: Key | null; previous: Key | null }> {
    const load = async (s: string | null): Promise<Key | null> => (s ? { id: await keyId(s), root: crypto.subtle.importKey("raw", enc.encode(s), "HKDF", false, ["deriveKey"]), print: null } : null);
    return (this.keys ??= (async () => ({ current: await load(this.current), previous: await load(this.previous) }))());
  }

  /** The two key ids (hex), for the sweep's search; null where a key is not set. */
  async ids(): Promise<{ current: string | null; previous: string | null }> {
    const k = await this.loadKeys();
    return { current: k.current?.id ?? null, previous: k.previous?.id ?? null };
  }

  /**
   * A word's keyed fingerprints, to find it again without storing it: "<key id>:<HMAC-SHA-256>", under PILOT_SEAL_KEY first
   * and then, while a rotation runs, under the previous key. `what` says what kind of word it is, so an address and a name
   * that read the same differ. Without the key a copy of the store cannot be tested against a guess. Empty without a key.
   */
  async fingerprints(word: string, what: string): Promise<string[]> {
    const k = await this.loadKeys(), out: string[] = [];
    for (const key of [k.current, k.previous]) {
      if (!key) continue;
      key.print ??= key.root.then((root) => crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode(LABEL), info: enc.encode("fingerprint/v1") }, root, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]));
      out.push(`${key.id}:${hex(new Uint8Array(await crypto.subtle.sign("HMAC", await key.print, enc.encode(`${what}\n${word}`))))}`);
    }
    return out;
  }

  /** The row's own AES-256-GCM key: HKDF-SHA-256 over the secret, for its place. */
  private async rowKey(k: Key, p: SealPlace): Promise<CryptoKey> {
    return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode(LABEL), info: enc.encode(`${p.table}.${p.column}|${p.ref}`) },
      await k.root, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }

  /** [key id][iv][ciphertext and tag], under PILOT_SEAL_KEY; refused without it. */
  private async sealBytes(bytes: Uint8Array, p: SealPlace): Promise<Uint8Array> {
    const k = (await this.loadKeys()).current;
    if (!k) throw new SealRefused(this.problem ?? "no PILOT_SEAL_KEY");
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(p) }, await this.rowKey(k, p), own(bytes)));
    const kid = Uint8Array.from(k.id.match(/../g)!.map((h) => parseInt(h, 16)));
    const out = new Uint8Array(KEY_ID_BYTES + 12 + ct.length);
    out.set(kid); out.set(iv, KEY_ID_BYTES); out.set(ct, KEY_ID_BYTES + 12);
    return out;
  }

  private async openBytes(body: Uint8Array, p: SealPlace): Promise<Uint8Array> {
    if (body.length < KEY_ID_BYTES + 12 + 16) throw new SealRefused(`the sealed ${p.table}.${p.column} of ${p.ref} is malformed`);
    const id = hex(body.subarray(0, KEY_ID_BYTES));
    const keys = await this.loadKeys();
    const k = [keys.current, keys.previous].find((x) => x?.id === id);
    if (!k) throw new SealKeyMissing(`the ${p.table}.${p.column} of ${p.ref} was sealed with a key this Worker does not have (PILOT_SEAL_KEY or PILOT_SEAL_KEY_PREVIOUS)`);
    try {
      return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: own(body.subarray(KEY_ID_BYTES, KEY_ID_BYTES + 12)), additionalData: aad(p) }, await this.rowKey(k, p), own(body.subarray(KEY_ID_BYTES + 12))));
    } catch {
      throw new SealRefused(`the sealed ${p.table}.${p.column} of ${p.ref} failed its integrity check`);
    }
  }

  /** A file as stored: the magic, then the sealed bytes. Refused without PILOT_SEAL_KEY. */
  async sealFile(bytes: Uint8Array, p: SealPlace & { sha256: string }): Promise<ArrayBuffer> {
    const body = await this.sealBytes(bytes, p);
    const out = new Uint8Array(SEALED_FILE_MAGIC.length + body.length);
    out.set(SEALED_FILE_MAGIC); out.set(body, SEALED_FILE_MAGIC.length);
    return out.buffer;
  }

  /**
   * A stored file's bytes, opened and checked against its SHA-256; refused (SealRefused) when it does not open, does not
   * match, or is neither sealed nor a plain PDF (one stored unsealed: before sealing, or while no key is set).
   */
  async openFile(stored: ArrayBuffer | Uint8Array, p: SealPlace & { sha256: string }): Promise<Uint8Array> {
    const b = stored instanceof Uint8Array ? new Uint8Array(stored.buffer, stored.byteOffset, stored.byteLength) : new Uint8Array(stored);
    let plain: Uint8Array;
    if (isSealedFile(b)) plain = await this.openBytes(b.subarray(SEALED_FILE_MAGIC.length), p);
    else if (isPlainPdf(b)) plain = b;
    else throw new SealRefused(`the stored file of ${p.ref} is neither sealed nor a PDF`);
    if (await sha256Hex(plain) !== p.sha256) throw new SealRefused(`the stored file of ${p.ref} does not match its SHA-256`);
    return plain;
  }

  /** A text column as stored: SEALED_TEXT_PREFIX, the key's id, ":" and base64url; null stays null. Refused without PILOT_SEAL_KEY. */
  async sealText(v: string | null | undefined, p: SealPlace): Promise<string | null> {
    if (v === null || v === undefined) return null;
    const body = await this.sealBytes(enc.encode(v), p);
    return `${SEALED_TEXT_PREFIX}${hex(body.subarray(0, KEY_ID_BYTES))}:${b64url(body)}`;
  }

  /** A stored text column, opened; a value stored unsealed is returned as it came (storedUnsealed undone). */
  async openText(stored: string | null | undefined, p: SealPlace): Promise<string | null> {
    if (stored === null || stored === undefined) return null;
    if (stored.startsWith(UNSEALED_TEXT_PREFIX)) return stored.slice(UNSEALED_TEXT_PREFIX.length);
    if (!isSealedText(stored)) return stored;
    let body: Uint8Array;
    try { body = fromB64url(stored.slice(stored.indexOf(":", SEALED_TEXT_PREFIX.length) + 1)); } catch { throw new SealRefused(`the sealed ${p.table}.${p.column} of ${p.ref} is malformed`); }
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(await this.openBytes(body, p));
  }
}

/** The first bytes (hex, as SQLite's hex() writes them) of a file sealed under this key id: for counting in SQL. */
export const sealedFileHead = (kid: string): string => `${[...SEALED_FILE_MAGIC].map((x) => x.toString(16).padStart(2, "0")).join("")}${kid}`.toUpperCase();

/** The key id a sealed file names (hex), or null for a file stored unsealed. */
export function fileKeyId(b: Uint8Array): string | null {
  return isSealedFile(b) && b.length >= SEALED_FILE_MAGIC.length + KEY_ID_BYTES ? hex(b.subarray(SEALED_FILE_MAGIC.length, SEALED_FILE_MAGIC.length + KEY_ID_BYTES)) : null;
}
/** The key id a sealed text names (hex), or null for a text stored unsealed. */
export function textKeyId(s: string): string | null {
  const m = /^psl2:([0-9a-f]{8}):/.exec(s);
  return m ? m[1]! : null;
}

const isSealedFile = (b: Uint8Array): boolean => b.length > SEALED_FILE_MAGIC.length && SEALED_FILE_MAGIC.every((x, i) => b[i] === x);
const isPlainPdf = (b: Uint8Array): boolean => b.length >= 5 && String.fromCharCode(...b.subarray(0, 5)) === "%PDF-";
const isSealedText = (s: string): boolean => s.startsWith(SEALED_TEXT_PREFIX);

export async function sha256Hex(b: Uint8Array): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", own(b))));
}
function b64url(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64url(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error("not base64url");
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
