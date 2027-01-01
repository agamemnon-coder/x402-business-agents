// The image's packages against Fedora's security advisories (P06-041, P06-042). The image is built from one pinned
// updates compose (appliance/pins/inputs.env); every security advisory Fedora published after it, for a package the
// image carries, is a fix the image does not have yet: the reason to move the pin and build (appliance/SUPPLY-CHAIN.md,
// "Security updates"). An advisory for the kernel is marked: it needs the emergency path, a new UKI.
//
//   npm run os:advisories                    the newest updates compose on kojipkgs against the pinned one
//   npm run os:advisories -- --check         exits 1 when a Critical or Important advisory affects the image, 2 when
//                                            Fedora's feed could not be read (nothing was looked at then)
//   npm run os:advisories -- --pin           moves the pin to the newest compose: its name and hash in pins/inputs.env, and
//                                            the security advisories it already holds in pins/updates-security.txt
// .github/workflows/os-advisories.yml runs the check every week.
//
// Fedora keeps an updates compose for about ten days, so what the pinned one already held is written down when it is
// pinned (pins/updates-security.txt) and never asked for again. The list must name the pinned compose and its hash. The
// newest compose's updateinfo is checked against the checksum its repomd.xml gives. The feed's text is data: only fixed fields and CVE ids are taken from it. Which packages the image
// carries: pins/packages.lock once the build machine has written it (every dependency), until then the packages
// mkosi.conf and its profiles name (dependencies such as glibc are then not matched; the record says which).

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { zstdDecompressSync } from "node:zlib";

const APPLIANCE = "appliance";
const OUT = "docs/security/os-advisories.json";
const INPUTS = join(APPLIANCE, "pins/inputs.env"), HELD = join(APPLIANCE, "pins/updates-security.txt");

export interface Advisory { id: string; type: string; severity: string; issued: string; cves: string[]; packages: string[]; names: string[] }

const attr = (tag: string, name: string): string => tag.match(new RegExp(`\\b${name}="([^"]{0,200})"`))?.[1] ?? "";
const ID = /^FEDORA-\d{4}-[0-9a-f]{6,16}$/;
const SAFE = /^[A-Za-z0-9._+~-]{1,120}$/;

/** Each <update> of an updateinfo.xml: fixed fields, CVE ids from anywhere in it, and its x86_64 and noarch packages. */
export function parseUpdateinfo(xml: string): Advisory[] {
  const out: Advisory[] = [];
  for (const m of xml.matchAll(/<update\b([^>]*)>([\s\S]*?)<\/update>/g)) {
    const head = m[1]!, body = m[2]!;
    const id = body.match(/<id>([^<]{1,60})<\/id>/)?.[1] ?? "";
    if (!ID.test(id)) continue;
    const severity = body.match(/<severity>([A-Za-z]{1,20})<\/severity>/)?.[1] ?? "None";
    const issued = attr(body.match(/<issued\b[^>]*>/)?.[0] ?? "", "date").slice(0, 10);
    const cves = [...new Set([...body.matchAll(/CVE-\d{4}-\d{4,7}/g)].map((c) => c[0]))].sort();
    const packages: string[] = [], names = new Set<string>();
    for (const p of body.matchAll(/<package\b[^>]*>/g)) {
      const [name, version, release, arch] = ["name", "version", "release", "arch"].map((a) => attr(p[0], a));
      if (arch !== "x86_64" && arch !== "noarch") continue;
      if (![name, version, release].every((x) => SAFE.test(x!))) continue;
      packages.push(`${name}-${version}-${release}.${arch}`);
      names.add(name!);
    }
    out.push({ id, type: attr(head, "type").replace(/[^a-z]/g, "").slice(0, 20), severity, issued: /^\d{4}-\d{2}-\d{2}$/.test(issued) ? issued : "", cves, packages: [...new Set(packages)].sort(), names: [...names].sort() });
  }
  return out;
}

/** Security advisories in the newer feed that the pinned compose did not hold yet. */
export function newSecurity(held: readonly string[], latest: Advisory[]): Advisory[] {
  const had = new Set(held);
  return latest.filter((a) => a.type === "security" && !had.has(a.id));
}

