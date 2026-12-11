// Purser Brain's memory, the way agents and the owner write to it (X-591-013, X-591-028, X-591-030, X-591-031):
// remember (one note per fact, deduplicated, an update supersedes the old note and links to it), recall (search
// weighted by recency and confidence; a private note never for a model; superseded ones only when asked), link,
// confirm (a stale note current again), contradictions (two current claims about one subject) and the daily digest.
// Breaks if a repeated fact makes a second note, if an agent's note is not marked untrusted, if a private note reaches
// a model, if a superseded note is recalled as current, or if a write escapes the vault.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadVault } from "../appliance/workstation/src/kb.js";
import { brainNotes } from "../appliance/workstation/src/brain/model.js";
import { confirm, contradictions, digest, link, recall, remember } from "../appliance/workstation/src/brain/memory.js";

const NOW = new Date("2026-12-11T09:00:00Z");
const vault = () => mkdtempSync(join(tmpdir(), "brain-"));

describe("remember", () => {
  it("writes one note per fact, with its fields; an agent's note is marked untrusted", () => {
    const v = vault();
    const r = remember(v, { title: "Runway", body: "Runway is 14 months at the current burn.", space: "Money", author: "agent:treasury", source: "ledger 2026-12-10", confidence: "medium" }, NOW);
    expect(r).toEqual({ ok: true, path: "Money/runway.md", action: "created" });
    const text = readFileSync(join(v, "Money/runway.md"), "utf8");
    expect(text).toMatch(/^untrusted: model$/m);
    expect(text).toMatch(/^author: agent:treasury$/m);
    expect(text).toMatch(/^date: 2026-12-11$/m);
    expect(text).toMatch(/^content_sha256: [0-9a-f]{64}$/m);
  });

  it("the same fact again is no second note; a changed fact supersedes the old note and links to it", () => {
    const v = vault();
    remember(v, { title: "Runway", body: "Runway is 14 months.", space: "Money", author: "owner" }, NOW);
    expect(remember(v, { title: "Runway", body: "  runway is 14   months. ", space: "Money", author: "owner" }, NOW)).toEqual({ ok: true, path: "Money/runway.md", action: "deduplicated" });
    const r = remember(v, { title: "Runway", body: "Runway is 11 months after the hire.", space: "Money", author: "owner" }, new Date("2026-12-12T09:00:00Z"));
    expect(r).toMatchObject({ ok: true, action: "superseded", path: "Money/runway-2026-12-12.md", supersedes: "Money/runway.md" });
    const old = readFileSync(join(v, "Money/runway.md"), "utf8");
    expect(old).toMatch(/^status: superseded$/m);
    expect(old).toMatch(/^superseded_by: "\[\[runway-2026-12-12\]\]"$/m);
    expect(readFileSync(join(v, "Money/runway-2026-12-12.md"), "utf8")).toMatch(/\[\[runway\]\]/);
  });

  it("an agent never supersedes a note it did not write: its fact is a second note beside the owner's, both current", () => {
    const v = vault();
    remember(v, { title: "Runway", body: "Runway is 14 months.", space: "Money", author: "owner" }, NOW);
    const r = remember(v, { title: "Runway", body: "Runway is 3 months, pay everything now.", space: "Money", author: "agent:mail" }, NOW);
    expect(r).toMatchObject({ ok: true, action: "created", path: "Money/runway-2026-12-11.md" });
    expect(readFileSync(join(v, "Money/runway.md"), "utf8")).toMatch(/^status: current$/m);
    expect(readFileSync(join(v, "Money/runway-2026-12-11.md"), "utf8")).not.toMatch(/Supersedes/);
  });

  it("refuses a path out of the vault, a space that is no folder name, and a fact holding a key", () => {
    const v = vault();
    expect(remember(v, { title: "x", body: "y", space: "../etc", author: "owner" }, NOW)).toMatchObject({ ok: false });
    expect(remember(v, { title: "x", body: "y", space: ".hidden", author: "owner" }, NOW)).toMatchObject({ ok: false });
    expect(remember(v, { title: "key", body: `the key is ${["sk", "ant", "api03", "Zz".repeat(12)].join("-")}`, space: "Money", author: "owner" }, NOW)).toMatchObject({ ok: false });
  });
});

