// The gateway's own look at a money call (25 December 2026; checklist P10-008, P13-030): the signed terms and the
// passkey signature come with the call, and are checked here, in the Worker that holds the bank key, with this Worker's
// own verifier (./webauthn.ts), before the key is used. The Cloud's engine has checked the same before it calls; this is
// the second, separate check: an engine that was talked into another payee, amount or bill, or a payment above the limit
// below without a signature, stops here.
//
//   1  the terms hash to the call's approval_sha256, and the call is exactly those terms (src/airwallex/gatewayProof.ts)
//   2  a signature, when there is one: over those terms, or over the batch that holds them, by a passkey of one of our own
//      addresses, user verified (ES256, RS256 or ML-DSA: every kind the engine enrols)
//   3  without a signature: no more than ALONE_MAX a payment and ALONE_DAY a company a day; the same for what a payment
//      converts first, on the amount that is converted; a conversion on its own always needs the signature
//   4  a request_id speaks for one approval of one company, and a passkey's id for one public key, for good
//   5  whose key counts: a company's keys do until its first list of them was taken; a later one from the moment a key that counts signed for it, or once
//      the gateway has known of it for KEY_WAIT_MS (a lost phone: its owner's new key waits, and then counts)
//   6  the company's signed record goes on from where the gateway last saw it (./awxHead.ts)
//   7  no more than GATEWAY_COMPANY_DAY a company and GATEWAY_ALL_DAY in all a UTC day, signed or not, in this memory
//      alone: apart from the engine's own caps (cloud/src/engine/awxGuard.ts)
//
// What it cannot see: which person holds a key. A company's first list of keys is taken as it comes (4 and 5 hold it from
// then on), so this does not replace the engine's own check of who may approve.
import { batchRefusal, callRefusal, GATEWAY_ALL_DAY, GATEWAY_COMPANY_DAY, KEY_NEW, KEY_WAIT_MS, unitsOf, RECORD_REFUSED, vouchText, type CompanyKey, type PaymentProof, type ProofSignature } from "../../src/airwallex/gatewayProof.js";
import { canonicalJson } from "../../src/lib/canonicalJson.js";
import { approvalChallengeOf } from "../../src/lib/challengeDomain.js";
import { minorUnits } from "../../src/lib/currencyExponent.js";
import { ALONE_DAY, ALONE_MAX } from "../../src/policy/withinLimit.js";
import { headAfter, readRecord, type HeadRow, type HeadShown } from "./awxHead.js";
import { verifyAssertion, type OtherKey, type PublicKeyXY } from "./webauthn.js";

/** The hosts a passkey of Purser Cloud belongs to (cloud/wrangler*.jsonc RP_ID, cloud/src/hostOrigin.ts RP_HOSTS); its origin is https on the same name. */
export const OUR_HOSTS: readonly string[] = ["app.purseragent.com", "purseragent.com", "www.purseragent.com", "purser-try.max-31b.workers.dev", "kit11.max-31b.workers.dev"];
export { ALONE_DAY, ALONE_MAX };
/** The most one proof may weigh: a batch of 50 lines fits. */
const PROOF_MAX = 256 * 1024;

export interface SeenAsk { company: string; request_id: string; approval: string; day: string; alone_cents: number; what: "transfer" | "conversion"; key: { credential_id: string; public_key: string } | null;
  /** When it is asked (ms), and the money it moves, one entry for each payment of a batch. */
  at: number; record?: HeadShown; moves: { request_id: string; cents: number }[] }
/** What the gateway remembers between calls (the RelayObject instance "awx-proof"): why this call contradicts it, or null and it is written down. */
export interface ProofMemory {
  seen(a: SeenAsk): Promise<string | null>;
  /** The company's keys that count now. */
  counting(company: string, at: number): Promise<{ credential_id: string; public_key: string }[]>;
  /** Writes down a list of the company's keys; `vouched`: a key that counts signed for this one. */
  learn(a: Learn): Promise<string | null>;
  /** The number of the highest checkpoint seen of a company, or null. */
  record(company: string, at: number): Promise<number | null>;
  acceptRecord(a: AcceptRecord): Promise<string | null>;
}
export interface AcceptRecord { company: string; kept: number; by: string; reason: string; at: number }
export interface Learn { company: string; at: number; keys: { credential_id: string; public_key: string; vouched: boolean }[] }

