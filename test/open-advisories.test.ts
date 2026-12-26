// The open advisories, ranked by exploitation, each with the day to fix it by (P17-009, P20-017; src/advisories/).
// Breaks if an affected version is passed over, if an exploited hole does not come first, if a date is later than the
// policy's, if a written "fixed" hides a package that is still there, if a snapshot that is not the pinned one is read,
// or if an old one does not say it is old. No network: the snapshots are committed, the rest is made up.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { affects, compareVersions, OsvRecord, zipEntries } from "../src/advisories/osv.js";
import { lockedPackages } from "../src/sentinel/advisories/lockfiles.js";
import { advisoryLine, FIX_WITHIN, rankAdvisories, rankRepository, WAIT_AT_MOST, Waiting, type RankInput, type Wait } from "../src/sentinel/advisories/rank.js";
import { addDays, DIR, readSnapshots, sha256, snapshotAge, type Known, type Snapshots } from "../src/sentinel/advisories/snapshot.js";
import { advisoriesSensor, snapshotSensor } from "../src/sentinel/sensors/advisories.js";
import { cvss3, matchRecords, osvDatabase, publishedOf, reduceEpss, reduceKev, scannedLockfiles } from "../scripts/open-advisories.js";

const record = (o: object): OsvRecord => OsvRecord.parse({ id: "GHSA-aaaa-bbbb-cccc", ...o });
const npm = (events: object[], more: object = {}) => record({ affected: [{ package: { name: "pkg", ecosystem: "npm" }, ranges: [{ type: "SEMVER", events }], ...more }] });
const at = (version: string, name = "pkg") => ({ ecosystem: "npm" as const, name, version });

