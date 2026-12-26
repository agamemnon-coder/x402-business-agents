// The Crypto Steward's deterministic core: findings from facts (src/crypto/steward/facts.ts) and the pinned policy
// (src/crypto/steward/policy.ts) at a given date. No model, no network, no clock of its own (the date is an argument),
// no key: the same facts on the same date give the same findings, byte for byte. Each finding carries its evidence and
// a proposed action; a proposal is something a person decides on, never something this code does.

import type { CbomAsset, FamilyFact, KeyFact, LibraryFact, StewardFacts, TlsFact, TransitionFacts } from "./facts.js";
import {
  ALGORITHM_RULES, assetId, CA_KEY_RULES, DATA_CLASSES, KEY_RULES, KEY_WARN_DAYS, LEGACY_ALLOWED, LIBRARY_RULES, LONG_LIVED, MINIMUMS, NIST_IR_8547, OWN_CHANNELS, PQ_TARGETS, POLICY_VERSION,
  ROTATION_RULES, ownHostsOn, TLS_RULES, WAITING_ON_OUTSIDE, type DataClass, type KeyKind, type OutsideUse,
} from "./policy.js";

export type Severity = "critical" | "high" | "medium" | "low" | "info";
export const SEVERITIES: readonly Severity[] = ["critical", "high", "medium", "low", "info"];

export type FindingKind =
  | "classical-asset" | "below-minimum"
  | "classical-key" | "key-over-age" | "key-age-unknown"
  | "tls-no-mlkem" | "tls-unmeasured" | "tls-p256-ca"
  | "library-advisory" | "library-advisory-unknown" | "library-unpinned"
  | "experimental-asset" | "pre-standard-asset"
  // v3 (4 Dec 2026): post-quantum readiness.
  | "classical-long-lived" | "rotation-over-age" | "rotation-overlap-ended" | "rotation-unwitnessed" | "rotation-age-unknown" | "release-key-absent" | "hndl-exposure"
  | "pq-family-disabled" | "tls-classical-auth"
  // 4 Dec 2026: Purser's own channels (OWN_CHANNELS).
  | "own-channel-classical-auth";

export type ProposalAction =
  | "migrate-algorithm" | "track-outside-party" | "confine-use"
  | "rotate-key" | "measure-key-ages"
  | "add-pq-tls-host" | "ask-partner-for-ml-kem" | "remeasure-tls" | "replace-certificate"
  | "update-library" | "pin-library" | "check-advisories"
  | "review-experimental" | "review-pre-standard"
  | "set-release-key" | "sweep-rotations" | "witness-rotation" | "close-hndl"
  | "recheck-pq-family" | "plan-pq-certificates" | "bind-pq-channel";

export interface Proposal {
  action: ProposalAction;
  /** One line: what a person would do. */
  summary: string;
  /** How, step by step; each step is run by a person or by the existing reviewed command it names. */
  steps: string[];
}

export interface Finding {
  /** Stable: the same subject and kind give the same id on every run. */
  id: string;
  kind: FindingKind;
  severity: Severity;
  subject: string;
  title: string;
  evidence: string[];
  proposal: Proposal;
}

const DAY = 86_400_000;
const days = (from: string, to: Date) => Math.floor((to.getTime() - Date.parse(from)) / DAY);

// --- Algorithms (the CBOM) -------------------------------------------------------------------------------------------

/**
 * Where a quantum-vulnerable algorithm stands under final NIST IR 8547 on this date: the same dates whatever its
 * classical strength (Tables 2 and 4 of the final report; the strength is kept in the signature for the reports that
 * name it). A strength below the policy's minimum is its own finding (below-minimum).
 */
export function transitionStage(_classicalBits: number | null, now: Date): "acceptable" | "deprecated" | "disallowed" {
  if (now.getTime() >= Date.parse(NIST_IR_8547.disallowedFrom)) return "disallowed";
  if (now.getTime() >= Date.parse(NIST_IR_8547.deprecatedFrom)) return "deprecated";
  return "acceptable";
}

const PUBLIC_KEY_PRIMITIVES = new Set(["signature", "key-agree", "pke", "kem"]);
/** Harvest now, decrypt later: what a recording today exposes once the algorithm breaks. */
const HNDL = new Set(["key-agree", "pke", "kem"]);
const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
const atLeast = (a: Severity, b: Severity): Severity => (RANK[a] <= RANK[b] ? a : b);

