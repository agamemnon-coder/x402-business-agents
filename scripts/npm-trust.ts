// npm run npm-trust                  whether every npm package the products lock is signed by the registry, holds its
//                                    provenance and shows no unexplained change of hands (offline; exits 1 if not)
// npm run npm-trust -- --update      reads the registry again and writes docs/security/npm-registry.json, then checks
//
// The products are the npm lockfiles in the first list of .github/workflows/osv-scanner.yml. --update reads public
// metadata of each package by its name, as npm does when it installs. Names on npm are kept, e-mail addresses never.
// Someone who can publish a package now and could not at the last snapshot is a change, so a snapshot is made from the
// one before it. The rules: src/advisories/npmTrust.ts.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { changesOf, CHANGES, Explained, EXPLAINED, lockedNpm, NPM_KEYS, RECORD, Record_, trustProblems, type Described, type LockedNpm, type Row } from "../src/advisories/npmTrust.js";
import { snapshotAge } from "../src/sentinel/advisories/snapshot.js";
import { fulcioAuthority, readProvenance } from "../src/lib/npmProvenance.js";
import { RegistryKey, RegistrySignature } from "../src/lib/npmSignature.js";

const ROOT = resolve(import.meta.dirname, "..");
const REGISTRY = "https://registry.npmjs.org";

/** The npm lockfiles of what ships and runs. */
export const productLockfiles = (workflow: string): string[] => [...workflow.slice(workflow.indexOf("--output=osv-product.sarif"), workflow.indexOf("--output=osv-tooling.sarif")).matchAll(/--lockfile=(\S*package-lock\.json)/g)].map((m) => m[1]!);
export const lockedByProducts = (): LockedNpm[] => productLockfiles(readFileSync(join(ROOT, ".github/workflows/osv-scanner.yml"), "utf8")).flatMap((f) => lockedNpm(f, readFileSync(join(ROOT, f), "utf8")));

const Person = z.object({ name: z.string().optional() }).passthrough();
const V = z.object({
  _npmUser: Person.optional(), maintainers: z.array(Person).optional(), repository: z.union([z.string(), z.object({ url: z.string().optional() }).passthrough()]).nullish(),
  dist: z.object({ integrity: z.string().optional(), signatures: z.array(RegistrySignature).default([]), attestations: z.unknown().optional() }).passthrough(),
}).passthrough();
const Packument = z.object({ maintainers: z.array(Person).optional(), time: z.record(z.string(), z.unknown()).default({}), versions: z.record(z.string(), z.unknown()) }).passthrough();
const names = (l: z.infer<typeof Person>[] | undefined) => (l ?? []).map((p) => (p.name ?? "").toLowerCase()).filter(Boolean).sort();

/** A version from the registry's document, with the stable one published just before it. */
export function describe(doc: unknown, version: string): Described & { integrity: string; signatures: RegistrySignature[] } {
  const p = Packument.parse(doc), v = V.parse(p.versions[version]);
  const from = (x: z.infer<typeof V>) => (typeof x.repository === "string" ? x.repository : x.repository?.url) ?? null;
  const at = (x: string) => (typeof p.time[x] === "string" ? p.time[x] : "");
  const prevName = Object.keys(p.versions).filter((x) => x !== version && !x.includes("-") && at(x) && at(x) < at(version)).sort((a, b) => at(a).localeCompare(at(b))).at(-1);
  const prev = prevName ? V.parse(p.versions[prevName]) : null;
  return {
    integrity: v.dist.integrity ?? "", signatures: v.dist.signatures, published_by: names(v._npmUser ? [v._npmUser] : [])[0] ?? null, published_at: at(version) || null, maintainers: names(p.maintainers),
    provenance: Boolean(v.dist.attestations), repository: from(v),
    previous: prev && prevName ? { version: prevName, published_by: names(prev._npmUser ? [prev._npmUser] : [])[0] ?? null, maintainers: names(prev.maintainers), provenance: Boolean(prev.dist.attestations), repository: from(prev) } : null,
  };
}

/**
 * The changes of one version, with those the last snapshot saw on it: they stay until that version goes, so the next
 * snapshot does not wash one out. A version new to the lockfiles is held against the newest older one of the last snapshot.
 */