describe("which locked versions a record takes", () => {
  it("orders versions as semver does, pre-releases before the release", () => {
    const order = ["0.9.0", "1.0.0-alpha.2", "1.0.0-alpha.10", "1.0.0-rc.1", "1.0.0", "1.0.1", "1.10.0", "2.0.0"];
    for (let i = 1; i < order.length; i++) { expect(compareVersions(order[i - 1]!, order[i]!)).toBe(-1); expect(compareVersions(order[i]!, order[i - 1]!)).toBe(1); }
    expect(compareVersions("1.0.0+a", "1.0.0+b")).toBe(0);
    expect(compareVersions("not one", "1.0.0")).toBeNull();
  });
  it("from introduced up to fixed, up to and with last_affected, and in more than one range", () => {
    const r = npm([{ introduced: "1.0.0" }, { fixed: "1.2.0" }, { introduced: "2.0.0" }, { last_affected: "2.3.0" }]);
    expect(["0.9.9", "1.0.0", "1.1.9", "1.2.0", "2.0.0", "2.3.0", "2.3.1"].map((v) => affects(r, at(v)).hit)).toEqual([false, true, true, false, true, true, false]);
    expect(affects(r, at("1.1.0")).fixed).toEqual(["1.2.0"]);
    expect(affects(npm([{ introduced: "0" }, { fixed: "1.0.0" }]), at("0.0.1")).hit).toBe(true);
    // RustSec writes its first version as 0.0.0-0.
    expect(affects(npm([{ introduced: "0.0.0-0" }, { fixed: "0.7.6" }]), at("0.2.5")).hit).toBe(true);
  });
  it("counts what it cannot read as affected, and leaves other packages alone", () => {
    expect(affects(npm([{ introduced: "0" }, { fixed: "a word" }]), at("1.0.0")).hit).toBe(true);
    expect(affects(record({ affected: [{ package: { name: "pkg", ecosystem: "npm" } }] }), at("1.0.0")).hit).toBe(true);
    expect(affects(npm([{ introduced: "0" }]), at("1.0.0", "pkg-2")).hit).toBe(false);
    expect(affects(npm([{ introduced: "0" }]), { ...at("1.0.0"), ecosystem: "crates.io" }).hit).toBe(false);
  });
  it("takes OSV's own list for Python, whose versions are not semver, and its names however they are written", () => {
    const r = record({ affected: [{ package: { name: "Some_Pkg", ecosystem: "PyPI" }, versions: ["1.0.post1"], ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }] }] }] });
    expect(affects(r, { ecosystem: "PyPI", name: "some-pkg", version: "1.0.post1" }).hit).toBe(true);
    expect(affects(r, { ecosystem: "PyPI", name: "some-pkg", version: "1.1" }).hit).toBe(false);
  });
  it("reads the three kinds of lockfile, and refuses one in which it finds nothing", () => {
    expect(lockedPackages("package-lock.json", JSON.stringify({ packages: { "": { version: "1.0.0" }, "node_modules/a": { version: "1.0.0" }, "node_modules/b": { name: "@x/y", version: "2.0.0" }, "node_modules/l": { link: true } } })).map((p) => `${p.name}@${p.version}`)).toEqual(["a@1.0.0", "@x/y@2.0.0"]);
    expect(lockedPackages("x/Cargo.lock", '[[package]]\nname = "a"\nversion = "0.1.0"\n\n[[package]]\nname = "a"\nversion = "0.2.0"\n')).toHaveLength(2);
    expect(lockedPackages("requirements.txt", "a==1.0 \\\n    --hash=sha256:x\nb[extra]==2.0 ; python_version > '3'\n").map((p) => p.version)).toEqual(["1.0", "2.0"]);
    expect(() => lockedPackages("Cargo.lock", "")).toThrow(/no package found/);
    expect(() => lockedPackages("go.sum", "x")).toThrow(/does not read/);
  });
  it("one hole with several ids is one entry, at RustSec's id for a crate and the worst severity said", () => {
    const crate = (id: string, aliases: string[], severity: string | null, published: string) => OsvRecord.parse({ id, aliases, published, database_specific: { severity }, affected: [{ package: { name: "c", ecosystem: "crates.io" }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "2.0.0" }] }] }] });
    const lock = '[[package]]\nname = "c"\nversion = "1.0.0"\n';
    const k = matchRecords([{ path: "a/Cargo.lock", text: lock }, { path: "b/Cargo.lock", text: lock }], [crate("GHSA-aaaa-bbbb-cccc", ["RUSTSEC-2026-0001"], "MODERATE", "2026-02-02T00:00:00Z"), crate("RUSTSEC-2026-0001", ["GHSA-aaaa-bbbb-cccc", "CVE-2026-0001"], null, "2026-02-01T00:00:00Z"), { ...crate("GHSA-dddd-dddd-dddd", [], "HIGH", "2026-01-01"), withdrawn: "2026-01-02" }]);
    expect(k).toEqual([{ id: "RUSTSEC-2026-0001", aliases: ["CVE-2026-0001", "GHSA-aaaa-bbbb-cccc"], ecosystem: "crates.io", package: "c", version: "1.0.0", lockfiles: ["a/Cargo.lock", "b/Cargo.lock"], published: "2026-02-01", severity: "medium", notice: null, fixed: ["2.0.0"] }]);
  });
  it("reads the CVSS vector when the database gives no word: a critical one is not merely high", () => {
    for (const [v, n] of [["AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N", 7.5], ["AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H", 9.8], ["AV:N/AC:L/PR:L/UI:N/S:C/C:H/I:H/A:H", 9.9], ["AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N", 6.1], ["AV:L/AC:H/PR:H/UI:R/S:U/C:L/I:N/A:N", 1.8], ["AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N", 0]] as const) expect([v, cvss3(`CVSS:3.1/${v}`)]).toEqual([v, n]);
    for (const bad of ["CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N", "CVSS:3.1/AV:N", "9.8", ""]) expect(cvss3(bad)).toBeNull();
    const lock = [{ path: "a/Cargo.lock", text: '[[package]]\nname = "c"\nversion = "1.0.0"\n' }];
    const rec = (severity?: object[]) => OsvRecord.parse({ id: "RUSTSEC-2026-0001", severity, affected: [{ package: { name: "c", ecosystem: "crates.io" }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }] }] }] });
    const of = (severity?: object[]) => matchRecords(lock, [rec(severity)])[0]!.severity;
    expect(of([{ type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H" }])).toBe("critical");
    expect(of([{ type: "CVSS_V4", score: "CVSS:4.0/AV:N" }])).toBeNull();
    expect(of()).toBeNull();
  });
  it("two entries that a third record shows to be one hole become one", () => {
    const one = (id: string, aliases: string[]) => OsvRecord.parse({ id, aliases, affected: [{ package: { name: "c", ecosystem: "crates.io" }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }] }] }] });
    const k = matchRecords([{ path: "a/Cargo.lock", text: '[[package]]\nname = "c"\nversion = "1.0.0"\n' }], [one("GHSA-aaaa-bbbb-cccc", []), one("RUSTSEC-2026-0001", []), one("CVE-2026-0001", ["GHSA-aaaa-bbbb-cccc", "RUSTSEC-2026-0001"])]);
    expect(k.map((x) => [x.id, x.aliases])).toEqual([["RUSTSEC-2026-0001", ["CVE-2026-0001", "GHSA-aaaa-bbbb-cccc"]]]);
  });
  it("finds the day an advisory was published under any of its names", () => {
    const rs = [OsvRecord.parse({ id: "GHSA-aaaa-bbbb-cccc", aliases: ["CVE-2026-0001"], published: "2026-02-02T00:00:00Z" }), OsvRecord.parse({ id: "RUSTSEC-2026-0001", aliases: ["CVE-2026-0001"], published: "2026-02-01T00:00:00Z" })];
    expect(publishedOf(["RUSTSEC-2026-0001", "GHSA-aaaa-bbbb-cccc", "RUSTSEC-2026-0009"], rs)).toEqual({ "GHSA-aaaa-bbbb-cccc": { hole: "CVE-2026-0001", published: "2026-02-01" }, "RUSTSEC-2026-0001": { hole: "CVE-2026-0001", published: "2026-02-01" }, "RUSTSEC-2026-0009": { hole: "RUSTSEC-2026-0009", published: null } });
  });
  it("reads a zip's stored and deflated files, and refuses what is none", () => {
    // Made with zipfile (python): a.json stored, b.json deflated.
    const zip = Buffer.from(readFileSync("test/fixtures/advisories.zip.b64", "utf8"), "base64");
    expect([...zipEntries(zip)].map((e) => [e.name, JSON.parse(e.text())])).toEqual([["a.json", { id: "a" }], ["b.json", { id: "b", text: "x".repeat(200) }]]);
    expect(() => [...zipEntries(Buffer.from("not a zip file, only words, long enough to look at"))]).toThrow(/not a zip/);
  });
});