function assetFindings(assets: readonly CbomAsset[], cbomSource: string, now: Date): Finding[] {
  const out: Finding[] = [];
  const byId = new Map(assets.map((a) => [assetId(a.ref), a]));
  for (const a of assets) {
    if (a.assetType !== "algorithm" || !a.primitive) continue;
    const where = `${cbomSource}: ${a.name} (${a.ref}), ${a.primitive}, classical ${a.classicalBits ?? "?"} bits, NIST quantum category ${a.quantumCategory}, used in ${a.occurrences} file(s)`;

    // Below the minimum sizes (a classical weakness, quantum or not).
    const weakHash = a.primitive === "hash" && (a.classicalBits ?? 0) < MINIMUMS.hashBits / 2;
    const weakSym = (a.primitive === "ae" || a.primitive === "block-cipher" || a.primitive === "mac") && (a.classicalBits ?? 0) < MINIMUMS.symmetricBits;
    const weakPk = PUBLIC_KEY_PRIMITIVES.has(a.primitive) && a.classicalBits !== null && a.classicalBits < MINIMUMS.publicKeyBits;
    if (weakHash || weakSym || weakPk) {
      const legacy = LEGACY_ALLOWED[assetId(a.ref)];
      out.push({
        id: `below-minimum:${a.ref}`, kind: "below-minimum", severity: legacy ? "low" : "high", subject: a.name,
        title: `${a.name} is below the policy's minimum (${weakHash ? `hash ${MINIMUMS.hashBits} bits` : weakSym ? `symmetric ${MINIMUMS.symmetricBits} bits` : `public key ${MINIMUMS.publicKeyBits} bits`})${legacy ? ", kept where an outside format fixes it" : ""}`,
        evidence: [where, ...(legacy ? [`policy ${POLICY_VERSION}: allowed ${legacy}`] : [])],
        proposal: legacy
          ? { action: "confine-use", summary: `Keep ${a.name} to the outside formats that fix it; no new use`, steps: [`Review each new file the CBOM lists for ${a.name} (npm run cbom -- --check fails until it is listed)`, "Refuse a new use that signs or pins anything of Purser's own"] }
          : { action: "migrate-algorithm", summary: `Replace ${a.name} with an algorithm at the policy's minimum`, steps: [`Find each use (${a.occurrences} file(s) in the CBOM) and replace it in a reviewed pull request`, "Run npm run cbom and commit the new CBOM"] },
      });
    }

    // Quantum-vulnerable public-key algorithms.
    if (!PUBLIC_KEY_PRIMITIVES.has(a.primitive) || a.quantumCategory >= MINIMUMS.quantumCategory) continue;
    const rule = ALGORITHM_RULES[assetId(a.ref)];
    const pair = rule?.hybridWith ? byId.get(rule.hybridWith) : undefined;
    const paired = !!pair && pair.quantumCategory >= MINIMUMS.quantumCategory && pair.occurrences > 0;
    const stage = transitionStage(a.classicalBits, now);
    const owner = rule?.owner ?? "purser";
    let severity: Severity = HNDL.has(a.primitive) ? "medium" : owner === "purser" && !paired ? "medium" : "low";
    if (stage === "deprecated") severity = atLeast(severity, "high");
    if (stage === "disallowed") severity = "critical";
    const target = rule?.target ?? (HNDL.has(a.primitive) ? PQ_TARGETS.kem : PQ_TARGETS.signature);
    const stageWords = stage === "acceptable"
      ? `acceptable under ${NIST_IR_8547.document} until the end of 2030 (deprecated after), the end of 2035 (disallowed after)`
      : stage === "deprecated" ? `deprecated under ${NIST_IR_8547.document} since 2031, disallowed after 2035` : `disallowed under ${NIST_IR_8547.document} since 2036`;
    const evidence = [where, `${a.name} is quantum-vulnerable (Shor's algorithm); ${stageWords}`];
    if (paired) evidence.push(`already paired with ${pair.name} (category ${pair.quantumCategory}) where Purser signs to last${rule?.notCovered ? `; not covered: ${rule.notCovered}` : ""}`);
    out.push({
      id: `classical-asset:${a.ref}`, kind: "classical-asset", severity, subject: a.name,
      title: `${paired ? "Partly classical" : "Classical-only"} asset ${a.name}; target ${target}`,
      evidence,
      proposal: owner === "purser"
        ? {
          action: "migrate-algorithm",
          summary: paired ? `Extend the ${pair.name} hybrid to the uses of ${a.name} it does not cover yet` : `Move ${a.name} to ${target}`,
          steps: [
            paired && rule?.notCovered ? `Decide, per use (${rule.notCovered}), whether it must last; pair those that must with ${pair.name}` : `Design the hybrid (${target}) for each of the ${a.occurrences} file(s) the CBOM lists`,
            "Land it in a reviewed pull request with a test of the refusal (a record that fails either half)",
            "Run npm run cbom and commit the new CBOM",
          ],
        }
        : {
          action: "track-outside-party",
          summary: `${a.name} is fixed by ${owner === "platform" ? "a platform's standard" : owner === "chain" ? "the chain" : "an outside party's format"}: track it until ${target.replace(/^.*?, when /, "")}`,
          steps: [`Watch for the ${owner}'s post-quantum option (${target})`, "When it ships, propose the migration in a reviewed pull request", "Until then, keep what it protects short-lived (docs/security/post-quantum.md)"],
        },
    });
  }
  return out;
}

// --- Experimental algorithms (shipped, behind the kill switch) ---------------------------------------------------------

/**
 * An algorithm the CBOM marks experimental (not standardised by NIST, or Purser's own unaudited code): info while the
 * kill switch keeps it off, medium once someone turns it on, so the person who did sees it named every day.
 */
