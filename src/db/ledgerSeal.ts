// Text kept in a ledger that is encrypted at rest where its process has a key for it (22 Dec 2026): a scan's transcription
// (ap_scan_readings.transcription) and the keys of the models' words beside the audit chain (audit_blob_keys.key, src/audit/
// seal.ts). In Purser Cloud each company's engine names one (cloud/src/engine/fileKey.ts); a runner names none, and its
// ledger keeps them as before (its disk is the company's own). No hash of the chain is taken over either column.
//
// A stored value that is encrypted opens only with it: without it, or changed, openLedgerText throws DocUnopenable, and
// no reader takes an empty text in its place. A value stored plain before is read as it is.
import type { DB } from "./open.js";

/**
 * A document, or the text read from it, that is kept encrypted and does not open: its key is missing or refused, or its
 * bytes were changed. Whoever reads it stops: never an empty text in its place, which a check would take for a document
 * that says nothing.
 */
export class DocUnopenable extends Error {
  constructor(message: string) { super(message); this.name = "DocUnopenable"; }
}

export interface LedgerSeal {
  /** Encrypts `plain`, bound to `aad`; throws when it cannot (nothing is then stored). */
  seal(plain: string, aad: string): string;
  /** Opens what seal() made for the same `aad`; throws DocUnopenable otherwise. */
  open(sealed: string, aad: string): string;
  /** True where a key is kept (false: this deployment stores plain, as before). */
  on(): boolean;
  /** True once every transcription from before is encrypted: a plain one found after that was put there, and is refused. */
  plainRefused?(): boolean;
  /**
   * HMAC-SHA-256 of `text` under the company's account key `kid` (null: the current one), for ./accountMark.ts. Throws
   * where no key is at hand, or `kid` is not one of those that are.
   */
  mark?(kid: string | null, text: string): { kid: string; hex: string };
}

/** What marks an encrypted value: a control character first, which no transcription (src/ap/scan.ts) or key begins with. */
export const LEDGER_SEALED = "\u0001purser-sealed/1:";

const seals = new WeakMap<object, LedgerSeal>();
/** Names the seal of one ledger. */
export function useLedgerSeal(db: DB, seal: LedgerSeal): void { seals.set(db, seal); }

/** The seal of a ledger, or undefined where its process named none. */
export const ledgerSealOf = (db: DB): LedgerSeal | undefined => seals.get(db);

export function sealLedgerText(db: DB, plain: string, aad: string): string {
  const s = seals.get(db);
  if (s?.on()) return LEDGER_SEALED + s.seal(plain, aad);
  if (plain.startsWith(LEDGER_SEALED)) throw new DocUnopenable("a text that looks like an encrypted one is not stored as plain text");
  return plain;
}

export function openLedgerText(db: DB, stored: string, aad: string): string {
  if (!stored.startsWith(LEDGER_SEALED)) return stored;
  const s = seals.get(db);
  if (!s) throw new DocUnopenable("a text kept encrypted cannot be opened here: this ledger has no key for it");
  return s.open(stored.slice(LEDGER_SEALED.length), aad);
}

/** Whether a value stands plain where this ledger encrypts: one from before its key, or one put there. */
export const plainWhereSealed = (db: DB, stored: string): boolean => !stored.startsWith(LEDGER_SEALED) && seals.get(db)?.on() === true;

/** What a scan's transcription is bound to. */
export const transcriptionAad = (docSha256: string): string => `ap_scan_readings.transcription|${docSha256}`;
/** The line with the supplier's name, cut out of a scan, and where it stands: in boxes_json, beside the places (src/ap/scanName.ts). */
export const cutAad = (docSha256: string): string => `ap_scan_readings.boxes_json.name|${docSha256}`;
export interface SealedCut { cut: "name"; sealed: string }
export const isCut = (x: unknown): x is SealedCut => !!x && typeof x === "object" && (x as Partial<SealedCut>).cut === "name" && typeof (x as Partial<SealedCut>).sealed === "string";
/** What the Finder's facts of one document are bound to (src/finder/ledger.ts). */
export const finderAad = (docSha256: string): string => `ap_finder_facts.facts|${docSha256}`;
/** What the key of a text beside the audit chain is bound to. */
export const auditKeyAad = (keyId: string): string => `audit_blob_keys.key|${keyId}`;

/** A stored transcription as text; null where none was kept. */
export function readTranscription(db: DB, row: { doc_sha256: string; transcription: string | null } | undefined): string | null {
  if (row?.transcription == null) return null;
  if (!row.transcription.startsWith(LEDGER_SEALED) && seals.get(db)?.plainRefused?.()) throw new DocUnopenable("a scan's text stands unencrypted where only an encrypted one may: it is refused and not used");
  return openLedgerText(db, row.transcription, transcriptionAad(row.doc_sha256));
}