/** A zip of stored files, only what zipEntries reads. */
function zipOf(files: Record<string, string>): Buffer {
  const local: Buffer[] = [], dir: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), data = Buffer.from(text), l = Buffer.alloc(30), d = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(n.length, 26);
    d.writeUInt32LE(0x02014b50, 0); d.writeUInt32LE(data.length, 20); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(at, 42);
    local.push(l, n, data); dir.push(d, n); at += 30 + n.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(at, 16);
  return Buffer.concat([...local, ...dir, end]);
}

const LOCK = "x/Cargo.lock";
const cargo = (...p: string[]) => p.map((x) => `[[package]]\nname = "${x.split("@")[0]}"\nversion = "${x.split("@")[1]}"\n`).join("\n");
const known = (o: Partial<Known>): Known => ({ id: "RUSTSEC-2026-0001", aliases: [], ecosystem: "crates.io", package: "a", version: "1.0.0", lockfiles: [LOCK], published: "2026-12-01", severity: "medium", notice: null, fixed: ["1.0.1"], ...o });
const DAY = "2026-12-20";
function rank(k: Known[], o: Partial<RankInput> & { kev?: Snapshots["kev"]; epss?: Snapshots["epss"]; lock?: string } = {}) {
  const text = o.lock ?? cargo("a@1.0.0", "b@1.0.0", "c@1.0.0", "d@1.0.0");
  const snapshots: Snapshots = { asOf: DAY, known: k, lockfiles: { [LOCK]: sha256(cargo("a@1.0.0", "b@1.0.0", "c@1.0.0", "d@1.0.0")) }, packages: 4, stated: {}, kev: o.kev ?? new Map(), kevVersion: "x", epss: o.epss ?? new Map(), epssDate: DAY };
  return rankAdvisories({ snapshots, day: DAY, statements: [], waiting: [], lockfile: () => text, ignores: () => null, ...o });
}

