// Who may cosign Purser's head log, as a chain of signed versions (P14-009), anchored outside the file the way the
// notary policy is (src/notary/policyChain.ts). Before this, the cosigning witnesses were witnesses.json, a list anyone
// who could edit the file could change: drop a witness that saw a fork, or add one of their own. Now:
//
//   genesis   PURSER_WITNESS_GENESIS: the SHA-256 of the first version the owner adopted (outside the repository and
//             the store). Version 1 must hash to it and carry the signatures of `threshold` of its own signers.
//   change    version n+1 names version n's hash (`prev`), is one higher, and carries the signatures of `threshold` of
//             the signers version n pinned, so a new signer or witness comes in only by the keys already trusted.
//   revoke    a witness leaves by a revocation in the version that drops it: its vkey, from when, and why. Revocations
//             are only ever added (each version keeps every earlier one as it was), and a revoked key never comes back.
//             A cosignature by a revoked witness counts only when an independent time (Rekor, an RFC 3161 time-stamp)
//             shows its batch existed before the revocation, and the cosignature is dated before the revocation and not
//             before that time (src/witness/verify.ts): the key's own clock is never believed alone, since a leaked key
//             can backdate. A revocation is matched by key ID, so a witness re-keyed under its name keeps its new key.
//             A revocation's `from` is never after the version that carries it (a future date would keep a leaked key
//             counting until then).
//   quorum    how many of the current witnesses must cosign a head (at least one, at most the number listed).
//
// What is signed: SHA-256 of "purser/witness-list/v1\n" followed by the version's canonical JSON (RFC 8785, integers
// only), with Ed25519. Every field is read strictly (zod); a document with anything else is refused. What this does
// not stop: whoever holds `threshold` of the signing keys, or can change PURSER_WITNESS_GENESIS where the verifier runs.

import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "../lib/canonicalJson.js";
import { parseVkey, type Vkey } from "./tlog.js";

export const WITNESS_LIST_KIND = "purser/witness-list/v1";
const DOMAIN = `${WITNESS_LIST_KIND}\n`;
const B64URL = /^[A-Za-z0-9_-]+$/;
const HEX64 = /^[0-9a-f]{64}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const LABEL = /^[A-Za-z0-9_.-]{1,64}$/;

const witnessSchema = z.object({ label: z.string().regex(LABEL), url: z.string().regex(/^https:\/\/[^\s]+$/).max(300), vkey: z.string().min(8).max(4000) }).strict();
const revokedSchema = z.object({ label: z.string().regex(LABEL), vkey: z.string().min(8).max(4000), from: z.string().regex(ISO), reason: z.enum(["compromised", "retired", "unreachable"]) }).strict();
export const witnessListDocSchema = z.object({
  kind: z.literal(WITNESS_LIST_KIND),
  version: z.number().int().min(1).max(1_000_000),
  prev: z.string().regex(HEX64).nullable(),
  at: z.string().regex(ISO),
  witnesses: z.array(witnessSchema).max(20),
  revoked: z.array(revokedSchema).max(200),
  quorum: z.number().int().min(1).max(20),
  /** The Ed25519 keys (raw, base64url) that sign the NEXT version. */
  signers: z.array(z.object({ name: z.string().regex(LABEL), ed25519: z.string().regex(B64URL).length(43) }).strict()).min(1).max(5),
  threshold: z.number().int().min(1).max(5),
}).strict();
export type WitnessListDoc = z.infer<typeof witnessListDocSchema>;

const signedSchema = z.object({
  doc: witnessListDocSchema,
  sigs: z.array(z.object({ signer: z.string().regex(LABEL), sig: z.string().regex(B64URL).max(200) }).strict()).min(1).max(5),
}).strict();
export type SignedWitnessList = z.infer<typeof signedSchema>;
export const witnessChainSchema = z.object({ chain: z.array(signedSchema).min(1).max(10_000) }).strict();

export interface WitnessMembership {
  ok: boolean;
  version: number;
  /** The witnesses that may cosign now, their vkeys parsed. */
  witnesses: { label: string; url: string; vkey: Vkey }[];
  /** Every witness revoked so far, with the time from which its cosignatures no longer count. */
  revoked: { label: string; vkey: Vkey; from: string; reason: string }[];
  quorum: number;
  problems: string[];
}

