// The bank's own check (24 Dec 2026): a bank holds a payment file, the proof beside it and a card the company gave it
// before, and answers PAY or REFUSE without asking Purser anything. Pure and self-contained (types only are imported), so
// the command (src/cli/bankCheck.ts) and the page (/bank-check, src/redesign/bankCheck.ts) run this one source.
//
//   the file    pain.001.001.09 as src/payouts/bankFile.ts writes it: one SEPA payment in euros
//   the proof   the terms the person read, their SHA-256, and the passkey signatures over it (src/try/receipt.ts checks one)
//   the card    the company's account, the keys that may sign and whose they are, the site they sign on, and how many
//               people it takes. The bank keeps it. A key inside the proof is never used.
//
// What it cannot see: whether the person was shown true terms when they signed. "Changed after signing: refused" is the claim.
import type { ReceiptResult } from "../try/receipt.js";

export const PROOF_FORMAT = "purser.bank-proof/v1";
export const CARD_FORMAT = "purser.signature-card/v1";
/** The most a file may weigh. */
export const MAX_FILE_BYTES = 262_144;

export interface CardKey { credential_id: string; person: string; public_key: { kty: "EC"; crv: "P-256"; x: string; y: string } }
export interface BankCard {
  card: typeof CARD_FORMAT;
  company: string;
  /** The company's account at this bank. */
  account: string;
  site: { rp_id: string; origin: string };
  keys: CardKey[];
  /** `signers` people up to and including `up_to` euros, `signers_above` over it. */
  rule: { up_to: string; signers: number; signers_above: number };
}
export interface ProofSignature { credential_id: string; algorithm: "ES256"; assertion: { authenticatorData: string; clientDataJSON: string; signature: string } }
export interface BankProof { proof: typeof PROOF_FORMAT; terms: Record<string, unknown>; terms_sha256: string; signatures: ProofSignature[] }

export type RefuseCode = "input" | "file" | "proof" | "card" | "terms" | "account" | "key" | "signature" | "signers" | "changed" | "expired" | "twice";
/** One value of the payment, as it was signed and as the file has it. */
export interface Compared { field: string; label: string; signed: string; file: string; same: boolean }
export interface BankVerdict {
  verdict: "PAY" | "REFUSE";
  code: "ok" | RefuseCode;
  reason: string;
  compared: Compared[];
  /** The people whose signatures count. */
  signers: string[];
  /** On PAY only: the ids the bank keeps, so that this payment is never taken again. */
  remember: string[];
}
export interface BankDeps {
  sha256: (text: string) => string | Promise<string>;
  /** The check of one passkey signature that Purser already has: verifyReceipt, or its twin in the browser. */
  verify: (receipt: unknown) => ReceiptResult | Promise<ReceiptResult>;
  sepaText: (s: string, max: number) => string;
}

class Refusal extends Error { constructor(readonly code: RefuseCode, message: string) { super(message); } }
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const AMOUNT = /^(0|[1-9]\d{0,11})\.\d{2}$/;
const cents = (s: string) => Number(s.replace(".", ""));
const NS = "urn:iso:std:iso:20022:tech:xsd:pain.001.001.09";