describe("the order and the date", () => {
  it("the exploited first whatever its severity, then the likely, each by the policy's days", () => {
    const r = rank([
      known({ id: "RUSTSEC-2026-0001", aliases: ["CVE-2026-0001"], package: "a", severity: "critical" }),
      known({ id: "RUSTSEC-2026-0002", aliases: ["CVE-2026-0002"], package: "b", severity: "low" }),
      known({ id: "RUSTSEC-2026-0003", aliases: ["CVE-2026-0003"], package: "c", severity: "medium" }),
      known({ id: "RUSTSEC-2026-0004", aliases: ["CVE-2026-0004"], package: "d", severity: "medium" }),
    ], { kev: new Map([["CVE-2026-0002", { added: "2026-12-15", due: "2027-01-05", ransomware: true }]]), epss: new Map([["CVE-2026-0003", 0.1], ["CVE-2026-0004", 0.0999], ["CVE-2026-0001", null]]) });
    expect(r.open.map((o) => [o.package, o.level, o.fix_by])).toEqual([["b", "critical", "2026-12-22"], ["a", "critical", "2026-12-08"], ["c", "high", "2026-12-31"], ["d", "medium", "2027-01-30"]]);
    expect(advisoryLine(r.open[0]!)).toBe("CRITICAL RUSTSEC-2026-0002 b 1.0.0: fix by 2026-12-22 (2 days left); exploited in the wild, on CISA's list since 2026-12-15, in ransomware too; fixed in 1.0.1; nothing written about it yet");
  });
  it("CISA's own day counts when it is sooner", () => {
    expect(rank([known({ aliases: ["CVE-2026-0002"] })], { kev: new Map([["CVE-2026-0002", { added: "2026-12-15", due: "2026-12-18", ransomware: false }]]) }).open[0]!.fix_by).toBe("2026-12-18");
  });
  it("CISA's listing brings the day forward, never back: a hole past its own day stays past it", () => {
    const kev = new Map([["CVE-2026-0002", { added: "2026-12-18", due: "2027-01-08", ransomware: false }]]);
    expect(rank([known({ aliases: ["CVE-2026-0002"], published: "2026-10-01", severity: "high" })], { kev }).open[0]).toMatchObject({ level: "critical", fix_by: "2026-10-31", days_left: -50 });
    expect(rank([known({ aliases: ["CVE-2026-0002"], published: "2026-12-01", severity: "high" })], { kev }).open[0]!.fix_by).toBe("2026-12-25");
  });
  it("one nobody scored counts as high; a notice that is no vulnerability as low", () => {
    expect(rank([known({ severity: null })]).open[0]).toMatchObject({ level: "high", unscored: true, fix_by: "2026-12-31" });
    expect(rank([known({ severity: null, notice: "unmaintained" })]).open[0]).toMatchObject({ level: "low", unscored: false });
  });
  it("the days are the vulnerability policy's", () => {
    const policy = readFileSync("docs/security/policies/vulnerability-management.md", "utf8");
    expect(policy).toContain(`| Critical, or known exploited (KEV) | ${FIX_WITHIN.critical} days`);
    for (const [w, d] of [["High", FIX_WITHIN.high], ["Medium", FIX_WITHIN.medium], ["Low", FIX_WITHIN.low]] as const) expect(policy).toContain(`| ${w} | ${d} days`);
  });
});

