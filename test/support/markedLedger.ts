// A ledger with a company's key, as Purser Cloud's engine has one (cloud/src/engine/fileKey.ts), for tests that run on
// Node: the same functions of the same key, held here in memory. `away` takes the key back; `another` is the key made
// after the first one was lost.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { accountKeyOf } from "../../cloud/src/accountKey.js";
import { convertAccounts } from "../../src/db/accountConvert.js";
import { DocUnopenable, useLedgerSeal } from "../../src/db/ledgerSeal.js";
import type { DB } from "../../src/db/open.js";

export interface CompanyKey { away(): void; back(): void; another(): void }

export function companyKeyFor(db: DB, tenant = "t_test"): CompanyKey {
  const first = randomBytes(32);
  let raw: Buffer | null = first;
  const need = () => { if (!raw) throw new DocUnopenable("the key of this company's documents could not be read; try again"); return raw; };
  const text = () => Buffer.from(hkdfSync("sha256", need(), Buffer.alloc(0), `purser-engine-text|${tenant}`, 32));
  const aadOf = (aad: string) => Buffer.from(`purser.text/v1|${tenant}|${aad}`);
  useLedgerSeal(db, {
    on: () => true,
    mark(kid, t) {
      const k = accountKeyOf(need(), tenant);
      if (kid !== null && k.kid !== kid) throw new DocUnopenable("the accounts of this company were marked with a key that is not here");
      return { kid: k.kid, hex: createHmac("sha256", k.key).update(t).digest("hex") };
    },
    seal(plain, aad) {
      const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", text(), iv);
      c.setAAD(aadOf(aad));
      return Buffer.concat([iv, c.update(plain, "utf8"), c.final(), c.getAuthTag()]).toString("base64url");
    },
    open(sealed, aad) {
      const k = text(), b = Buffer.from(sealed, "base64url");
      try {
        const d = createDecipheriv("aes-256-gcm", k, b.subarray(0, 12), { authTagLength: 16 });
        d.setAAD(aadOf(aad)); d.setAuthTag(b.subarray(b.length - 16));
        return d.update(b.subarray(12, b.length - 16), undefined, "utf8") + d.final("utf8");
      } catch { throw new DocUnopenable("a text kept encrypted does not open"); }
    },
  });
  return { away: () => { raw = null; }, back: () => { raw = first; }, another: () => { raw = randomBytes(32); } };
}

/** The ledger converted, as at the start of its company's engine. */
export function marked(db: DB, tenant?: string): CompanyKey {
  const key = companyKeyFor(db, tenant);
  convertAccounts(db);
  return key;
}