const H = "CstmrCdtTrfInitn/GrpHdr/", P = "CstmrCdtTrfInitn/PmtInf/", T = P + "CdtTrfTxInf/";
/** Every field the file may have, each exactly once. */
const FIELDS = [
  H + "MsgId", H + "CreDtTm", H + "NbOfTxs", H + "CtrlSum", H + "InitgPty/Nm",
  P + "PmtInfId", P + "PmtMtd", P + "BtchBookg", P + "NbOfTxs", P + "CtrlSum", P + "PmtTpInf/SvcLvl/Cd", P + "ReqdExctnDt/Dt",
  P + "Dbtr/Nm", P + "DbtrAcct/Id/IBAN", P + "DbtrAgt/FinInstnId/BICFI", P + "ChrgBr",
  T + "PmtId/InstrId", T + "PmtId/EndToEndId", T + "Amt/InstdAmt", T + "CdtrAgt/FinInstnId/BICFI", T + "Cdtr/Nm", T + "CdtrAcct/Id/IBAN", T + "RmtInf/Ustrd",
];
const GROUPS = new Set(FIELDS.flatMap((f) => f.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"))));

/** The file's fields by path. Anything that is not one plain payment is refused: no entity, no comment, no CDATA, no other field. */
function readFile(xml: string): Map<string, string> {
  const no = (m: string): never => { throw new Refusal("file", m); };
  if (typeof xml !== "string" || !xml.trim()) no("The file is empty.");
  if (xml.length > MAX_FILE_BYTES || new TextEncoder().encode(xml).length > MAX_FILE_BYTES) no("The file is larger than 256 KB.");
  const head = /^<\?xml version="1\.0" encoding="UTF-8"\?>\s*/.exec(xml);
  if (!head) no("This is not a payment file: it does not start as XML in UTF-8.");
  if (/&|<!|]]>/.test(xml) || xml.indexOf("<?", 2) >= 0) no("The file has an entity, a comment or an instruction in it. A plain payment file has none.");
  const token = /<(\/?)([A-Za-z][A-Za-z0-9]*)((?: [A-Za-z]+="[^"<>]*")*)\s*>|([^<]+)/y;
  const out = new Map<string, string>(), open: string[] = [];
  let text = "", leaf = false, done = false;
  token.lastIndex = head![0].length;
  while (token.lastIndex < xml.length) {
    const m = token.exec(xml);
    if (!m) return no("The file is not readable as a payment file.");
    const [, close, name = "", attrs = "", chars] = m;
    if (chars !== undefined) {
      if (leaf) text += chars; else if (chars.trim()) no("The file has text where no text belongs.");
      continue;
    }
    if (done) no("The file goes on after its end.");
    if (!close) {
      if (leaf) no(`The field ${open[open.length - 1]} is not closed.`);
      open.push(name);
      const path = open.slice(1).join("/");
      const want = open.length === 1 ? ` xmlns="${NS}"` : path === T + "Amt/InstdAmt" ? null : "";
      if (open.length === 1 && name !== "Document") no("This is not a payment file.");
      if (want === null ? !/^ Ccy="[A-Z]{3}"$/.test(attrs) : attrs !== want) no(open.length === 1 ? "This is not a pain.001.001.09 file." : `The field ${name} has something extra on it.`);
      if (want === null) out.set("Ccy", attrs.slice(6, 9));
      leaf = FIELDS.includes(path);
      if (open.length > 1 && !leaf && !GROUPS.has(path)) no(`The file has a field that is not part of a plain payment: ${name}.`);
      if (out.has(path) || (!leaf && out.has(`${path}/`))) no(/(PmtInf|CdtTrfTxInf)$/.test(path) ? "There is more than one payment in this file." : `The field ${name} is there twice.`);
      if (!leaf) out.set(`${path}/`, "");
      text = "";
    } else {
      if (attrs || open[open.length - 1] !== name) no("The file is not readable as a payment file.");
      if (leaf) out.set(open.slice(1).join("/"), text);
      open.pop(); leaf = false; done = open.length === 0;
    }
  }
  if (!done) no("The file was cut short.");
  const missing = FIELDS.find((f) => !out.get(f));
  if (missing) no(`The file has no ${missing.split("/").pop()}.`);
  return out;
}

function readCard(c: unknown): BankCard {
  const text = (v: unknown) => typeof v === "string" && v.trim() !== "";
  const count = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 10;
  const ok = isObj(c) && c.card === CARD_FORMAT && text(c.company) && text(c.account) && isObj(c.site) && text(c.site.rp_id) && text(c.site.origin)
    && Array.isArray(c.keys) && c.keys.length > 0 && c.keys.every((k) => isObj(k) && text(k.credential_id) && text(k.person) && isObj(k.public_key) && text(k.public_key.x) && text(k.public_key.y))
    && new Set(c.keys.map((k: CardKey) => k.credential_id)).size === c.keys.length
    && isObj(c.rule) && typeof c.rule.up_to === "string" && AMOUNT.test(c.rule.up_to) && count(c.rule.signers) && count(c.rule.signers_above);
  if (!ok) throw new Refusal("card", "The bank's card cannot be used: something on it is missing, or a key is on it twice.");
  return c as unknown as BankCard;
}

/** The signed terms as strings, all of them there. */
interface Signed { amount: string; currency: string; day: string; reference: string; request: string; expires: string; payee: string; ibanSha: string; last4: string; payeeBic: string; payer: string; payerIban: string; payerBic: string }
function readProof(p: unknown): { proof: BankProof; signed: Signed } {
  const no = (m: string): never => { throw new Refusal("proof", m); };
  if (!isObj(p) || p.proof !== PROOF_FORMAT) return no("There is no proof beside the file, or it is another kind of file.");
  if (typeof p.terms_sha256 !== "string" || !/^[0-9a-f]{64}$/.test(p.terms_sha256) || !isObj(p.terms)) return no("The proof does not hold the terms that were signed.");
  const t = p.terms, c = isObj(t.creditor) ? t.creditor : {}, d = isObj(t.debtor) ? t.debtor : {};
  if (t.kind !== "bank_file_payment") return no("The proof is for another kind of payment, not for a bank file.");
  const s = { amount: t.amount, currency: t.currency, day: t.requested_execution_date, reference: t.reference, request: t.transfer_request_id, expires: t.expires_at, payee: c.name, ibanSha: c.iban_sha256, last4: c.iban_last4, payeeBic: c.bic, payer: d.name, payerIban: d.iban, payerBic: d.bic };
  if (Object.values(s).some((v) => typeof v !== "string") || !AMOUNT.test(String(t.amount))) return no("The signed terms miss something a payment needs.");
  if (!Array.isArray(p.signatures) || !p.signatures.length || p.signatures.length > 10 || !p.signatures.every((x) => isObj(x) && typeof x.credential_id === "string" && isObj(x.assertion))) return no("There is no signature in the proof.");
  return { proof: p as unknown as BankProof, signed: s as unknown as Signed };
}

const PLAIN: Record<string, string> = { "user verified": "The phone did not verify the person: no Face ID, fingerprint or PIN.", origin: "The signature was made on another site than the card names.", "RP id": "The signature was made for another site than the card names." };

/**
 * PAY or REFUSE. `now`: the bank's own clock. `seen`: the ids of the payments it took before (what `remember` gave).
 */
export async function bankCheck(input: { xml: string; proof: unknown; card: unknown; now: string; seen: readonly string[] }, deps: BankDeps): Promise<BankVerdict> {
  const compared: Compared[] = [], signers: string[] = [];
  const answer = (code: BankVerdict["code"], reason: string, remember: string[] = []): BankVerdict => ({ verdict: code === "ok" ? "PAY" : "REFUSE", code, reason, compared, signers, remember });
  try {
    const now = Date.parse(input.now);
    if (!Number.isFinite(now)) return answer("input", "The bank's clock is not set.");
    const card = readCard(input.card);
    const file = readFile(input.xml);
    const { proof, signed } = readProof(input.proof);
    const hash = proof.terms_sha256;

    // 1. Every signature, with the key on the card and never with one the proof brings.
    for (const s of proof.signatures) {
      const key = card.keys.find((k) => k.credential_id === s.credential_id);
      if (!key) return answer("key", "Signed with a key that is not on the card this bank holds.");
      const r = await deps.verify({
        receipt: "purser.try-sign-receipt/v1", challenge_scheme: "v1", terms: proof.terms, terms_sha256: hash, algorithm: s.algorithm,
        public_key: { kty: "EC", crv: "P-256", x: key.public_key.x, y: key.public_key.y }, credential_id: key.credential_id,
        rp_id: card.site.rp_id, origin: card.site.origin, assertion: s.assertion,
      });
      const bad = r.checks.find((c) => !c.ok);
      if (bad?.check === "terms" || bad?.check === "terms hash") return answer("terms", "These are not the terms that were signed: they do not match the signed hash.");
      if (bad || !r.ok) return answer("signature", (bad && PLAIN[bad.check]) || "The signature is not over these terms with the key on the card.");
      if (!signers.includes(key.person)) signers.push(key.person);
    }

    // 2. The company's account, and enough people for this amount. Two keys of one person are one person.
    if (signed.payerIban !== card.account) return answer("account", "The payment is not from the account on the card.");
    const need = cents(signed.amount) > cents(card.rule.up_to) ? card.rule.signers_above : card.rule.signers;
    if (signers.length < need) return answer("signers", `This amount needs ${need} people. ${signers.length} signed.`);

    // 3. The file says what was signed, field by field.
    const at = (path: string) => file.get(path) ?? "";
    const id = async (tag: string) => `PURSER-${(await deps.sha256(`purser:bank-file:${tag}:1:${hash}`)).slice(0, 28)}`;
    const iban = at(T + "CdtrAcct/Id/IBAN");
    const same = (field: string, label: string, want: string, got: string, ok = want === got) => { compared.push({ field, label, signed: want, file: got, same: ok }); };
    same("amount", "The amount", signed.amount, at(T + "Amt/InstdAmt"));
    same("currency", "The currency", signed.currency, at("Ccy"));
    same("payee_name", "The payee's name", deps.sepaText(signed.payee, 70), at(T + "Cdtr/Nm"));
    same("payee_iban", "The payee's IBAN", `ends in ${signed.last4}`, iban, (await deps.sha256(iban)) === signed.ibanSha && iban.endsWith(signed.last4));
    same("payee_bic", "The payee's bank", signed.payeeBic, at(T + "CdtrAgt/FinInstnId/BICFI"));
    same("payer_iban", "The account to pay from", signed.payerIban, at(P + "DbtrAcct/Id/IBAN"));
    same("payer_name", "The company's name", deps.sepaText(signed.payer, 70), at(P + "Dbtr/Nm"));
    same("payer_bic", "The company's bank", signed.payerBic, at(P + "DbtrAgt/FinInstnId/BICFI"));
    same("day", "The day", signed.day, at(P + "ReqdExctnDt/Dt"));
    same("message", "The message to the payee", `${deps.sepaText(signed.reference, 68)} PURSER ${hash}`.slice(0, 140), at(T + "RmtInf/Ustrd"));
    const fixed: [string, string, string][] = [
      [H + "MsgId", "The message id", await id("msg")], [P + "PmtInfId", "The payment id", await id("pmtinf")],
      [T + "PmtId/EndToEndId", "The end-to-end id", hash.slice(0, 35)], [T + "PmtId/InstrId", "The instruction id", signed.request.replace(/-/g, "")],
      [H + "CtrlSum", "The sum", signed.amount], [P + "CtrlSum", "The payment's sum", signed.amount], [H + "NbOfTxs", "The number of payments", "1"], [P + "NbOfTxs", "The number of payments", "1"],
      [H + "InitgPty/Nm", "The sender's name", deps.sepaText(signed.payer, 70)], [P + "PmtMtd", "The way to pay", "TRF"], [P + "BtchBookg", "The booking", "false"],
      [P + "PmtTpInf/SvcLvl/Cd", "The kind of payment", "SEPA"], [P + "ChrgBr", "Who pays the costs", "SLEV"],
    ];
    for (const [path, label, want] of fixed) same(path, label, want, at(path));
    const off = compared.find((c) => !c.same);
    if (off) return answer("changed", `${off.label} was changed after signing. Signed: ${off.signed}. In the file: ${off.file}.`);

    // 4. In time, and once.
    const end = Date.parse(signed.expires);
    if (!Number.isFinite(end) || now >= end) return answer("expired", "The signature has expired. It was good for a short time only.");
    const ids = [at(H + "MsgId"), at(T + "PmtId/EndToEndId"), at(T + "PmtId/InstrId")];
    if (ids.some((x) => input.seen.includes(x))) return answer("twice", "This bank already took this payment. It is not paid again.");
    return answer("ok", "The file says exactly what was signed, by someone on the card.", ids);
  } catch (e) {
    if (e instanceof Refusal) return answer(e.code, e.message);
    return answer("input", "The check could not read what it was given.");
  }
}
