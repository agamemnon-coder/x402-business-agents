// The approval keys a company's key log says can approve, replayed from its entries in order (docs/security/
// key-transparency.md). Pure: no database, no clock. Each entry is checked against what the log said before it:
//   - entry n has seq n and the log's own id;
//   - an enrolment's fingerprint is SHA-256 of the SPKI it carries, and its COSE key is the same key (keyCheck);
//   - first_key only as entry 0; adopted only in the log's first run of entries (first_key, then adopted ones);
//   - approver_key: the signing key is in the log, its own enrolment valid, active and past its not_before at that
//     moment, and its WebAuthn assertion (user verified) verifies over endorsementHash (an enrolment) or revocationHash
//     (a revocation) with the key the log holds for it (assertionCheck), never one from the database;
//   - operator: one of the named ways, an enrolment with its not_before (its cooling-off);
//   - a credential is enrolled once; a replacement or revocation names a key active in the log with its fingerprint.
// An enrolment that fails a check enrols a key that approves nothing (problem says why); a revocation is applied
// even when its authorisation is wrong (it only takes power away), and the problem is still reported.

import { endorsementHash, OPERATOR_ENROLMENTS, OPERATOR_REVOCATIONS, revocationHash, spkiFingerprint, type KeyLogEntry, type LoggedAssertion, type LoggedKey } from "./entry.js";

export interface KeyState {
  credential_id: string;
  fingerprint: string;
  algorithm: string;
  key_type: string;
  key: LoggedKey | null;
  /** The entry that enrolled it (seq), when, and how it was authorised. */
  enrolled_seq: number;
  enrolled_at: string;
  authorised: "first_key" | "approver_key" | "operator";
  how: string | null;
  by: string | null;
  not_before: string | null;
  status: "active" | "revoked";
  revoked_seq: number | null;
  revoked_at: string | null;
  /** Why its enrolment does not count; null when it does. */
  problem: string | null;
}

export interface Replay {
  keys: Map<string, KeyState>;
  /** Every entry that failed a check, in order. */
  problems: { seq: number; problem: string }[];
}

export interface ReplayChecks {
  logId: string;
  /** Whether `assertion` is a user-verified WebAuthn signature over `hash` by `key` (the log's own copy). */
  assertionCheck(assertion: LoggedAssertion, hash: string, key: LoggedKey & { credential_id: string }): string | null;
  /** Why the entry's COSE key is not the key its SPKI describes; null when it is (the SDK skips this: it reads SPKI only). */
  keyCheck?(key: LoggedKey, fingerprint: string): string | null;
}

const after = (a: string, b: string) => Date.parse(a) >= Date.parse(b);

