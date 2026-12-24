// What Purser Cloud's console loads to seal an export (served as /assets/sealed-export.mjs, cloud/src/sealedExport.gen.ts;
// the page around it: cloud/src/sealedExportUi.ts). Sealing happens here, in the browser: Purser's server never gets the
// passphrase, and what is saved to the device is the sealed file alone.
import { fromB64u, SealedOutError, sha256Hex } from "./bytes.js";
import { gather, type Gathered, type Source } from "./gather.js";
import { accountantFingerprint, KEM_PUBLIC } from "./kem.js";
import { askPasskey } from "./passkey.js";
import { newPassphrase, weakPassphrase } from "./passphrase.js";
import { newFileId, sealForAccountant, sealOwn } from "./seal.js";
import type { SealedStatement } from "./statement.js";

export { newPassphrase, weakPassphrase };

export interface Sealed { file: Uint8Array; name: string; sha256: string; files: number; missing: string[]; exportId: string; madeAt: string }
const named = async (file: Uint8Array, name: string, g: Gathered): Promise<Sealed> => ({ file, name, sha256: await sha256Hex(file), files: g.files, missing: g.missing, exportId: g.exportId, madeAt: g.madeAt });

export async function sealCompany(s: Source, o: { passphrase: string; passkeyRpId?: string }): Promise<Sealed> {
  // A passphrase that will be refused is refused before anything is fetched, and the passkey is asked while the person is there.
  const weak = weakPassphrase(o.passphrase);
  if (weak) throw new SealedOutError("weak_passphrase", weak);
  const id = newFileId(), now = new Date();
  const passkey = o.passkeyRpId ? await askPasskey(id, o.passkeyRpId) : undefined;
  const g = await gather(s, "all");
  return named(await sealOwn({ id, pack: g.pack, passphrase: o.passphrase, ...(passkey ? { passkey } : {}), now }), `purser-export-${now.toISOString().slice(0, 10)}.purser-sealed`, g);
}

/** `key`: as GET /v1/accountant-keys lists it; `sign`: the company's statement (POST /v1/accountant-keys/{id}/statement). */
export async function sealBooks(s: Source, key: { public_key: string; fingerprint: string }, sign: (b: { file_id: string; pack_sha256: string }) => Promise<SealedStatement>): Promise<Sealed> {
  const publicKey = fromB64u(key.public_key, KEM_PUBLIC);
  if (!publicKey || (await accountantFingerprint(publicKey)) !== key.fingerprint) throw new SealedOutError("bad_key", "this key does not match its own fingerprint: nothing was sealed");
  const id = newFileId(), now = new Date(), g = await gather(s, "books");
  const statement = await sign({ file_id: id, pack_sha256: await sha256Hex(g.pack) });
  return named(await sealForAccountant({ id, pack: g.pack, publicKey, statement, now }), `purser-books-${now.toISOString().slice(0, 10)}.purser-sealed`, g);
}