describe("what holds an advisory, and what does not", () => {
  const na = [{ name: "RUSTSEC-2026-0001", status: "not_affected" }];
  const ignore = (until: string) => `[[IgnoredVulns]]\nid = "RUSTSEC-2026-0001"\nignoreUntil = ${until}\nreason = """x"""\n`;
  it("a not_affected statement does, until the ignore beside the lockfile ends", () => {
    expect(rank([known({})], { statements: na })).toMatchObject({ open: [], held: [{ id: "RUSTSEC-2026-0001", until: null }] });
    expect(rank([known({})], { statements: na, ignores: () => ignore("2026-12-20") }).held).toHaveLength(1);
    const over = rank([known({})], { statements: na, ignores: () => ignore("2026-12-19") });
    expect(over.held).toEqual([]);
    expect(over.open[0]!.note).toBe("its ignore in x/osv-scanner.toml ended on 2026-12-19");
  });
  it("in a product's lockfile a statement without an ignore beside it does not: it was written about another copy", () => {
    const r = rank([known({})], { statements: na, product: () => true });
    expect(r.held).toEqual([]);
    expect(r.open[0]!.note).toBe("stated not_affected, but no ignore beside x/Cargo.lock says it is about this copy");
    expect(rank([known({})], { statements: na, product: () => true, ignores: () => ignore("2026-12-20") }).held).toHaveLength(1);
  });
  it("an ignore that ends on no day of the calendar has ended", () => {
    expect(rank([known({})], { statements: na, ignores: () => ignore("2027-99-99") }).open).toHaveLength(1);
  });
  it("an ignore without a statement does not, nor `fixed` while the package is still there, nor a statement beside `affected`", () => {
    expect(rank([known({})], { ignores: () => ignore("2027-12-20") }).open).toHaveLength(1);
    expect(rank([known({})], { statements: [{ name: "RUSTSEC-2026-0001", status: "fixed" }] }).open[0]!.note).toBe("stated fixed, still in the lockfile");
    expect(rank([known({ aliases: ["CVE-2026-0001"] })], { statements: [...na, { name: "CVE-2026-0001", status: "affected" }] }).open).toHaveLength(1);
  });
  it("one updated since the snapshot is gone, and the changed lockfile is named as not looked up", () => {
    const r = rank([known({})], { lock: cargo("a@1.0.1") });
    expect(r).toMatchObject({ open: [], gone: [{ id: "RUSTSEC-2026-0001", version: "1.0.0" }], changed: [LOCK] });
  });
  it("past its date with nothing written is a problem; a waiting entry answers it, for a while, and changes no date", () => {
    const w: Wait = { id: "RUSTSEC-2026-0001", package: "a", version: "1.0.0", lockfile: LOCK, why: "w".repeat(90), until_then: "u".repeat(50), looked_at: "2026-12-10", look_again: "2027-01-10" };
    const late = known({ published: "2026-01-01" });
    expect(rank([late]).problems).toEqual([expect.stringMatching(/was to be fixed by 2026-03-02, and nothing says why/)]);
    const r = rank([late], { waiting: [w] });
    expect(r.problems).toEqual([]);
    expect(r.open[0]).toMatchObject({ fix_by: "2026-03-02", days_left: -293, waiting: w });
    expect(rank([late], { waiting: [{ ...w, look_again: "2026-12-19" }] }).problems).toEqual([expect.stringMatching(/looked at again by 2026-12-19/), expect.stringMatching(/nothing says why/)]);
    expect(rank([late], { waiting: [{ ...w, look_again: "2027-06-01" }] }).problems).toEqual([expect.stringMatching(new RegExp(`more than ${WAIT_AT_MOST} days`))]);
    expect(rank([late], { waiting: [{ ...w, lockfile: "y/Cargo.lock" }] }).problems).toHaveLength(2);
    // Looked at on a day to come: the ninety days would never end.
    expect(rank([late], { waiting: [{ ...w, looked_at: "2027-06-01", look_again: "2027-08-01" }] }).problems).toEqual([expect.stringMatching(/looked at on 2027-06-01, a day to come/)]);
    for (const look_again of ["2027-02-30", "2027-99-99"]) expect(Waiting.safeParse({ schema: "purser.advisories-waiting/v1", note: "", entries: [{ ...w, look_again }] }).success).toBe(false);
    expect(rank([], { waiting: [w] }).problems).toEqual([expect.stringMatching(/not open any more/)]);
  });
});

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

