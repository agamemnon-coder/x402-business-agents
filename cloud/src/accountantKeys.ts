// The keys of the accountants a company sends sealed files to (24 Dec 2026, docs/security/sealed-export.md), and the
// statement Purser signs into such a file. The key is the accountant's public one (src/sealedout/kem.ts): the secret
// never comes here, so neither Purser nor anyone with this table opens a file sealed for it.
//
//   add        an owner uploads the accountant's public file: "pending", and nothing can be sealed for it
//   check      an owner calls the accountant and types the code the accountant reads out; compared here with the
//              fingerprint computed from the key itself, never with one from the file. Only then "active", and
//              Purser signs the check (tenant, row, name, fingerprint, who, when) with a key that is not in the
//              database: a row changed or written there by hand is not a checked key
//   replace    there is no way to change a key: a new one is added and checked like the first. When it is checked, the
//              earlier key under the same label is removed in the same write
//   remove     at once; nothing is sealed for it again (a file made before still opens: it is the accountant's)
//   statement  the company's signature on one file for one active key (src/sealedout/statement.ts)
//
// Every step is a signed-in owner's with a fresh passkey check, never a key's (./stepUp.ts); each is a security event told to every
// owner. Every read and write goes through TenantDb (invariant 4): another company's key does not exist here.
import { z } from "zod";
import { readPublicFile } from "../../src/sealedout/accountantKey.js";
import { b64u, fromB64u, heard, SealedOutError, spoken } from "../../src/sealedout/bytes.js";
import { verifyComposite } from "../../src/crypto/compositeSig.js";
import { accountantFingerprint, encapsulate, KEM_PUBLIC } from "../../src/sealedout/kem.js";
import { senderFingerprint, statementBytes, type SealedStatement, type StatementBody } from "../../src/sealedout/statement.js";
import { randomToken } from "./crypto.js";
import { companySigner, companyVerifyKeys } from "./pqSigning.js";
import { type TenantDb, WriteConflict } from "./tenant.js";

export class AccountantKeyRefused extends Error {
  constructor(readonly status: 400 | 404 | 409 | 503, message: string) { super(message); }
}

export const MAX_ACCOUNTANT_KEYS = 20;
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
export const AddBody = z.strictObject({ label: z.string().max(200).transform((s) => s.normalize("NFKC").replace(/\s+/gu, " ").trim()).pipe(z.string().min(1).max(80).regex(/^[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}<>]+$/u, "a label is plain text").regex(/[\p{L}\p{N}]/u, "a label is plain text")), public_file: z.string().min(1).max(10_000) });
export const CheckBody = z.strictObject({ heard: z.string().min(1).max(80) });
export const StatementRequest = z.strictObject({ file_id: z.string().regex(/^[A-Za-z0-9_-]{22}$/), pack_sha256: hex64 });

interface Row { id: string; label: string; label_key: string; public_key: string; fingerprint: string; status: string; added_by: string; added_at: string; checked_by: string | null; checked_at: string | null; check_sig: string | null; removed_at: string | null }
export interface AccountantKeyView { id: string; label: string; status: string; fingerprint: string; public_key: string; added_at: string; checked_at: string | null }

const view = (r: Row): AccountantKeyView => ({ id: r.id, label: r.label, status: r.status, fingerprint: r.fingerprint, public_key: r.public_key, added_at: r.added_at, checked_at: r.checked_at });
/** The name as it is compared: "Books & Co" and "BOOKS & co" are one accountant. */
const keyOf = (label: string) => label.toUpperCase().toLowerCase();
const checkedBytes = (tenantId: string, r: Pick<Row, "id" | "label" | "fingerprint" | "checked_by" | "checked_at">) =>
  new TextEncoder().encode(JSON.stringify(["purser.accountant-key-check/v1", tenantId, r.id, r.label, r.fingerprint, r.checked_by, r.checked_at]));
/** Whether Purser signed this very check: the row's own words are not enough. */
function checkHolds(tenantId: string, r: Row): boolean {
  if (r.label_key !== keyOf(r.label)) return false;
  let sig: unknown;
  try { sig = JSON.parse(r.check_sig ?? "null"); } catch { return false; }
  return companyVerifyKeys(tenantId, "accountantKeyCheck").some((k) => verifyComposite("accountantKeyCheck", checkedBytes(tenantId, r), k, sig).ok);
}
const rows = (db: TenantDb) => db.select<Row>("accountant_keys", { status: { in: ["pending", "active"] } }, { order: ["added_at", "id"] });

/**
 * The company's keys that stand (`unconfirmed`: the row says checked and no signature of Purser says so: changed by hand,
 * or signed under a secret since replaced), and the code the company reads out to its accountant (null: this cloud signs nothing).
 */
export async function accountantKeys(db: TenantDb, tenantId: string): Promise<{ keys: AccountantKeyView[]; sender_code: string | null }> {
  const signer = companySigner(tenantId, "sealedExport");
  return { keys: (await rows(db)).map((r) => ({ ...view(r), ...(r.status === "active" && !checkHolds(tenantId, r) ? { status: "unconfirmed" } : {}) })), sender_code: signer ? spoken(await senderFingerprint(signer)) : null };
}

