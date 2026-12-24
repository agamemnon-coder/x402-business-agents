// controls:fresh (src/compliance/fresh.ts): every control has a proof with an age and a limit, or says it has none; the
// committed pages say what the records said on the day they were written, and name the day each state ends. No test here
// reads the real clock: a proof that grows old must never stop unrelated work. Today's date is asked by the deadlines list
// (src/company/deadlines.ts) and by `npm run controls:fresh -- --check`.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AUDITOR_PAGE, auditorBlock, FRESH_FILE, freshAt, OWNER_PAGE, ownerPage, type Fresh } from "../scripts/controls-fresh.js";
import { companyDeadlines, REPO } from "../scripts/company-deadlines.js";
import { blockOf, CONTROLS } from "../src/compliance/controls.js";
import { fileOf, flattery, proofDeadlines, PROOFS, readControls, threeThings, type ControlProof, type RecordProof, type Repo } from "../src/compliance/fresh.js";
import type { Deadline } from "../src/company/api.js";
import { dueItems } from "../src/company/deadlines.js";

const text = (f: string) => readFileSync(f, "utf8").replaceAll("\r\n", "\n");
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
    for (const s of said) if (s.startsWith("proven")) expect(s).toMatch(/^proven until .*\d{4}$/);
    expect(said.filter((s) => s.startsWith("proven"))).toHaveLength(page.counts.proven * 2);
  });
  it("a proof past its day turns the page written then to too old, and no longer counts as proven", () => {
    const later = freshAt(Date.parse("2028-01-01T12:00:00Z"));
    expect(later.counts).toMatchObject({ proven: 0, paper: 0 });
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
  it("a record of a run that failed proves nothing, however new; the newest file counts, not the best", () => {
    const files = { "r/x-2026-12-01.json": { ran: "2026-12-01", ok: true }, "r/x-2026-12-20.json": { ran: "2026-12-20", ok: false } };
    expect(fileOf(record(), repo(files))).toBe("r/x-2026-12-20.json");
    expect(state(files, "2026-12-21T12:00:00Z")).toBe("old");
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
  it("puts what a person must renew in the one list of deadlines, and leaves out what a workflow makes again", () => {
    const ids = proofDeadlines(REPO).map((d) => d.id);
    expect(ids).toContain("proof:restore-drill");
    expect(ids.filter((i) => /agents|redteam$/.test(i))).toEqual([]);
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