function experimentalFindings(assets: readonly CbomAsset[], cbomSource: string): Finding[] {
  return assets.filter((a) => a.experimental).map((a): Finding => {
    const x = a.experimental!;
    const evidence = [`${cbomSource}: ${a.name} (${a.ref}) is experimental: ${x.why}`, `kill switch ${x.killSwitch}: ${x.enabled ? "listed (or not stated as off), so treated as ON" : "not listed, so off (fail closed)"} (src/config/cryptoAgility.ts, as the CBOM records it)`];
    return x.enabled
      ? {
        id: `experimental-asset:${a.ref}`, kind: "experimental-asset", severity: "medium", subject: a.name,
        title: `Experimental ${a.name} is turned ON (${x.killSwitch}): confirm it is meant to be`,
        evidence,
        proposal: {
          action: "review-experimental", summary: `Confirm that ${a.name} is meant to be on, or take it off the list`,
          steps: ["A person confirms the reviewed change that listed it (docs/security/pq-families-research.md says what it adds)", `To turn it off: remove ${x.killSwitch.replace(/^[a-z-]+:/, "")} from the list in src/config/cryptoAgility.ts, or PURSER_CRYPTO_DISABLE=${x.killSwitch} at once`, "It never replaces the standard algorithm beside it: check the suite still carries ML-KEM"],
        },
      }
      : {
        id: `experimental-asset:${a.ref}`, kind: "experimental-asset", severity: "info", subject: a.name,
        title: `Experimental ${a.name} is shipped and off (${x.killSwitch} is not listed)`,
        evidence,
        proposal: {
          action: "review-experimental", summary: `Keep ${a.name} off until its standing changes; re-read it then`,
          steps: ["Re-read its standing (NIST, ISO, BSI TR-02102-1, ANSSI) and its cryptanalysis (docs/security/pq-families-research.md)", "Turning it on is a reviewed change to src/config/cryptoAgility.ts, never an override: the overrides only narrow"],
        },
      };
  });
}

// --- Pre-standard algorithms (shipped before their standard, behind the kill switch) --------------------------------

/**
 * An algorithm the CBOM marks pre-standard (4 Dec 2026: Falcon round 3 before FIPS 206, HQC v5.1 before FIPS 207): info
 * while every kill-switch entry that uses it is off, medium once any is on, so the person who turned it on sees it named
 * every day, with what changes when its standard lands.
 */
function preStandardFindings(assets: readonly CbomAsset[], cbomSource: string): Finding[] {
  return assets.filter((a) => a.preStandard).map((a): Finding => {
    const x = a.preStandard!;
    const switches = x.killSwitches.join(", ");
    const evidence = [`${cbomSource}: ${a.name} (${a.ref}) is pre-standard: ${x.why}`, `kill switch ${switches}: ${x.enabled ? "at least one listed (or not stated as off), so treated as ON" : "none listed, so off (fail closed)"} (src/config/cryptoAgility.ts, as the CBOM records it)`];
    return x.enabled
      ? {
        id: `pre-standard-asset:${a.ref}`, kind: "pre-standard-asset", severity: "medium", subject: a.name,
        title: `Pre-standard ${a.name} is turned ON (${switches}): confirm it is meant to be, and plan for its standard`,
        evidence,
        proposal: {
          action: "review-pre-standard", summary: `Confirm that ${a.name} is meant to be on; records made under it need this exact version to verify or open`,
          steps: [
            "A person confirms the reviewed change that listed it (docs/security/post-quantum.md and pq-encryption.md, \"Pre-standard\")",
            `To turn it off: remove it from the list in src/config/cryptoAgility.ts, or PURSER_CRYPTO_DISABLE=${x.killSwitches[0]} at once (records made under it then stop verifying or opening until it is listed again)`,
            "It is only ever an additional leg: check the suite still carries every standard leg beside it",
            "When the standard is published: implement it under its own id beside this one, list that first for new records, keep this one for old records",
          ],
        },
      }
      : {
        id: `pre-standard-asset:${a.ref}`, kind: "pre-standard-asset", severity: "info", subject: a.name,
        title: `Pre-standard ${a.name} is shipped and off (${switches} not listed)`,
        evidence,
        proposal: {
          action: "review-pre-standard", summary: `Keep ${a.name} off unless an extra leg is wanted before its standard; re-check when the standard is published`,
          steps: ["Re-read the standard's status (NIST CSRC: FIPS 206, FIPS 207) and the library's audit status", "Turning it on is a reviewed change to src/config/cryptoAgility.ts, never an override: the overrides only narrow"],
        },
      };
  });
}

// --- Keys ------------------------------------------------------------------------------------------------------------

const QUANTUM_SAFE_ALG = /ML-DSA|SLH-DSA|ML-KEM/i;