/** What the pinned compose already held, as pins/updates-security.txt says it. */
export const heldText = (compose: string, repomdSha: string, feed: Advisory[]): string =>
  `# The security advisories that the pinned updates compose already holds (npm run os:advisories -- --pin writes this).\n`
  + `compose ${compose}\nrepomd-sha256 ${repomdSha}\n${feed.filter((a) => a.type === "security").map((a) => a.id).sort().join("\n")}\n`;

/** The list read back: an error when it is of another compose than the pinned one, or holds anything but advisory ids. */
export function readHeld(text: string, compose: string, repomdSha: string): string[] {
  const lines = text.split("\n").filter((l) => l && !l.startsWith("#"));
  if (lines[0] !== `compose ${compose}` || lines[1] !== `repomd-sha256 ${repomdSha}`) throw new Error(`${HELD} is not of the pinned compose ${compose}: run npm run os:advisories -- --pin`);
  const ids = lines.slice(2);
  if (!ids.length || ids.some((i) => !ID.test(i))) throw new Error(`${HELD} holds no advisory, or a line that is none`);
  return ids;
}

/** Those that name a package the image carries, sorted by id. */
export function affecting(advs: Advisory[], image: Set<string>): (Advisory & { matched: string[]; kernel: boolean })[] {
  return advs.map((a) => ({ ...a, matched: a.names.filter((n) => image.has(n)) }))
    .filter((a) => a.matched.length > 0)
    .map((a) => ({ ...a, kernel: a.matched.some((n) => /^kernel(-|$)/.test(n)) }))
    .sort((x, y) => x.id.localeCompare(y.id));
}