/** The one call a memory is asked about. */
export interface ProofQuestion { company: string; request_id: string; day: string }
interface CallRow { request_id: string; company: string; approval: string; day: string; alone_cents: number; what: string }
interface MoveRow { request_id: string; company: string; day: string; cents: number }
/** `counts_from`: ms, or null for a key from before this was kept, which counts. */
interface KeyRow { company: string; credential_id: string; public_key: string; first_seen: string; counts_from: number | null }
/** What an older memory holds about that call: the request_id, the company's keys and its calls of the day. */
export interface Carried { calls: CallRow[]; keys: KeyRow[]; moves: MoveRow[]; listed: number | null; head?: HeadRow | null }

type J = Record<string, unknown>;
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
/** The hash a passkey signs for these terms: src/lib/terms.ts termsHash, without Node. */
export const hashOf = (terms: unknown): Promise<string> => sha256(canonicalJson(terms, "no-numbers"));

/** src/payouts/requestId.ts replacementRequestId, without Node (test/awx-gateway-proof.test.ts holds the two together). */
export async function replacementId(original: string): Promise<string> {
  const h = await sha256(`purser:replacement:1:${original}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** A DER value: its tag, its length and its parts. */
const der = (tag: number, ...parts: Uint8Array[]): Uint8Array => {
  const n = parts.reduce((a, p) => a + p.length, 0), len = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255], out = new Uint8Array(1 + len.length + n);
  out.set([tag, ...len]);
  let at = 1 + len.length;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
/** A DER integer above zero: no zeros in front but the one that keeps it above zero. */
const derInt = (b: Uint8Array): Uint8Array => { const v = b.slice(Math.max(0, b.findIndex((x) => x !== 0))); return der(2, v[0]! & 0x80 ? Uint8Array.of(0) : new Uint8Array(), v); };
const fromHex = (h: string) => Uint8Array.from(h.match(/../g)!, (x) => parseInt(x, 16));
/** What stands before a P-256 point, and the algorithm of an RSA key (rsaEncryption, no parameters). */
const P256_SPKI = fromHex("3059301306072a8648ce3d020106082a8648ce3d03010703420004"), RSA_ALG = fromHex("300d06092a864886f70d0101010500");

/** The SHA-256 of an enrolled key's SPKI, as src/passkey/ledger.ts spkiSha256OfCose has it, without Node; null for a kind nobody enrols. Written out here: no key is imported for it, so none is made exportable. */
export async function spkiOf(cose: string): Promise<string | null> {
  const { isoBase64URL, isoCBOR } = await import("@simplewebauthn/server/helpers");
  const k = isoCBOR.decodeFirst<Map<number, unknown>>(new Uint8Array(isoBase64URL.toBuffer(cose))), kty = k.get(1);
  const hash = async (spki: Uint8Array) => hex(await crypto.subtle.digest("SHA-256", new Uint8Array(spki)));
  if (kty === 2) {
    const x = k.get(-2), y = k.get(-3);
    return x instanceof Uint8Array && y instanceof Uint8Array && x.length === 32 && y.length === 32 ? hash(Uint8Array.of(...P256_SPKI, ...x, ...y)) : null;
  }
  if (kty === 3) {
    const n = k.get(-1), e = k.get(-2);
    return n instanceof Uint8Array && e instanceof Uint8Array && n.length > 0 && n.length <= 1024 && e.length > 0 ? hash(der(0x30, RSA_ALG, der(3, Uint8Array.of(0), der(0x30, derInt(n), derInt(e))))) : null;
  }
  if (kty !== 7) return null;
  const { mlDsaKeyOf, mlDsaSpki } = await import("../../src/passkey/mlDsa.js"), ml = mlDsaKeyOf(k);
  return ml instanceof Error ? null : hash(mlDsaSpki(ml));
}

/** The most keys one list may name. */
const KEYS_MAX = 60;
/** A company's keys, made known by its engine: each vouch is checked against a key that counts already. Why not, or null. Never throws. */
export async function learnKeys(a: { company: string; keys: CompanyKey[] }, o: { memory: ProofMemory; now: Date; hosts?: readonly string[] }): Promise<string | null> {
  try {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(a.company) || !Array.isArray(a.keys) || !a.keys.length || a.keys.length > KEYS_MAX) return "not a company's list of keys";
    const hosts = o.hosts ?? OUR_HOSTS, at = o.now.getTime(), counting = new Map((await o.memory.counting(a.company, at)).map((k) => [k.credential_id, k.public_key]));
    const keys: Learn["keys"] = [];
    for (const k of a.keys) {
      if (typeof k.credential_id !== "string" || k.credential_id.length > 1400 || typeof k.public_key !== "string" || k.public_key.length > 8000) return "a key could not be read";
      const spki = await spkiOf(k.public_key);
      if (!spki) return "the gateway cannot check this kind of passkey";
      const by = k.vouch, pub = by && by.by !== k.credential_id ? counting.get(by.by) : undefined;
      let vouched = false;
      if (by && pub && hosts.includes(by.rp_id) && by.origin === `https://${by.rp_id}`) {
        const key = await keyOf(pub);
        vouched = !!key && (await verifyAssertion(by.assertion, key, { challenge: await approvalChallengeOf(await sha256(vouchText(k.credential_id, spki))), origin: by.origin, rpId: by.rp_id, lastCounter: 0 })).ok;
      }
      keys.push({ credential_id: k.credential_id, public_key: k.public_key, vouched });
    }
    return await o.memory.learn({ company: a.company, at, keys });
  } catch { return "the list of keys could not be read"; }
}