function keyFindings(keys: readonly KeyFact[], sources: StewardFacts["keySources"], now: Date): Finding[] {
  const out: Finding[] = [];
  for (const k of keys) {
    if (k.retired) continue;
    const rule = KEY_RULES[k.kind];
    const age = days(k.firstSeen, now);
    const subject = `${k.kind} key ${k.keyId}`;
    const evidence = [`${k.source}: ${subject}, ${k.algorithm}, first seen ${k.firstSeen.slice(0, 10)}, ${age} day(s) old; crypto-period ${rule.maxAgeDays} days (docs/security/key-management.md)`];
    if (age > rule.maxAgeDays || age > rule.maxAgeDays - KEY_WARN_DAYS) {
      const over = age > rule.maxAgeDays;
      out.push({
        id: `key-over-age:${k.kind}:${k.keyId}`, kind: "key-over-age", severity: over ? "high" : "medium", subject,
        title: over ? `${subject} is older than ${rule.maxAgeDays} days (${age}): propose rotation` : `${subject} reaches its ${rule.maxAgeDays}-day crypto-period in ${rule.maxAgeDays - age} day(s): plan its rotation`,
        evidence,
        proposal: {
          action: "rotate-key", summary: `Rotate the ${k.kind} key ${k.keyId}`,
          steps: [`The owner rotates it with ${rule.rotateWith}`, "Its execution is a separate, deterministic step a person approves; the steward rotates nothing", "Run npm run crypto-steward again: the finding goes when the new key is seen"],
        },
      });
    }
    if (rule.longLived && !QUANTUM_SAFE_ALG.test(k.algorithm)) {
      out.push({
        id: `classical-key:${k.kind}:${k.keyId}`, kind: "classical-key", severity: "medium", subject,
        title: `${subject} signs records meant to last with ${k.algorithm} alone; target ${PQ_TARGETS.longLivedSignature}`,
        evidence: [...evidence, "a classical signature on a long-lived record can be forged once the algorithm breaks (forgery later)"],
        proposal: {
          action: "migrate-algorithm", summary: `Sign ${k.kind} records with a hybrid (${PQ_TARGETS.longLivedSignature})`,
          steps: ["Design the hybrid as the audit checkpoints have it (docs/security/post-quantum.md#hybrid-signatures-on-the-record)", "Land it in a reviewed pull request with a test of the refusal; publish the new public key beside the old one", "Then rotate to the hybrid key (a person, through the key's own rotation command)"],
        },
      });
    }
  }
  for (const kind of ["checkpoint", "agent-identity"] as const satisfies readonly KeyKind[]) {
    if (sources[kind]?.length) continue;
    out.push({
      id: `key-age-unknown:${kind}`, kind: "key-age-unknown", severity: "info", subject: `${kind} keys`,
      title: `No ${kind} key metadata was given: their ages are not measured`,
      evidence: [kind === "checkpoint" ? "no checkpoint chain file and no saved GET /v1/audit/checkpoint-keys answer was read (none is committed: the keys live on the runner and in Purser Cloud)" : "no ledger was read (the identity keys' ids and dates are in the runner's ledger, principal_identity_keys)"],
      proposal: {
        action: "measure-key-ages", summary: `Give the steward the ${kind} keys' public metadata`,
        steps: kind === "checkpoint"
          ? ["Save the answer of GET /v1/audit/checkpoint-keys (public keys only) to a file, or point at the runner's PURSER_CHECKPOINT_FILE", "Run npm run crypto-steward -- --checkpoint-keys <file> (or --checkpoints <file>)"]
          : ["Run npm run crypto-steward -- --ledger <the runner's KIT11_DB>: it reads key ids, status and dates, never a key"],
      },
    });
  }
  return out;
}

// --- TLS -------------------------------------------------------------------------------------------------------------

function tlsFindings(tls: readonly TlsFact[], now: Date): Finding[] {
  const out: Finding[] = [];
  const latest = new Map<string, TlsFact>();
  for (const t of tls) {
    const seen = latest.get(t.host);
    if (!seen || t.at > seen.at) latest.set(t.host, t);
  }
  const hosts = [
    ...ownHostsOn(now).map((host) => ({ host, partner: null as string | null })),
    // A partner host added later is watched from its `since` day on: an earlier day's record stays what that day gave.
    ...TLS_RULES.partnerHosts.filter((p) => !("since" in p) || p.since <= now.toISOString().slice(0, 10)).map((p) => ({ host: p.host, partner: p.partner as string | null })),
  ];
  for (const { host, partner } of hosts) {
    const t = latest.get(host);
    const who = partner ? `partner host ${host} (${partner})` : `our host ${host}`;
    if (!t) {
      out.push({
        id: `tls-unmeasured:${host}`, kind: "tls-unmeasured", severity: partner ? "medium" : "high", subject: host,
        title: `${who}: its key exchange has never been measured for ${TLS_RULES.group}`,
        evidence: ["no line for it in docs/evidence/**/pq-tls*.jsonl"],
        proposal: partner
          ? { action: "add-pq-tls-host", summary: `Add ${host} to the PQ TLS check`, steps: [`Run npm run pq-tls-check -- --json ${host} and commit its line under docs/evidence/`, "If it should be watched nightly, add it in a reviewed pull request: scripts/pq-tls-check.ts and .github/workflows/pq-tls.yml", "No secret is needed: the check sends one GET of a public page"] }
          : { action: "remeasure-tls", summary: `Measure ${host}`, steps: ["Run npm run pq-tls-check -- --json and commit the lines under docs/evidence/"] },
      });
      continue;
    }
    const age = days(t.at, now);
    const evidence = [`${t.source}: ${host} ${t.result} on ${t.at.slice(0, 10)} (${age} day(s) ago)`];
    if (t.result === "classical") {
      out.push({
        id: `tls-no-mlkem:${host}`, kind: "tls-no-mlkem", severity: partner ? "medium" : "high", subject: host,
        title: `${who} offers no ML-KEM: traffic to it could be recorded now and opened later`,
        evidence,
        proposal: partner
          ? { action: "ask-partner-for-ml-kem", summary: `Ask ${partner} when ${host} will offer ${TLS_RULES.group}`, steps: [`Write to ${partner} (a person)`, "Record the answer beside the measurement; measure again when they say it is on"] }
          : { action: "remeasure-tls", summary: `Find why ${host} no longer negotiates ${TLS_RULES.group}`, steps: ["Check the host's TLS settings at Cloudflare (a person)", "Run npm run pq-tls-check -- --json and commit the line"] },
      });
    }
    // v2 (4 Dec): an ECDSA P-256 CA key in our own host's chain, which Chrome distrusts from CA_KEY_RULES.p256DistrustFrom.
    if (!partner && t.ca?.result === "p256-ca") {
      const left = Math.ceil((Date.parse(CA_KEY_RULES.p256DistrustFrom) - now.getTime()) / DAY);
      out.push({
        id: `tls-p256-ca:${host}`, kind: "tls-p256-ca", severity: left <= 0 ? "critical" : "high", subject: host,
        title: left <= 0
          ? `${who}: its chain has an ECDSA P-256 CA key, which Chrome no longer trusts (since ${CA_KEY_RULES.p256DistrustFrom.slice(0, 10)}): a full-page interstitial on the approval page`
          : `${who}: its chain has an ECDSA P-256 CA key; Chrome distrusts it from ${CA_KEY_RULES.p256DistrustFrom.slice(0, 10)} (${left} day(s)) and shows a full-page interstitial`,
        evidence: [...evidence, ...t.ca.keys.map((k) => `${t.source}: ${k}`), `policy ${POLICY_VERSION}: ${CA_KEY_RULES.document}`],
        proposal: { action: "replace-certificate", summary: `Get ${host} a certificate from a CA without an ECDSA P-256 key`, steps: ["Ask the host's provider or CA for a chain whose CA keys are P-384 or RSA (a person; for workers.dev that is Cloudflare)", `Run npm run pq-tls-check -- --json ${host} and commit the line under docs/evidence/: it fails while a P-256 CA key is in the chain`] },
      });
    }
    if (t.result === "classical") continue;
    if (t.result === "unmeasured" || age > TLS_RULES.maxAgeDays) {
      out.push({
        id: `tls-unmeasured:${host}`, kind: "tls-unmeasured", severity: "low", subject: host,
        title: t.result === "unmeasured" ? `${who}: the last check could not measure it` : `${who}: its last measurement is ${age} days old (more than ${TLS_RULES.maxAgeDays})`,
        evidence,
        proposal: { action: "remeasure-tls", summary: `Measure ${host} again`, steps: [`Run npm run pq-tls-check -- --json ${host} and commit the line under docs/evidence/`] },
      });
    }
  }
  return out;
}

