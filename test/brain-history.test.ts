// Purser Brain's note history (X-591-023): the versions of a note from the vault's own git (the vault's sync makes it
// a repository; the brain commits its own writes there), a version's text, the vault as it was on a day, and what
// changed between two versions line by line. Breaks if a version is lost, if a path or a revision can carry a git
// option or leave the vault, or if a vault that is no repository breaks anything.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { commitBrainWrite, gitRunner, lineDiff, noteAsOf, noteHistory, noteVersion } from "../appliance/workstation/src/brain/history.js";

function repo() {
  const v = mkdtempSync(join(tmpdir(), "brain-git-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", v, ...a], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "Owner", GIT_AUTHOR_EMAIL: "owner@example.invalid", GIT_COMMITTER_NAME: "Owner", GIT_COMMITTER_EMAIL: "owner@example.invalid" } });
  git("init", "-q", "-b", "main");
  const commit = (path: string, text: string, at: string) => {
    writeFileSync(join(v, path), text);
    git("add", "--", path);
    execFileSync("git", ["-C", v, "commit", "-q", "-m", `edit ${path}`], { env: { ...process.env, GIT_AUTHOR_NAME: "Owner", GIT_AUTHOR_EMAIL: "owner@example.invalid", GIT_COMMITTER_NAME: "Owner", GIT_COMMITTER_EMAIL: "owner@example.invalid", GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
  };
  return { v, commit, run: gitRunner(v) };
}

describe("a note's history", () => {
  it("lists its versions newest first, shows each, and the one that held on a day", () => {
    const r = repo();
    r.commit("Runway.md", "Runway is 14 months.\n", "2026-11-01T10:00:00Z");
    r.commit("Runway.md", "Runway is 12 months.\nBurn went up.\n", "2026-11-20T10:00:00Z");
    r.commit("Runway.md", "Runway is 11 months.\nBurn went up.\n", "2026-12-10T10:00:00Z");
    const h = noteHistory(r.run, "Runway.md");
    expect(h.map((x) => x.at.slice(0, 10))).toEqual(["2026-12-10", "2026-11-20", "2026-11-01"]);
    expect(noteVersion(r.run, "Runway.md", h[2]!.commit)).toBe("Runway is 14 months.\n");
    expect(noteAsOf(r.run, "Runway.md", "2026-11-25")).toBe("Runway is 12 months.\nBurn went up.\n");
    expect(noteAsOf(r.run, "Runway.md", "2026-10-01")).toBeNull();
  });

  it("says what changed between two versions, line by line", () => {
    expect(lineDiff("a\nb\nc\n", "a\nB\nc\nd\n")).toEqual([
      { op: "same", text: "a" }, { op: "removed", text: "b" }, { op: "added", text: "B" }, { op: "same", text: "c" }, { op: "added", text: "d" },
    ]);
  });

  it("refuses a path or revision that could be a git option or leave the vault; a vault without git has no history", () => {
    const r = repo();
    r.commit("Runway.md", "x\n", "2026-11-01T10:00:00Z");
    for (const p of ["--output=/tmp/x.md", "../etc/passwd.md", "/abs.md", "Runway.txt", ".git/config.md"]) expect(() => noteHistory(r.run, p), p).toThrow(/not a note path/);
    expect(() => noteVersion(r.run, "Runway.md", "--all")).toThrow(/not a commit/);
    expect(() => noteAsOf(r.run, "Runway.md", "yesterday; rm -rf")).toThrow(/not a day/);
    const plain = mkdtempSync(join(tmpdir(), "brain-nogit-"));
    expect(noteHistory(gitRunner(plain), "Runway.md")).toEqual([]);
  });

  it("commits the brain's own write when the vault is a repository, and nothing else", () => {
    const r = repo();
    r.commit("Runway.md", "x\n", "2026-11-01T10:00:00Z");
    writeFileSync(join(r.v, "Runway.md"), "y\n");
    writeFileSync(join(r.v, "Other.md"), "untouched\n");
    expect(commitBrainWrite(r.run, "Runway.md", "remember")).toBe(true);
    expect(noteHistory(r.run, "Runway.md")).toHaveLength(2);
    expect(noteHistory(r.run, "Runway.md")[0]!.subject).toBe("brain: remember Runway.md");
    expect(execFileSync("git", ["-C", r.v, "status", "--porcelain"], { encoding: "utf8" })).toBe("?? Other.md\n");
    expect(commitBrainWrite(gitRunner(mkdtempSync(join(tmpdir(), "brain-nogit-"))), "Runway.md", "remember")).toBe(false);
  });
});
