// The SELinux check of an image build (P06-016): every Purser service of the image is in the record (domains.json) with
// its own domain, or a plain reason why it has none; and a domain we name is really in the
// compiled policy, neither unconfined nor permissive. One finding and the build stops, so a new service can never ship
// unconfined without a person having written down why.
//
//   node domains.ts <domains.json> <module.te> <facts dir> <unit dir>...
//
// <facts dir> holds what setools read from the policy the module was just linked into: types (seinfo -t), unconfined
// (seinfo -a unconfined_domain_type -x) and permissive (seinfo --permissive -x). Node 24 runs this file as it is, so it
// imports only Node's own modules and keeps to types that can simply be left out.
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

export interface Entry { domain?: string; unconfined?: string }
export interface Unit { name: string; text: string }
export interface Facts { types: ReadonlySet<string>; unconfined: ReadonlySet<string>; permissive: ReadonlySet<string> }
export interface Input { record: unknown; te: string; units: readonly Unit[]; facts: Facts }

/** A reason has to say something: shorter than this is a shrug. */
export const MIN_REASON = 40;
const TYPE = /^[a-z][a-z0-9_]{1,60}_t$/;
const one = (e: Entry) => [e.domain, e.unconfined].filter((x) => typeof x === "string").length === 1;

/** The domains a module declares: the types given to its domain macro. */
export function declared(te: string): Set<string> {
  const body = te.replace(/#.*$/gm, "");
  return new Set([...body.matchAll(/^purserws_domain\((\w+)/gm)].map((m) => m[1]!));
}

/** The unit's SELinuxContext= values (the last one counts for systemd; two of them is a mistake). */
export const contexts = (text: string): string[] => [...text.matchAll(/^SELinuxContext=(.*)$/gm)].map((m) => m[1]!.trim());

/** What is wrong, in words a person can act on; an empty list lets the build go on. */
export function problems(i: Input): string[] {
  const out: string[] = [];
  const r = i.record as { schema?: unknown; units?: Record<string, Entry> } | null;
  if (!r || typeof r !== "object" || r.schema !== "purser.selinux-domains/v1" || !r.units || typeof r.units !== "object") return ["domains.json is not a purser.selinux-domains/v1 record"];
  const own = declared(i.te), body = i.te.replace(/#.*$/gm, "");
  if (/^\s*permissive\s/m.test(body) || /\bunconfined_domain(_noaudit)?\(/.test(body)) out.push("the module makes a domain permissive or unconfined");
  if (i.units.length === 0) out.push("no Purser unit was found to check");
  const names = new Set(i.units.map((u) => u.name));
  for (const n of Object.keys(r.units)) if (!names.has(n)) out.push(`${n}: in the record, but not in the image`);
  const used = new Set<string>();
  for (const u of i.units) {
    const e = Object.hasOwn(r.units, u.name) ? r.units[u.name] : undefined, ctx = contexts(u.text);
    if (!e) { out.push(`${u.name}: neither a domain nor a reason in domains.json`); continue; }
    if (!one(e)) { out.push(`${u.name}: give exactly one of domain or unconfined`); continue; }
    if (e.unconfined !== undefined) {
      if (e.unconfined.trim().length < MIN_REASON) out.push(`${u.name}: unconfined without a real reason`);
      if (ctx.length) out.push(`${u.name}: the record says unconfined, the unit names ${ctx.join(", ")}`);
      continue;
    }
    const d = e.domain!;
    if (!TYPE.test(d)) { out.push(`${u.name}: ${d} is not a domain's name`); continue; }
    if (!i.facts.types.has(d)) out.push(`${u.name}: ${d} is not in the compiled policy`);
    if (i.facts.unconfined.has(d)) out.push(`${u.name}: ${d} is unconfined in the compiled policy`);
    if (i.facts.permissive.has(d)) out.push(`${u.name}: ${d} is permissive in the compiled policy`);
    used.add(d);
    if (!own.has(d)) out.push(`${u.name}: ${d} is not one of our module's domains`);
    if (ctx.length !== 1 || ctx[0] !== `-system_u:system_r:${d}:s0`) out.push(`${u.name}: SELinuxContext=-system_u:system_r:${d}:s0 is missing`);
  }
  for (const d of own) if (!used.has(d)) out.push(`${d}: declared, but no unit runs in it`);
  return out;
}

/** The type names of a seinfo listing (one a line, attributes and a semicolon after it). */
export function typesOf(text: string): Set<string> {
  return new Set([...text.matchAll(/^\s+(?:type\s+)?([a-z][a-z0-9_]*_t)\b/gm)].map((m) => m[1]!));
}

/** The services of the given unit folders: Purser's own, and every unit the record names. A user unit is "user/<name>". */
export function readUnits(dirs: readonly string[], named: ReadonlySet<string>): Unit[] {
  const out = new Map<string, Unit>();
  for (const d of dirs) for (const f of readdirSync(d)) {
    const name = basename(d) === "user" ? `user/${f}` : f;
    if (f.endsWith(".service") && (f.startsWith("purser-") || named.has(name))) out.set(name, { name, text: readFileSync(join(d, f), "utf8") });
  }
  return [...out.values()];
}

/** The whole check; the exit code (0 only when every service was checked and nothing is wrong). */
export function main(args: readonly string[]): number {
  const [rec, te, factsDir, ...dirs] = args;
  if (!rec || !te || !factsDir || dirs.length === 0) { process.stderr.write("usage: domains.ts <domains.json> <module.te> <facts dir> <unit dir>...\n"); return 2; }
  const record = JSON.parse(readFileSync(rec, "utf8")) as { units?: Record<string, Entry> };
  const list = (n: string) => typesOf(readFileSync(join(factsDir, n), "utf8"));
  const facts: Facts = { types: list("types"), unconfined: list("unconfined"), permissive: list("permissive") };
  const units = readUnits(dirs, new Set(Object.keys(record.units ?? {})));
  // setools that answered nothing is a failed check, never a clean one.
  const bad = [...(facts.unconfined.has("unconfined_t") && facts.types.size > 100 ? [] : ["the policy's types could not be read"]), ...problems({ record, te: readFileSync(te, "utf8"), units, facts })];
  for (const b of bad) process.stderr.write(`selinux: REFUSED: ${b}\n`);
  if (!bad.length) process.stdout.write(`selinux: ${units.length} Purser services checked, every one with a domain or a reason\n`);
  return bad.length ? 1 : 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