/**
 * Our hosts' server authentication, as the TLS check recorded it (4 Dec): classical today (an ECDSA leaf key, a leaf
 * signed with ECDSA). One info finding for all our hosts, not one per host: it is a property of the WebPKI, which no
 * browser can authenticate post-quantum yet, not a defect of a host (docs/security/pq-certificates.md).
 */
function authFindings(tls: readonly TlsFact[]): Finding[] {
  const latest = new Map<string, TlsFact>();
  for (const t of tls) if (t.auth && TLS_RULES.ownHosts.includes(t.host as never) && (!latest.get(t.host) || t.at > latest.get(t.host)!.at)) latest.set(t.host, t);
  const classical = [...latest.values()].filter((t) => t.auth!.result === "classical").sort((a, b) => (a.host < b.host ? -1 : 1));
  if (!classical.length) return [];
  return [{
    id: "tls-classical-auth:own-hosts", kind: "tls-classical-auth", severity: "info", subject: "TLS server authentication (our hosts)",
    title: `Our hosts' key exchange is post-quantum, their server authentication is classical (${classical.length} host(s)): a forgery would need a quantum computer at connection time, not later`,
    evidence: classical.map((t) => `${t.source}: ${t.host} on ${t.at.slice(0, 10)}: leaf key ${t.auth!.leafKey}, leaf signed with ${t.auth!.leafSignature}`),
    proposal: {
      action: "plan-pq-certificates", summary: "Follow Merkle Tree Certificates to a post-quantum server authentication (docs/security/pq-certificates.md)",
      steps: ["Watch Chrome's MTC phases (public bootstrapping targeted for Q1 2027, the Quantum-resistant Root Store for Q3 2027) and Cloudflare's MTC CA (targeted for early 2027)", "When a Cloudflare-issued MTC is available for a custom domain, move the approval page there (a person decides; workers.dev certificates are Cloudflare's)", "Run npm run pq-tls-check -- --json and commit the line: auth then reads mtc or post-quantum"],
    },
  }];
}

// --- Post-quantum families -------------------------------------------------------------------------------------------

/** A family the code knows and the switch leaves off, because no implementation can be trusted yet (4 Dec: FN-DSA, HQC). */
function familyFindings(families: readonly FamilyFact[] | undefined): Finding[] {
  return (families ?? []).filter((f) => !f.enabled && f.unavailable).map((f): Finding => ({
    id: `pq-family-disabled:${f.scheme}`, kind: "pq-family-disabled", severity: "info", subject: f.scheme,
    title: `${f.family}: known to the code, off on the crypto-agility switch, no implementation to trust yet`,
    evidence: [`src/config/cryptoAgility.ts: ${f.scheme} is in KNOWN_SCHEMES and not in CRYPTO_ALLOW_LIST`, `why: ${f.unavailable}`],
    proposal: {
      action: "recheck-pq-family", summary: `Re-check ${f.scheme.split(":")[1]}'s standard and implementations`,
      steps: ["Read NIST's post-quantum news for the FIPS (206 for FN-DSA, 207 for HQC)", "When it is final: pin an implementation, hold it to the standard's known answers in the tests, then list the scheme in src/config/cryptoAgility.ts in a reviewed pull request", "Run npm run cbom and npm run crypto-steward -- --record"],
    },
  }));
}

// --- Libraries -------------------------------------------------------------------------------------------------------

