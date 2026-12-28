// The sanctions list in force and the screening of one name against it (regulatory perimeter row 5, 21 Dec 2026).
// Pure apart from the list this process holds: the runner installs the committed dataset at its start
// (src/ops/runnerStart.ts, through ./committed.ts), a test installs its own fixture list. Nothing here reads a file or
// the network.
//
//   exact      a listed name, read the same way (./normalise.ts): refused, with an event (./gate.ts)
//   potential  a close match (./match.ts) at or above the CFO policy's threshold: held for a person, with the names
//              Also a name this cannot read in full (./normalise.ts unreadableName): `unreadable` says why
//   clear      read in full, and nothing close
//   no_list    no list installed in this process: nothing was screened (a runner that wanted one and could not load it
//              is "missing", which ./gate.ts treats as a stale list)

import { createHash } from "node:crypto";
import { buildIndex, matchName, type NameIndex } from "./match.js";
import { normaliseName, unreadableName } from "./normalise.js";
import type { SanctionsDataset, SanctionsEntry } from "./list.js";

export interface ListInForce {
  dataset: SanctionsDataset;
  /** SHA-256 of the dataset as committed (its record's), or of its JSON for a list built in memory. */
  sha256: string;
  index: NameIndex;
  /** OFAC's EVM addresses, lower case. */
  addresses: Map<string, number>;
}

let inForce: ListInForce | null = null;
let missing: string | null = null;

/** Installs `dataset` as the list this process screens against (null: none). Returns what is in force. */
export function useSanctionsList(dataset: SanctionsDataset | null, sha256?: string): ListInForce | null {
  // The old list goes before the new one's index is built (nothing else runs in between): a Worker has no room for two.
  // Should the build throw, the list counts as missing, which holds.
  inForce = null;
  missing = dataset ? "the new list could not be indexed" : null;
  if (!dataset) return null;
  const names: [number, string][] = [];
  const addresses = new Map<string, number>();
  dataset.entries.forEach((e, i) => {
    for (const n of e.names) names.push([i, n]);
    for (const a of e.addresses ?? []) addresses.set(a.toLowerCase(), i);
  });
  inForce = { dataset, sha256: sha256 ?? createHash("sha256").update(JSON.stringify(dataset)).digest("hex"), index: buildIndex(names), addresses };
  missing = null;
  return inForce;
}

/** A process that must screen (the runner) and could not load its list: every screening says "missing", fail closed. */
export function sanctionsListMissing(why: string): void {
  inForce = null;
  missing = why.slice(0, 300);
}


export interface ListState {
  status: "fresh" | "stale" | "missing" | "none";
  version: string | null;
  sha256: string | null;
  /** When the list was last updated here (npm run sanctions:update): the dataset's built_at. */
  updated_at: string | null;
  age_days: number | null;
  max_age_days: number;
  words: string;
}

/** The list's state at `now`: fresh, stale (updated more than `maxAgeDays` ago), missing (wanted, not loaded) or none. */
export function listState(maxAgeDays: number, now = new Date()): ListState {
  if (!inForce) {
    return missing
      ? { status: "missing", version: null, sha256: null, updated_at: null, age_days: null, max_age_days: maxAgeDays, words: `no sanctions list could be loaded (${missing}): run npm run sanctions:update` }
      : { status: "none", version: null, sha256: null, updated_at: null, age_days: null, max_age_days: maxAgeDays, words: "no sanctions list is installed in this process" };
  }
  const at = inForce.dataset.built_at;
  const age = Math.max(0, (now.getTime() - Date.parse(at)) / 86_400_000);
  const stale = age > maxAgeDays;
  return {
    status: stale ? "stale" : "fresh", version: inForce.dataset.version, sha256: inForce.sha256, updated_at: at, age_days: Math.floor(age * 10) / 10, max_age_days: maxAgeDays,
    words: stale ? `the sanctions list was last updated ${at.slice(0, 10)}, ${Math.floor(age)} days ago (more than ${maxAgeDays}): run npm run sanctions:update` : `the sanctions list was updated ${at.slice(0, 10)} (${inForce.dataset.version})`,
  };
}

export interface Hit { kind: "exact" | "potential"; score: number; listed_name: string; list: SanctionsEntry["list"]; id: string; type: SanctionsEntry["type"]; countries: string[] }

export interface NameScreening {
  /** The name as screened (the caller's), and as compared. */
  name: string;
  normalised: string;
  result: "clear" | "potential" | "exact" | "no_list";
  /** Why the name could not be read in full, in words, or null. Never clear then: a person decides. */
  unreadable: string | null;
  hits: Hit[];
  threshold: number;
  list_version: string | null;
  list_sha256: string | null;
  screened_at: string;
}

/** Screens one name against the list in force. A name that cannot be read in full is held as a potential hit is, never clear. */
export function screenName(name: string, threshold: number, now = new Date()): NameScreening {
  const base = { name: name.slice(0, 300), normalised: normaliseName(name), unreadable: unreadableName(name), threshold, screened_at: now.toISOString() };
  if (!inForce) return { ...base, result: "no_list", hits: [], list_version: null, list_sha256: null };
  const hits: Hit[] = matchName(inForce.index, name, threshold).map((m) => {
    const e = inForce!.dataset.entries[m.name.entry]!;
    return { kind: m.kind, score: Math.round(m.score * 1000) / 1000, listed_name: m.name.name, list: e.list, id: e.id, type: e.type, countries: e.countries };
  });
  const result = hits.some((h) => h.kind === "exact") ? "exact" : hits.length || base.unreadable ? "potential" : "clear";
  return { ...base, result, hits, list_version: inForce.dataset.version, list_sha256: inForce.sha256 };
}

/** An EVM address on the list in force (OFAC's digital currency addresses), or null. */
export function listedAddress(address: string): Hit | null {
  const i = inForce?.addresses.get(address.toLowerCase());
  if (i === undefined || !inForce) return null;
  const e = inForce.dataset.entries[i]!;
  return { kind: "exact", score: 1, listed_name: e.names[0]!, list: e.list, id: e.id, type: e.type, countries: e.countries };
}

/** One hit in words: the listed name, the list and its id. */
export const hitWords = (h: Hit): string => `${h.kind === "exact" ? "exactly" : `close to (${h.score})`} "${h.listed_name}" (${h.list} ${h.id}${h.countries.length ? `, ${h.countries.join("/")}` : ""})`;