const sha256 = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");
const bytesOf = (doc: WitnessListDoc) => Buffer.from(DOMAIN + canonicalJson(doc, "integers"), "utf8");
/** The hash a version is known by: the genesis pin is version 1's, and `prev` of each later version its predecessor's. */
export const witnessListHash = (doc: WitnessListDoc): string => sha256(bytesOf(doc));

const rawToKey = (raw: string): KeyObject => createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw }, format: "jwk" });
/** An Ed25519 private key's public half, raw and base64url, as `signers` pins it. */
export const ed25519Raw = (k: KeyObject): string => (createPublicKey(k).export({ format: "jwk" }) as { x: string }).x;

/** A version signed by the given keys (the owner's tool; tests). */
export function signWitnessList(doc: WitnessListDoc, keys: { name: string; key: KeyObject | string }[]): SignedWitnessList {
  const d = witnessListDocSchema.parse(doc);
  return { doc: d, sigs: keys.map((k) => ({ signer: k.name, sig: sign(null, bytesOf(d), typeof k.key === "string" ? createPrivateKey(k.key) : k.key).toString("base64url") })) };
}

/** How many distinct pinned signers signed `doc`; each name counted once, a signature by an unpinned name ignored. */
function signedBy(doc: WitnessListDoc, sigs: SignedWitnessList["sigs"], signers: WitnessListDoc["signers"]): number {
  const seen = new Set<string>();
  for (const s of sigs) {
    const pin = signers.find((x) => x.name === s.signer);
    if (!pin || seen.has(pin.name)) continue;
    let ok: boolean;
    try { ok = verify(null, bytesOf(doc), rawToKey(pin.ed25519), Buffer.from(s.sig, "base64url")); } catch { ok = false; }
    if (ok) seen.add(pin.name);
  }
  return seen.size;
}

const keyOf = (vkey: string) => { const v = parseVkey(vkey); return `${v.name}+${v.keyId.toString("hex")}`; };

/** The rules one version keeps on its own. */
function selfProblems(d: WitnessListDoc): string[] {
  const out: string[] = [];
  const names = new Set<string>();
  const labels = new Set<string>();
  for (const w of d.witnesses) {
    let k: string;
    try { k = keyOf(w.vkey); } catch (e) { out.push(`witness ${w.label}: ${(e as Error).message}`); continue; }
    if (names.has(k.split("+")[0]!) || labels.has(w.label)) out.push(`witness ${w.label}: listed twice`);
    names.add(k.split("+")[0]!); labels.add(w.label);
  }
  const gone = new Set<string>();
  for (const r of d.revoked) { try { gone.add(keyOf(r.vkey)); } catch (e) { out.push(`revoked ${r.label}: ${(e as Error).message}`); } }
  // A revocation takes effect no later than the version that carries it: a future `from` keeps a leaked key counting.
  for (const r of d.revoked) if (Date.parse(r.from) > Date.parse(d.at)) out.push(`revoked ${r.label}: from ${r.from}, after this version's date ${d.at} (a revocation cannot start in the future)`);
  for (const w of d.witnesses) { try { if (gone.has(keyOf(w.vkey))) out.push(`witness ${w.label}: its key was revoked and never comes back`); } catch { /* reported above */ } }
  if (d.quorum > d.witnesses.length) out.push(`a quorum of ${d.quorum} with ${d.witnesses.length} witness(es) listed`);
  if (d.threshold > d.signers.length) out.push(`a threshold of ${d.threshold} with ${d.signers.length} signer(s)`);
  if (new Set(d.signers.map((s) => s.name)).size !== d.signers.length || new Set(d.signers.map((s) => s.ed25519)).size !== d.signers.length) out.push("a signer is pinned twice");
  return out;
}

