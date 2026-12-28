// Who stands behind each npm package Purser's products lock (P17-003, X-591-016), from the committed snapshot
// docs/security/npm-registry.json (npm run npm-trust -- --update): the registry's signature on the version, the build
// its provenance proves, who published it and who can publish it. Offline: the registry's signatures are verified again
// here, under the registry keys pinned in this file.
//
// Two answers. A refusal is never explained away: no signature, a wrong one, another file than the registry's,
// provenance that does not hold. A change is a person's to read: until docs/security/npm-registry-explained.json says
// why it is right, the check fails.
import { createHash } from "node:crypto";
import { z } from "zod";
import { npmSignatureRefusal, RegistryKey, RegistrySignature } from "../lib/npmSignature.js";
import { daysBetween } from "../sentinel/advisories/snapshot.js";

export const RECORD = "docs/security/npm-registry.json", EXPLAINED = "docs/security/npm-registry-explained.json";
/** The npm registry's signing keys, by their SHA-256. A key it adds is a change to this line, read by a person. */
export const NPM_KEYS: readonly string[] = ["SHA256:jl3bwswu80PjjokCgh0o2w5c2U4LhQAE57gj9cz1kzA", "SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U"];
/** Younger than this when the snapshot was taken: Dependabot waits five days, so it came another way. */
export const YOUNG_DAYS = 5;

/**
 * What a person must read before it passes. "The version before" is the one published just before it and, for a version
 * new to the snapshot, the one locked at the last snapshot too: someone who takes a package over can put out two.
 * - new_publisher: published by someone who neither published nor could publish the version before, or by nobody named;
 * - provenance_dropped: the version before proved its build, this one does not;
 * - built_elsewhere: its provenance names another repository than the package itself or the version before does;
 * - maintainer_added: someone can publish it now who could not at the last snapshot;
 * - young: published less than five days before the snapshot;
 * - install_script: it runs a script of its own when it is installed.
 */
export const CHANGES = ["new_publisher", "provenance_dropped", "built_elsewhere", "maintainer_added", "young", "install_script"] as const;