/** An enrolled COSE key as this Worker's verifier takes it (ES256, RS256 or ML-DSA), or null for any other kind of key. */
async function keyOf(cose: string): Promise<PublicKeyXY | OtherKey | null> {
  const { isoBase64URL, isoCBOR } = await import("@simplewebauthn/server/helpers");
  const bytes = new Uint8Array(isoBase64URL.toBuffer(cose)), k = isoCBOR.decodeFirst<Map<number, unknown>>(bytes);
  const b64 = (v: Uint8Array) => isoBase64URL.fromBuffer(new Uint8Array(v)), kty = k.get(1), alg = k.get(3);
  if (kty === 2 && alg === -7 && k.get(-1) === 1) {
    const x = k.get(-2), y = k.get(-3);
    return x instanceof Uint8Array && y instanceof Uint8Array ? { x: b64(x), y: b64(y) } : null;
  }
  if (kty === 3 && alg === -257) {
    const n = k.get(-1), e = k.get(-2);
    if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array)) return null;
    const rsa = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    return { cose: bytes, holds: async (sig, signed) => crypto.subtle.verify(rsa, await crypto.subtle.importKey("jwk", { kty: "RSA", n: b64(n), e: b64(e), ext: true }, rsa, false, ["verify"]), sig, signed) };
  }
  if (kty === 7) {
    const { loadPasskeyMlDsa, mlDsaKeyOf, mlDsaVerifies } = await import("../../src/passkey/mlDsa.js");
    const ml = mlDsaKeyOf(k);
    return ml instanceof Error ? null : { cose: null, holds: async (sig, signed) => await loadPasskeyMlDsa() && mlDsaVerifies(ml, signed, sig) };
  }
  return null;
}

