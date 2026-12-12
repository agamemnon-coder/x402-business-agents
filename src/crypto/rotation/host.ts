// The host that runs the key-rotation schedule (docs/security/key-rotation.md#the-host-that-runs-the-schedule): what
// `npm run keys:rotate` does on a timer. It builds the engine's context from the owner's own configuration and calls
// runSchedule (./engine.ts): open rotations are resumed (a logged one is witnessed again), every due key a host can
// rotate alone is rotated, ended overlap windows are swept; keys that need a person (the CFO's ML-DSA leg, a notary
// key) are listed as waiting for them, never rotated without them.
//
// What the owner gives, never in the repository, a record or a log line:
//   PURSER_ROTATION_LOG_KEY / _FILE   the rotation log's Ed25519 key (PEM; a file outside the repository, mode 0600).
//                                     Its ML-DSA-65 half is derived from its seed under this log's own HKDF label, so the
//                                     log's heads are always hybrid: there is no Ed25519-only head to fall back to.
//   PURSER_ROTATION_WITNESSES         a JSON file: the pinned witnesses [{label, url, vkey}] (src/witness/publish.ts
//                                     readWitnessList: HTTPS only, every key pinned, nothing discovered).
//   PURSER_ROTATION_LOG_ORIGIN        optional: the log's origin prefix (C2SP: a schema-less URL); each company's log is
//                                     <prefix>/<its blinded log id>, so no company id is in what witnesses see.
//
// The host refuses to start (RotationHostError, the variable named, never the key) rather than run weaker:
//   - no log key, or a key that is not Ed25519, or a key file inside the repository or readable by others;
//   - ML-DSA not available here (the heads would have no post-quantum half);
//   - no witness list, fewer pinned witnesses than the strictest class's quorum, or no post-quantum (ML-DSA-44)
//     witness pinned while a class's policy asks for one: witnessing never falls back to classical-only cosigners;
//   - a pinned key that is not a witness's cosignature key;
//   - a company's log whose stored heads the configured key did not sign (another key, or a changed log): nothing
//     is appended to a log under a key its witnesses never saw.
//
// Every row and query carries the tenant id (the engine's). Nothing here pays or approves.

