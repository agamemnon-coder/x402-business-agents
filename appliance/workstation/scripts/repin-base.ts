// Re-pin Purser OS Workstation's base by robot (ROADMAP.md #763; the logic and its checks: ../src/basePin.ts).
//
//   npx tsx appliance/workstation/scripts/repin-base.ts --check
//       exit 0: the pin is what fedora-silverblue:45 is today; exit 3: a newer base is served (printed), or the pinned
//       digest is gone from quay.io; exit 1: refused (a check failed: older version, bytes that do not hash, ...)
//   npx tsx appliance/workstation/scripts/repin-base.ts --write [--date YYYY-MM-DD] [--rpm-list FILE] [--body FILE]
//       rewrites the Containerfile's ARG BASE and its comment, writes base-pin.json, and writes the pull request's body
//       (version, digests, kernel, the package diff, the checklist) to FILE (default: stdout). Exit 0 with nothing
//       written when the pin is already current.
//
// --rpm-list: `podman run --rm --entrypoint rpm <new base> -qa --qf '%{NAME}\t%{EPOCHNUM}:%{VERSION}-%{RELEASE}.%{ARCH}\n'`
// so every package's version is compared, not only those with a layer of their own. The network: quay.io only, read
// only, anonymous. Nothing here pushes, opens a pull request or merges: the workflow (docs/security/purser-os-support.md,
// "The weekly re-pin") does the first two, a person the last.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BASE_LINE_RE, BasePin, checkAdvance, diffPackages, parseRpmList, pinRecord, prBody, registry, RepinError, resolveBase, rewriteContainerfile, type Fetch } from "../src/basePin.js";

const HERE = join(import.meta.dirname, "..");
export const CONTAINERFILE = join(HERE, "Containerfile");
export const RECORD = join(HERE, "base-pin.json");

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] ?? null : null; };
const readRecord = (): BasePin | null => { try { return BasePin.parse(JSON.parse(readFileSync(RECORD, "utf8"))); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw new RepinError(`base-pin.json does not have its shape: ${(e as Error).message.slice(0, 200)}`); } };

async function main(): Promise<number> {
  const fetchFn = fetch as unknown as Fetch;
  const containerfile = readFileSync(CONTAINERFILE, "utf8");
  const pinned = BASE_LINE_RE.exec(containerfile)?.[1];
  if (!pinned) throw new RepinError("the Containerfile's ARG BASE does not name fedora-silverblue:45 by digest");
  const previous = readRecord();
  if (previous && previous.digest !== `sha256:${pinned}`) throw new RepinError("base-pin.json and the Containerfile name different digests: fix by hand first");
  const next = await resolveBase(fetchFn);
  checkAdvance(previous, next);
  const current = next.digest === `sha256:${pinned}`;
  if (args.includes("--check")) {
    const served = current || (await registry(fetchFn).has(`sha256:${pinned}`));
    console.log(current ? `current: ${next.version} ${next.digest}` : `stale: pinned sha256:${pinned.slice(0, 12)}... (${served ? "still served" : "gone from quay.io: the build breaks"}), today ${next.version} ${next.digest}`);
    return current ? 0 : 3;
  }
  if (!args.includes("--write")) { console.error("say --check or --write"); return 2; }
  if (current && previous) { console.log(`current: ${next.version}; nothing written`); return 0; }
  const date = opt("--date") ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RepinError("--date is YYYY-MM-DD");
  const rpmFile = opt("--rpm-list");
  const record = pinRecord(next, date, rpmFile ? parseRpmList(readFileSync(rpmFile, "utf8")) : null);
  writeFileSync(CONTAINERFILE, rewriteContainerfile(containerfile, next.digest, date));
  writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`);
  const body = prBody(previous, record, previous ? diffPackages(previous, record) : null);
  const out = opt("--body");
  if (out) writeFileSync(out, body); else process.stdout.write(body);
  console.error(`re-pinned to ${record.version} ${record.digest}`);
  return 0;
}

main().then((code) => { process.exitCode = code; }, (e: unknown) => {
  console.error(e instanceof RepinError ? `refused: ${e.message}` : `failed: ${(e as Error).message}`);
  process.exitCode = 1;
});