/** The whole chain checked from the genesis pin; the membership in force is its last version's. */
export function verifyWitnessChain(input: unknown, genesis: string): WitnessMembership {
  const fail = (problems: string[], version = 0): WitnessMembership => ({ ok: false, version, witnesses: [], revoked: [], quorum: 0, problems });
  if (!HEX64.test(genesis)) return fail(["PURSER_WITNESS_GENESIS is not a SHA-256 (64 lowercase hex)"]);
  const parsed = witnessChainSchema.safeParse(input);
  if (!parsed.success) return fail([`not a witness list chain: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`]);
  const chain = parsed.data.chain;
  let prev: WitnessListDoc | null = null;
  for (const [i, link] of chain.entries()) {
    const d = link.doc;
    const at = `version ${d.version}`;
    const own = selfProblems(d);
    if (own.length) return fail(own.map((p) => `${at}: ${p}`), d.version);
    if (prev === null) {
      if (d.version !== 1 || d.prev !== null) return fail([`${at}: the chain starts at version 1, with no prev`], d.version);
      if (witnessListHash(d) !== genesis) return fail([`${at}: does not hash to the genesis pin (PURSER_WITNESS_GENESIS)`], d.version);
      if (signedBy(d, link.sigs, d.signers) < d.threshold) return fail([`${at}: not signed by ${d.threshold} of its own signers`], d.version);
    } else {
      if (d.version !== prev.version + 1) return fail([`${at}: follows version ${prev.version}`], d.version);
      if (d.prev !== witnessListHash(prev)) return fail([`${at}: prev is not version ${prev.version}'s hash`], d.version);
      if (d.at < prev.at) return fail([`${at}: dated before version ${prev.version}`], d.version);
      if (signedBy(d, link.sigs, prev.signers) < prev.threshold) return fail([`${at}: not signed by ${prev.threshold} of the signers version ${prev.version} pinned`], d.version);
      const kept = canonicalJson(d.revoked.slice(0, prev.revoked.length), "integers") === canonicalJson(prev.revoked, "integers");
      if (!kept) return fail([`${at}: changes or drops a revocation of version ${prev.version} (revocations are only added)`], d.version);
      const now = new Set(d.witnesses.map((w) => keyOf(w.vkey)));
      const revokedNow = new Set(d.revoked.map((r) => keyOf(r.vkey)));
      for (const w of prev.witnesses) {
        const k = keyOf(w.vkey);
        if (!now.has(k) && !revokedNow.has(k)) return fail([`${at}: drops witness ${w.label} without revoking it`], d.version);
      }
      // A key retired or unreachable leaves from now on, keeping its past cosignatures; only a compromise may reach back.
      for (const r of d.revoked.slice(prev.revoked.length)) if (r.reason !== "compromised" && r.from < prev.at) return fail([`${at}: retires ${r.label} from before version ${prev.version} was made (only a compromise reaches back)`], d.version);
    }
    prev = d;
    if (i === chain.length - 1) {
      return {
        ok: true, version: d.version, quorum: d.quorum, problems: [],
        witnesses: d.witnesses.map((w) => ({ label: w.label, url: w.url, vkey: parseVkey(w.vkey) })),
        revoked: d.revoked.map((r) => ({ label: r.label, vkey: parseVkey(r.vkey), from: r.from, reason: r.reason })),
      };
    }
  }
  return fail(["an empty chain"]);
}

export interface LoadedWitnesses {
  witnesses: { label: string; url: string; vkey: Vkey }[];
  revoked: { label: string; vkey: Vkey; from: string; reason: string }[];
  quorum: number;
  /** The plain list of before (no genesis pin set): nothing signs it, and the command says so. */
  unsigned: boolean;
  version: number | null;
}

/**
 * The witnesses file as the witness command reads it: a signed chain ({"chain": [...]}) checked from `genesis`, or,
 * only while no genesis is pinned, the plain list of before (`readPlain`, src/witness/publish.ts readWitnessList).
 * With a pin, a plain list is refused: it would let whoever edits the file choose the witnesses again.
 */
export function loadWitnesses(text: string, genesis: string | undefined, readPlain: (text: string) => { label: string; url: string; vkey: Vkey }[]): LoadedWitnesses {
  const json = JSON.parse(text) as unknown;
  if (Array.isArray(json)) {
    if (genesis) throw new Error("PURSER_WITNESS_GENESIS is set: the witness list must be a signed chain ({\"chain\": [...]}), not a plain list");
    const plain = readPlain(text);
    return { witnesses: plain, revoked: [], quorum: 1, unsigned: true, version: null };
  }
  if (!genesis) throw new Error("a signed witness chain needs its genesis pin: set PURSER_WITNESS_GENESIS to the SHA-256 of version 1");
  const m = verifyWitnessChain(json, genesis);
  if (!m.ok) throw new Error(`the witness list does not verify: ${m.problems.join("; ")}`);
  return { witnesses: m.witnesses, revoked: m.revoked, quorum: m.quorum, unsigned: false, version: m.version };
}