import { hkdfSync, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { ed25519Seed, mlDsaFromSeed, pqAvailable } from "../../audit/pq.js";
import type { DB } from "../../db/open.js";
import { ensurePqLegTables } from "../../passkey/pqLeg.js";
import { pqLegRotationAdapter } from "../../passkey/pqLegRotation.js";
import { WitnessError } from "../../witness/heads.js";
import { loadLogKey } from "../../witness/keys.js";
import { readWitnessList } from "../../witness/publish.js";
import { ed25519Raw, formatVkey, httpWitness, SIG_TYPE, type Vkey, type WitnessClient } from "../../witness/tlog.js";
import { dueKeys, ensureRotationTables, runSchedule, type ClassAdapter, type RotationContext, type RotationResult } from "./engine.js";
import { headRefusal, latestHead, trustOf, type RotationLogSigner } from "./log.js";
import { DAY_MS, KEY_CLASSES, POLICIES, type KeyClass, type RotationPolicy } from "./policy.js";

export const ROTATION_LOG_KEY_ENV = "PURSER_ROTATION_LOG_KEY";
export const ROTATION_LOG_KEY_FILE_ENV = "PURSER_ROTATION_LOG_KEY_FILE";
export const ROTATION_WITNESSES_ENV = "PURSER_ROTATION_WITNESSES";
export const ROTATION_ORIGIN_ENV = "PURSER_ROTATION_LOG_ORIGIN";
/** The default origin prefix: a name under Purser's own host, as the checkpoint-head log's (src/witness/keys.ts). */
export const DEFAULT_ROTATION_ORIGIN = "kit11.max-31b.workers.dev/key-rotations";
/** HKDF-SHA256 info for the rotation log's ML-DSA-65 half: its own label, so it is never another log's key. */
export const ROTATION_LOG_PQ_INFO = "purser/key-rotation-log/ml-dsa-65/v1";
const LOG_ID_SALT = "purser.key-rotation-log/v1";

export class RotationHostError extends Error {}

const Origin = z.string().max(200).regex(/^[a-z0-9.-]+(\/[A-Za-z0-9._-]+)*$/, "an origin is a host name and a path, with no scheme");
const Tenant = z.string().min(1).max(128).regex(/^[A-Za-z0-9_.:-]+$/, "a tenant id is letters, digits and _ . : -");

/**
 * A company's rotation log signer from the owner's log key: the Ed25519 key itself, its ML-DSA-65 half derived from its
 * seed (ROTATION_LOG_PQ_INFO), and the company's blinded log id (HKDF of the seed and the tenant id), so one key serves
 * every company on the host while each company's log has an origin of its own.
 */
export function rotationLogSigner(key: KeyObject, tenant: string, prefix: string = DEFAULT_ROTATION_ORIGIN): RotationLogSigner {
  const t = Tenant.parse(tenant);
  const base = Origin.parse(prefix);
  if (!pqAvailable()) throw new RotationHostError("the rotation log's heads are signed Ed25519 AND ML-DSA-65, and ML-DSA is not available here (@noble/post-quantum): refused, never Ed25519 alone");
  const seed = ed25519Seed(key);
  const logId = Buffer.from(hkdfSync("sha256", seed, LOG_ID_SALT, `log-id/${t}`, 16)).toString("hex");
  return { ed: key, pq: mlDsaFromSeed(seed, 65, ROTATION_LOG_PQ_INFO), logId, origin: `${base}/${logId}` };
}

/** The pinned witness list, held to what every class's policy asks: enough of them, and a post-quantum one. */
export function witnessRefusal(witnesses: readonly Vkey[], policies: Readonly<Record<KeyClass, RotationPolicy>> = POLICIES): string | null {
  if (!witnesses.length) return "no witness is pinned: a rotation counts only once pinned witnesses cosigned it";
  const notCosigner = witnesses.find((w) => w.type !== SIG_TYPE.cosignatureEd25519 && w.type !== SIG_TYPE.cosignatureMlDsa44);
  if (notCosigner) return `${notCosigner.name} is pinned with a key that is not a witness cosignature key (Ed25519 0x04 or ML-DSA-44 0x06)`;
  const quorum = Math.max(...KEY_CLASSES.map((c) => policies[c].witnessQuorum));
  if (witnesses.length < quorum) return `${witnesses.length} witness(es) pinned, and a class's policy needs ${quorum} to cosign`;
  const needPq = KEY_CLASSES.filter((c) => policies[c].pqWitness);
  if (needPq.length && !witnesses.some((w) => w.type === SIG_TYPE.cosignatureMlDsa44)) {
    return `no post-quantum (ML-DSA-44) witness is pinned, and the policy of ${needPq.join(", ")} asks for one: witnessing never falls back to classical-only cosigners`;
  }
  return null;
}

export interface RotationHost {
  ctx: RotationContext;
  /** The company's log as its witnesses pin it (C2SP vkey of the log's Ed25519 note key). */
  logVkey: string;
}

export interface HostOptions {
  db: DB;
  tenant: string;
  /** The repository root: a key file inside it is refused. */
  root: string;
  env?: Record<string, string | undefined>;
  /** How a pinned witness is reached; HTTPS (httpWitness) unless a test gives its own. */
  witnessClient?: (w: { name: string; url: string }, log: RotationLogSigner) => WitnessClient;
  /** Adapters beside the leg's (a host that holds checkpoint or notary keys adds theirs). */
  adapters?: Partial<Record<KeyClass, ClassAdapter>>;
}

/** The owner's rotation-log key (Ed25519), from PURSER_ROTATION_LOG_KEY or the 0600 file PURSER_ROTATION_LOG_KEY_FILE names. */
export function loadRotationLogKey(root: string, env: Record<string, string | undefined> = process.env): KeyObject {
  try {
    return loadLogKey(root, env, { key: ROTATION_LOG_KEY_ENV, file: ROTATION_LOG_KEY_FILE_ENV, make: "npm run keys:rotate -- --log-key <file>", what: "rotation-log key" });
  } catch (e) { throw new RotationHostError((e as Error).message); }
}

/** The host's context, from the owner's configuration; throws RotationHostError for anything it will not run with. */
export function loadRotationHost(o: HostOptions): RotationHost {
  const env = o.env ?? process.env;
  const key = loadRotationLogKey(o.root, env);
  const prefix = env[ROTATION_ORIGIN_ENV] ?? DEFAULT_ROTATION_ORIGIN;
  if (!Origin.safeParse(prefix).success) throw new RotationHostError(`${ROTATION_ORIGIN_ENV} is not an origin (a host name and a path, with no scheme)`);
  const log = rotationLogSigner(key, o.tenant, prefix);
  const listFile = env[ROTATION_WITNESSES_ENV];
  if (!listFile) throw new RotationHostError(`no witness list: set ${ROTATION_WITNESSES_ENV} to the JSON file of pinned witnesses [{label, url, vkey}]`);
  let named: ReturnType<typeof readWitnessList>;
  try { named = readWitnessList(readFileSync(listFile, "utf8")); } catch (e) {
    throw new RotationHostError(`${ROTATION_WITNESSES_ENV}: ${e instanceof WitnessError || e instanceof SyntaxError ? e.message : "the witness list could not be read"}`);
  }
  const why = witnessRefusal(named.map((w) => w.vkey));
  if (why) throw new RotationHostError(why);
  const reach = o.witnessClient ?? ((w: { name: string; url: string }) => httpWitness(w.name, w.url));
  const witnesses = named.map((w) => reach({ name: w.vkey.name, url: w.url }, log));
  const ctx: RotationContext = {
    db: o.db, tenant: o.tenant, log, trust: trustOf(log, named.map((w) => w.vkey)), witnesses,
    adapters: { "approver-pq-leg": pqLegRotationAdapter(o.db), ...o.adapters },
  };
  // A log whose heads another key signed (the key was changed, or the log was): nothing is appended under this one.
  ensureRotationTables(o.db);
  const head = latestHead(o.db, o.tenant);
  const bad = head ? headRefusal(head.head, ctx.trust) : null;
  if (bad) throw new RotationHostError(`this company's key-rotation log was not signed by the configured rotation-log key (${bad}): refused; the key or the log changed`);
  return { ctx, logVkey: formatVkey({ name: log.origin, type: SIG_TYPE.ed25519, publicKey: ed25519Raw(key) }) };
}

/** A key that needs a person to rotate it: its class, id, age and why the host did not rotate it. */
export interface Waiting { cls: KeyClass; key_id: string; age_days: number; why: string }

export interface HostRun {
  resumed: RotationResult[];
  rotated: RotationResult[];
  revoked: string[];
  /** Due keys the host cannot rotate alone (a leg, a notary key): the CFO is asked (key-rotation.md). */
  waiting: Waiting[];
  /** Rotations logged but not yet witnessed, or refused: what a timer alerts on. */
  open: RotationResult[];
}

/**
 * One run of the schedule for the host's company. ACTIVE legs never registered in the rotation log (enrolled before
 * rotation existed) are listed as waiting from their enrolment date: their first rotation registers them.
 */
export async function runRotationHost(h: RotationHost, now: Date): Promise<HostRun> {
  const c = h.ctx;
  const s = await runSchedule(c, now);
  const waiting: Waiting[] = dueKeys(c, now)
    .filter((d) => !c.adapters[d.cls]?.make)
    .map((d) => ({ ...d, why: d.cls === "approver-pq-leg" ? "made on the CFO's device: the CFO rotates it with Face ID" : "needs the CFO's passkey over the rotation" }));
  ensurePqLegTables(c.db);
  const p = c.policies?.["approver-pq-leg"] ?? POLICIES["approver-pq-leg"];
  const legs = c.db.prepare("SELECT credential_id, enrolled_at FROM pq_legs WHERE status = 'ACTIVE' AND credential_id NOT IN (SELECT key_id FROM rotation_keys WHERE tenant_id = ? AND key_class = 'approver-pq-leg')").all(c.tenant) as { credential_id: string; enrolled_at: string }[];
  for (const l of legs) {
    const age = (now.getTime() - Date.parse(l.enrolled_at)) / DAY_MS;
    if (age >= p.maxAgeDays - p.leadDays) waiting.push({ cls: "approver-pq-leg", key_id: l.credential_id, age_days: Math.floor(age), why: "enrolled before rotation; made on the CFO's device: the CFO rotates it with Face ID" });
  }
  const open = [...s.resumed, ...s.rotated].filter((r) => r.status === "LOGGED" || r.status === "REFUSED" || r.status === "SUBMITTING");
  return { ...s, waiting, open };
}
