// Game days (docs/security/gamedays.md): scripted, offline incident drills. Each scenario builds a throwaway test world
// (an in-memory ledger, software passkeys, throwaway keys; never the network, never a partner, never real money), injects
// one fault, runs the response its runbook (docs/security/runbooks/) prescribes, and checks that every refusal and alert
// the runbook expects actually fired. The record says what was expected, what was observed, how long the scripted
// response took from the fault to containment, and a score.
//
// The times are the machine's: how long Purser's own code took to refuse, alert and contain once the scripted response
// ran. They are not a person's reaction time; the runbooks give the human targets, and a drill with people in the room
// adds its own notes to the record by hand.

import type { Family as SealFamily } from "../anchor/rootSeal.js";

export const GAMEDAY_SCHEMA = "purser.gameday/v1";

export const SCENARIOS = ["stolen-checkpoint-key", "cloudflare-takeover", "prompt-injection", "lost-passkey", "quantum-break"] as const;
export type ScenarioId = (typeof SCENARIOS)[number];

/** What an observation is: a refusal of the attacker's step, an alert someone sees, a containment step, a recovery. */
export type ObservationKind = "refusal" | "alert" | "containment" | "recovery";

export interface Observation {
  id: string;
  kind: ObservationKind;
  /** What the runbook expects. */
  expected: string;
  /** What Purser's code did, in its own words (a refusal's reason, an alert's text). */
  observed: string;
  ok: boolean;
  /** Milliseconds from the fault's injection to this observation. */
  at_ms: number;
}

export interface GamedayRecord {
  schema: typeof GAMEDAY_SCHEMA;
  scenario: ScenarioId;
  title: string;
  date: string;
  started_at: string;
  world: string;
  runbook: string;
  fault: string;
  observations: Observation[];
  /** From the fault to the first refusal or alert that fired. */
  time_to_detect_ms: number | null;
  /** From the fault to the last containment step, when every expectation held; null otherwise. */
  time_to_contain_ms: number | null;
  /** The scripted response's budget for containment. */
  target_contain_ms: number;
  /** Detectors the runbook names that this code base does not have yet: named, never counted as having fired. */
  not_on_this_base: string[];
  /** 10 points per expectation that held, 10 more when containment came within the target. */
  score: { points: number; max: number; percent: number };
  verdict: "contained" | "not_contained";
}

/** One drill in progress: the clock starts at the fault. */
export class Drill {
  readonly observations: Observation[] = [];
  private injectedAt: number | null = null;
  fault = "";
  readonly notOnThisBase: string[] = [];

  /** The fault is in: from here every observation is timed. */
  inject(fault: string): void {
    this.fault = fault;
    this.injectedAt = performance.now();
  }

  private at(): number {
    return this.injectedAt === null ? 0 : Math.round((performance.now() - this.injectedAt) * 10) / 10;
  }

  /** Records what was expected and what happened. Never throws: a failed expectation is in the record. */
  check(id: string, kind: ObservationKind, expected: string, ok: boolean, observed: string): boolean {
    this.observations.push({ id, kind, expected, observed: observed.slice(0, 400), ok, at_ms: this.at() });
    return ok;
  }

  /** A detector the runbook names that is not on this base (another branch builds it). */
  missing(what: string): void {
    this.notOnThisBase.push(what);
  }
}

export interface Scenario {
  id: ScenarioId;
  title: string;
  runbook: string;
  targetContainMs: number;
  run(d: Drill, deps: GamedayDeps): Promise<void>;
}

// ── Interfaces other work plugs into ──

/** An algorithm family of Purser's signatures: src/anchor/rootSeal.ts Family itself, so a family added there (4 Dec:
 * "ntru-lattice", FN-DSA's) is one a drill can break. */
export type BrokenFamily = SealFamily;

/**
 * A "quantum break" drill of one or more algorithm families: the attacker can forge their signatures. The default
 * (./quantumBreak.ts sealBreakDrill) works on the anchor seal and its crypto-agility list; a fuller crypto drill (the
 * crypto-drill of branch pq-hardening-2, when it lands) implements the same interface and is passed in instead.
 */
export interface CryptoBreakDrill {
  name: string;
  /** Setup before the fault (keys, genuine signatures): not timed. Optional. */
  prepare?(): Promise<void>;
  run(broken: BrokenFamily[]): Promise<CryptoBreakResult>;
}

export interface CryptoBreakResult {
  /**
   * Each forgery attempted with the broken families' keys, and whether verification refused it (before any cutover).
   * `falls`: every leg of its suite rests on a broken family, so the forgery is expected to verify until the cutover.
   */
  forgeries: { what: string; suite: string; falls: boolean; refused: boolean; reason: string }[];
  /** The kill-switch cutover: the suites taken out of the allowed list, and what verification says after it. */
  cutover: { disabled: string[]; disabledRefused: boolean; disabledReason: string; survivorVerifies: boolean; survivor: string | null; ms: number };
}

/**
 * A key-transparency view: the approval keys someone claims are enrolled, checked against an append-only record of the
 * keys the runner confirmed. Returns the fingerprints nobody confirmed. The default (./cloudflareTakeover.ts) is the
 * runner's own ledger of confirmed passkeys; a key-transparency log (src/keylog, being built on another branch) plugs in.
 */
export interface KeyTransparency {
  name: string;
  unexpected(claimed: string[]): Promise<string[]>;
}

/**
 * An approval notary or witness: whether it saw a given approval (proposal, terms hash, credential) when it happened.
 * None is on this base yet (notary/ and the witness are being built on other branches); without one the drill names it
 * in not_on_this_base and relies on the runner's own verification, which is on this base.
 */
export interface ApprovalNotary {
  name: string;
  witnessed(a: { proposalId: string; termsSha256: string; credentialId: string }): Promise<boolean>;
}

export interface GamedayDeps {
  cryptoBreak?: CryptoBreakDrill;
  keyTransparency?: KeyTransparency;
  notary?: ApprovalNotary;
}

/** The record of a finished drill. */
export function recordOf(s: Scenario, d: Drill, started: Date): GamedayRecord {
  const obs = d.observations;
  const allOk = obs.length > 0 && obs.every((o) => o.ok);
  const detect = obs.find((o) => o.ok && (o.kind === "refusal" || o.kind === "alert"));
  const contain = obs.filter((o) => o.kind === "containment");
  const contained = allOk && contain.length > 0 ? Math.max(...contain.map((o) => o.at_ms)) : null;
  const points = obs.filter((o) => o.ok).length * 10 + (contained !== null && contained <= s.targetContainMs ? 10 : 0);
  const max = obs.length * 10 + 10;
  return {
    schema: GAMEDAY_SCHEMA,
    scenario: s.id,
    title: s.title,
    date: started.toISOString().slice(0, 10),
    started_at: started.toISOString(),
    world: "offline test world: in-memory ledger, software passkeys and throwaway keys; no network, no partner, no money",
    runbook: s.runbook,
    fault: d.fault,
    observations: obs,
    time_to_detect_ms: detect?.at_ms ?? null,
    time_to_contain_ms: contained,
    target_contain_ms: s.targetContainMs,
    not_on_this_base: d.notOnThisBase,
    score: { points, max, percent: Math.round((points / max) * 1000) / 10 },
    verdict: allOk && contain.length > 0 ? "contained" : "not_contained",
  };
}
