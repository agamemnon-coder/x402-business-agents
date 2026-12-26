// The base's pin (ROADMAP.md #763; the logic and its checks: ../src/basePin.ts). The base is our own copy of Fedora's
// image, in ghcr.io/agamemnon-coder/fedora-silverblue; the owner makes a copy with
// .github/workflows/workstation-base-copy.yml.
//
//   npx tsx appliance/workstation/scripts/repin-base.ts --check
//       exit 0: the pin is the newest copy; exit 3: there is a newer copy (printed); exit 4: the pinned copy is not
//       there, with the steps to take; exit 1: refused (a check failed: older version, bytes that do not hash, ...).
//       It also says when Fedora serves something newer than the pin (start the copy workflow).
//   npx tsx appliance/workstation/scripts/repin-base.ts --require-copy
//       only: is the pinned copy there? exit 0 or 4 (the image build's first step)
//   npx tsx appliance/workstation/scripts/repin-base.ts --plan
//       what the copy workflow copies: Fedora's image of today, checked, as "version=..." and "digest=..." (linux/amd64)
//   npx tsx appliance/workstation/scripts/repin-base.ts --write [--date YYYY-MM-DD] [--rpm-list FILE] [--body FILE]
//       rewrites the Containerfile's ARG BASE and its comment to the newest copy, writes base-pin.json, and writes the
//       pull request's body (version, digests, kernel, the package diff, the checklist) to FILE (default: stdout).
//       Exit 0 with nothing written when the pin is already current; exit 4 when there is no copy.
//
// --rpm-list: `podman run --rm --entrypoint rpm <new base> -qa --qf '%{NAME}\t%{EPOCHNUM}:%{VERSION}-%{RELEASE}.%{ARCH}\n'`
// so every package's version is compared, not only those with a layer of their own. The network: quay.io and ghcr.io
// only, read only, anonymous. Nothing here pushes, opens a pull request or merges.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BASE_LINE_RE, BasePin, checkAdvance, CopyMissing, diffPackages, parseRpmList, pinRecord, prBody, RepinError, requireCopy, resolveBase, resolveCopy, rewriteContainerfile, type Fetch } from "../src/basePin.js";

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
  if (!pinned) throw new RepinError("the Containerfile's ARG BASE does not name our copy of fedora-silverblue:45 by digest");
  const previous = readRecord();
  if (previous && previous.digest !== `sha256:${pinned}`) throw new RepinError("base-pin.json and the Containerfile name different digests: fix by hand first");
  const pin = `sha256:${pinned}`;
  if (args.includes("--require-copy")) { await requireCopy(fetchFn, pin); console.log(`the pinned copy is there: ${pin}`); return 0; }
  if (args.includes("--plan")) {
    const fedora = await resolveBase(fetchFn);
    checkAdvance(previous, fedora);
    console.log(`version=${fedora.version}\ndigest=${fedora.amd64}`);
    return 0;
  }
  if (args.includes("--check")) {
    const fedora = await resolveBase(fetchFn);
    checkAdvance(previous, fedora);
    if (fedora.amd64 !== pin) console.log(`Fedora serves ${fedora.version}, newer than the pin: start workstation-base-copy.yml to copy it`);
    await requireCopy(fetchFn, pin);
  } else if (!args.includes("--write")) { console.error("say --check, --require-copy, --plan or --write"); return 2; }
  const next = await resolveCopy(fetchFn);
  checkAdvance(previous, next);
  const current = next.amd64 === pin;
  if (args.includes("--check")) { console.log(current ? `current: ${next.version} ${pin}` : `stale: pinned ${pin.slice(0, 19)}..., the newest copy is ${next.version} ${next.amd64}`); return current ? 0 : 3; }
  if (current && previous) { console.log(`current: ${next.version}; nothing written`); return 0; }
  const date = opt("--date") ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RepinError("--date is YYYY-MM-DD");
  const rpmFile = opt("--rpm-list");
  const record = pinRecord(next, date, rpmFile ? parseRpmList(readFileSync(rpmFile, "utf8")) : null);
  writeFileSync(CONTAINERFILE, rewriteContainerfile(containerfile, next.amd64, date));
  writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`);
  const body = prBody(previous, record, previous ? diffPackages(previous, record) : null);
  const out = opt("--body");
  if (out) writeFileSync(out, body); else process.stdout.write(body);
  console.error(`re-pinned to ${record.version} ${record.digest}`);
  return 0;
}

main().then((code) => { process.exitCode = code; }, (e: unknown) => {
  const missing = e instanceof CopyMissing;
  const text = missing ? e.message : e instanceof RepinError ? `refused: ${e.message}` : `failed: ${(e as Error).message}`;
  console.error(process.env.GITHUB_ACTIONS === "true" ? `::error title=The base image::${text}` : text);
  process.exitCode = missing ? 4 : 1;
});