function libraryFindings(libs: readonly LibraryFact[], advisorySource: string | null): Finding[] {
  const out: Finding[] = [];
  for (const l of libs) {
    const rule = LIBRARY_RULES.find((r) => r.name === l.name)!;
    const evidence = [`package-lock.json: ${l.name} ${l.versions.join(", ") || "(not installed)"}${l.wanted ? `; package.json asks for ${l.wanted}` : ""} (${rule.why})`];
    if (l.advisories?.length) {
      out.push({
        id: `library-advisory:${l.name}`, kind: "library-advisory", severity: "high", subject: l.name,
        title: `${l.name} has an advisory: ${l.advisories.join(", ")}`,
        evidence: [...evidence, `advisories from ${advisorySource ?? "docs/security/vex/purser.openvex.json"}`],
        proposal: { action: "update-library", summary: `Update ${l.name} to a version without ${l.advisories.join(", ")}`, steps: ["Read the advisory and whether Purser's use reaches it", "Update it in a reviewed pull request, with the lockfile and tests, or record a VEX statement if it does not apply"] },
      });
    }
    if (rule.pinExactly && l.wanted && !/^\d+\.\d+\.\d+$/.test(l.wanted)) {
      out.push({
        id: `library-unpinned:${l.name}`, kind: "library-unpinned", severity: "low", subject: l.name,
        title: `${l.name} is not pinned exactly in package.json (${l.wanted})`, evidence,
        proposal: { action: "pin-library", summary: `Pin ${l.name} to one version`, steps: ["Set the exact version in package.json in a reviewed pull request"] },
      });
    }
  }
  const unknown = libs.filter((l) => l.advisories === null);
  if (unknown.length) {
    out.push({
      id: "library-advisory-unknown:crypto-libraries", kind: "library-advisory-unknown", severity: "info", subject: "crypto libraries",
      title: `Advisories unknown offline for ${unknown.length} crypto librar${unknown.length === 1 ? "y" : "ies"}`,
      evidence: [`${unknown.map((l) => `${l.name} ${l.versions.join("/")}`).join(", ")}: no OSV-Scanner output was given and no OSV database is in the repository; OSV-Scanner checks package-lock.json daily (.github/workflows/osv-scanner.yml)`],
      proposal: { action: "check-advisories", summary: "Check the crypto libraries against OSV", steps: ["Run osv-scanner --format json --lockfile=package-lock.json > osv.json (or take the workflow's output)", "Run npm run crypto-steward -- --osv osv.json"] },
    });
  }
  return out;
}

// --- v3: post-quantum readiness ------------------------------------------------------------------------------------------

/** Whether a CBOM asset is post-quantum: a quantum category, or a protocol whose groups name ML-KEM. */
const pqInUse = (a: CbomAsset | undefined): boolean => !!a && (a.quantumCategory >= MINIMUMS.quantumCategory || a.kexGroups.some((g) => /MLKEM/i.test(g)));

function longLivedFindings(assets: readonly CbomAsset[], cbomSource: string): Finding[] {
  const byId = new Map(assets.map((a) => [assetId(a.ref), a]));
  const out: Finding[] = [];
  for (const u of LONG_LIVED) {
    const found = u.protectedBy.map((id) => byId.get(id)).filter((a): a is CbomAsset => !!a);
    if (!found.length || found.some(pqInUse)) continue;
    const covered = !!u.coveredBy || u.owner !== "purser";
    out.push({
      id: `classical-long-lived:${u.id}`, kind: "classical-long-lived", severity: covered ? "low" : "medium", subject: u.what,
      title: `${u.what}: kept for years, protected by classical-only ${found.map((a) => a.name).join(" and ")}`,
      evidence: [`${cbomSource}: ${found.map((a) => `${a.name} (category ${a.quantumCategory})`).join(", ")}`, "a classical signature on a record meant to last can be forged once the algorithm breaks (forgery later)", ...(u.coveredBy ? [`covered meanwhile: ${u.coveredBy}`] : [])],
      proposal: u.owner === "purser"
        ? { action: "migrate-algorithm", summary: `Add a post-quantum signature to ${u.what}`, steps: [`Design the hybrid (${PQ_TARGETS.longLivedSignature})`, "Land it in a reviewed pull request with a test of the refusal", "Run npm run cbom and commit the new CBOM"] }
        : { action: "track-outside-party", summary: `Track the ${u.owner}'s post-quantum option for ${u.what}`, steps: ["Watch for it; propose the migration in a reviewed pull request when it ships"] },
    });
  }
  return out;
}