export async function addAccountantKey(db: TenantDb, b: z.infer<typeof AddBody>, by: string, now: Date): Promise<AccountantKeyView> {
  const key = await readPublicFile(b.public_file).catch((e: unknown) => { throw e instanceof SealedOutError ? new AccountantKeyRefused(400, e.message) : e; });
  // A key of the right length that no file can be sealed to is refused now, not when the books are ready.
  try { encapsulate(key.publicKey); } catch { throw new AccountantKeyRefused(400, "this is not an accountant's public key file"); }
  const have = await rows(db);
  if (have.some((r) => r.fingerprint === key.fingerprint)) throw new AccountantKeyRefused(409, "this key is already on the list");
  if (have.length >= MAX_ACCOUNTANT_KEYS) throw new AccountantKeyRefused(409, `at most ${MAX_ACCOUNTANT_KEYS} accountant keys: remove one first`);
  const r: Row = { id: `ak_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, label: b.label, label_key: keyOf(b.label), public_key: b64u(key.publicKey), fingerprint: key.fingerprint, status: "pending", added_by: by, added_at: now.toISOString(), checked_by: null, checked_at: null, check_sig: null, removed_at: null };
  try { await db.apply([db.insert("accountant_keys", { ...r })]); } catch (e) { throw e instanceof WriteConflict ? new AccountantKeyRefused(409, "this key is already on the list") : e; }
  return view(r);
}

/** The row, with its fingerprint computed again from its key: a row whose two do not agree is used for nothing. */
async function standing(db: TenantDb, id: string): Promise<Row> {
  const r = await db.one<Row>("accountant_keys", { id });
  if (!r || (r.status !== "pending" && r.status !== "active")) throw new AccountantKeyRefused(404, "no such accountant key");
  const key = fromB64u(r.public_key, KEM_PUBLIC);
  if (!key || (await accountantFingerprint(key)) !== r.fingerprint) throw new AccountantKeyRefused(409, "this key does not match its own fingerprint: remove it and add it again");
  return r;
}

/** A person typed what the accountant read out. True: the key is active now. False: it is another key, and stays pending. */
export async function checkAccountantKey(db: TenantDb, tenantId: string, id: string, typed: string, by: string, now: Date): Promise<{ matches: boolean; key: AccountantKeyView; replaced: string[] }> {
  const r = await standing(db, id);
  if (r.status !== "pending") throw new AccountantKeyRefused(409, "this key was already checked");
  const code = heard(typed);
  if (!code) throw new AccountantKeyRefused(400, "type all 32 characters the accountant reads out: eight groups of four, 0 to 9 and A to F");
  if (code !== r.fingerprint.slice(0, 32)) return { matches: false, key: view(r), replaced: [] };
  const at = now.toISOString(), signer = companySigner(tenantId, "accountantKeyCheck");
  if (!signer) throw new AccountantKeyRefused(503, "this Purser Cloud has no signing key, so it seals nothing for an accountant");
  const check_sig = JSON.stringify(signer.sign("accountantKeyCheck", checkedBytes(tenantId, { ...r, checked_by: by, checked_at: at })));
  const before = (await rows(db)).filter((x) => x.id !== id && x.status === "active" && x.label_key === r.label_key).map((x) => x.id);
  // One write, the earlier key first: the index allows one key in use under a name, so of two checks at once one fails whole.
  try {
    await db.apply([
      db.pendingAccountantKeyGuard(id, at),
      ...before.map((x) => db.update("accountant_keys", { id: x, status: "active" }, { status: "removed", removed_at: at, check_sig: null })),
      db.update("accountant_keys", { id, status: "pending" }, { status: "active", checked_by: by, checked_at: at, check_sig }),
    ]);
  } catch (e) { throw e instanceof WriteConflict ? new AccountantKeyRefused(409, "the list of keys changed at the same moment: look at it and try again") : e; }
  const after = await standing(db, id);
  if (after.status !== "active") throw new AccountantKeyRefused(409, "this key was removed meanwhile");
  return { matches: true, key: view(after), replaced: before };
}

export async function removeAccountantKey(db: TenantDb, id: string, now: Date): Promise<void> {
  const n = await db.change(db.update("accountant_keys", { id, status: { in: ["pending", "active"] } }, { status: "removed", removed_at: now.toISOString(), check_sig: null }));
  if (n !== 1) throw new AccountantKeyRefused(404, "no such accountant key");
}

/**
 * The company's signature on one sealed file for one checked key. The browser made the file and sends its SHA-256: the
 * statement says that Purser signed this at the request of that company's owner, not that Purser read the file.
 */
export async function signForAccountant(db: TenantDb, company: { id: string; name: string }, id: string, b: z.infer<typeof StatementRequest>, now: Date): Promise<SealedStatement> {
  const r = await standing(db, id);
  if (r.status !== "active") throw new AccountantKeyRefused(409, "this key is not checked yet: call the accountant and type the code they read out");
  const signer = companySigner(company.id, "sealedExport");
  if (!signer) throw new AccountantKeyRefused(503, "this Purser Cloud has no signing key, so it seals nothing for an accountant");
  if (!checkHolds(company.id, r)) throw new AccountantKeyRefused(409, "Purser cannot confirm that this key was checked: remove it, add it again and call the accountant");
  const s: StatementBody = {
    format: "purser.sealed-export-statement/v1", company_id: company.id, company_name: company.name, file_id: b.file_id, recipient: r.fingerprint, pack_sha256: b.pack_sha256,
    signed_at: now.toISOString(), signer: { scheme: "ed25519+ml-dsa-65", key_id: signer.key_id, ed25519: signer.ed25519, ml_dsa_65: signer.ml_dsa_65 },
  };
  const sig = signer.sign("sealedExport", statementBytes(s));
  return { ...s, signatures: { ed25519: sig.ed25519, ml_dsa_65: sig.ml_dsa_65 } };
}
