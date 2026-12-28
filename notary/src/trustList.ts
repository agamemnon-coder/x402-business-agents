// What an owner took back, as N1 hears it (docs/security/purser-os-hardening.md, 7 and 10): a list of the laptops reported
// lost and of the measurements (a release, a firmware value, a boot application) that were withdrawn. Purser signs it with
// its link keys, dates it and numbers it (src/notary/trustList.ts) and sends it at once when something is withdrawn and
// again every few minutes (POST /v1/trust-list, over the link where one is set).
//
// Switched on with NOTARY_TRUST_LIST=1. From then on this notary works only while it holds a list that is
//   signed     by Purser's pinned link keys, both of them (NOTARY_LINK_PURSER_KEYS), for this company (NOTARY_COMPANY);
//   recent     issued within NOTARY_TRUST_LIST_MAX_MINUTES (default 60), and not in the future;
//   the last   a lower number than one it took before is refused, also after a restart (it is kept on disk), and so is a
//              list that takes back a line of the one before it: trust that was withdrawn does not return by a list.
// No list, an old one or one that does not verify: it co-signs nothing, releases no bank-key share and relays nothing to
// a laptop, and says which of these it is. A list only takes trust away: nothing in it can allow anything.
import { createPublicKey, verify } from "node:crypto";
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { join } from "node:path";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { z } from "zod";
import { LINK_V, type PurserPin } from "./link.js";

export const TRUST_LIST_V = "purser.notary-trust-list/v1";
export const TRUST_LIST_FILE = "trust-list.json";
export const TRUST_LIST_MAX_MINUTES = 60;
const SKEW_MS = 5 * 60_000;
const HEX64 = /^[0-9a-f]{64}$/;

const Revocation = z.strictObject({ key_id: z.string().max(100), kind: z.enum(["notary", "vault", "device"]), device: z.string().regex(/^[a-z0-9-]{1,64}$/), company: z.string().max(80), revoked_at: z.string().max(40), report_sha256: z.string().regex(HEX64) });
const TrustList = z.strictObject({
  v: z.literal(TRUST_LIST_V), company: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/), number: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  issued_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/), revocations: z.array(Revocation).max(5_000), withdrawn: z.array(z.string().regex(HEX64)).max(2_000),
});
export type TrustList = z.infer<typeof TrustList>;
const Signed = z.strictObject({ list: z.string().max(250_000), sig: z.string().regex(/^[A-Za-z0-9_-]{86}$/), pq_sig: z.string().regex(/^[A-Za-z0-9_-]{4412}$/) });

export type Taken = { ok: true; number: number } | { ok: false; code: "trust_list_malformed" | "trust_list_signature" | "trust_list_company" | "trust_list_old" | "trust_list_back"; reason: string };

function signedByPurser(list: string, sig: string, pqSig: string, pin: PurserPin): boolean {
  const bytes = new TextEncoder().encode(`${TRUST_LIST_V}\u0000${list}`);
  try {
    return verify(null, bytes, createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: pin.ed25519 }, format: "jwk" }), Buffer.from(sig, "base64url"))
      && ml_dsa65.verify(Buffer.from(pqSig, "base64url"), bytes, Buffer.from(pin.ml_dsa_65, "base64url"), { context: new TextEncoder().encode(LINK_V) });
  } catch { return false; }
}

export interface TrustListHolder {
  /** Takes a signed list, or says why not. What it takes is on disk before it answers. */
  take(text: string): Taken;
  /** Why this notary may not work now; null while it holds a list that is recent. */
  refusal(): string | null;
  /** What the newest list says, however old it is: something withdrawn stays withdrawn. */
  revocations(): TrustList["revocations"];
  withdrawn(): readonly string[];
}