/** The packages the image carries: the lock's names when there is one, else every Packages= list of mkosi.conf and its profiles. */
export function imagePackageNames(): Set<string> {
  const lock = join(APPLIANCE, "pins/packages.lock");
  if (existsSync(lock)) return new Set(readFileSync(lock, "utf8").split("\n").map((l) => l.trim().split(/\s+/)[0] ?? "").filter((n) => SAFE.test(n)));
  const files = ["mkosi.conf", ...readdirSync(join(APPLIANCE, "mkosi.conf.d")).filter((f) => f.endsWith(".conf")).map((f) => `mkosi.conf.d/${f}`)];
  const names = new Set<string>();
  for (const f of files) {
    let inList = false;
    for (const line of readFileSync(join(APPLIANCE, f), "utf8").split("\n")) {
      if (/^Packages=/.test(line)) { inList = true; const v = line.slice(9).trim(); for (const n of v.split(/[\s,]+/)) if (SAFE.test(n)) names.add(n); continue; }
      if (!inList) continue;
      if (/^\s+#/.test(line) || line.trim() === "") continue;
      if (!/^\s/.test(line)) { inList = false; continue; }
      for (const n of line.trim().split(/[\s,]+/)) if (SAFE.test(n)) names.add(n);
    }
  }
  return names;
}

/** Whether the pin has to move now: one advisory Fedora calls Critical or Important is enough. */
export const due = (hit: readonly { severity: string }[]): boolean => hit.some((h) => h.severity === "Critical" || h.severity === "Important");

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
async function get(url: string): Promise<Buffer> {
  const r = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
async function updateinfo(base: string, compose: string): Promise<{ repomdSha: string; feed: Advisory[] }> {
  const root = `${base}/updates/${compose}/compose/Everything/x86_64/os`;
  const repomd = await get(`${root}/repodata/repomd.xml`);
  const block = repomd.toString().match(/<data type="updateinfo">([\s\S]*?)<\/data>/)?.[1] ?? "";
  const href = block.match(/<location href="(repodata\/[0-9a-f]{64}-updateinfo\.xml\.zst)"/)?.[1];
  const sum = block.match(/<checksum type="sha256">([0-9a-f]{64})<\/checksum>/)?.[1];
  if (!href || !sum) throw new Error(`${compose}: no updateinfo in repomd.xml`);
  const zst = await get(`${root}/${href}`);
  if (sha256(zst) !== sum) throw new Error(`${compose}: updateinfo does not match its repomd.xml checksum`);
  const feed = parseUpdateinfo(zstdDecompressSync(zst).toString("utf8"));
  if (!feed.some((a) => a.type === "security")) throw new Error(`${compose}: no security advisory in its updateinfo`);
  return { repomdSha: sha256(repomd), feed };
}

/** pins/inputs.env with the updates compose moved; every other line as it was. */
export function movedPin(env: string, compose: string, repomdSha: string): string {
  const set = (text: string, key: string, value: string): string => {
    const re = new RegExp(`^${key}=.*$`, "gm");
    if ((text.match(re) ?? []).length !== 1) throw new Error(`${INPUTS} does not name ${key} once`);
    return text.replace(re, `${key}=${value}`);
  };
  return set(set(env, "FEDORA_UPDATES_COMPOSE", compose), "FEDORA_UPDATES_REPOMD_SHA256", repomdSha);
}

async function main(): Promise<void> {
  const env = Object.fromEntries(readFileSync(INPUTS, "utf8").split("\n").map((l) => l.match(/^([A-Z_0-9]+)=(.*)$/)).filter(Boolean).map((m) => [m![1]!, m![2]!]));
  const base = env.FEDORA_COMPOSE_BASE!, rel = env.FEDORA_RELEASE!, pinnedCompose = env.FEDORA_UPDATES_COMPOSE!, pinnedSha = env.FEDORA_UPDATES_REPOMD_SHA256!;
  const listing = (await get(`${base}/updates/`)).toString();
  const latestCompose = [...new Set([...listing.matchAll(new RegExp(`Fedora-${rel}-updates-(\\d{8})\\.(\\d+)`, "g"))].map((m) => m[0]))].sort().pop();
  if (!latestCompose) throw new Error("no updates compose listed");
  if (process.argv.includes("--pin")) {
    const status = (await get(`${base}/updates/${latestCompose}/STATUS`)).toString().trim();
    if (!/^FINISHED(_INCOMPLETE)?$/.test(status)) throw new Error(`${latestCompose} is not finished (${status.replace(/[^A-Z_]/g, "").slice(0, 30)})`);
    const now = await updateinfo(base, latestCompose);
    writeFileSync(HELD, heldText(latestCompose, now.repomdSha, now.feed));
    writeFileSync(INPUTS, movedPin(readFileSync(INPUTS, "utf8"), latestCompose, now.repomdSha));
    console.log(`the pin is ${latestCompose}, repomd.xml ${now.repomdSha}: build and test the image before a release (appliance/SUPPLY-CHAIN.md)`);
    return;
  }
  const held = readHeld(readFileSync(HELD, "utf8"), pinnedCompose, pinnedSha);
  if (!listing.includes(`${pinnedCompose}/`)) console.log(`${pinnedCompose} has left Fedora's host: the image builds from a mirror of it, or from a newer pin`);
  const { feed: latest } = await updateinfo(base, latestCompose);
  const image = imagePackageNames();
  const fresh = newSecurity(held, latest);
  const hit = affecting(fresh, image);
  const day = (c: string) => Date.parse(`${c.match(/(\d{4})(\d{2})(\d{2})\.\d+$/)!.slice(1, 4).join("-")}T00:00:00Z`);
  const record = {
    format: "purser.os-advisories/v1",
    pinned_compose: pinnedCompose,
    latest_compose: latestCompose,
    days_behind: Math.round((day(latestCompose) - day(pinnedCompose)) / 864e5),
    packages_matched_from: existsSync(join(APPLIANCE, "pins/packages.lock")) ? "pins/packages.lock (every package of the image)" : `the ${image.size} packages mkosi.conf and its profiles name (dependencies are matched once pins/packages.lock is written)`,
    security_advisories_since_pin: fresh.length,
    affecting_image: hit.length,
    by_severity: Object.fromEntries(["Critical", "Important", "Moderate", "Low", "None"].map((s) => [s, hit.filter((h) => h.severity === s).length])),
    kernel: hit.filter((h) => h.kernel).map((h) => h.id),
    advisories: hit.map((h) => ({ id: h.id, severity: h.severity, issued: h.issued, matched: h.matched, cves: h.cves, kernel: h.kernel })),
  };
  writeFileSync(OUT, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`${OUT}: ${pinnedCompose} is ${record.days_behind} day(s) behind ${latestCompose}; ${fresh.length} security advisories since, ${hit.length} for the image's packages (${record.kernel.length} kernel)`);
  if (process.argv.includes("--check") && due(hit)) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main().catch((e: unknown) => { console.error(`not looked at: ${(e as Error).message}`); process.exit(2); });
