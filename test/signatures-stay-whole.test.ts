// A signature or a key in an answer is never changed for who may not read whole accounts (src/lib/personalData.ts accountsMaskedJson; 2 Jan
// 2027). Its random signs look like an account now and then, and a genuine dossier then read as "changed" to an auditor's key.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { accountsFor } from "../cloud/src/accountView.js";
import { accountsMasked, accountsMaskedJson } from "../src/lib/personalData.js";

/** Bytes that look random and are the same on every run. */
const bytes = (name: string, n: number): string => { const out: Buffer[] = []; for (let i = 0; out.length * 32 < n; i++) out.push(createHash("sha256").update(`${name}/${i}`).digest()); return Buffer.concat(out).subarray(0, n).toString("base64url"); };
const IBAN = "NL91ABNA0417164300", SIGS = Array.from({ length: 2_000 }, (_, i) => bytes(`sig-${i}`, 3_309)), looks = SIGS.filter((s) => accountsMasked(s) !== s);

describe("who reads the last four of an account", () => {
  it("still gets every signature and key as it was made, also one that holds a run like an account", () => {
    expect(looks.length, "some of these do look like one, or this test shows nothing").toBeGreaterThan(5);
    for (const s of looks) for (const k of ["sig", "pq_sig", "signature", "pqSig", "old_pq_sig", "public_key", "pq_public_key", "publicKey", "credential_id", "credentialId", "authenticatorData", "clientDataJSON", "client_data_json", "jws", "x"])
      expect(accountsMaskedJson({ a: [{ [k]: s }] }), k).toEqual({ a: [{ [k]: s }] });
    expect(accountsMaskedJson({ signatures: looks, proof: looks })).toEqual({ signatures: looks, proof: looks });
  });
  it("gets no whole account by it: not under another name, not short, not with words round it, not as an account's own field", () => {
    const long = `${"a".repeat(30)}-${IBAN}-${"b".repeat(30)}`;
    for (const v of [{ memo: long }, { text: looks[0] }, { signature: IBAN }, { sig: `pay to ${IBAN} today, it is the new account of this supplier` }, { public_key: `${IBAN} ${"a".repeat(60)}` }, { design: long }, { iban: IBAN }, { new_iban: [IBAN] }, { signature: { note: IBAN } }, { proof: [`see ${IBAN}`] }, { company_signature: { signed: false, reason: `no key for ${IBAN}` } }])
      expect(JSON.stringify(accountsMaskedJson(v)), JSON.stringify(v).slice(0, 60)).not.toBe(JSON.stringify(v));
    for (const v of [{ memo: long }, { signature: IBAN }, { design: long }, { new_iban: [IBAN] }, { signature: { note: IBAN } }, { proof: [`see ${IBAN}`] }]) expect(JSON.stringify(accountsMaskedJson(v))).not.toContain(IBAN);
  });
  it("so a dossier read with a key that only reads is the one that was signed", async () => {
    const body = { dossier: { payment: { payee: "Bergtex", iban: IBAN }, company_signature: { signed: true, pq_sig: looks[0], sig: bytes("ed", 64), pq_public_key: looks[1]!.slice(0, 2_603) } } };
    const out = (await (await accountsFor(Response.json(body), { kind: "api_key", role: "viewer", scopes: new Set(["read"]) } as never)).json()) as typeof body;
    expect(out.dossier.company_signature).toEqual(body.dossier.company_signature);
    expect(out.dossier.payment.iban).toBe("…4300");
  });
});