export function trustListHolder(o: { dir: string; pin: PurserPin; company: string; now: () => Date; maxMinutes?: number }): TrustListHolder {
  const path = join(o.dir, TRUST_LIST_FILE), maxMs = (o.maxMinutes ?? TRUST_LIST_MAX_MINUTES) * 60_000;
  let held: { text: string; list: TrustList } | null = null;
  const no = (code: Extract<Taken, { ok: false }>["code"], reason: string): Taken => ({ ok: false, code, reason });
  const read = (text: string): Extract<Taken, { ok: false }> | { ok: true; text: string; list: TrustList } => {
    let s: z.infer<typeof Signed>, list: TrustList;
    try { s = Signed.parse(JSON.parse(text)); } catch { return no("trust_list_malformed", "this is not a signed trust list") as Extract<Taken, { ok: false }>; }
    // The signature first: nothing in the list is read before both keys said it is Purser's.
    const pins = [o.pin, ...(o.pin.next ? [o.pin.next] : [])];
    if (!pins.some((p) => signedByPurser(s.list, s.sig, s.pq_sig, p))) return no("trust_list_signature", "the trust list is not signed by Purser's pinned keys (both are needed)") as Extract<Taken, { ok: false }>;
    try { list = TrustList.parse(JSON.parse(s.list)); } catch { return no("trust_list_malformed", "the signed trust list is malformed") as Extract<Taken, { ok: false }>; }
    if (list.company !== o.company) return no("trust_list_company", "the trust list is another company's") as Extract<Taken, { ok: false }>;
    return { ok: true, text, list };
  };
  if (existsSync(path)) {
    const kept = read(readFileSync(path, "utf8"));
    // A file that no longer verifies is not "no list yet": its number is what stops an old list, so a person looks.
    if (!kept.ok) throw new Error(`${path}: ${kept.reason}; a person checks the file before the notary starts`);
    held = kept;
  }
  const age = (l: TrustList) => o.now().getTime() - Date.parse(l.issued_at);
  return {
    take(text) {
      const r = read(text);
      if (!r.ok) return r;
      const { list } = r, a = age(list);
      if (a > maxMs) return no("trust_list_old", `the trust list was issued at ${list.issued_at}: older than ${maxMs / 60_000} minutes`);
      if (a < -SKEW_MS) return no("trust_list_old", "the trust list is dated in the future");
      if (held) {
        if (list.number < held.list.number) return no("trust_list_back", `list ${list.number} is older than list ${held.list.number}, which this notary already took`);
        if (list.number === held.list.number) return r.text === held.text ? { ok: true, number: list.number } : no("trust_list_back", `another list ${list.number} was already taken`);
        const has = new Set([...list.withdrawn, ...list.revocations.map((x) => `${x.kind} ${x.key_id} ${x.device}`)]);
        const gone = [...held.list.withdrawn, ...held.list.revocations.map((x) => `${x.kind} ${x.key_id} ${x.device}`)].filter((x) => !has.has(x));
        if (gone.length) return no("trust_list_back", `list ${list.number} leaves out ${gone.length} line(s) of list ${held.list.number}: what was withdrawn stays withdrawn`);
      }
      const fd = openSync(`${path}.part`, "w", 0o600);
      try { writeSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
      renameSync(`${path}.part`, path);
      held = { text, list };
      return { ok: true, number: list.number };
    },
    refusal() {
      if (!held) return "this notary has no trust list from Purser yet: it works only with one";
      const a = age(held.list);
      if (a > maxMs) return `this notary's trust list ${held.list.number} was issued at ${held.list.issued_at}, over ${maxMs / 60_000} minutes ago: it waits for a new one`;
      return a < -SKEW_MS ? `this notary's trust list ${held.list.number} is dated in the future: its clock or Purser's is wrong` : null;
    },
    revocations: () => held?.list.revocations ?? [],
    withdrawn: () => held?.list.withdrawn ?? [],
  };
}

/** From the notary's environment; undefined while NOTARY_TRUST_LIST is not set. Half a configuration stops the start. */
export function trustListFrom(env: NodeJS.ProcessEnv, dir: string, pin: PurserPin | undefined, now: () => Date, role = "owner"): TrustListHolder | undefined {
  if (env.NOTARY_TRUST_LIST === undefined || env.NOTARY_TRUST_LIST === "0") return undefined;
  if (env.NOTARY_TRUST_LIST !== "1") throw new Error("NOTARY_TRUST_LIST is 1 or 0");
  if (role !== "owner") throw new Error("NOTARY_TRUST_LIST is for the owner's notary: a partner's notary keeps no list");
  if (!pin) throw new Error("NOTARY_TRUST_LIST needs NOTARY_LINK_PURSER_KEYS: the keys that sign the list");
  const company = env.NOTARY_COMPANY ?? "";
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(company)) throw new Error("NOTARY_TRUST_LIST needs NOTARY_COMPANY");
  const m = env.NOTARY_TRUST_LIST_MAX_MINUTES ?? String(TRUST_LIST_MAX_MINUTES);
  if (!/^\d{1,4}$/.test(m) || Number(m) < 5 || Number(m) > 1440) throw new Error("NOTARY_TRUST_LIST_MAX_MINUTES is 5 to 1440");
  return trustListHolder({ dir, pin, company, now, maxMinutes: Number(m) });
}
