// P05-033: what an owner took back, told to the notaries at once (the notary's side: notary/src/trustList.ts). A list of
// the laptops reported lost and of the withdrawn measurements, from this ledger's own records, numbered (higher each
// time, never the same number twice), dated, and signed with Purser's link keys, Ed25519 and ML-DSA-65. A notary with
// NOTARY_TRUST_LIST=1 works only while its list is recent, so one that is cut off from this stops by itself.
//
// The laptops are enrolled, and reported lost, in Purser Cloud: its engine makes these lines from its own ledger (GET
// /v1/runner/taken-back) and the runner, which alone holds the link keys, puts its own beside them, signs and sends
// (cloudTakenBack). No answer from there, or one that is not whole: no list, so a notary stops within its hour.
//
// Sent when something is withdrawn and every TRUST_LIST_EVERY_MS: npm run notary -- trust-list [--watch].
import { sign as edSign } from "node:crypto";
import { z } from "zod";
import type { DB } from "../db/open.js";
import { pqSign } from "../audit/pq.js";
import { cloudJson, type CloudTarget } from "../cloudsync/client.js";
import { canonicalJson } from "../keylog/entry.js";
import type { NotaryTransport } from "./client.js";
import type { LinkIdentity } from "./link.js";
import { laptopsEnrolled, takenBack, type TakenBack } from "./takenBack.js";

export { takenBack };

export const TRUST_LIST_V = "purser.notary-trust-list/v1";
export const TRUST_LIST_PATH = "/v1/trust-list";
/** Well within the hour a notary takes a list for: several may be lost on the way before one stops. */
export const TRUST_LIST_EVERY_MS = 5 * 60_000;

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const Answer = z.object({
  enrolled: z.number().int().min(0),
  revocations: z.array(z.object({ key_id: z.string().max(100), kind: z.enum(["notary", "device"]), device: z.string().regex(/^[a-z0-9-]{1,64}$/), revoked_at: z.string().max(40), report_sha256: Hex64 })).max(5_000),
  withdrawn: z.array(Hex64).max(2_000),
});
/** What was taken back in Purser Cloud, read with the runner's own key. Throws when it cannot be read whole, or knows no laptop. */
export async function cloudTakenBack(t: CloudTarget, company: string): Promise<TakenBack> {
  const a = Answer.parse(await cloudJson(t, "GET", "/v1/runner/taken-back", undefined, "what was taken back"));
  if (!a.enrolled) throw new Error("no laptop is enrolled in Purser Cloud for this company: it does not know what was taken back");
  return { revocations: a.revocations.map((r) => ({ ...r, company })), withdrawn: a.withdrawn };
}
/** Both together, each line once: what either says was taken back is taken back. */
function joined(a: TakenBack, b: TakenBack): TakenBack {
  const seen = new Map([...a.revocations, ...b.revocations].map((r) => [`${r.kind} ${r.key_id} ${r.device}`, r]));
  return { revocations: [...seen].sort(([x], [y]) => (x < y ? -1 : 1)).map(([, r]) => r), withdrawn: [...new Set([...a.withdrawn, ...b.withdrawn])].sort() };
}

/**
 * Why this ledger may not speak for the company's laptops, or null. Lost reports and withdrawals are recorded where the
 * laptops are enrolled; a list from another ledger would say, freshly signed, that nothing was ever taken back.
 */
export const listRefusal = (db: DB): string | null => (laptopsEnrolled(db)
  ? null : "no laptop is enrolled on this ledger, so it does not know what was taken back: send the list from the ledger the laptops are enrolled on (KIT11_DB), or connect Purser Cloud, where they are (PURSER_CLOUD_URL, PURSER_CLOUD_KEY)");

/**
 * The next list for this company, signed. The number is on disk before the list exists, so none is ever used twice. It is
 * at least the time in seconds: a ledger put back from a backup counts on above what the notaries took, not below it.
 * `cloud`: what Purser Cloud says was taken back (cloudTakenBack), added to this ledger's own.
 */
export function nextTrustList(db: DB, company: string, me: LinkIdentity, now: Date, cloud: TakenBack | null = null): { number: number; text: string } {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(company)) throw new Error("the company's id is letters, digits, - and _");
  db.exec("CREATE TABLE IF NOT EXISTS notary_trust_lists (company TEXT PRIMARY KEY, number INTEGER NOT NULL, issued_at TEXT NOT NULL)");
  const { number, ...what } = db.transaction(() => {
    db.prepare("INSERT INTO notary_trust_lists (company, number, issued_at) VALUES (?, ?, ?) ON CONFLICT(company) DO UPDATE SET number = MAX(number + 1, excluded.number), issued_at = excluded.issued_at").run(company, Math.floor(now.getTime() / 1000), now.toISOString());
    return { ...(db.prepare("SELECT number FROM notary_trust_lists WHERE company = ?").get(company) as { number: number }), ...(cloud ? joined(takenBack(db, company), cloud) : takenBack(db, company)) };
  })();
  const list = canonicalJson({ v: TRUST_LIST_V, company, number, issued_at: now.toISOString(), ...what });
  const signed = `${TRUST_LIST_V}\u0000${list}`;
  return { number, text: JSON.stringify({ list, sig: edSign(null, Buffer.from(signed, "utf8"), me.ed).toString("base64url"), pq_sig: pqSign("notaryLink", signed, me.pq) }) };
}

/** One list to every notary; each answers for itself, and one that does not answer stops none of the others. */
export async function sendTrustList(send: NotaryTransport, bases: readonly string[], text: string): Promise<{ base: string; ok: boolean; reason: string | null }[]> {
  return Promise.all(bases.map(async (base) => {
    try {
      const r = await send(`${base}${TRUST_LIST_PATH}`, text);
      const b = (() => { try { return JSON.parse(r.text) as { reason?: unknown }; } catch { return {}; } })();
      return r.status === 200 ? { base, ok: true, reason: null } : { base, ok: false, reason: (typeof b.reason === "string" ? b.reason : `it answered ${r.status}`).slice(0, 200) };
    } catch (e) { return { base, ok: false, reason: `no answer: ${(e as Error).message}`.slice(0, 200) }; }
  }));
}
