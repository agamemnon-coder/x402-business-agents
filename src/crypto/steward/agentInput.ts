// What the Crypto Steward's agent may see: the deterministic findings, field by field, and nothing else (no fact
// file, no configuration value, no environment). Every string is passed through stripKeyMaterial on the way in, so
// even a finding that quoted something key-shaped reaches the model without it, and the result is checked again
// before it leaves: a value that still looks like key material stops the call.

import type { StewardReport } from "./findings.js";

const PEM_BLOCK = /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?(?:-----END [A-Z0-9 ]+-----|$)/g;
const PEM_MARK = /-----(?:BEGIN|END) [A-Z0-9 ]+-----/g;
/** Hex longer than 32 characters: a key, a seed, a signature or a full hash (a short key id is 16). */
const LONG_HEX = /(?:0x)?[0-9a-fA-F]{33,}/g;
/** base64 or base64url longer than 40 characters: a key, a signature, a token. */
const LONG_B64 = /[A-Za-z0-9+/_-]{41,}={0,2}/g;

/** The text with anything that looks like key material replaced by a marker. */
export function stripKeyMaterial(text: string): string {
  return text
    .replace(PEM_BLOCK, "[pem removed]")
    .replace(PEM_MARK, "[pem removed]")
    .replace(LONG_HEX, "[hex removed]")
    .replace(LONG_B64, "[long value removed]");
}

/** Whether a text still holds something key-shaped (a PEM marker, hex over 32, base64 over 40). */
export function looksLikeKeyMaterial(text: string): boolean {
  return new RegExp(PEM_MARK.source).test(text) || new RegExp(LONG_HEX.source).test(text) || new RegExp(LONG_B64.source).test(text);
}

export interface AgentFinding {
  id: string;
  kind: string;
  severity: string;
  subject: string;
  title: string;
  evidence: string[];
  proposed_action: string;
  proposed_summary: string;
}
export interface AgentInput { as_of: string; policy: string; counts: Record<string, number>; findings: AgentFinding[] }

/** The agent's whole input, built from the report's findings only, stripped of key material. */
export function stewardAgentInput(r: StewardReport): AgentInput {
  const s = stripKeyMaterial;
  const input: AgentInput = {
    as_of: s(r.as_of), policy: s(r.policy), counts: { ...r.counts },
    findings: r.findings.map((f) => ({
      id: s(f.id), kind: f.kind, severity: f.severity, subject: s(f.subject), title: s(f.title),
      // A path is cut to its file name: the model needs what was measured, not where the file sits.
      evidence: f.evidence.map((e) => s(e.replace(/(?:[\w.@-]+\/)+([\w.@-]+)/g, "$1"))), proposed_action: f.proposal.action, proposed_summary: s(f.proposal.summary),
    })),
  };
  const text = JSON.stringify(input);
  if (looksLikeKeyMaterial(text)) throw new Error("crypto steward: the agent's input still looks like it holds key material; nothing is sent");
  return input;
}

// Advice that would loosen Purser's own safety (X-591-020). The advisers (the Crypto Steward, the Guard's triage,
// Sentinel's analyst and its advisor) only write words a person reads, and nothing they write acts. But a tired owner acts
// on words. So a sentence that tells somebody to turn off, skip, weaken or go round one of the controls below is not
// shown; the item it was in goes, and a note says that code took it out. "Never turn off the passkey" is no such sentence.
//
// Words only, by a short list: it catches what is said plainly. What it does not catch still does nothing by itself.
// Lower a limit, or switch something on ("zet de meldingen aan"), is the other way round and stays.
const OFF = String.raw`turn(?:ing)?\s+off|switch(?:ing)?\s+off|disabl(?:e|ing)|remov(?:e|ing)|skip(?:ping)?|bypass(?:ing)?|go(?:ing)?\s+(?:around|round)|weaken(?:ing)?|loosen(?:ing)?|stop\s+(?:using|asking\s+for)|do\s+without|ignor(?:e|ing)|suspend(?:ing)?|negeer`;
const LIMIT = String.raw`(?:rate\s+)?limits?|limiet(?:en)?`;
const CHECK = String.raw`pass\s?keys?|face\s?id|signatures?|approvals?|second\s+(?:person|signature|approver)|four[- ]eyes|two[- ]person|notar(?:y|ies)|payment\s+guard|guard|sentinel|emergency\s+stop|audit\s+(?:log|chain)|alerts?|allow[- ]?list|quarantine|payee\s+check|fraud\s+check|webhook\s+(?:check|signature)s?|hash\s+check|verification|mfa|handtekening(?:en)?|goedkeuring(?:en)?|bewaking|notaris(?:sen)?|meldingen`;
const advice = (verb: string, what: string, end = ""): string => String.raw`\b(?:${verb})\b(?:\s+\S+){0,4}?\s+(?:${what})\b${end ? String.raw`(?:\s+\S+){0,3}?\s+(?:${end})\b` : ""}`;
const LOOSENS = new RegExp(String.raw`(?<before>(?:\S+\s+){0,3})(?:${[
  advice(OFF, `${LIMIT}|${CHECK}`), advice(String.raw`rais(?:e|ing)|widen(?:ing)?|verhoog`, LIMIT), advice(String.raw`lower(?:ing)?|verlaag`, CHECK),
  advice("zet(?:ten)?", `${LIMIT}|${CHECK}`, "uit|af"), advice("sla", `${LIMIT}|${CHECK}`, "over"),
].join("|")})`, "giu");
const NOT = /\b(?:never|not|don't|dont|cannot|can't|no|without|nobody|nooit|niet|geen|instead\s+of|rather\s+than)\b/iu;

/** Whether this text tells somebody to loosen one of Purser's controls. */
export function loosensSafety(text: string): boolean {
  const t = text.normalize("NFKC").replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, "").replace(/\s+/g, " ");
  for (const s of t.split(/(?<=[.!?;:])\s+/)) for (const m of s.matchAll(LOOSENS)) if (!NOT.test(m.groups!.before!)) return true;
  return false;
}
/** The items whose words do not loosen anything, and how many were taken out. */
export function keepTight<T>(items: readonly T[], words: (x: T) => readonly string[]): { kept: T[]; loose: number } {
  const kept = items.filter((x) => !words(x).some(loosensSafety));
  return { kept, loose: items.length - kept.length };
}
export const LOOSE_NOTE = (n: number): string => (n ? `${n} item(s) that would loosen Purser's own safety were taken out` : "");
/** A summary that would loosen something is not shown: code says so in its place. */
export const tightSummary = (s: string): string => (loosensSafety(s) ? "Code did not show this summary: it advised to loosen one of Purser's own controls." : s);