async function signatureRefusal(s: ProofSignature, approval: string, hosts: readonly string[]): Promise<string | null> {
  if (s.batch) {
    if (await hashOf(s.batch) !== s.terms_sha256) return "the batch's terms are not the signed ones";
    const lines = (Array.isArray(s.batch.lines) ? s.batch.lines : []) as J[];
    if (approval !== s.terms_sha256 && !lines.some((l) => l && l.terms_sha256 === approval)) return "the signed batch does not hold this payment";
  } else if (s.terms_sha256 !== approval) return "the signature is over other terms";
  const k = s.key;
  if (!hosts.includes(k.rp_id) || k.origin !== `https://${k.rp_id}`) return "the passkey belongs to another address";
  const key = await keyOf(k.public_key);
  if (!key) return "the gateway cannot check this kind of passkey";
  const v = await verifyAssertion(s.assertion, key, { challenge: await approvalChallengeOf(s.terms_sha256), origin: k.origin, rpId: k.rp_id, lastCounter: 0, confirmed: true });
  return v.ok ? null : `the passkey signature does not hold (${v.why})`;
}

/** How many hundredths an amount without a signature counts for; what cannot be read counts as too much. */
export const hundredths = (amount: unknown, currency: unknown): number => {
  const u = unitsOf(amount, currency);
  return u === null ? Infinity : Math.round(u * 100 / 10 ** (minorUnits(String(currency)) ?? 2));
};

export interface BatchAtBank { metadata?: { approval_sha256?: unknown } | null; items: unknown }

/** The memory did not answer: it says nothing about the proof, which was found good up to there. */
export class MemoryDown extends Error { constructor(why: string) { super(why); this.name = "MemoryDown"; } }

/** Why the proof does not carry this call, or null. Never throws; anything that cannot be read is a refusal. */
export async function proofRefusal(r: { path: string; body?: unknown }, proof: PaymentProof, o: { memory: Pick<ProofMemory, "seen">; now: Date; batchAtBank: () => Promise<BatchAtBank>; hosts?: readonly string[] }): Promise<string | null> {
  let ask: SeenAsk;
  try {
    if (JSON.stringify(proof).length > PROOF_MAX) return "the proof is too large";
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(proof.company)) return "the proof names no company";
    const own = await hashOf(proof.terms), submit = /^\/batch_transfers\/([^/]+)\/submit$/.exec(r.path);
    let approval: string, requestId: string, moves: SeenAsk["moves"];
    if (submit) {
      const lines = (Array.isArray(proof.terms.lines) ? proof.terms.lines : []) as { terms?: J; terms_sha256?: string }[];
      for (const l of lines) if (await hashOf(l.terms) !== l.terms_sha256) return "a line of the batch is not what its hash says";
      const at = await o.batchAtBank();
      if (at.metadata?.approval_sha256 !== own) return "the batch at the bank does not carry the signed hash";
      const next = new Map<string, string>();
      for (const l of lines) next.set(String(l.terms?.transfer_request_id), await replacementId(String(l.terms?.transfer_request_id)));
      const no = batchRefusal(at.items, proof.terms, (id) => next.get(id) ?? "");
      if (no) return no;
      if (!proof.signature) return "a batch needs the passkey signature";
      approval = own; requestId = submit[1]!;
      moves = (at.items as { request_id: unknown; transfer_draft: J }[]).map((i) => ({ request_id: String(i.request_id), cents: hundredths(i.transfer_draft.transfer_amount, i.transfer_draft.transfer_currency) }));
    } else {
      const b = (r.body ?? {}) as J;
      approval = String((b.metadata as J | undefined)?.approval_sha256); requestId = String(b.request_id);
      if (approval !== own) return "the terms do not hash to the call's approval";
      const next = await replacementId(String(proof.terms.transfer_request_id));
      const no = callRefusal(r.path, b, proof.terms, () => next);
      if (no) return no;
      moves = [{ request_id: requestId, cents: r.path === "/fx/conversions/create" ? hundredths(b.buy_amount, b.buy_currency) : hundredths(b.transfer_amount, b.transfer_currency) }];
    }
    const converts = r.path === "/fx/conversions/create";
    let alone = 0;
    if (proof.signature) {
      const no = await signatureRefusal(proof.signature, approval, o.hosts ?? OUR_HOSTS);
      if (no) return no;
    } else {
      // The money this call moves, not only what the terms say of the bill: a conversion is judged by what it buys.
      const b = (r.body ?? {}) as J;
      if (converts && proof.terms.kind === "fx_conversion") return "a conversion on its own needs the passkey signature";
      if (!(hundredths(proof.terms.amount, proof.terms.currency) <= ALONE_MAX)) return "above the gateway's own limit a payment needs the passkey signature";
      alone = converts ? hundredths(b.buy_amount, b.buy_currency) : hundredths(proof.terms.amount, proof.terms.currency);
      if (!(alone <= ALONE_MAX)) return "above the gateway's own limit a conversion needs the passkey signature";
    }
    const k = proof.signature?.key, record = proof.record ? await readRecord(proof.record) : undefined;
    if (record && "why" in record) return `${RECORD_REFUSED}: ${record.why}`;
    ask = { company: proof.company, request_id: requestId, approval, day: o.now.toISOString().slice(0, 10), alone_cents: alone, what: converts ? "conversion" : "transfer", at: o.now.getTime(), moves, ...(record ? { record } : {}), key: k ? { credential_id: k.credential_id, public_key: k.public_key } : null };
  } catch {
    return "the proof could not be read";
  }
  // Apart from what is read above: a memory that fails is no fault of the payment, which would be closed for it and signed again.
  try { return await o.memory.seen(ask); } catch (e) { throw new MemoryDown(e instanceof Error ? e.message.slice(0, 200) : "unknown"); }
}

