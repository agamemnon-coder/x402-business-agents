// The infrastructure layer's records (transparency) and the anchor seal's crypto-agility switch (kill-switch).
//
// transparency: the transparency entries (docs/transparency/entries/, npm run transparency) and the anchors
// (docs/runs/*-anchor.json, npm run anchor): how many, how old the newest is, and whether every entry's anchor record is
// in the repository (one that is not cannot be checked by an outsider: high). The newest entry or anchor older than
// 30 days is low: what was published says nothing about the records since. A notary or witness directory, once one is
// in the tree (notary/, witness/, src/notary/, src/witness/), is counted as a fact; none is info.
// kill-switch: src/config/cryptoAgility.ts's suites. Each suite's legs must all verify, so a suite falls only when all
// its families fall: no suite is high (no seal can be made), a suite on one family is medium, and no suite with a
// hash-based leg (SLH-DSA, no lattice assumption) is medium.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { ANCHOR_SEAL_ALLOWED_SUITES } from "../../config/cryptoAgility.js";
import type { Finding, SensorResult } from "../types.js";
import { APPROVED_BY, daysSince, listFiles, readJson, rel } from "./util.js";

export const ENTRIES_DIR = "docs/transparency/entries";
export const RUNS_DIR = "docs/runs";
export const PUBLISH_MAX_AGE_DAYS = 30;
const WITNESS_DIRS = ["notary", "witness", "src/notary", "src/witness"];

const Entry = z.object({ published_at: z.iso.datetime(), statement: z.object({ anchor: z.object({ record: z.string(), height: z.number().optional() }).loose() }).loose() }).loose();
const Anchor = z.object({ schema: z.literal("purser.anchor/v1"), anchored_at: z.iso.datetime(), height: z.number().int() }).loose();

export function transparencySensor(root: string, now: Date): SensorResult {
  const f: Finding[] = [];
  const entries = listFiles(join(root, ENTRIES_DIR), /\.json$/).map((p) => ({ p: rel(root, p), e: Entry.safeParse(readJson(p)) }));
  const anchors = listFiles(join(root, RUNS_DIR), /-anchor\.json$/).map((p) => ({ p: rel(root, p), a: Anchor.safeParse(readJson(p)) })).filter((x) => x.a.success);
  const ok = entries.filter((x) => x.e.success).map((x) => ({ p: x.p, e: x.e.data! }));
  for (const x of entries.filter((y) => !y.e.success)) {
    f.push({ id: `transparency-unreadable:${x.p}`, layer: "infrastructure", sensor: "transparency", kind: "transparency-unreadable", severity: "medium", subject: x.p, title: `Transparency entry ${x.p} does not parse`, evidence: [`${x.p}: not a purser.transparency-entry/v1 the sentinel can read`], proposal: { action: "republish", summary: "Check the entry with npm run transparency -- verify and replace it if it is damaged", steps: ["npm run transparency -- verify"], approvedBy: APPROVED_BY.ownerCommand } });
  }
  for (const x of ok) {
    if (existsSync(join(root, x.e.statement.anchor.record))) continue;
    f.push({ id: `transparency-anchor-missing:${x.p}`, layer: "infrastructure", sensor: "transparency", kind: "anchor-record-missing", severity: "high", subject: x.p, title: `Transparency entry ${x.p} names an anchor record that is not in the repository`, evidence: [`${x.p}: statement.anchor.record ${x.e.statement.anchor.record}`], proposal: { action: "restore-anchor-record", summary: "Restore the anchor record so an outsider can check the entry", steps: ["Restore the record from history in a reviewed pull request", "npm run transparency -- verify"], approvedBy: APPROVED_BY.pr } });
  }
  const newestEntry = ok.map((x) => x.e.published_at).sort().pop() ?? null;
  const newestAnchor = anchors.map((x) => x.a.data!.anchored_at).sort().pop() ?? null;
  const stale = (what: string, at: string | null, cmd: string, id: string) => {
    const age = daysSince(at, now);
    if (at && age !== null && age <= PUBLISH_MAX_AGE_DAYS) return;
    f.push({ id, layer: "infrastructure", sensor: "transparency", kind: "publication-stale", severity: at ? "low" : "medium", subject: what, title: at ? `The newest ${what} is ${age} days old (more than ${PUBLISH_MAX_AGE_DAYS})` : `No ${what} is recorded`, evidence: [at ? `newest ${what}: ${at.slice(0, 10)}` : `nothing under ${what === "transparency entry" ? ENTRIES_DIR : RUNS_DIR}`], proposal: { action: "publish", summary: `Publish a new ${what}`, steps: [cmd, "Commit the record in a reviewed pull request"], approvedBy: APPROVED_BY.ownerCommand } });
  };
  stale("transparency entry", newestEntry, "npm run transparency -- publish (the owner's transparency key)", "transparency-stale:entry");
  stale("anchor", newestAnchor, "npm run anchor -- --live (test money, Alta testnet)", "transparency-stale:anchor");
  const witness = WITNESS_DIRS.filter((d) => existsSync(join(root, d)));
  if (!witness.length) {
    f.push({ id: "witness-absent", layer: "infrastructure", sensor: "transparency", kind: "witness-absent", severity: "info", subject: "notary and witness", title: "No notary or witness is in this tree yet: the anchors and the transparency log are the outside checks", evidence: [`none of ${WITNESS_DIRS.join(", ")} exists`], proposal: { action: "add-witness", summary: "Land the notary and witness when they are ready, with their own refusal tests", steps: ["Merge them in a reviewed pull request; the sentinel counts them once they are in the tree"], approvedBy: APPROVED_BY.pr } });
  }
  return {
    sensor: "transparency", measured: true, sources: [...ok.map((x) => x.p), ...anchors.map((x) => x.p)],
    facts: { entries: ok.length, newest_entry: newestEntry?.slice(0, 10) ?? null, days_since_entry: daysSince(newestEntry, now), anchors: anchors.length, newest_anchor: newestAnchor?.slice(0, 10) ?? null, days_since_anchor: daysSince(newestAnchor, now), notary_or_witness: witness.join(", ") || "none in this tree" },
    findings: f, note: null,
  };
}

