// "What is not finished" and the judges' questions (review, 21 Nov; src/redesign/notFinished.ts): the same five lines in
// the README (near the top), in JUDGES.md and on /security (#not-finished, the anchor /proof links), the README's
// The judges' questions word for word as /security answers them ("Questions people ask" there since 22 Dec 2026) (the rest from src/redesign/business.ts faqs()), and JUDGES.md linked from the README's top.
import { redTeamRun } from "../src/redesign/redTeamRecord.js";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { faqs } from "../src/redesign/business.js";
import { ASVS_DOC, ASVS_SAYS, NOT_FINISHED, NOT_FINISHED_ID, judgeQuestions, notFinishedMarkdown } from "../src/redesign/notFinished.js";
import { securityPage } from "../src/redesign/security.js";
import { MOVED } from "../src/servers/dashboard.js";
import { TOUR_START_HREF } from "../src/redesign/tour.js";
import { readmeInFull } from "../scripts/readme-in-full.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const README = read("README.md"), JUDGES = read("JUDGES.md");
const unesc = (s: string) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

describe("what is not finished", () => {
  it("is five lines: the security review, production money, a second approver, customers, the go-live doc", () => {
    expect(NOT_FINISHED.map((x) => x.id)).toEqual(["review", "money", "approver", "customers", "go-live"]);
    expect(read(ASVS_DOC)).toContain(ASVS_SAYS);
  });
  // 13 Dec 2026 (the README a two-minute front page, about 125 lines): the five lines are the README's own last section,
  // "## What is not finished", under the test-money note; the badge "Test money only" in the README's top links to it,
  // and the README's "Learn more" links JUDGES.md, which says the same five lines.
  it("is the same in the README, linked from its top, and in JUDGES.md, which the README links", () => {
    const list = notFinishedMarkdown().split("\n\n").slice(1).join("\n\n");
    expect(notFinishedMarkdown().split("\n\n")[0]).toBe("**What is not finished:**");
    const section = README.indexOf("\n## What is not finished\n");
    expect(section).toBeGreaterThan(0);
    const at = README.indexOf(list);
    expect(at).toBeGreaterThan(section);
    expect(README.slice(section, at)).toMatch(/> \*\*Test money only\.\*\* Live: [^\n]+ Simulated: /);
    // The marks around the generated blocks are not read, so they are not counted (as in test/readme-shape.test.ts).
    expect(README.split("\n").filter((l) => !/^<!-- \/?readme(?::[a-z]+)? -->$/.test(l)).length).toBeLessThan(160);
    expect(README.slice(0, README.indexOf("\n## Why\n"))).toContain("](#what-is-not-finished)");
    expect(JUDGES).toContain(notFinishedMarkdown());
    const link = README.indexOf("- **Judges:** [JUDGES.md](JUDGES.md)");
    expect(link).toBeGreaterThan(0);
    expect(link).toBeGreaterThan(at); // since 22 Dec 2026 the limits come before the links
    for (const h of ["## The 2-minute path", "## What is real, and what is sandbox", "## How to verify it yourself", "## The honest limits"]) expect(JUDGES).toContain(`\n${h}\n`);
  });
  it("is on /security as its own section, #not-finished, with the judges' questions", () => {
    const html = unesc(securityPage());
    expect(html).toContain(`id="${NOT_FINISHED_ID}"`);
    for (const x of NOT_FINISHED) expect(html).toContain(x.line);
    for (const q of judgeQuestions()) expect(html).toContain(`<details id="jq-${q.id}"><summary>${q.q}</summary><p>${q.a}</p>`);
  });
});

describe("the judges' questions", () => {
  // 21 Dec 2026 (one count of attacks everywhere): the question names the figure Home and /security show, from the red
  // team's newest full run; until then it was the zero-trust harness's.
  it("say what the attacks figure is, from its record: internal, simulated rails, not an independent penetration test", () => {
    const r = redTeamRun(), q = judgeQuestions().find((x) => x.id === "attacks")!;
    expect(q.q).toBe(`What does "${r.run} attacks. All stopped." mean?`);
    expect(r.all).toBe(true);
    for (const w of ["Our own red team", r.day, "in a test world", "simulated", "Each was stopped before money moved", "not an independent penetration test", "no outside firm has tested Purser yet"]) expect(q.a).toContain(w);
    expect(q.links[0]![0]).toContain(r.page);
  });
  // 13 Dec 2026: the questions ("Questions people ask" since 22 Dec) are in docs/readme-in-full.md, which the README links.
  it("are in the README word for word, as /security and faqs() (src/redesign/business.ts) have them", () => {
    const README = readmeInFull();
    const b = Object.fromEntries(faqs().map((f) => [f.id, f]));
    const j = Object.fromEntries(judgeQuestions().map((f) => [f.id, f]));
    for (const q of [j.bypass!, b.moat!, b.tools!, b.airwallex!, j.asvs!, j.attacks!, j.cent!]) expect(README).toContain(`- **${q.q}** ${q.a}`);
    // The bypass answer is one and the same on both pages.
    expect(b.bypass!.a).toBe(j.bypass!.a);
  });
});

describe("/judge (review, 21 Nov)", () => {
  it("opens the judge tour on Home", () => {
    expect(MOVED["/judge"]).toBe(`/${TOUR_START_HREF}`);
  });
});
