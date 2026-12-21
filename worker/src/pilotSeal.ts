// The pilot desk's personal data sealed at rest (21 Dec 2026, the owner: "more privacy"). A pilot request's sample
// invoice (pilot_files.data: a supplier invoice, with names, addresses and bank details in it) and its optional fields
// (pilot_extra: a phone number, where the person is based, a comment) are stored in the Durable Object's SQLite only as
// AES-256-GCM ciphertext. Each row has its own key, derived with HKDF-SHA-256 from a Worker secret and the row's
// reference, table and column; the authenticated data binds the ciphertext to that same place (and, for a file, to its
// SHA-256), so a value copied to another row, another column, or changed by one bit is refused, never served.
//
// The secret: PILOT_SEAL_KEY (a Worker secret, at least SEAL_KEY_MIN characters) when set; otherwise the relay token the
// desk already holds (RELAY_TOKEN), under its own HKDF salt, so a pilot form never stores plain data while the owner
// has not set the dedicated secret yet. Which of the two sealed a value is its first byte (KEY_ID), so setting
// PILOT_SEAL_KEY later keeps every earlier value readable while the relay token stays the same. Rows stored before this
// change (plain) are sealed in place by the desk's sweep (PilotDesk.sealPending), on each request and the hourly job.
//
// The Growth desk (./growthDesk.ts) seals its companies, contacts, drafts and messages the same way.
//
// Pure WebCrypto: no Node module, so the Worker and the tests share it. Never logs a value, a key or a secret.

/** The shortest PILOT_SEAL_KEY used; a shorter one is ignored (the relay token's key is used, and the desk says so). */
export const SEAL_KEY_MIN = 32;
const LABEL = "purser/pilot-seal/v1";
/** The first bytes of a sealed file ("PSL1"): never the first bytes of a PDF ("%PDF-"), so old and new rows tell apart. */
export const SEALED_FILE_MAGIC = new Uint8Array([0x50, 0x53, 0x4c, 0x31]);
/** The prefix of a sealed text column. */
export const SEALED_TEXT_PREFIX = "psl1:";
/** Which secret sealed a value. */
export const KEY_ID = { relay: 0, seal: 1 } as const;
type KeyId = (typeof KEY_ID)[keyof typeof KEY_ID];

/** Where a value lives: its table, column and the row's reference (a pilot request's, or a Growth desk row's id); a file adds its SHA-256. */
export interface SealPlace { table: "pilot_files" | "pilot_extra" | "growth_leads" | "growth_drafts" | "growth_sent" | "growth_blocked"; column: string; ref: string; sha256?: string }

export class SealRefused extends Error {}

const enc = new TextEncoder();
/** A copy on its own ArrayBuffer, as WebCrypto's types ask. */
const own = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b);
const aad = (p: SealPlace): Uint8Array<ArrayBuffer> => own(enc.encode(`${LABEL}\n${p.table}\n${p.column}\n${p.ref}\n${p.sha256 ?? ""}`));

/** The two secrets a desk may hold; `seal` only when it is long enough. */
export interface SealSecrets { relay: string; seal?: string | undefined }

export function usableSealKey(s: string | undefined): string | null {
  const t = s?.trim() ?? "";
  return t.length >= SEAL_KEY_MIN ? t : null;
}

export class PilotSealer {
  private readonly roots = new Map<KeyId, Promise<CryptoKey>>();
  private readonly seal: string | null;
  constructor(private readonly secrets: SealSecrets) {
    this.seal = usableSealKey(secrets.seal);
  }

  /** The secret new values are sealed under: PILOT_SEAL_KEY when usable, else the relay token. */
  get keyId(): KeyId { return this.seal ? KEY_ID.seal : KEY_ID.relay; }

