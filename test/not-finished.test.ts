// "What is not finished" and the judges' questions (review, 21 Nov; src/redesign/notFinished.ts): the same five lines in
// the README (near the top), in JUDGES.md and on /security (#not-finished, the anchor /proof links), the README's
// "Questions judges ask" word for word as /security answers them (the rest from src/redesign/business.ts faqs()), and JUDGES.md linked from the README's top.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { faqs } from "../src/redesign/business.js";
import { ASVS_DOC, ASVS_SAYS, NOT_FINISHED, NOT_FINISHED_ID, judgeQuestions, notFinishedMarkdown } from "../src/redesign/notFinished.js";
import { securityPage } from "../src/redesign/security.js";
import { MOVED } from "../src/servers/dashboard.js";
import { TOUR_START_HREF } from "../src/redesign/tour.js";
import { navTextMarkdown } from "../scripts/readme-nav.js";
import { readmeSecurityBlock } from "../scripts/page-heroes/security.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const README = read("README.md"), JUDGES = read("JUDGES.md");
const unesc = (s: string) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

describe("what is not finished", () => {
  it("is five lines: the security review, production money, a second approver, customers, the go-live doc", () => {
    expect(NOT_FINISHED.map((x) => x.id)).toEqual(["review", "money", "approver", "customers", "go-live"]);
    expect(read(ASVS_DOC)).toContain(ASVS_SAYS);
  });
  it("is the same in the README, near the top, and in JUDGES.md, which the README's top links", () => {
    const at = README.indexOf(notFinishedMarkdown());
    expect(at).toBeGreaterThan(0);
    // + the contents under the badges since 1 Dec 2026 (owner) (scripts/readme-nav.ts); its eight picture lines gone
    // 4 Dec 2026 (owner: "remove the visual Contents navigation"), the text contents counted here.
    // + the Purser Security block under the badges since 4 Dec 2026 (owner: a first screen that shows Purser Security and
    // post-quantum), its lines and the blank line above it, counted as the contents' are; the cap of 50 is unchanged.
    // 4 Dec 2026, later (owner, screenshots of GitHub on a phone): the block lost its two-column table, the shield full
    // width and the text under it (14 lines, was 9); counted the same way, so the cap follows it.
    // 4 Dec 2026, later still (owner: the block too high under the pitch): it moved under the contents, still above this
    // list, so it is still counted here.
    expect(README.slice(0, at).split("\n").length).toBeLessThan(50 + navTextMarkdown().split("\n").length + 1 + readmeSecurityBlock(README).length + 1);
    expect(JUDGES).toContain(notFinishedMarkdown());
    const link = README.indexOf("**For judges:** [JUDGES.md](JUDGES.md)");
    expect(link).toBeGreaterThan(0);
    expect(link).toBeLessThan(at);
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
  // 2 Dec (one set of headline numbers): the attacks question names the figure Home, /security, /proof and the README
  // show, the zero-trust harness's attacks on the payment path, read from its report.
  it("say what the attacks figure is, from its record: internal, simulated rails, not an independent penetration test", () => {
    const z = JSON.parse(read("docs/zero-trust/report.json")) as { attacks_run: number; attacks_stopped: number; attacks_where_money_moved: number };
    const q = judgeQuestions().find((x) => x.id === "attacks")!;
    expect(q.q).toBe(`What does "${z.attacks_stopped} attacks on the payment path stopped" mean?`);
    expect(q.a).toContain("not an independent penetration test");
    expect(q.a).toContain(`money moved in ${z.attacks_where_money_moved}`);
    expect(q.a).not.toMatch(/\bAll \d/);
    expect(judgeQuestions().find((q) => q.id === "asvs")!.a).toMatch(/^No: the document is a self-assessment, not a certification and not an audit\./);
  });
  it("are in the README word for word, as /security and faqs() (src/redesign/business.ts) have them", () => {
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