/** The families a suite's legs rest on, from its name (purser.anchor-seal/<legs>/v1). */
export function familiesOf(suite: string): string[] {
  const legs = suite.split("/")[1]?.split("+") ?? [];
  return [...new Set(legs.map((l) => (/^ed25519|^ecdsa|^p-?256/i.test(l) ? "elliptic curve" : /^ml-dsa|^ml-kem/i.test(l) ? "module lattice" : /^slh-dsa|^xmss|^lms/i.test(l) ? "hash-based" : `unknown (${l})`)))];
}

export function killSwitchSensor(suites: readonly string[] = ANCHOR_SEAL_ALLOWED_SUITES): SensorResult {
  const f: Finding[] = [];
  const src = "src/config/cryptoAgility.ts";
  const by = suites.map((s) => ({ s, fam: familiesOf(s) }));
  const fix = (summary: string) => ({ action: "change-suites", summary, steps: [`Edit ANCHOR_SEAL_ALLOWED_SUITES in ${src} (security/runbooks/quantum-break.md)`, "Land it with test/anchor-root-seal.test.ts passing: a seal under a removed suite is refused (suite_disabled)"], approvedBy: APPROVED_BY.pr });
  if (!suites.length) f.push({ id: "kill-switch:no-suite", layer: "post-quantum", sensor: "kill-switch", kind: "no-suite", severity: "high", subject: src, title: "No signature suite is allowed: no anchor seal can be made or verified", evidence: [`${src}: ANCHOR_SEAL_ALLOWED_SUITES is empty`], proposal: fix("Allow at least one suite that rests on two families") });
  for (const x of by.filter((y) => y.fam.length < 2)) f.push({ id: `kill-switch:one-family:${x.s}`, layer: "post-quantum", sensor: "kill-switch", kind: "one-family", severity: "medium", subject: x.s, title: `Suite ${x.s} rests on one family (${x.fam.join(", ")}): it falls with it`, evidence: [`${src}: ${x.s}`], proposal: fix("Pair it with a second family, or remove it") });
  if (suites.length && !by.some((y) => y.fam.includes("hash-based"))) f.push({ id: "kill-switch:no-hash-based", layer: "post-quantum", sensor: "kill-switch", kind: "no-hash-based", severity: "medium", subject: src, title: "No allowed suite has a hash-based leg: were lattices to fall with elliptic curves, no seal would stand", evidence: [`${src}: ${suites.join("; ")}`], proposal: fix("Keep a suite with an SLH-DSA leg allowed") });
  return { sensor: "kill-switch", measured: true, sources: [src], facts: { suites: suites.length, families: [...new Set(by.flatMap((y) => y.fam))].sort().join(", "), preferred: suites[0] ?? null }, findings: f, note: null };
}