/** The part of a Durable Object's SQLite the memory uses. */
export interface Sql { exec(q: string, ...a: unknown[]): { toArray(): Record<string, unknown>[] } }

/** The memory over a Durable Object's own SQLite: one object, so two calls never pass each other. */
export class ProofLedger {
  constructor(private readonly sql: Sql) {
    sql.exec("CREATE TABLE IF NOT EXISTS awx_proof_keys (company TEXT NOT NULL, credential_id TEXT NOT NULL, public_key TEXT NOT NULL, first_seen TEXT NOT NULL, PRIMARY KEY (company, credential_id))");
    sql.exec("CREATE TABLE IF NOT EXISTS awx_proof_calls (request_id TEXT PRIMARY KEY, company TEXT NOT NULL, approval TEXT NOT NULL, day TEXT NOT NULL, alone_cents INTEGER NOT NULL, what TEXT NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS awx_proof_calls_day ON awx_proof_calls (company, day)");
    // From when a key counts (ms). A key of awx_proof_keys without a row here is from before this was kept: it counts.
    sql.exec("CREATE TABLE IF NOT EXISTS awx_proof_key_from (company TEXT NOT NULL, credential_id TEXT NOT NULL, counts_from INTEGER NOT NULL, PRIMARY KEY (company, credential_id))");
    // The companies whose list of keys was taken (ms): only the first list counts as it comes.
    sql.exec("CREATE TABLE IF NOT EXISTS awx_proof_listed (company TEXT PRIMARY KEY, at INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS awx_proof_moves (request_id TEXT PRIMARY KEY, company TEXT NOT NULL, day TEXT NOT NULL, cents INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS awx_proof_heads (company TEXT PRIMARY KEY, n INTEGER NOT NULL, id TEXT NOT NULL, ed TEXT NOT NULL, pq TEXT, accepted INTEGER NOT NULL DEFAULT 0)");
    // Every time a person accepted a new line of a company (./awxHead.ts 4): who, why, and what was kept until then.
    sql.exec("CREATE TABLE IF NOT EXISTS awx_proof_accepts (company TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, reason TEXT NOT NULL, n INTEGER NOT NULL, id TEXT NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS awx_proof_moves_day ON awx_proof_moves (day, company)");
  }
  private rows<T>(q: string, ...a: unknown[]): T[] { return this.sql.exec(q, ...a).toArray() as T[]; }
  private keysOf(company: string): KeyRow[] {
    return this.rows<KeyRow>("SELECT k.company, k.credential_id, k.public_key, k.first_seen, f.counts_from FROM awx_proof_keys k LEFT JOIN awx_proof_key_from f ON f.company = k.company AND f.credential_id = k.credential_id WHERE k.company = ?", company);
  }
  private listedAt(company: string): number | null { return this.rows<{ at: number }>("SELECT at FROM awx_proof_listed WHERE company = ?", company)[0]?.at ?? null; }
  private addKey(company: string, k: { credential_id: string; public_key: string }, at: number, from: number): void {
    this.sql.exec("INSERT INTO awx_proof_keys (company, credential_id, public_key, first_seen) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", company, k.credential_id, k.public_key, new Date(at).toISOString().slice(0, 10));
    this.sql.exec("INSERT INTO awx_proof_key_from (company, credential_id, counts_from) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", company, k.credential_id, from);
  }
  /** What this memory holds about one call (ProofQuestion), for the memory that takes its place. The day's moves of every company: the ceiling over all of them goes on too. */
  known(q: ProofQuestion): Carried {
    return {
      calls: this.rows("SELECT request_id, company, approval, day, alone_cents, what FROM awx_proof_calls WHERE request_id = ? OR (company = ? AND day = ?)", q.request_id, q.company, q.day),
      keys: this.keysOf(q.company), listed: this.listedAt(q.company), head: this.headOf(q.company),
      moves: this.rows("SELECT request_id, company, day, cents FROM awx_proof_moves WHERE day = ?", q.day),
    };
  }
  /** Takes over what an older memory held; a row this one has already stays as it is. */
  take(c: Carried): void {
    for (const k of c.keys) {
      this.sql.exec("INSERT INTO awx_proof_keys (company, credential_id, public_key, first_seen) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", k.company, k.credential_id, k.public_key, k.first_seen);
      // Known to the older one from before this was kept: it counts here as it did there.
      this.sql.exec("INSERT INTO awx_proof_key_from (company, credential_id, counts_from) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", k.company, k.credential_id, k.counts_from ?? 0);
      if (c.listed !== null) this.sql.exec("INSERT INTO awx_proof_listed (company, at) VALUES (?, ?) ON CONFLICT DO NOTHING", k.company, c.listed);
    }
    for (const r of c.calls) this.sql.exec("INSERT INTO awx_proof_calls (request_id, company, approval, day, alone_cents, what) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", r.request_id, r.company, r.approval, r.day, r.alone_cents, r.what);
    if (c.head) this.sql.exec("INSERT INTO awx_proof_heads (company, n, id, ed, pq, accepted) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", c.head.company, c.head.n, c.head.id, c.head.ed, c.head.pq, c.head.accepted);
    for (const m of c.moves) this.sql.exec("INSERT INTO awx_proof_moves (request_id, company, day, cents) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", m.request_id, m.company, m.day, m.cents);
  }
  headOf(company: string): HeadRow | null { return this.rows<HeadRow>("SELECT company, n, id, ed, pq, accepted FROM awx_proof_heads WHERE company = ?", company)[0] ?? null; }
  acceptRecord(a: AcceptRecord): string | null {
    const was = this.headOf(a.company);
    if (!was) return "the gateway has seen no record of this company: there is nothing to accept";
    if (was.accepted) return "a new line of this company was accepted already, and no payment came since";
    if (was.n !== a.kept) return `the gateway has seen checkpoint ${was.n} of this company, not ${a.kept}: look again before you accept`;
    this.sql.exec("INSERT INTO awx_proof_accepts (company, at, by, reason, n, id) VALUES (?, ?, ?, ?, ?, ?)", a.company, a.at, a.by.slice(0, 120), a.reason.slice(0, 300), was.n, was.id);
    this.sql.exec("UPDATE awx_proof_heads SET accepted = 1 WHERE company = ?", a.company);
    return null;
  }
  counting(company: string, at: number): { credential_id: string; public_key: string }[] {
    return this.keysOf(company).filter((k) => (k.counts_from ?? 0) <= at).map(({ credential_id, public_key }) => ({ credential_id, public_key }));
  }
  learn(a: Learn): string | null {
    const had = new Map(this.keysOf(a.company).map((k) => [k.credential_id, k]));
    if (a.keys.some((k) => { const was = had.get(k.credential_id); return was && was.public_key !== k.public_key; })) return "this passkey's id came with another public key before";
    const first = this.listedAt(a.company) === null;
    for (const k of a.keys) {
      const was = had.get(k.credential_id);
      if (!was) this.addKey(a.company, k, a.at, first || k.vouched ? a.at : a.at + KEY_WAIT_MS);
      // A vouch only ever brings the moment forward, and a first list lets in what waited because the list was late.
      else if ((was.counts_from ?? 0) > a.at && (first || k.vouched)) this.sql.exec("UPDATE awx_proof_key_from SET counts_from = ? WHERE company = ? AND credential_id = ?", a.at, a.company, k.credential_id);
    }
    if (first) this.sql.exec("INSERT INTO awx_proof_listed (company, at) VALUES (?, ?) ON CONFLICT DO NOTHING", a.company, a.at);
    return null;
  }
  seen(a: SeenAsk): string | null {
    const before = this.sql.exec("SELECT company, approval FROM awx_proof_calls WHERE request_id = ?", a.request_id).toArray()[0];
    if (before && (before.company !== a.company || before.approval !== a.approval)) return "this request_id was used for another approval";
    const kept = this.headOf(a.company);
    if (kept && !a.record) return `${RECORD_REFUSED}: the call does not show it`;
    const head = a.record ? headAfter(kept, a.record, a.company) : null;
    if (head && "why" in head) return `${RECORD_REFUSED}: ${head.why}${head.moved ? "; it is asked for again" : ""}`;
    if (a.key) {
      const all = this.keysOf(a.company), k = all.find((x) => x.credential_id === a.key!.credential_id);
      if (k && k.public_key !== a.key.public_key) return "this passkey's id came with another public key before";
      const from = k ? k.counts_from ?? 0 : this.listedAt(a.company) !== null ? a.at + KEY_WAIT_MS : a.at;
      if (!k) this.addKey(a.company, a.key, a.at, from);
      if (from > a.at) return `${KEY_NEW}: it counts from ${new Date(from).toISOString()}, or once a passkey that counts signs for it`;
    }
    if (!before && a.alone_cents > 0) {
      const used = Number(this.sql.exec("SELECT COALESCE(SUM(alone_cents), 0) AS n FROM awx_proof_calls WHERE company = ? AND day = ? AND what = ?", a.company, a.day, a.what).toArray()[0]!.n);
      if (used + a.alone_cents > ALONE_DAY) return "the gateway's own day limit without a signature is reached";
    }
    // Signed or not: what this call adds to the day. A request_id that was let through before adds nothing.
    const fresh = a.moves.filter((m) => !this.rows("SELECT 1 FROM awx_proof_moves WHERE request_id = ?", m.request_id).length), more = fresh.reduce((n, m) => n + m.cents, 0);
    if (more > 0) {
      const sum = (where: string, ...p: unknown[]) => Number(this.rows<{ n: number }>(`SELECT COALESCE(SUM(cents), 0) AS n FROM awx_proof_moves WHERE day = ?${where}`, a.day, ...p)[0]!.n);
      if (!(sum(" AND company = ?", a.company) + more <= GATEWAY_COMPANY_DAY)) return "the most this company moves through the gateway in a day is reached";
      if (!(sum("") + more <= GATEWAY_ALL_DAY)) return "the most the gateway moves in a day is reached";
    } else if (!(more === 0)) return "the amount could not be read";
    if (head) this.sql.exec("INSERT INTO awx_proof_heads (company, n, id, ed, pq, accepted) VALUES (?, ?, ?, ?, ?, 0) ON CONFLICT(company) DO UPDATE SET n = excluded.n, id = excluded.id, ed = excluded.ed, pq = excluded.pq, accepted = 0", head.company, head.n, head.id, head.ed, head.pq);
    for (const m of fresh) this.sql.exec("INSERT INTO awx_proof_moves (request_id, company, day, cents) VALUES (?, ?, ?, ?)", m.request_id, a.company, a.day, m.cents);
    this.sql.exec("INSERT INTO awx_proof_calls (request_id, company, approval, day, alone_cents, what) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", a.request_id, a.company, a.approval, a.day, a.alone_cents, a.what);
    return null;
  }
}

