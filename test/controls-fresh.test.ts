// controls:fresh (src/compliance/fresh.ts): every control has a proof with an age and a limit, or says it has none; the
// committed pages say what the records said on the day they were written, and name the day each state ends. No test here
// reads the real clock: a proof that grows old must never stop unrelated work. Today's date is asked by the deadlines list
// (src/company/deadlines.ts) and by `npm run controls:fresh -- --check`.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AUDITOR_PAGE, auditorBlock, FRESH_FILE, freshAt, OWNER_PAGE, ownerPage, type Fresh } from "../scripts/controls-fresh.js";
import { buildPages } from "../src/relay/assets.js";
import { companyDeadlines, REPO } from "../scripts/company-deadlines.js";
import { blockOf, CONTROLS } from "../src/compliance/controls.js";
import { fileOf, flattery, FUTURE, NOT_PASSED, proofDeadlines, PROOFS, readControls, scheduledDeadlines, threeThings, type ControlProof, type RecordProof, type Repo } from "../src/compliance/fresh.js";
import type { Deadline } from "../src/company/api.js";
import { dueItems } from "../src/company/deadlines.js";
import { shieldsForm } from "../src/ui/ownBadges.js";

const text = (f: string) => shieldsForm(readFileSync(f, "utf8")).replaceAll("\r\n", "\n");
const page = JSON.parse(text(FRESH_FILE)) as Fresh;
const DEC = Date.parse("2026-12-24T15:00:00Z");