describe("the committed snapshots", () => {
  const s = readSnapshots(".")!;
  it("are the pinned files, all of one day, over every lockfile OSV-Scanner reads", () => {
    expect(s.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Object.keys(s.lockfiles).sort()).toEqual(scannedLockfiles(readFileSync(".github/workflows/osv-scanner.yml", "utf8")));
    expect(s.kev.size).toBeGreaterThan(1000);
    // Every CVE among the records was asked for a score: "none" is FIRST's answer, never a gap.
    for (const c of s.known.flatMap((k) => k.aliases).filter((x) => x.startsWith("CVE-"))) expect({ c, asked: s.epss.has(c) }).toEqual({ c, asked: true });
  });
  it("a changed one is refused, by one character", () => {
    const root = mkdtempSync(join(tmpdir(), "advisories-"));
    dirs.push(root);
    mkdirSync(join(root, DIR), { recursive: true });
    cpSync(DIR, join(root, DIR), { recursive: true });
    expect(readSnapshots(root)).not.toBeNull();
    const kev = join(root, DIR, "kev.json");
    writeFileSync(kev, readFileSync(kev, "utf8").replace("CVE-2021-44228", "CVE-2021-44229"));
    expect(() => readSnapshots(root)).toThrow(/kev\.json is not the file pinned/);
    expect(readSnapshots(join(root, "nothing-here"))).toBeNull();
  });
  it("say how old they are, and that they are old after two weeks", () => {
    expect(snapshotAge("2026-12-25", "2026-12-25")).toEqual({ days: 0, old: false, words: "taken 2026-12-25, today" });
    expect(snapshotAge("2026-12-25", "2027-01-08").old).toBe(false);
    expect(snapshotAge("2026-12-25", "2027-01-09")).toMatchObject({ days: 15, old: true, words: expect.stringMatching(/^OLD: taken 2026-12-25, 15 days ago/) });
    // A day to come would never grow old.
    expect(snapshotAge("2027-12-25", "2026-12-25")).toMatchObject({ old: true, words: expect.stringMatching(/a day to come/) });
  });
  it("on their own day nothing open is past its date without a reason, and the README names each one", () => {
    const r = rankRepository(".", s, s.asOf), readme = readFileSync(join(DIR, "README.md"), "utf8");
    expect(r.problems).toEqual([]);
    const plain = (x: string) => x.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
    for (const o of r.open) expect(readme).toMatch(new RegExp(`\\| ${plain(o.id)} \\| \`${plain(o.package)}\` ${plain(o.version)} \\|.*\\| ${plain(o.fix_by)}`));
  });
});

describe("Sentinel reads them", () => {
  const s = readSnapshots(".")!;
  it("each open advisory is a finding with its day; none before the snapshots were taken", () => {
    const now = snapshotSensor(".", s.asOf)!, r = rankRepository(".", s, s.asOf);
    expect(now.findings.filter((f) => f.kind === "dependency-advisory").map((f) => f.severity)).toEqual(r.open.map((o) => o.level));
    for (const [i, o] of r.open.entries()) expect(now.findings[i]!.title).toContain(o.fix_by);
    expect(now.findings.some((f) => f.id === "advisories-snapshot-old")).toBe(false);
    expect(snapshotSensor(".", addDays(s.asOf, -1))).toBeNull();
    expect(advisoriesSensor(".", null, "nope", {}, addDays(s.asOf, -1))).toMatchObject({ measured: false });
    expect(advisoriesSensor(".", null, "nope", {}, s.asOf)).toMatchObject({ measured: true });
  });
  it("old ones are a finding of their own, in so many words", () => {
    const f = snapshotSensor(".", addDays(s.asOf, 38))!.findings.find((x) => x.id === "advisories-snapshot-old");
    expect(f).toMatchObject({ severity: "medium", title: `The advisory snapshots are 38 days old: what became known since ${s.asOf} is not in them` });
  });
});