/** The older memory, as the new Worker reaches it. */
export interface OldMemory { known(q: ProofQuestion): Promise<Carried> }

/**
 * The memory of the gateway's own Worker: the older one is asked first and what it held is taken over, so a request_id, a
 * key or a day's sum from before the move counts as if it had always been here. No answer: nothing is sent, nothing learnt.
 */
export function withOld(ledger: ProofLedger, old: OldMemory | undefined): ProofMemory {
  const ask = async (q: ProofQuestion): Promise<string | null> => {
    if (!old) return null;
    try { ledger.take(await old.known(q)); return null; } catch { return "what the gateway let through before could not be asked; nothing is sent"; }
  };
  const day = (at: number) => new Date(at).toISOString().slice(0, 10);
  return {
    seen: async (a) => { const no = await ask({ company: a.company, request_id: a.request_id, day: a.day }); if (no) throw new Error(no); return ledger.seen(a); },
    counting: async (company, at) => { const no = await ask({ company, request_id: "", day: day(at) }); if (no) throw new Error(no); return ledger.counting(company, at); },
    learn: async (a) => await ask({ company: a.company, request_id: "", day: day(a.at) }) ?? ledger.learn(a),
    record: async (company, at) => { const no = await ask({ company, request_id: "", day: day(at) }); if (no) throw new Error(no); return ledger.headOf(company)?.n ?? null; },
    acceptRecord: async (a) => await ask({ company: a.company, request_id: "", day: day(a.at) }) ?? ledger.acceptRecord(a),
  };
}