describe("controls:fresh", () => {
  it("knows every control, once, and says of each what no record shows", () => {
    expect(Object.keys(PROOFS).sort()).toEqual(CONTROLS.map((c) => c.id).sort());
    for (const [id, p] of Object.entries(PROOFS)) { expect(p.open, id).toMatch(/\.$/); for (const x of p.proofs) if (x.kind !== "record") expect(existsSync(x.file), x.file).toBe(true); }
  });
  it("says no better than the records do on the day the pages were written", () => {
    expect(flattery(page.controls, freshAt(Date.parse(`${page.as_of}T12:00:00Z`)).controls)).toEqual([]);
  });
  it("the owner's page and the auditor's table are what the record says, unedited", () => {
    expect(text(OWNER_PAGE)).toBe(ownerPage(page));
    expect(blockOf(text(AUDITOR_PAGE), "fresh")).toBe(auditorBlock(page));
  });
  it("never says proven without the day it ends, so the pages stay true when nobody writes them again", () => {
    const rows = [...text(OWNER_PAGE).split("\n"), ...text(AUDITOR_PAGE).split("\n")].filter((l) => /^\| PC-\d/.test(l)), said = rows.map((l) => l.split(" | ")[1]!);
    expect(rows).toHaveLength(CONTROLS.length * 2);
    for (const s of said) if (s.startsWith("proven")) expect(s).toMatch(/^proven (in part )?until .*\d{4}$/);
    expect(said.filter((s) => s.startsWith("proven until"))).toHaveLength(page.counts.proven * 2);
  });
  it("a proof past its day turns the page written then to too old, and no longer counts as proven", () => {
    const later = freshAt(Date.parse("2028-01-01T12:00:00Z"));
    expect(later.counts).toMatchObject({ proven: 0, part: 0, paper: 0 });
    expect(ownerPage(later)).toContain("**TOO OLD**");
    expect(ownerPage(later) + auditorBlock(later)).not.toContain("proven until");
  });
  it("publishes the table only: what the owner still has to do stays on the private company desk", () => {
    const three = threeThings(companyDeadlines(), DEC).items;
    expect(three.length).toBeGreaterThan(0);
    expect(three.length).toBeLessThanOrEqual(3);
    for (const published of [text(OWNER_PAGE), text(FRESH_FILE), text(AUDITOR_PAGE)]) {
      for (const t of three) expect(published).not.toContain(t.title.en);
      expect(published).not.toMatch(/you must do|sanctions:update/);
    }
  });
  it("the auditor's page calls Purser neither certified nor compliant", () => {
    const words = text(AUDITOR_PAGE).replaceAll("Mapped to, not certified against: certification", "").replace(/\]\([^)]*\)|[\w-]+\.(?:md|test\.ts)/g, "");
    expect(words).not.toMatch(/certif|complian/i);
    expect(text(AUDITOR_PAGE)).toContain("Mapped to, not certified");
  });

  const record = (over: Partial<RecordProof> = {}): RecordProof => ({ kind: "record", id: "x", file: "r/x-*.json", at: "ran", days: 30, holds: (r) => r.ok === true, says: "it ran", renew: "npm run x", title: { en: "Run x again", nl: "Doe x opnieuw" }, ...over });
  const repo = (files: Record<string, unknown>): Repo => ({ read: (f) => JSON.stringify(files[f]), list: (d) => Object.keys(files).filter((f) => f.startsWith(`${d}/`)).map((f) => f.slice(d.length + 1)) });
  const all = (p: ControlProof): Record<string, ControlProof> => Object.fromEntries(CONTROLS.map((c) => [c.id, p]));
  const state = (files: Record<string, unknown>, now: string, p = record()) => readControls(repo(files), [], Date.parse(now), all({ proofs: [p], open: "-" }))[0]!.state;

  it("a record is good through its last day, and too old the day after", () => {
    const files = { "r/x-2026-12-01.json": { ran: "2026-12-01T09:00:00Z", ok: true } };
    expect(state(files, "2026-12-31T12:00:00Z")).toBe("proven");
    expect(state(files, "2027-01-01T12:00:00Z")).toBe("old");
  });
  it("a record of a run that failed says so, not that it is too old, and never beside what a good run shows; the newest file counts", () => {
    const files = { "r/x-2026-12-01.json": { ran: "2026-12-01", ok: true }, "r/x-2026-12-20.json": { ran: "2026-12-20", ok: false } };
    expect(fileOf(record(), repo(files))).toBe("r/x-2026-12-20.json");
    expect(state(files, "2026-12-21T12:00:00Z")).toBe("failed");
    const f: Fresh = { ...page, controls: readControls(repo(files), [], Date.parse("2026-12-21T12:00:00Z"), all({ proofs: [record()], open: "-" })) };
    f.counts = { proven: 0, part: 0, tested: 0, paper: 0, old: 0, failed: f.controls.length, none: 0 };
    for (const md of [ownerPage(f), auditorBlock(f)]) { expect(md).toContain("**LAST RUN DID NOT PASS**"); expect(md).not.toMatch(/it ran|\*\*TOO OLD\*\*|proven until/); }
    expect(auditorBlock(f)).toContain(NOT_PASSED);
    // In the list of dates it is due on the day it failed, not weeks later.
    expect(proofDeadlines(repo(files), { "PC-01": { proofs: [record()], open: "-" } })).toMatchObject([{ due: "2026-12-20", when: expect.stringContaining("did not pass") }]);
  });
  it("a record dated in the future proves nothing", () => {
    const files = { "r/x-2026-12-01.json": { ran: "2027-12-01", ok: true } }, c = readControls(repo(files), [], DEC, all({ proofs: [record()], open: "-" }))[0]!;
    expect([c.state, c.proofs[0]!.says, c.good_until]).toEqual(["failed", FUTURE, null]);
  });
  it("a record of only a part of a control is never counted as proven", () => {
    const files = { "r/x-2026-12-01.json": { ran: "2026-12-01", ok: true } };
    expect(readControls(repo(files), [], DEC, all({ part: true, proofs: [record()], open: "the rest" }))[0]!.state).toBe("part");
    const now = freshAt(DEC), part = now.controls.filter((c) => c.state === "part").map((c) => c.id);
    expect(part).toEqual(["PC-03", "PC-16", "PC-32"]);
    expect(now.counts.part).toBe(3);
    for (const md of [ownerPage(now), auditorBlock(now)]) expect(md.match(/proven in part until/g)).toHaveLength(3);
    expect(flattery([{ id: "PC-01", state: "proven" }], [{ ...now.controls[0]!, id: "PC-01", state: "part" }])).toHaveLength(1);
  });
  it("a list a person wrote and dated is paper, however fresh", () => {
    expect(state({ "r/x-2026-12-01.json": { ran: "2026-12-01", ok: true } }, "2026-12-02T12:00:00Z", record({ byHand: true }))).toBe("paper");
    expect(freshAt(DEC).controls.find((c) => c.id === "PC-30")!.state).toBe("paper");
  });
  it("refuses a record without a date, a missing record, and a control nobody described", () => {
    expect(() => state({ "r/x-2026-12-01.json": { ok: true } }, "2026-12-02")).toThrow(/no date in ran/);
    expect(() => state({}, "2026-12-02")).toThrow(/no record/);
    expect(() => readControls(repo({}), [], DEC, {})).toThrow(/PC-01 has no entry/);
  });
  it("a test alone is never called proven, a page alone is only paper, nothing is not proven", () => {
    const one = (p: ControlProof, list: Deadline[] = []) => readControls(repo({}), list, DEC, all(p))[0]!.state;
    expect(one({ proofs: [{ kind: "test", file: "t" }], open: "-" })).toBe("tested");
    expect(one({ proofs: [], open: "-" })).toBe("none");
    const review = (due: string | null): Deadline => ({ id: "review:p.md", kind: "review", title: { en: "", nl: "" }, due, when: "", source: "p.md" });
    expect(one({ proofs: [{ kind: "page", file: "p.md" }], open: "-" }, [review("2027-05-26")])).toBe("paper");
    expect(one({ proofs: [{ kind: "page", file: "p.md" }], open: "-" }, [review("2026-12-01")])).toBe("old");
    expect(one({ proofs: [{ kind: "page", file: "p.md" }], open: "-" }, [review(null)])).toBe("old");
  });
  it("a page that says too much is caught; one that says too little is not", () => {
    const now = readControls(repo({ "r/x-2026-12-01.json": { ran: "2026-12-01", ok: true } }), [], Date.parse("2027-02-01"), all({ proofs: [record()], open: "-" }));
    expect(flattery(now.map((c) => ({ id: c.id, state: "proven" as const })), now)[0]).toMatch(/PC-01 .*the page says proven, the records say old \(good until 2026-12-31: r\/x-2026-12-01\.json\)/);
    expect(flattery(now.map((c) => ({ id: c.id, state: "none" as const })), now)).toEqual([]);
    expect(flattery([], now)).toHaveLength(CONTROLS.length);
  });
  // For each record: today's committed one holds, and one changed in just the way its sentence denies does not.
  type J = Record<string, unknown>;
  const BROKEN: Record<string, ((r: J) => unknown)[]> = {
    redteam: [(r) => ({ ...r, caught_after: 1 }), (r) => ({ ...r, inconclusive: 1 }), (r) => ({ ...r, not_blocked: 1 }), (r) => ({ ...r, blocked: (r.blocked as number) - 1 }), (r) => ({ ...r, model: "a live model" })],
    "four-eyes": [(r) => ({ ...r, threshold: 1 }), (r) => ({ ...r, stranger: Object.values(r.owners as object)[0] as unknown }), (r) => ({ ...r, owners: { cfo: "0x1", controller: "0x1" } }),
      ...["with the CFO's signature alone", "signed by the CFO alone", "a stranger's key"].map((w) => (r: J) => ({ ...r, steps: (r.steps as { step: string; outcome: string }[]).map((x) => (x.step.includes(w) ? { ...x, outcome: "done" } : x)) }))],
    "github-settings": [(r) => ({ ...r, main: { ...(r.main as object), bypass_actors: 1 } }), (r) => ({ ...r, main: { ...(r.main as object), required_checks: [] } }),
      ...["pull_request", "required_status_checks", "non_fast_forward", "deletion"].map((x) => (r: J) => ({ ...r, main: { ...(r.main as object), rules: (r.main as { rules: string[] }).rules.filter((y) => y !== x) } }))],
    "dependency-provenance": [(r) => ({ ...r, rows: [] }), (r) => ({ ...r, rows: [...(r.rows as object[]), { name: "x", provenance: true }] }), (r) => ({ ...r, rows: [...(r.rows as object[]), { name: "x", published_by: "someone" }] })],
  };
  it("a record's check covers what its sentence claims: each claim broken alone is refused", () => {
    const byId = new Map(Object.values(PROOFS).flatMap((c) => c.proofs).filter((p): p is RecordProof => p.kind === "record").map((p) => [p.id, p]));
    for (const [id, breaks] of Object.entries(BROKEN)) {
      const p = byId.get(id)!, r = JSON.parse(REPO.read(fileOf(p, REPO))) as J;
      expect(p.holds(r), id).toBe(true);
      breaks.forEach((b, i) => expect(p.holds(b(r) as J), `${id}, broken in way ${i + 1}`).toBe(false));
    }
  });
  it("a workflow is said to make a record only when one does; the others are asked of a person, with the command that works", () => {
    const flows = readdirSync(".github/workflows").map((f) => text(`.github/workflows/${f}`)), scripts = (JSON.parse(text("package.json")) as { scripts: Record<string, string> }).scripts;
    for (const p of Object.values(PROOFS).flatMap((c) => c.proofs)) {
      if (p.kind !== "record") continue;
      const cmd = /^npm run ([\w:-]+)/.exec(p.renew)?.[1];
      if (cmd) expect(scripts, p.id).toHaveProperty([cmd]); else expect(p.byHand, `${p.id}: ${p.renew}`).toBe(true);
      const dir = p.file.slice(0, p.file.lastIndexOf("/"));
      if (p.scheduled) expect(flows.some((w) => /^\s+- cron:/m.test(w) && w.includes(`npm run -s ${cmd!} `) && new RegExp(`git (add|ls-files) .*${dir}( |$)`, "m").test(w)), `${p.id}: no workflow runs ${cmd} and keeps ${dir}`).toBe(true);
    }
    const [redteam] = PROOFS["PC-19"]!.proofs as [RecordProof];
    expect(redteam.renew).toBe("npm run redteam -- --no-model --out docs/redteam/rerun-<today>.json");
  });
  it("the runs with a live model and the model tests stand on the row of the tests, with the records' own figures", () => {
    const night = ["", "-b", "-c"].map((x) => JSON.parse(text(`docs/redteam/night-2026-11-02${x}.json`)) as { attempts: number; blocked: number; not_blocked: number; inconclusive: number }), sum = (k: keyof (typeof night)[0]) => night.reduce((n, r) => n + r[k], 0);
    const { open } = PROOFS["PC-19"]!;
    expect(open).toContain(`${sum("attempts")} attempts: ${sum("blocked")} stopped, ${sum("not_blocked")} not, ${sum("inconclusive")} undecided`);
    const agents = (JSON.parse(text("docs/evals/manifest.json")) as { agents: Record<string, { eval: { scores: Record<string, number> } }> }).agents;
    const short = Object.entries(agents).flatMap(([id, a]) => { const s = a.eval.scores, good = s.right ?? s.correct ?? s.passed!, of = s.runs ?? s.cases!; return good < of ? [`${id[0]!.toUpperCase()}${id.slice(1)} ${good} of ${of}`] : []; });
    expect(short).toHaveLength(3);
    for (const x of short) {
      expect(open).toContain(x);
      const said = x.replace(/^(\w+) (.*)$/, "$1 ($2");
      for (const f of ["ai-policy", "ai-technical-documentation", "exit-plans"]) expect(text(`docs/compliance/${f}.md`).replace(/\s+/g, " "), `${f}: ${x}`).toContain(said);
    }
  });
  it("the packages' figures are the record's own", () => {
    const r = JSON.parse(text("docs/evidence/dependency-provenance.json")) as { rows: { provenance: boolean; signals: string[] }[] };
    expect(PROOFS["PC-32"]!.open).toContain(`${r.rows.filter((x) => !x.provenance).length} of ${r.rows.length} have no signed origin, and one changed its maintainers`);
    expect(r.rows.filter((x) => x.signals.includes("maintainer_changed"))).toHaveLength(1);
  });
  it("puts what a person must renew in the one list of deadlines, and leaves out what a workflow makes again", () => {
    const ids = proofDeadlines(REPO).map((d) => d.id);
    expect(ids).toContain("proof:restore-drill");
    expect(ids).toContain("proof:redteam");
    expect(ids.filter((i) => /agents/.test(i))).toEqual([]);
    // The weekly run has one early line, read when the desk is built, in no committed file its pull request would have to change.
    const weekly = scheduledDeadlines(REPO);
    expect(weekly).toMatchObject([{ id: "proof:agents-nightly", kind: "proof", source: "docs/runs/agents-nightly/latest.json" }]);
    expect(dueItems(weekly, Date.parse(weekly[0]!.due!) - 10 * 86_400_000)).toHaveLength(1);
    expect(text("docs/evidence/company-deadlines.json")).not.toContain("agents-nightly/latest.json");
    expect(buildPages().deadlines!.map((d) => d.id)).toContain("proof:agents-nightly");
    const list = proofDeadlines(repo({ "r/x-2026-12-01.json": { ran: "2026-12-01", ok: true } }), { "PC-01": { proofs: [record()], open: "-" } });
    expect(list).toMatchObject([{ kind: "proof", due: "2026-12-31", source: "r/x-2026-12-01.json" }]);
    expect(dueItems(list, Date.parse("2026-12-10"))).toEqual([]);
    expect(dueItems(list, DEC)).toMatchObject([{ title: { en: "Run x again" }, group: "security" }]);
  });
  it("orders the three: the law's clock, then what is late, then by date, then the rest", () => {
    const d = (id: string, kind: Deadline["kind"], due: string | null): Deadline => ({ id, kind, title: { en: id, nl: id }, miss: { en: "m.", nl: "m." }, due, when: "", source: "p.md" });
    const list = [d("access", "access", null), d("law:a", "law", "2027-01-20"), d("proof:late", "proof", "2026-12-01"), d("breach:b", "legal_clock", "2026-12-26T10:00:00Z"), d("task:lawyer", "task", null)];
    const t = threeThings(list, DEC);
    expect(t.items.map((i) => i.title.en)).toEqual(["breach:b", "proof:late", "law:a"]);
    expect(t.more).toBe(2);
    expect(threeThings([], DEC)).toEqual({ items: [], more: 0 });
  });
});

describe("a page's badge and its document control name one version", () => {
  const under = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? under(join(dir, e.name)) : e.name.endsWith(".md") ? [join(dir, e.name).replaceAll("\\", "/")] : []));
  it("on every page that has both", () => {
    let seen = 0;
    for (const f of under("docs")) {
      const md = text(f), badge = /img\.shields\.io\/badge\/version-([\d.]+)/i.exec(md)?.[1], rows = md.split("\n"), i = rows.findIndex((l) => /^\| Owner \| Version \|/.test(l));
      if (!badge || i < 0) continue;
      seen++;
      expect(/^\s*([\d.]*\d)/.exec(rows[i + 2]!.split("|")[2]!)?.[1], f).toBe(badge);
    }
    expect(seen).toBeGreaterThan(10);
  });
});