export function carryOver(old: readonly Row[], p: Pick<LockedNpm, "name" | "version" | "script">, d: Described, provenance: Row["provenance"], day: string, before: readonly string[] | null): Row["changes"] {
  const mine = old.filter((o) => o.name === p.name), same = mine.find((o) => o.version === p.version);
  const last = same ? null : mine.filter((o) => (o.published_at ?? "") < (d.published_at ?? "")).sort((a, b) => (a.published_at ?? "").localeCompare(b.published_at ?? "")).at(-1) ?? null;
  const kept = same?.changes.filter((c) => c.change !== "install_script" && !(c.change === "provenance_dropped" && provenance)) ?? [];
  // One of its own kind is enough, but for people added: each of those is read apart.
  return [...kept, ...changesOf(d, provenance, day, p.script, before, last).filter((c) => !kept.some((k) => k.change === c.change && (c.change !== "maintainer_added" || k.detail === c.detail)))];
}

async function json(url: string): Promise<unknown> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`${url} answered ${r.status}`);
      return await r.json();
    } catch (e) { if (i === 2) throw e; }
  }
}

async function update(day: string): Promise<void> {
  const locked = new Map(lockedByProducts().map((p) => [`${p.name}@${p.version}`, p]));
  const before = new Map<string, readonly string[]>();
  if (existsSync(join(ROOT, RECORD))) for (const r of Record_.parse(JSON.parse(readFileSync(join(ROOT, RECORD), "utf8"))).packages) before.set(r.name, r.maintainers);
  const old = existsSync(join(ROOT, RECORD)) ? Record_.parse(JSON.parse(readFileSync(join(ROOT, RECORD), "utf8"))).packages : [];
  const authority = fulcioAuthority(readFileSync(join(ROOT, "docs/security/sigstore-fulcio.pem"), "utf8"));
  const keys = z.object({ keys: z.array(RegistryKey) }).parse(await json(`${REGISTRY}/-/npm/v1/keys`)).keys.filter((k) => NPM_KEYS.includes(k.keyid));
  const todo = [...locked.values()].sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`)), rows: Row[] = [];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let p = todo.shift(); p; p = todo.shift()) {
      const d = describe(await json(`${REGISTRY}/${p.name.replace(/\//g, "%2f")}`), p.version);
      const proof = d.provenance ? readProvenance({ name: p.name, version: p.version, integrity: d.integrity }, await json(`${REGISTRY}/-/npm/v1/attestations/${p.name}@${p.version}`), authority) : null;
      const provenance = proof && "repository" in proof ? proof : null;
      const changes = carryOver(old, p, d, provenance, day, before.get(p.name) ?? null);
      rows.push({ name: p.name, version: p.version, integrity: d.integrity, published_at: d.published_at, signatures: d.signatures, published_by: d.published_by, maintainers: d.maintainers, provenance, provenance_refused: proof && "refused" in proof ? proof.refused : null, previous: d.previous?.version ?? null, changes: changes.sort((a, b) => CHANGES.indexOf(a.change) - CHANGES.indexOf(b.change)) });
    }
  }));
  rows.sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`));
  const head = JSON.stringify({ schema: "purser.npm-registry/v1", as_of: day, registry: REGISTRY, keys: keys.map((k) => ({ keyid: k.keyid, expires: k.expires, spki: k.key })) }, null, 1).replace(/\n}$/, "");
  writeFileSync(join(ROOT, RECORD), `${head},\n "packages": [\n${rows.map((r) => `  ${JSON.stringify(r)}`).join(",\n")}\n ]\n}\n`);
}

async function main(argv: string[]): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  if (argv.includes("--update")) await update(today);
  const rec = Record_.parse(JSON.parse(readFileSync(join(ROOT, RECORD), "utf8"))), explained = Explained.parse(JSON.parse(readFileSync(join(ROOT, EXPLAINED), "utf8"))).entries;
  const locked = lockedByProducts(), problems = trustProblems(locked, rec, explained);
  console.log(`${new Set(locked.map((p) => `${p.name}@${p.version}`)).size} packages locked by the products; snapshot ${snapshotAge(rec.as_of, today).words}`);
  console.log(`${rec.packages.filter((r) => r.provenance).length} of ${rec.packages.length} prove the build they come from; ${explained.length} change(s) explained`);
  for (const p of problems) console.error(`! ${p}`);
  if (problems.length) process.exit(1);
  console.log("every one is signed by the registry, and no change is unexplained");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch((e: unknown) => { console.error(`npm-trust: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); });