/** The memory in a Durable Object, by RPC: the object keeps it as one, so two calls never pass each other. */
export interface MemoryStub {
  /** The one question an object of the version before answers. */
  awxProofSeen?(a: SeenAsk): Promise<string | null>;
  awxProof<K extends keyof ProofMemory>(what: K, ...a: Parameters<ProofMemory[K]>): Promise<Awaited<ReturnType<ProofMemory[K]>>>;
}
/** Cloudflare's words for a method the object does not have: during a deploy a Worker and its object can be of two versions, either way round. */
const notThere = (e: unknown): boolean => /does not implement/.test(e instanceof Error ? e.message : String(e));
export const remote = (stub: () => MemoryStub): ProofMemory => ({
  seen: async (a) => { try { return await stub().awxProof("seen", a); } catch (e) { const s = stub(); if (!notThere(e) || !s.awxProofSeen) throw e; return s.awxProofSeen(a); } },
  counting: async (company, at) => await stub().awxProof("counting", company, at),
  learn: async (a) => await stub().awxProof("learn", a),
  record: async (company, at) => await stub().awxProof("record", company, at),
  acceptRecord: async (a) => await stub().awxProof("acceptRecord", a),
});
/** The object's side of it. */
export async function answer(m: ProofMemory, what: string, a: unknown[]): Promise<unknown> {
  if (what === "seen") return m.seen(a[0] as SeenAsk);
  if (what === "counting") return m.counting(a[0] as string, a[1] as number);
  if (what === "learn") return m.learn(a[0] as Learn);
  if (what === "record") return m.record(a[0] as string, a[1] as number);
  if (what === "acceptRecord") return m.acceptRecord(a[0] as AcceptRecord);
  throw new Error("not a question for this memory");
}
