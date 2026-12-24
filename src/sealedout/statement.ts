// Who sent a file sealed for an accountant (./seal.ts): anyone may seal to a public key, so the file carries, inside
// what is encrypted, a statement signed by the company's own key: which company, which file, for which accountant's key,
// and the SHA-256 of what is in it. The scheme is the one Purser signs its export manifests with today
// (src/crypto/compositeSig.ts): Ed25519 AND ML-DSA-65, and both must verify. The key is one of its own purpose
// (sealedExport), kept by Purser Cloud and used only when an owner asks with a fresh passkey check, so the signature says
// "Purser signed this for that company's owner", not "that person signed it".
//
// This file checks it without Node.js (the opener is a page); test/sealed-out.test.ts holds it to compositeSig.ts.

import { ed25519 } from "@noble/curves/ed25519.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import * as z from "zod/mini";
import { isMoment } from "./pack.js";
import { concat, fromB64u, hex, SealedOutError, sha256, utf8 } from "./bytes.js";

/** Both signatures' context: src/crypto/compositeSig.ts COMPOSITE_CONTEXT.sealedExport (a test compares them). */
export const STATEMENT_CONTEXT = "purser.sealed-export-statement/v1";
const hex64 = z.string().check(z.regex(/^[0-9a-f]{64}$/));
const text = z.string().check(z.maxLength(6000));
const Body = {
  format: z.literal("purser.sealed-export-statement/v1"),
  company_id: z.string().check(z.regex(/^t_[A-Za-z0-9_-]{6,64}$/)),
  company_name: z.string().check(z.maxLength(300)),
  file_id: z.string().check(z.regex(/^[A-Za-z0-9_-]{22}$/)),
  recipient: hex64,
  pack_sha256: hex64,
  signed_at: z.string().check(z.refine(isMoment)),
  signer: z.strictObject({ scheme: z.literal("ed25519+ml-dsa-65"), key_id: z.string().check(z.maxLength(16)), ed25519: text, ml_dsa_65: text }),
};
const Statement = z.strictObject({ ...Body, signatures: z.strictObject({ ed25519: text, ml_dsa_65: text }) });
export type SealedStatement = z.infer<typeof Statement>;
export type StatementBody = Omit<SealedStatement, "signatures">;

/** What both keys sign: the fields in this fixed order, each as JSON writes it. */
export function statementBytes(s: StatementBody): Uint8Array {
  return utf8(JSON.stringify([s.format, s.company_id, s.company_name, s.file_id, s.recipient, s.pack_sha256, s.signed_at, s.signer.scheme, s.signer.key_id, s.signer.ed25519, s.signer.ml_dsa_65]));
}

/** The fingerprint (SHA-256) of a company's signing key: what the company reads out, once, to its accountant. */
export async function senderFingerprint(key: { ed25519: string; ml_dsa_65: string }): Promise<string> {
  const ed = fromB64u(key.ed25519, 32), ml = fromB64u(key.ml_dsa_65, 1952);
  if (!ed || !ml) throw new SealedOutError("bad_statement", "the sender's key is not well formed");
  return hex(await sha256(concat(utf8("purser.sealed-export/sender/v1\n"), ed, ml)));
}

const bad = (why: string) => new SealedOutError("bad_statement", `${why}: nothing was opened`);

/** The statement, its shape and both signatures checked; `sender` is the fingerprint of the key that signed it. */
export async function checkStatement(value: unknown): Promise<{ statement: SealedStatement; sender: string }> {
  const r = Statement.safeParse(value);
  if (!r.success) throw bad("the file does not say who sent it in a form Purser knows");
  const s = r.data;
  const sender = await senderFingerprint(s.signer);
  const m = statementBytes(s), context = utf8(STATEMENT_CONTEXT);
  const edSig = fromB64u(s.signatures.ed25519, 64), mlSig = fromB64u(s.signatures.ml_dsa_65, 3309);
  if (!edSig || !mlSig) throw bad("one of the sender's two signatures is missing or not well formed; both are needed");
  let ok: boolean;
  try {
    ok = ed25519.verify(edSig, concat(context, utf8("\n"), m), fromB64u(s.signer.ed25519, 32)!, { zip215: false })
      && ml_dsa65.verify(mlSig, m, fromB64u(s.signer.ml_dsa_65, 1952)!, { context });
  } catch { ok = false; }
  if (!ok) throw bad("the sender's signatures do not both verify");
  return { statement: s, sender };
}