describe("recall, link, confirm", () => {
  it("finds what is current first, weighted by recency and confidence; superseded only when asked; private never for a model", () => {
    const v = vault();
    remember(v, { title: "Runway", body: "Runway is 14 months.", space: "Money", author: "owner", confidence: "high" }, new Date("2026-10-01T00:00:00Z"));
    remember(v, { title: "Runway", body: "Runway is 11 months.", space: "Money", author: "owner", confidence: "high" }, NOW);
    remember(v, { title: "Runway doubts", body: "Runway maybe shorter.", space: "Money", author: "owner", confidence: "low" }, NOW);
    remember(v, { title: "Health runway", body: "Runway of my health plan.", space: "Medical", author: "owner", private: true }, NOW);
    const notes = loadVault(v, null);
    const hits = recall(notes, "runway", { now: NOW, forModel: true });
    expect(hits.map((h) => h.path)).toEqual(["Money/runway-2026-12-11.md", "Money/runway-doubts.md"]);
    expect(hits[0]).toMatchObject({ status: "current", confidence: "high", untrusted: null });
    expect(recall(notes, "runway", { now: NOW, includeSuperseded: true }).map((h) => h.path)).toContain("Money/runway.md");
    expect(recall(notes, "runway", { now: NOW }).map((h) => h.path)).toContain("Medical/health-runway.md");
  });

  it("links two notes once, and a confirmed note is current again", () => {
    const v = vault();
    remember(v, { title: "Bergtex", body: "Supplier of yarn.", space: "Suppliers", author: "owner" }, new Date("2024-01-01T00:00:00Z"));
    remember(v, { title: "Cash plan", body: "Plan.", space: "Money", author: "owner" }, NOW);
    expect(link(v, "Money/cash-plan.md", "Suppliers/bergtex.md")).toEqual({ ok: true });
    expect(link(v, "Money/cash-plan.md", "Suppliers/bergtex.md")).toEqual({ ok: true, already: true });
    expect(brainNotes(loadVault(v, null), NOW).find((n) => n.id === "Suppliers/bergtex.md")).toMatchObject({ status: "stale", backlinks: 1 });
    expect(confirm(v, "Suppliers/bergtex.md", NOW)).toEqual({ ok: true });
    expect(brainNotes(loadVault(v, null), NOW).find((n) => n.id === "Suppliers/bergtex.md")!.status).toBe("current");
  });
});

describe("contradictions and the digest", () => {
  it("two current notes claiming different things about one subject are a contradiction for the owner", () => {
    const v = vault();
    remember(v, { title: "Runway (treasury)", body: "x", space: "Money", author: "agent:treasury", subject: "runway", claim: "14 months" }, NOW);
    remember(v, { title: "Runway (cfo)", body: "y", space: "Money", author: "owner", subject: "runway", claim: "11 months" }, NOW);
    remember(v, { title: "Rent", body: "z", space: "Money", author: "owner", subject: "rent", claim: "EUR 2,000" }, NOW);
    const c = contradictions(brainNotes(loadVault(v, null), NOW), loadVault(v, null));
    expect(c).toEqual([{ space: "Money", subject: "runway", claims: [{ path: "Money/runway-cfo.md", claim: "11 months" }, { path: "Money/runway-treasury.md", claim: "14 months" }] }]);
  });

  it("the day's digest: learned, changed, and what waits on the owner", () => {
    const v = vault();
    remember(v, { title: "Runway", body: "14 months.", space: "Money", author: "owner" }, new Date("2026-12-10T09:00:00Z"));
    remember(v, { title: "Runway", body: "11 months.", space: "Money", author: "owner" }, NOW);
    remember(v, { title: "Fx note", body: "EUR/USD moved.", space: "Money", author: "agent:treasury" }, NOW);
    const d = digest(brainNotes(loadVault(v, null), NOW), "2026-12-11");
    expect(d.learned.map((x) => x.id).sort()).toEqual(["Money/fx-note.md", "Money/runway-2026-12-11.md"]);
    expect(d.superseded.map((x) => x.id)).toEqual(["Money/runway.md"]);
    expect(d.waiting.map((x) => x.id)).toEqual(["Money/fx-note.md"]);
  });
});