  private root(id: KeyId): Promise<CryptoKey> {
    const secret = id === KEY_ID.seal ? this.seal : this.secrets.relay;
    if (!secret) throw new SealRefused(id === KEY_ID.seal ? "this value was sealed with PILOT_SEAL_KEY, which this Worker does not have" : "no relay token and no PILOT_SEAL_KEY: nothing can be sealed, so nothing personal beyond the request is stored");
    let k = this.roots.get(id);
    if (!k) { k = crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]); this.roots.set(id, k); }
    return k;
  }

  /** The row's own AES-256-GCM key: HKDF-SHA-256 over the secret, salted by the label and the secret's id, for its place. */
  private async rowKey(id: KeyId, p: SealPlace): Promise<CryptoKey> {
    return crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: enc.encode(`${LABEL}/${id === KEY_ID.seal ? "seal" : "relay"}`), info: enc.encode(`${p.table}.${p.column}|${p.ref}`) },
      await this.root(id), { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }

  private async sealBytes(bytes: Uint8Array, p: SealPlace): Promise<Uint8Array> {
    const id = this.keyId;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(p) }, await this.rowKey(id, p), own(bytes)));
    const out = new Uint8Array(1 + 12 + ct.length);
    out[0] = id; out.set(iv, 1); out.set(ct, 13);
    return out;
  }

  private async openBytes(body: Uint8Array, p: SealPlace): Promise<Uint8Array> {
    const id = body[0];
    if ((id !== KEY_ID.relay && id !== KEY_ID.seal) || body.length < 1 + 12 + 16) throw new SealRefused(`the sealed ${p.table}.${p.column} of ${p.ref} is malformed`);
    try {
      return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: own(body.subarray(1, 13)), additionalData: aad(p) }, await this.rowKey(id, p), own(body.subarray(13))));
    } catch (e) {
      if (e instanceof SealRefused) throw e;
      throw new SealRefused(`the sealed ${p.table}.${p.column} of ${p.ref} failed its integrity check`);
    }
  }

  /** A file as stored: the magic, then the sealed bytes. */
  async sealFile(bytes: Uint8Array, p: SealPlace & { sha256: string }): Promise<ArrayBuffer> {
    const body = await this.sealBytes(bytes, p);
    const out = new Uint8Array(SEALED_FILE_MAGIC.length + body.length);
    out.set(SEALED_FILE_MAGIC); out.set(body, SEALED_FILE_MAGIC.length);
    return out.buffer;
  }

  /**
   * A stored file's bytes, opened and checked against its SHA-256; refused (SealRefused) when it does not open, does not
   * match, or is neither sealed nor a plain PDF from before sealing.
   */
  async openFile(stored: ArrayBuffer | Uint8Array, p: SealPlace & { sha256: string }): Promise<Uint8Array> {
    const b = stored instanceof Uint8Array ? new Uint8Array(stored.buffer, stored.byteOffset, stored.byteLength) : new Uint8Array(stored);
    let plain: Uint8Array;
    if (isSealedFile(b)) plain = await this.openBytes(b.subarray(SEALED_FILE_MAGIC.length), p);
    else if (isPlainPdf(b)) plain = b; // stored before sealing; the sweep seals it
    else throw new SealRefused(`the stored file of ${p.ref} is neither sealed nor a PDF`);
    if (await sha256Hex(plain) !== p.sha256) throw new SealRefused(`the stored file of ${p.ref} does not match its SHA-256`);
    return plain;
  }

  /** A text column as stored: SEALED_TEXT_PREFIX and base64url; null stays null. */
  async sealText(v: string | null | undefined, p: SealPlace): Promise<string | null> {
    if (v === null || v === undefined) return null;
    return SEALED_TEXT_PREFIX + b64url(await this.sealBytes(enc.encode(v), p));
  }

  /** A stored text column, opened; a value from before sealing is returned as it is (the sweep seals it). */
  async openText(stored: string | null | undefined, p: SealPlace): Promise<string | null> {
    if (stored === null || stored === undefined) return null;
    if (!isSealedText(stored)) return stored;
    let body: Uint8Array;
    try { body = fromB64url(stored.slice(SEALED_TEXT_PREFIX.length)); } catch { throw new SealRefused(`the sealed ${p.table}.${p.column} of ${p.ref} is malformed`); }
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(await this.openBytes(body, p));
  }
}

export const isSealedFile = (b: Uint8Array): boolean => b.length > SEALED_FILE_MAGIC.length && SEALED_FILE_MAGIC.every((x, i) => b[i] === x);
const isPlainPdf = (b: Uint8Array): boolean => b.length >= 5 && String.fromCharCode(...b.subarray(0, 5)) === "%PDF-";
export const isSealedText = (s: string): boolean => s.startsWith(SEALED_TEXT_PREFIX);

export async function sha256Hex(b: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", own(b)))].map((x) => x.toString(16).padStart(2, "0")).join("");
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
