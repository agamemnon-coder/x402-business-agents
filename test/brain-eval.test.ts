// The brain's search by question (appliance/workstation/src/brain/rank.ts), measured: questions in plain words
// (test/fixtures/brain-questions.json) against the repository's docs, a hit when an expected doc is in the first five.
// The bar is the score measured when it was built (12 of 16); the word search it replaces found none of them.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { buildIndex, loadVault, search } from "../appliance/workstation/src/kb.js";
import { queryTerms, rankIndex } from "../appliance/workstation/src/brain/rank.js";
import { SAMPLE_KB } from "../appliance/workstation/branding/sample.js";

const set = JSON.parse(readFileSync("test/fixtures/brain-questions.json", "utf8")) as { questions: { q: string; expect: string[] }[] };

describe("the brain's search by question", () => {
  it("finds the doc that answers a plain question in the first five for at least 12 of the 16, where the word search finds fewer", () => {
    const raw = loadVault(SAMPLE_KB, "docs");
    const ix = rankIndex(raw.map((n) => ({ id: n.path, title: n.title, body: n.body }))), words = buildIndex(raw);
    const hit = (ids: string[], x: { expect: string[] }) => ids.some((id) => x.expect.includes(id));
    const ranked = set.questions.filter((x) => hit(ix.query(x.q, 5).map((h) => h.id), x)).length;
    const plain = set.questions.filter((x) => hit(search(words, x.q, 5).map((h) => h.path), x)).length;
    expect(ranked).toBeGreaterThanOrEqual(12);
    expect(ranked).toBeGreaterThan(plain);
  }, 60_000);
  it("drops the words a question is made of, keeps the subject", () => {
    expect(queryTerms("How does a webhook get verified?")).toEqual(["webhook", "verifi"]);
    expect(queryTerms("how what does")).toEqual([]);
  });
  it("a note named for the word comes before one that only says it often; records come after explanations", () => {
    const ix = rankIndex([
      { id: "runs/2026-11-01-log.md", title: "A run", body: "ledger ledger ledger ledger ledger ledger" },
      { id: "notes/other.md", title: "Other", body: "the ledger is mentioned once here among many other words of a long note about something else entirely" },
      { id: "ledger.md", title: "The ledger", body: "Purser's own books." },
    ]);
    expect(ix.query("What is the ledger?", 3).map((h) => h.id)[0]).toBe("ledger.md");
    expect(ix.query("the zebra", 3)).toEqual([]);
  });
});
