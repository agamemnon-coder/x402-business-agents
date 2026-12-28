// Which packages of a lockfile have a known vulnerability (P17-009): the OSV database's own records, matched here on this
// machine. The database is read whole (one zip a package registry), so no package name of ours is sent to anyone.
// A version or a range that cannot be read counts as affected: a person looks, nothing is passed over in silence.
import { inflateRawSync } from "node:zlib";
import { z } from "zod";
import type { Locked } from "../sentinel/advisories/lockfiles.js";

const Event = z.object({ introduced: z.string().optional(), fixed: z.string().optional(), last_affected: z.string().optional() }).passthrough();
const Affected = z.object({
  package: z.object({ name: z.string(), ecosystem: z.string() }).passthrough().optional(),
  ranges: z.array(z.object({ type: z.string(), events: z.array(Event) }).passthrough()).optional(),
  versions: z.array(z.string()).optional(),
}).passthrough();
export const OsvRecord = z.object({
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{3,60}$/), aliases: z.array(z.string().max(80)).optional(), published: z.string().max(40).optional(), modified: z.string().max(40).optional(), withdrawn: z.string().max(40).optional(),
  affected: z.array(Affected).optional(),
  severity: z.array(z.object({ type: z.string().max(20), score: z.string().max(200) }).passthrough()).nullish(),
  database_specific: z.object({ severity: z.string().max(20).nullish() }).passthrough().optional(),
}).passthrough();
export type OsvRecord = z.infer<typeof OsvRecord>;

/** The files of a zip, one at a time, as text (stored or deflated; zip64 directories read). */
export function* zipEntries(zip: Buffer): Generator<{ name: string; text: () => string }> {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a zip file");
  let count = zip.readUInt16LE(end + 10), at = zip.readUInt32LE(end + 16);
  if (count === 0xffff || at === 0xffffffff) {
    const big = Number(zip.readBigUInt64LE(end - 20 + 8));
    if (zip.readUInt32LE(end - 20) !== 0x07064b50 || zip.readUInt32LE(big) !== 0x06064b50) throw new Error("a zip64 file without its directory");
    count = Number(zip.readBigUInt64LE(big + 32)); at = Number(zip.readBigUInt64LE(big + 48));
  }
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error("a zip directory entry that is not one");
    const method = zip.readUInt16LE(at + 10), size = zip.readUInt32LE(at + 20), n = zip.readUInt16LE(at + 28), local = zip.readUInt32LE(at + 42);
    const name = zip.toString("utf8", at + 46, at + 46 + n);
    yield {
      name,
      text: () => {
        const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
        const raw = zip.subarray(from, from + size);
        if (method !== 0 && method !== 8) throw new Error(`${name}: a compression this reader does not know`);
        return (method === 8 ? inflateRawSync(raw) : raw).toString("utf8");
      },
    };
    at += 46 + n + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
}

const V = /^v?(\d{1,15}(?:\.\d{1,15}){0,3})(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
/** Semver order; null when either side is not a version this can read. */
export function compareVersions(a: string, b: string): number | null {
  const x = V.exec(a), y = V.exec(b);
  if (!x || !y) return null;
  const p = x[1]!.split(".").map(Number), q = y[1]!.split(".").map(Number);
  for (let i = 0; i < 4; i++) if ((p[i] ?? 0) !== (q[i] ?? 0)) return (p[i] ?? 0) < (q[i] ?? 0) ? -1 : 1;
  if (!x[2] || !y[2]) return x[2] ? -1 : y[2] ? 1 : 0;
  const s = x[2].split("."), t = y[2].split(".");
  for (let i = 0; i < Math.max(s.length, t.length); i++) {
    const c = s[i], d = t[i];
    if (c === undefined || d === undefined) return c === undefined ? -1 : 1;
    if (c === d) continue;
    const n = /^\d+$/.test(c), m = /^\d+$/.test(d);
    if (n && m) return Number(c) < Number(d) ? -1 : 1;
    return n !== m ? (n ? -1 : 1) : c < d ? -1 : 1;
  }
  return 0;
}

const nameOf = (eco: string, name: string) => (eco === "PyPI" ? name.toLowerCase().replace(/[-_.]+/g, "-") : name);

/** Whether a record's ranges or its list of versions take this package version. */
export function affects(r: OsvRecord, p: Locked): { hit: boolean; fixed: string[] } {
  let hit = false;
  const fixed = new Set<string>();
  for (const a of r.affected ?? []) {
    if (!a.package || a.package.ecosystem !== p.ecosystem || nameOf(p.ecosystem, a.package.name) !== nameOf(p.ecosystem, p.name)) continue;
    let mine = a.versions?.includes(p.version) ?? false;
    const ranges = (a.ranges ?? []).filter((x) => x.type !== "GIT");
    // Python versions are not semver: OSV lists them one by one, and that list decides when there is one.
    const listed = p.ecosystem === "PyPI" && (a.versions?.length ?? 0) > 0;
    if (!listed) for (const x of ranges) {
      let inside = false;
      const at = (v: string): number => (v === "0" ? 1 : compareVersions(p.version, v) ?? NaN);
      // Each event moves the state when the version is at or past it; events in version order (OSV's own rule).
      const events = [...x.events].sort((e, f) => { const u = e.introduced ?? e.fixed ?? e.last_affected ?? "0", w = f.introduced ?? f.fixed ?? f.last_affected ?? "0"; return u === "0" ? (w === "0" ? 0 : -1) : w === "0" ? 1 : compareVersions(u, w) ?? 0; });
      for (const e of events) {
        const c = at(e.introduced ?? e.fixed ?? e.last_affected ?? "0");
        if (Number.isNaN(c)) { inside = true; break; }
        if (e.introduced !== undefined && c >= 0) inside = true;
        if (e.fixed !== undefined && c >= 0) inside = false;
        if (e.last_affected !== undefined && c > 0) inside = false;
      }
      if (inside) mine = true;
    }
    if (!ranges.length && !(a.versions?.length)) mine = true;
    if (!mine) continue;
    hit = true;
    for (const x of ranges) for (const e of x.events) if (e.fixed && (compareVersions(p.version, e.fixed) ?? -1) < 0) fixed.add(e.fixed);
  }
  return { hit, fixed: [...fixed].sort((x, y) => compareVersions(x, y) ?? 0) };
}