function rotationFindings(t: TransitionFacts, now: Date): Finding[] {
  if (!t.rotation) {
    return [{
      id: "rotation-age-unknown:keys", kind: "rotation-age-unknown", severity: "info", subject: "rotated keys",
      title: "No key-rotation inventory was given: the rotated keys' ages are not measured",
      evidence: ["the rotation engine's keys live in a ledger (rotation_keys); none was read"],
      proposal: { action: "measure-key-ages", summary: "Give the steward the rotation inventory", steps: ["Run npm run crypto-steward -- --ledger <the runner's KIT11_DB>: it reads key ids, classes, status and dates, never a key"] },
    }];
  }
  const out: Finding[] = [];
  for (const k of t.rotation.keys) {
    const rule = ROTATION_RULES[k.keyClass];
    const age = days(k.createdAt, now);
    const subject = `${k.keyClass} key ${k.keyId}`;
    const evidence = [`${t.rotation.source}: ${subject}, ${k.algorithm}, ${k.status}, created ${k.createdAt.slice(0, 10)} (${age} day(s)); rotation policy ${rule.maxAgeDays} days, overlap ${rule.overlapDays} (src/crypto/rotation/policy.ts)`];
    if (k.status === "ACTIVE" && age > rule.maxAgeDays - rule.leadDays) {
      const over = age > rule.maxAgeDays;
      out.push({
        id: `rotation-over-age:${k.keyClass}:${k.keyId}`, kind: "rotation-over-age", severity: over ? "high" : "medium", subject,
        title: over ? `${subject} is older than its rotation policy (${age} > ${rule.maxAgeDays} days): the schedule did not rotate it` : `${subject} is due for rotation (${rule.maxAgeDays - age} day(s) left)`,
        evidence,
        proposal: { action: "rotate-key", summary: `Rotate the ${k.keyClass} key ${k.keyId}`, steps: ["The scheduled rotation (src/crypto/rotation/engine.ts runSchedule) rotates it; a leg or a notary key waits for the CFO's passkey", "Run npm run crypto-steward again: the finding goes when the new key is active"] },
      });
    }
    if (k.status === "OVERLAP" && k.overlapUntil && now.getTime() > Date.parse(k.overlapUntil)) {
      out.push({
        id: `rotation-overlap-ended:${k.keyClass}:${k.keyId}`, kind: "rotation-overlap-ended", severity: "medium", subject,
        title: `${subject}'s overlap window ended ${k.overlapUntil.slice(0, 10)}, and it is not revoked yet (the sweep has not run)`,
        evidence: [...evidence, "keyRefusal already refuses what it signs after its window; the row should say REVOKED"],
        proposal: { action: "sweep-rotations", summary: "Run the rotation sweep", steps: ["The schedule's runSchedule sweeps ended windows; run it, or find why it did not run"] },
      });
    }
    if (k.status === "PENDING" && age >= 1) {
      out.push({
        id: `rotation-unwitnessed:${k.keyClass}:${k.keyId}`, kind: "rotation-unwitnessed", severity: "medium", subject,
        title: `${subject} was logged ${age} day(s) ago and no witness has cosigned it: it signs nothing, and the old key stays in use`,
        evidence,
        proposal: { action: "witness-rotation", summary: "Bring a witness back, then resume the rotation", steps: ["Check the witnesses (docs/security/long-term-evidence.md)", "resumeRotations witnesses the logged rotation again"] },
      });
    }
  }
  return out;
}

function releaseKeyFindings(t: TransitionFacts): Finding[] {
  const k = t.releaseKey;
  if (k.present && k.wellFormed) return [];
  return [{
    id: "release-key-absent:slh-dsa", kind: "release-key-absent", severity: k.present ? "high" : "medium", subject: "the release's post-quantum signing key",
    title: k.present ? `${k.path} is not a release key line (purser-release-key-v1 slh-dsa-sha2-192s <base64>): releases cannot be signed against it` : `No release signing key (${k.path}): releases carry no post-quantum signature, only classical ones`,
    evidence: [`${k.path}: ${k.present ? "present, malformed" : "absent"}; the release workflow signs SHA256SUMS with SLH-DSA-SHA2-192s only for a tag that holds it (docs/security/post-quantum.md, Release signature)`],
    proposal: { action: "set-release-key", summary: "The maintainer makes the release key and commits its public half", steps: ["npm run pq-release-keygen -- --out ~/purser-release-slh-dsa.key --pub docs/security/pq-release-key.pub (on the maintainer's own computer)", "Set the secret PQ_RELEASE_SIGNING_KEY in the release environment; commit the .pub file in a reviewed pull request"] },
  }];
}

/** A channel where Purser runs both ends that still rests on classical authentication alone. */
function ownChannelFindings(): Finding[] {
  return OWN_CHANNELS.filter((c) => c.auth === "classical").map((c): Finding => ({
    id: `own-channel-classical-auth:${c.id}`, kind: "own-channel-classical-auth", severity: "medium", subject: c.what,
    title: `${c.what}: both ends are Purser's, yet only classical keys authenticate it`,
    evidence: [c.how, `post-quantum on Purser's own channels: ${OWN_CHANNELS.filter((x) => x.auth === "pq-hybrid").map((x) => x.id).join(", ")} (src/crypto/steward/policy.ts OWN_CHANNELS)`],
    proposal: { action: "bind-pq-channel", summary: `Bind ${c.id} to a hybrid Ed25519 + ML-DSA-65 proof`, steps: [c.next ?? "Bind it with src/crypto/pqChannelAuth.ts", "A reviewed pull request with the refusal tests (a wrong ML-DSA key, a classical-only peer, a replay, the kill switch); then move the channel to pq-hybrid in OWN_CHANNELS"] },
  }));
}

export type Exposure = "none" | "exposed" | "unknown";
export interface HndlRow { id: string; what: string; confidential_years: number; exposure: Exposure; paths: { hop: string; protection: string; exposure: Exposure }[] }

/** Harvest now, decrypt later, per data class: each path's protection from the CBOM. */
export function hndlTable(assets: readonly CbomAsset[]): HndlRow[] {
  const byId = new Map(assets.map((a) => [assetId(a.ref), a]));
  return DATA_CLASSES.map((c: DataClass) => {
    const paths = c.paths.map((p) => {
      const found = p.assets.map((id) => byId.get(id)).filter((a): a is CbomAsset => !!a);
      // Post-quantum, or symmetric / information-theoretic (no public-key step for Shor to break): safe against a recording.
      const pq = found.find((a) => pqInUse(a) || (a.assetType === "algorithm" && !PUBLIC_KEY_PRIMITIVES.has(a.primitive ?? "")));
      const exposure: Exposure = pq ? "none" : p.unmeasured || !found.length ? "unknown" : "exposed";
      const protection = pq ? `${pq.name} (${pqInUse(pq) ? "post-quantum" : "symmetric or information-theoretic"})` : found.length ? `${found.map((a) => a.name).join(" + ")} (classical)${p.unmeasured ? `; ${p.unmeasured}` : ""}` : p.unmeasured ?? "not in the CBOM";
      return { hop: p.hop, protection, exposure };
    });
    const exposure: Exposure = paths.some((p) => p.exposure === "exposed") ? "exposed" : paths.some((p) => p.exposure === "unknown") ? "unknown" : "none";
    return { id: c.id, what: c.what, confidential_years: c.confidentialYears, exposure, paths };
  });
}

