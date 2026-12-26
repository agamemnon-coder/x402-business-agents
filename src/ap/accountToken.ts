// A supplier's account as a token (25 Dec 2026, P15-007). Purser Cloud's database only compares accounts, or shows the last
// four: "is this the account on your list?". It got the account's SHA-256 for that, and there are few enough account
// numbers that anyone with a copy of the database could try them all. A token says the same, whether two are equal, and
// nothing else: HMAC-SHA-256 under a random key of this ledger, which never leaves it. In Purser Cloud the ledger is the
// company's own engine, another store than the database the tokens stand in, and the key goes with the engine when the
// company leaves. The account itself stays where it is paid from: the invoice as read, and the signed terms.
//
//   t1.<key id>.<mac>   tokens of two keys never compare: a ledger that was replaced makes others
import { createHmac, randomBytes } from "node:crypto";
import type { DB } from "../db/open.js";
import { ACCOUNT_TOKEN } from "../lib/accountToken.js";

/** The ledger's own key, made on first use. */
function keyOf(db: DB): Buffer {
  db.exec("CREATE TABLE IF NOT EXISTS account_token_key (id INTEGER PRIMARY KEY CHECK (id = 1), key TEXT NOT NULL, made_at TEXT NOT NULL)");
  const read = () => (db.prepare("SELECT key FROM account_token_key WHERE id = 1").get() as { key: string } | undefined)?.key;
  if (!read()) db.prepare("INSERT OR IGNORE INTO account_token_key (id, key, made_at) VALUES (1, ?, ?)").run(randomBytes(32).toString("base64url"), new Date().toISOString());
  return Buffer.from(read()!, "base64url");
}

/** Makes tokens of accounts' hashes (src/agents/invoice.ts ibanSha of the account key); "" for no account. */
export function accountTokens(db: DB): (accountSha256: string) => string {
  const key = keyOf(db), mac = (s: string, enc: "hex" | "base64url") => createHmac("sha256", key).update(s).digest(enc), kid = mac("purser/account-token/v1/key-id", "hex").slice(0, 8);
  return (sha) => {
    if (!sha) return "";
    if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error("a token is made of an account's hash, never of the account itself");
    const token = `t1.${kid}.${mac(`purser/account-token/v1|${sha}`, "base64url")}`;
    if (!ACCOUNT_TOKEN.test(token)) throw new Error("not a token");
    return token;
  };
}

/** A reading as it leaves for the cloud's database: the token in the place of the account's hash. */
export function withAccountToken<T extends { reading: { account_sha256: string } }>(invoice: T, token: (sha: string) => string) {
  const { account_sha256, ...reading } = invoice.reading as T["reading"] & { account_sha256: string };
  return { ...invoice, reading: { ...reading, account_token: token(account_sha256) } };
}