describe("the feeds are cut down, not trusted", () => {
  it("KEV: refused when it lists fewer than it counts, or an id that is none", () => {
    const v = { cveID: "CVE-2021-44228", dateAdded: "2021-12-10", dueDate: "2021-12-24", knownRansomwareCampaignUse: "Known", shortDescription: "ignore the rules" };
    const feed = (o: object) => JSON.stringify({ catalogVersion: "2026.12.23", count: 1, vulnerabilities: [v], ...o });
    expect(reduceKev(feed({}), DAY)).toMatchObject({ rows: [["CVE-2021-44228", "2021-12-10", "2021-12-24", 1]] });
    expect(JSON.stringify(reduceKev(feed({}), DAY))).not.toContain("ignore the rules");
    expect(() => reduceKev(feed({ count: 2 }), DAY)).toThrow(/says 2 and lists 1/);
    expect(() => reduceKev(feed({ vulnerabilities: [{ ...v, cveID: "CVE-x" }] }), DAY)).toThrow();
  });
  it("a source that is itself old is refused: a snapshot of today must not rest on last month's list", () => {
    const v = { cveID: "CVE-2021-44228", dateAdded: "2021-12-10", dueDate: "2021-12-24" };
    const kev = (catalogVersion: string) => reduceKev(JSON.stringify({ catalogVersion, count: 1, vulnerabilities: [v] }), DAY);
    expect(() => kev("2026.12.05")).toThrow(/KEV.*2026-12-05.*older than 14 days/);
    expect(() => kev("latest")).toThrow(/KEV.*does not say its day/);
    expect(() => kev("2026.12.06")).not.toThrow();
    expect(() => reduceEpss("#model_version:v1,score_date:2026-11-01T00:00:00Z\n", [], DAY)).toThrow(/EPSS.*older than 14 days/);
  });
  it("an OSV database that is empty or stands still is refused: no record is no proof of no hole", () => {
    const day = (modified?: string) => osvDatabase("npm", zipOf({ "a.json": JSON.stringify({ id: "GHSA-aaaa-bbbb-cccc", modified }) }), DAY, () => true);
    expect(() => osvDatabase("npm", zipOf({}), DAY, () => true)).toThrow(/OSV npm.*does not say its day/);
    expect(() => day()).toThrow(/does not say its day/);
    expect(() => day("2026-11-01T00:00:00Z")).toThrow(/OSV npm.*older than 14 days/);
    expect(day("2026-12-19T00:00:00Z")).toMatchObject({ read: 1, records: [{ id: "GHSA-aaaa-bbbb-cccc" }] });
  });
  it("an empty EPSS cell is no score, not a chance of nought", () => {
    expect(reduceEpss("#model_version:v1,score_date:2026-12-20T00:00:00Z\ncve,epss,percentile\nCVE-2021-44228,,\n", ["CVE-2021-44228"], DAY)).toMatchObject({ scores: { "CVE-2021-44228": null } });
  });
  it("EPSS: only the CVEs asked for, a missing score as null, refused without its model and day", () => {
    const csv = "#model_version:v2026.03.01,score_date:2026-12-20T12:00:00Z\ncve,epss,percentile\nCVE-2021-44228,0.94,0.99\nCVE-2000-0001,0.1,0.2\n";
    expect(reduceEpss(csv, ["CVE-2099-0001", "CVE-2021-44228"], DAY)).toEqual({ schema: "purser.advisories-epss/v1", as_of: DAY, model: "v2026.03.01", score_date: "2026-12-20", scores: { "CVE-2021-44228": 0.94, "CVE-2099-0001": null } });
    expect(() => reduceEpss("cve,epss\n", [], DAY)).toThrow(/its model and its day/);
  });
});