/** Replays the entries (in log order) and answers each key's state and every problem found. */
export function replayKeyLog(entries: readonly KeyLogEntry[], c: ReplayChecks): Replay {
  const keys = new Map<string, KeyState>();
  const problems: { seq: number; problem: string }[] = [];
  let genesis = true;
  entries.forEach((e, i) => {
    const flag = (problem: string) => { problems.push({ seq: i, problem }); return problem; };
    if (e.seq !== i) { flag(`entry ${i} says it is entry ${e.seq}`); genesis = false; return; }
    if (e.log !== c.logId) { flag(`entry ${i} is another log's`); genesis = false; return; }
    const auth = e.authorised_by;
    const signer = auth.kind === "approver_key" ? keys.get(auth.credential_id) : undefined;
    /** Why the approver key's signature over `hash` does not stand, or null. */
    const approverProblem = (hash: string): string | null => {
      if (auth.kind !== "approver_key") return null;
      if (!signer) return "it is signed by a key that is not in the log";
      if (signer.credential_id === e.credential_id) return "a key cannot vouch for itself";
      if (signer.problem) return `it is signed by a key whose own enrolment does not count (${signer.problem})`;
      if (signer.status !== "active") return "it is signed by a key the log had revoked";
      if (signer.fingerprint !== auth.fingerprint) return "it names the signing key with another fingerprint than the log's";
      if (signer.not_before && !after(e.at, signer.not_before)) return "it is signed by a key still in its cooling-off";
      if (!signer.key) return "the signing key's public key is not in the log";
      const why = c.assertionCheck(auth.assertion, hash, { ...signer.key, credential_id: signer.credential_id });
      return why ? `the signature for it does not verify (${why})` : null;
    };
    if (e.event === "enrol" || e.event === "replace") {
      let problem: string | null;
      if (keys.has(e.credential_id)) problem = "this credential is enrolled twice";
      else if (!e.key) problem = "an enrolment without its key";
      else if (spkiFingerprint(e.key.spki) !== e.fingerprint) problem = "the fingerprint is not the SHA-256 of the key it carries";
      else problem = c.keyCheck?.(e.key, e.fingerprint) ?? null;
      if (!problem) {
        if (auth.kind === "first_key") problem = i === 0 ? null : "first_key is valid only as the log's first entry: any later key must be signed for by an active approval key";
        else if (auth.kind === "approver_key") problem = approverProblem(endorsementHash(e.credential_id, e.fingerprint));
        else if (!(OPERATOR_ENROLMENTS as readonly string[]).includes(auth.how)) problem = `"${auth.how}" does not enrol a key`;
        else if (auth.how === "adopted" && (!genesis || i === 0)) problem = "a key is adopted only in the log's first run of entries";
        else if (auth.how !== "adopted" && !e.not_before) problem = "a key enrolled on an operator's word needs its cooling-off (not_before)";
        else if (e.not_before && !after(e.not_before, e.at)) problem = "its cooling-off ends before it began";
      }
      if (e.event === "replace") {
        const old = e.replaces ? keys.get(e.replaces.credential_id) : undefined;
        if (!e.replaces) problem ??= "a replacement that names no key";
        else if (!old || old.status !== "active" || old.fingerprint !== e.replaces.fingerprint) problem ??= "a replacement of a key that is not active in the log";
        else if (!problem) { old.status = "revoked"; old.revoked_seq = i; old.revoked_at = e.at; }
      }
      if (problem) flag(`${e.credential_id.slice(0, 8)}: ${problem}`);
      keys.set(e.credential_id, {
        credential_id: e.credential_id, fingerprint: e.fingerprint, algorithm: e.algorithm, key_type: e.key_type, key: e.key ?? null,
        enrolled_seq: i, enrolled_at: e.at, authorised: auth.kind, how: auth.kind === "operator" ? auth.how : null,
        by: auth.kind === "operator" ? auth.by ?? null : auth.kind === "approver_key" ? auth.credential_id : null,
        not_before: e.not_before ?? null, status: "active", revoked_seq: null, revoked_at: null, problem,
      });
    } else {
      const k = keys.get(e.credential_id);
      if (!k || k.fingerprint !== e.fingerprint) flag(`${e.credential_id.slice(0, 8)}: a revocation of a key the log does not hold`);
      else if (k.status !== "active") flag(`${e.credential_id.slice(0, 8)}: revoked twice`);
      else {
        // Applied whatever its authorisation says: a revocation only takes power away.
        k.status = "revoked"; k.revoked_seq = i; k.revoked_at = e.at;
        let why: string | null = null;
        if (auth.kind === "approver_key") why = approverProblem(revocationHash(e.credential_id, e.fingerprint));
        else if (auth.kind === "first_key" || !(OPERATOR_REVOCATIONS as readonly string[]).includes(auth.how)) why = "this does not authorise a revocation";
        if (why) flag(`${e.credential_id.slice(0, 8)}: revoked, but ${why}`);
      }
    }
    genesis &&= auth.kind === "first_key" || (auth.kind === "operator" && auth.how === "adopted");
  });
  return { keys, problems };
}

/** Why `key` may not approve at `at` by the log (live: also not if the log revoked it since), or null when it may. */
export function keyStateRefusal(k: KeyState | undefined, o: { live: boolean; at: string }): string | null {
  if (!k) return "is not in the company's key log: a key written into the database without a logged enrolment approves nothing";
  if (k.problem) return `is in the key log, but its enrolment does not count (${k.problem})`;
  if (Date.parse(k.enrolled_at) > Date.parse(o.at)) return "signed before the key log enrolled it";
  if (k.not_before && Date.parse(o.at) < Date.parse(k.not_before)) return `was enrolled on an operator's word and approves nothing before ${k.not_before}`;
  if (k.status === "revoked" && (o.live || Date.parse(k.revoked_at!) <= Date.parse(o.at))) return "was revoked in the key log";
  return null;
}