function hndlFindings(rows: readonly HndlRow[]): Finding[] {
  return rows.filter((r) => r.exposure !== "none").map((r): Finding => {
    const long = r.confidential_years >= 5;
    const severity: Severity = r.exposure === "exposed" ? (long ? "high" : "low") : long ? "medium" : "low";
    return {
      id: `hndl-exposure:${r.id}`, kind: "hndl-exposure", severity, subject: r.what,
      title: r.exposure === "exposed"
        ? `Harvest now, decrypt later: ${r.what}: every layer that carries it is classical key agreement (to stay secret ${r.confidential_years} year(s))`
        : `Harvest now, decrypt later: ${r.what}: not established whether a recording could be opened later (to stay secret ${r.confidential_years} year(s))`,
      evidence: r.paths.filter((p) => p.exposure !== "none").map((p) => `${p.hop}: ${p.protection}`),
      proposal: { action: "close-hndl", summary: `Put a post-quantum layer on ${r.what}`, steps: r.exposure === "unknown" ? ["Measure the path (a person; docs/security/post-quantum.md says how)", "Or add an end-to-end layer Purser controls (X-Wing, as the notary link has it)"] : ["Add an end-to-end X-Wing layer, or wait for the standard's post-quantum option, whichever comes first", "Until then keep what it carries short-lived"] },
    };
  });
}

// --- The report ------------------------------------------------------------------------------------------------------

export interface StewardReport {
  schema: "purser.crypto-steward/v1";
  policy: string;
  /** The day the findings are computed for (UTC). */
  as_of: string;
  sources: { cbom: string; tls: string[]; keys: Partial<Record<KeyKind, string[]>>; advisories: string | null };
  counts: Record<Severity, number>;
  findings: Finding[];
  /** The "waiting on outside party" list (policy WAITING_ON_OUTSIDE): uses an outside standard keeps classical, tracked. */
  waiting_on_outside: OutsideUse[];
  /** v3: harvest now, decrypt later, per data class (when the repository's facts were read). */
  hndl?: HndlRow[];
}

export function computeFindings(facts: StewardFacts, now: Date): Finding[] {
  const all = [
    ...assetFindings(facts.cbom.assets, facts.cbom.source, now),
    ...experimentalFindings(facts.cbom.assets, facts.cbom.source),
    ...preStandardFindings(facts.cbom.assets, facts.cbom.source),
    ...keyFindings(facts.keys, facts.keySources, now),
    ...tlsFindings(facts.tls, now),
    ...authFindings(facts.tls),
    ...familyFindings(facts.families),
    ...libraryFindings(facts.libraries, facts.advisorySource),
    ...(facts.transition ? [
      ...longLivedFindings(facts.cbom.assets, facts.cbom.source),
      ...rotationFindings(facts.transition, now),
      ...releaseKeyFindings(facts.transition),
      ...hndlFindings(hndlTable(facts.cbom.assets)),
      ...ownChannelFindings(),
    ] : []),
  ];
  return all.sort((a, b) => RANK[a.severity] - RANK[b.severity] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The whole report for one day: deterministic (no clock read here; `now` is the caller's). */
export function buildReport(facts: StewardFacts, now: Date): StewardReport {
  const findings = computeFindings(facts, now);
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, findings.filter((f) => f.severity === s).length])) as Record<Severity, number>;
  return {
    schema: "purser.crypto-steward/v1", policy: POLICY_VERSION, as_of: now.toISOString().slice(0, 10),
    sources: { cbom: facts.cbom.source, tls: [...new Set(facts.tls.map((t) => t.source))].sort(), keys: facts.keySources, advisories: facts.advisorySource },
    counts, findings, waiting_on_outside: WAITING_ON_OUTSIDE.map((u) => ({ ...u })),
    ...(facts.transition ? { hndl: hndlTable(facts.cbom.assets) } : {}),
  };
}

/** The report as plain text, for the terminal. */
export function formatReport(r: StewardReport): string {
  const L = [`Crypto Steward, ${r.as_of} (${r.policy})`, `${r.findings.length} finding(s): ${SEVERITIES.map((s) => `${r.counts[s]} ${s}`).join(", ")}`, ""];
  for (const f of r.findings) {
    L.push(`[${f.severity.toUpperCase()}] ${f.title}`, `  id: ${f.id}`);
    for (const e of f.evidence) L.push(`  evidence: ${e}`);
    L.push(`  proposal (${f.proposal.action}): ${f.proposal.summary}`);
    for (const s of f.proposal.steps) L.push(`    - ${s}`);
    L.push("");
  }
  L.push("Waiting on an outside party (the standard fixes the algorithm; Purser invents no format):");
  for (const u of r.waiting_on_outside ?? []) L.push(`  - ${u.use}: ${u.algorithm}, fixed by ${u.fixedBy}. Waiting on ${u.who}, until ${u.target}`);
  if (r.hndl) {
    L.push("", "Harvest now, decrypt later, per data class:");
    for (const h of r.hndl) L.push(`  - ${h.what} (${h.confidential_years} year(s)): ${h.exposure}; ${h.paths.map((p) => `${p.hop}: ${p.protection}`).join("; ")}`);
  }
  L.push("");
  L.push("Proposals only: the steward changes nothing, holds no key and rotates nothing. A person approves each proposal through the step it names.");
  return L.join("\n");
}
