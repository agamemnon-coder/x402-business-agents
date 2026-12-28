// The register of security findings (P20-037; src/ops/findingRegister.ts, docs/security/findings.json): the committed one
// holds on the day of its newest entry, its page is written from it, and each way it could say more than is true is refused.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dueOf, FIX_DAYS, registerPage, registerProblems, registerSchema, stateOf, WITHHELD, type SecurityFinding } from "../src/ops/findingRegister.js";

const raw = JSON.parse(readFileSync("docs/security/findings.json", "utf8")) as { schema: string; findings: SecurityFinding[] };
const vex = JSON.parse(readFileSync("docs/security/vex/purser.openvex.json", "utf8")) as { statements: { vulnerability: { name: string }; status: string }[] };
const read = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : null);
const newest = raw.findings.flatMap((f) => [f.found, f.judged?.on, f.closed?.on]).filter((x): x is string => !!x).sort().at(-1)!;

const good: SecurityFinding = {
  id: "SF-2026-001", severity: "high", title: "A made-up weakness", source: "a test", found: "2026-12-01", record: { file: "a.md", says: "a made-up weakness" },
  judged: { on: "2026-12-02", verdict: "fix", why: "it is real" }, closed: { on: "2026-12-03", by: "a check was added", proof: ["test/a.test.ts"] },
};
const open: SecurityFinding = { id: "SF-2026-001", severity: "high", title: WITHHELD, source: "a test", found: "2026-12-01" };
const files: Record<string, string> = { "a.md": "we saw a made-up weakness", "test/a.test.ts": "" };
const check = (findings: unknown[], now = "2026-12-10", statements: { vulnerability: { name: string }; status: string }[] = []) =>
  registerProblems({ schema: "purser.finding-register/v1", findings }, { statements }, { read: (p) => files[p] ?? null, now: new Date(`${now}T12:00:00Z`) });

describe("the committed register", () => {
  it("holds: each record says what is quoted, each fix has its proof, every advisory that touches us is in it", () => {
    expect(registerProblems(raw, vex, { read, now: new Date(`${newest}T12:00:00Z`) })).toEqual([]);
    expect(raw.findings.length).toBeGreaterThan(20);
  });
  it("its page is the one npm run findings -- --write makes", () => {
    expect(readFileSync("docs/security/findings.md", "utf8")).toBe(registerPage(raw, vex));
  });
  it("its times to fix are the policy's", () => {
    const policy = readFileSync("docs/security/policies/vulnerability-management.md", "utf8");
    for (const [row, days] of [["Critical", FIX_DAYS.critical], ["High", FIX_DAYS.high], ["Medium", FIX_DAYS.medium], ["Low", FIX_DAYS.low]] as const) expect(policy).toMatch(new RegExp(`^\\| ${row}[^|]*\\| ${days} days`, "m"));
  });
});

describe("what the register refuses", () => {
  it("a good entry passes, and says when it is closed", () => {
    expect(check([good])).toEqual([]);
    expect([stateOf(good), dueOf(good)]).toEqual(["fixed", null]);
  });
  it("a record that does not say it, no record, and a fix without its proof", () => {
    expect(check([{ ...good, record: { file: "a.md", says: "something else entirely" } }])).toEqual([expect.stringContaining("does not say")]);
    expect(check([{ ...good, record: { file: "b.md", says: "a made-up weakness" } }])).toEqual([expect.stringContaining("is not in the repository")]);
    expect(check([{ ...good, record: undefined }])).toEqual(["SF-2026-001: no record says it"]);
    expect(check([{ ...good, closed: { ...good.closed!, proof: ["test/gone.test.ts"] } }])).toEqual([expect.stringContaining("its proof test/gone.test.ts")]);
    expect(check([{ ...good, closed: { ...good.closed!, proof: [] } }])[0]).toMatch(/closed\.proof/);
    expect(check([{ ...good, record: { file: "../secret", says: "a made-up weakness" } }])[0]).toMatch(/record\.file/);
  });
  it("dates out of order, in the future, or not on the calendar; closed without a judgement", () => {
    expect(check([{ ...good, found: "2026-12-05" }])).toEqual([expect.stringContaining("not in order")]);
    expect(check([good], "2026-12-02")).toEqual([expect.stringContaining("has not come yet")]);
    expect(check([{ ...good, found: "2026-02-30" }])[0]).toMatch(/not a day/);
    expect(check([{ ...good, judged: undefined }])).toEqual([expect.stringContaining("without a judgement")]);
    expect(check([{ ...good, judged: { ...good.judged!, verdict: "accept", review_by: "2027-01-01" } }])).toEqual([expect.stringContaining("without a judgement to fix it")]);
  });
  it("an open one that tells what it is: in its title, its record, its advisory or its judgement", () => {
    expect(check([open])).toEqual([]);
    expect(check([{ ...open, judged: { on: "2026-12-02", verdict: "fix", why: WITHHELD } }])).toEqual([]);
    for (const leak of [{ title: "The door is open" }, { record: good.record }, { advisory: "GHSA-aaaa-bbbb-cccc" }, { judged: good.judged }]) expect(check([{ ...open, ...leak }]).join(), JSON.stringify(leak)).toMatch(/it is open, so/);
    expect(registerPage({ schema: "purser.finding-register/v1", findings: [open] }, { statements: [] })).toContain(`| SF-2026-001 | high | ${WITHHELD} | 2026-12-01, a test | not yet | open, to be fixed by 2026-12-31 | with its fix |`);
  });
  it("a passed deadline: the day itself is in time, the day after is not; an accepted one needs a day to look again", () => {
    expect(check([open], "2026-12-31")).toEqual([]);
    expect(check([open], "2027-01-01")).toEqual(["SF-2026-001: it had to be fixed by 2026-12-31"]);
    expect(check([{ ...open, severity: "critical" }], "2026-12-09")).toEqual(["SF-2026-001: it had to be fixed by 2026-12-08"]);
    const accepted = { ...good, closed: undefined, judged: { ...good.judged!, verdict: "accept" as const } };
    expect(check([accepted])).toEqual([expect.stringContaining("without a day to look at it again")]);
    expect(check([{ ...accepted, judged: { ...accepted.judged, review_by: "2026-12-10" } }])).toEqual([]);
    expect(check([{ ...accepted, judged: { ...accepted.judged, review_by: "2026-12-09" } }])).toEqual(["SF-2026-001: it had to be looked at again by 2026-12-09"]);
  });
  it("an advisory the VEX document says touches us and the register does not have; one id twice; an unknown field", () => {
    const s = [{ vulnerability: { name: "GHSA-aaaa-bbbb-cccc" }, status: "affected" }, { vulnerability: { name: "GHSA-dddd-eeee-ffff" }, status: "not_affected" }];
    expect(check([good], "2026-12-10", s)).toEqual([expect.stringMatching(/^GHSA-aaaa-bbbb-cccc: /)]);
    expect(check([{ ...good, advisory: "GHSA-aaaa-bbbb-cccc" }], "2026-12-10", s)).toEqual([]);
    expect(check([good, good])).toEqual(["two findings have the same id"]);
    expect(registerSchema.safeParse({ schema: "purser.finding-register/v1", findings: [{ ...good, note: "x" }] }).success).toBe(false);
  });
  it("words of a finding cannot break the page's table", () => {
    expect(registerPage({ schema: "purser.finding-register/v1", findings: [{ ...good, title: "a | b <img>" }] }, { statements: [] })).toContain("a \\| b &lt;img>");
  });
});