const User = z.string().max(214);
export const Row = z.object({
  name: z.string().max(214), version: z.string().max(80), integrity: z.string().max(200), published_at: z.string().max(40).nullable(), signatures: z.array(RegistrySignature).max(8),
  published_by: User.nullable(), maintainers: z.array(User).max(500), provenance: z.object({ repository: z.string(), workflow: z.string() }).strict().nullable(),
  /** Why its attestations did not hold; null when they did or when it has none. */
  provenance_refused: z.string().max(400).nullable(), previous: z.string().max(80).nullable(),
  changes: z.array(z.object({ change: z.enum(CHANGES), detail: z.string().max(400) }).strict()),
}).strict();
export type Row = z.infer<typeof Row>;
/** A registry key as the record writes it: the public key under `spki`, so no secret scanner takes it for a secret. */
const KeyRow = z.object({ keyid: z.string(), expires: z.string().nullable(), spki: z.string() }).strict().transform((k) => RegistryKey.parse({ keyid: k.keyid, keytype: "ecdsa-sha2-nistp256", scheme: "ecdsa-sha2-nistp256", key: k.spki, expires: k.expires }));
export const Record_ = z.object({ schema: z.literal("purser.npm-registry/v1"), as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), registry: z.string(), keys: z.array(KeyRow).min(1).max(16), packages: z.array(Row) }).strict();
export type TrustRecord = z.infer<typeof Record_>;
const Entry = z.object({ package: z.string(), version: z.string(), change: z.enum(CHANGES), detail: z.string(), why: z.string().min(40), looked_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();
export const Explained = z.object({ schema: z.literal("purser.npm-registry-explained/v1"), note: z.string(), entries: z.array(Entry) }).strict();
export type Explanation = z.infer<typeof Entry>;

export interface LockedNpm { name: string; version: string; integrity: string | null; resolved: string | null; lockfile: string; script: boolean }

/**
 * The packages an npm lockfile installs from a registry, bundled and linked ones left out. An entry's own word that it is
 * bundled is not enough: npm fetches one that turns out not to be in the bundle. It must lie under a package that bundles,
 * and name no address. One without a version stays in, to fail.
 */
export function lockedNpm(lockfile: string, text: string): LockedNpm[] {
  const lock = z.object({ packages: z.record(z.string(), z.object({ name: z.string().optional(), version: z.string().optional(), integrity: z.string().optional(), resolved: z.string().optional(), link: z.boolean().optional(), inBundle: z.boolean().optional(), bundleDependencies: z.unknown().optional(), hasInstallScript: z.boolean().optional() }).passthrough()) }).parse(JSON.parse(text));
  const out = new Map<string, LockedNpm>();
  const bundles = Object.entries(lock.packages).filter(([at, p]) => at && (p.bundleDependencies === true || (Array.isArray(p.bundleDependencies) && p.bundleDependencies.length))).map(([at]) => `${at}/`);
  for (const [at, p] of Object.entries(lock.packages)) {
    const i = at.lastIndexOf("node_modules/");
    if (i < 0 || p.link || (p.inBundle && !p.resolved && bundles.some((b) => at.startsWith(b)))) continue;
    const name = p.name ?? at.slice(i + 13);
    out.set(`${name}@${p.version} ${p.integrity} ${p.resolved}`, { name, version: p.version ?? "", integrity: p.integrity ?? null, resolved: p.resolved ?? null, lockfile, script: p.hasInstallScript === true });
  }
  return [...out.values()];
}

/** What every P-256 public key in SPKI form starts with; the point's 65 bytes follow, and nothing after them. */
const P256_SPKI = Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex");
const wire = (b: Buffer): Buffer => { const n = Buffer.alloc(4); n.writeUInt32BE(b.length); return Buffer.concat([n, b]); };
/** A key's name is the SHA-256 of the key as SSH writes it: a record cannot carry another key under a pinned name. */
export function keyIdOf(k: RegistryKey): string {
  const der = Buffer.from(k.key, "base64");
  if (der.length !== P256_SPKI.length + 65 || !der.subarray(0, P256_SPKI.length).equals(P256_SPKI)) return "a key that is not P-256";
  return `SHA256:${createHash("sha256").update(Buffer.concat([wire(Buffer.from("ecdsa-sha2-nistp256")), wire(Buffer.from("nistp256")), wire(der.subarray(-65))])).digest("base64").replace(/=+$/, "")}`;
}

/** One version as the registry describes it. */
export interface Described { published_by: string | null; published_at: string | null; maintainers: string[]; provenance: boolean; repository: string | null; previous: { version: string; published_by: string | null; maintainers: string[]; provenance: boolean; repository?: string | null } | null }

const repo = (url: string | null): string | null => {
  const m = /(github|gitlab)\.com[/:]([^#?\s]+)/i.exec(url ?? "") ?? /^(github|gitlab)?:?([\w.-]+\/[\w.-]+)$/i.exec(url ?? "");
  return m ? `${(m[1] ?? "github").toLowerCase()}.com/${m[2]!.replace(/\/(?:tree|blob)\/.*$/, "").replace(/\/+$/, "").replace(/\.git$/, "").toLowerCase()}` : null;
};
/** npm's own name for a CI that publishes without a person's token; with proven provenance it is no hand-over. */
const CI = "github actions";

/**
 * What changed about a package that a person must read. `before`: who could publish it at the last snapshot. `last`: the
 * version of it locked then, for a version that is new to the lockfiles.
 */
export function changesOf(d: Described, proven: Row["provenance"], day: string, script: boolean, before: readonly string[] | null, last: Row | null = null): Row["changes"] {
  const out: Row["changes"] = [], prev = d.previous;
  const strange = (p: { published_by: string | null; maintainers: readonly string[] }) => d.published_by !== p.published_by && !p.maintainers.includes(d.published_by ?? "") && !((d.published_by === CI || d.published_by === "gitlab ci/cd") && proven);
  const by = d.published_by ?? "nobody named";
  if (prev && strange(prev)) out.push({ change: "new_publisher", detail: `${by}; ${prev.version} was published by ${prev.published_by ?? "nobody named"}` });
  else if (last && strange(last)) out.push({ change: "new_publisher", detail: `${by}; ${last.version}, locked before, was published by ${last.published_by ?? "nobody named"}` });
  if (prev?.provenance && !proven) out.push({ change: "provenance_dropped", detail: `${prev.version} had it` });
  else if (last?.provenance && !proven) out.push({ change: "provenance_dropped", detail: `${last.version}, locked before, had it` });
  const said = repo(d.repository), prevSaid = repo(prev?.repository ?? null);
  if (proven && said !== proven.repository) out.push({ change: "built_elsewhere", detail: `built in ${proven.repository}; the package says ${said ?? "nothing"}` });
  else if (proven && prevSaid && prevSaid !== proven.repository) out.push({ change: "built_elsewhere", detail: `built in ${proven.repository}; ${prev!.version} said ${prevSaid}` });
  else if (proven && last?.provenance && last.provenance.repository !== proven.repository) out.push({ change: "built_elsewhere", detail: `built in ${proven.repository}; ${last.version}, locked before, in ${last.provenance.repository}` });
  const added = before ? d.maintainers.filter((m) => !before.includes(m)) : [];
  if (added.length) out.push({ change: "maintainer_added", detail: added.join(", ").slice(0, 400) });
  if (d.published_at && daysBetween(d.published_at.slice(0, 10), day) < YOUNG_DAYS) out.push({ change: "young", detail: `published ${d.published_at.slice(0, 10)}` });
  if (script) out.push({ change: "install_script", detail: "runs when installed" });
  return out;
}

/** Every reason the locked packages do not pass: refusals, changes nobody explained, packages not looked up. */
export function trustProblems(locked: readonly LockedNpm[], rec: TrustRecord, explained: readonly Explanation[]): string[] {
  const out: string[] = [], used = new Set<Explanation>();
  for (const k of rec.keys) if (keyIdOf(k) !== k.keyid || !NPM_KEYS.includes(k.keyid)) out.push(`${k.keyid} is not a registry key pinned in src/advisories/npmTrust.ts`);
  const keys = rec.keys.filter((k) => keyIdOf(k) === k.keyid && NPM_KEYS.includes(k.keyid));
  const rows = new Map(rec.packages.map((r) => [`${r.name}@${r.version}`, r]));
  const seen = new Set<string>();
  for (const p of locked) {
    const label = `${p.name}@${p.version}`;
    if (!p.resolved?.startsWith("https://registry.npmjs.org/")) { out.push(`${label} (${p.lockfile}) does not come from the npm registry`); continue; }
    const r = rows.get(label);
    if (!r) { out.push(`${label} (${p.lockfile}) has not been looked up; run npm run npm-trust -- --update`); continue; }
    if (p.integrity !== r.integrity) { out.push(`${label} (${p.lockfile}) locks another file than the registry's`); continue; }
    if (seen.has(label)) continue;
    seen.add(label);
    const why = npmSignatureRefusal({ ...r, publishedAt: r.published_at }, keys);
    if (why) out.push(why);
    if (!r.published_at) out.push(`${label}: the registry does not say when it was published`);
    if (r.provenance_refused) out.push(r.provenance_refused);
    for (const c of r.changes) {
      const e = explained.find((x) => x.package === r.name && x.version === r.version && x.change === c.change && x.detail === c.detail);
      if (e) used.add(e); else out.push(`${label}: ${c.change} (${c.detail}), and ${EXPLAINED} does not say why that is right`);
    }
  }
  for (const e of explained) if (!used.has(e)) out.push(`${EXPLAINED}: ${e.package}@${e.version} ${e.change} explains nothing any more; take it out`);
  return [...new Set(out)];
}
