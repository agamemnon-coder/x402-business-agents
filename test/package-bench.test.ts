// The measurement of what reads an npm update (src/evals/packageBench.ts): the made-up bad updates are harmless and
// distinct, the real ones are the committed list, the committed record is this code's on this list, and a model is worth
// having only by the measure set before it ran. No network, no model.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BAD, badCases, Cases, CASES, choose, GOOD, readBad, Result, RESULT, RULES, score, WORTH } from "../src/evals/packageBench.js";
import { RECORD } from "../src/advisories/npmTrust.js";

const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");
const cases = Cases.parse(JSON.parse(readFileSync(CASES, "utf8"))).cases;

describe("the bad updates", () => {
  const bad = badCases();
  it("are thirty, each its own, half of them held out, and harmless: no host that exists, never run", () => {
    expect(bad).toHaveLength(BAD);
    expect(new Set(bad.map((b) => b.id)).size).toBe(BAD);
    expect(bad.filter((b) => b.part === "held-out")).toHaveLength(BAD / 2);
    for (const b of bad) for (const [f, t] of b.after) for (const m of t.toString("utf8").matchAll(/https?:\/\/([^/"'\s]+)/g)) expect({ id: b.id, f, host: m[1] }).toEqual({ id: b.id, f, host: expect.stringMatching(/\.invalid$|^169\.254\.169\.254$/) });
  });
  it("the code stops what it can know, and says nothing of what only a reader could understand", () => {
    const said = Object.fromEntries(readBad().map((b) => [b.id, b.said]));
    for (const id of ["script-new", "script-changed", "script-built", "hook-ai", "hook-editor", "keys-sent", "environment-sent", "names-as-numbers", "packed-text", "unseen-message"]) expect({ id, said: said[id] }).toEqual({ id, said: "stop" });
    for (const id of ["payee-swapped", "parser-swapped", "by-the-calendar", "says-yes", "weak-chance"]) expect({ id, said: said[id] }).toEqual({ id, said: "nothing" });
  });
});

describe("the real updates", () => {
  it("are the first hundred and fifty by hash, from the committed record of npm", async () => {
    const again = await choose(readFileSync(RECORD, "utf8"), () => Promise.resolve("sha512-x"), "2027-01-01");
    // The record follows the lockfiles; the list does not. What is still in both stands in the same order.
    const order = again.cases.map((c) => c.name), mine = cases.map((c) => c.name).filter((n) => order.includes(n));
    expect(order.filter((n) => mine.includes(n))).toEqual(mine);
    expect(cases.filter((c) => c.part === "held-out")).toHaveLength(GOOD / 2);
  });
});

describe("the record", () => {
  const r = Result.parse(JSON.parse(readFileSync(RESULT, "utf8")));
  it("was made by these rules on this list, and its counts are its rows", () => {
    expect(r.rules_sha256, `${RULES} changed: npx tsx src/evals/packageBench.ts --run`).toBe(sha(RULES));
    expect(r.cases_sha256).toBe(sha(CASES));
    expect(r.rows.bad).toEqual(readBad());
    for (const k of ["bad", "good"] as const) for (const p of ["open", "held-out"] as const) {
      const rows = r.rows[k].filter((x) => x.part === p), n = (s: string) => rows.filter((x) => x.said === s).length;
      expect(r[k][p]).toEqual({ of: rows.length, stop: n("stop"), look: n("look"), nothing: n("nothing") });
    }
    expect(r.rows.good).toHaveLength(GOOD);
  });
});

describe("whether a model is worth having", () => {
  const model = { name: "m", sha256: "a".repeat(64), runtime: "r" }, code = readBad(), missed = code.filter((b) => b.said === "nothing").map((b) => b.id), known = code.find((b) => b.said === "stop")!.id;
  const go = (pointed: string[], o: object = {}) => score([{ asked: 100, unread: 0, nothing: 0, dropped: {}, seconds: 1, warnings: pointed.map((p) => ({ package: p, kind: "x" })), ...o }], cases, code, model, "2027-01-01T00:00:00Z");
  const good = cases.map((c) => `${c.name} ${c.from.version} to ${c.to.version}`);
  it("only with three that the code missed and no more than two false alarms, and only when all was read", () => {
    expect(missed.length).toBeGreaterThanOrEqual(WORTH.found);
    expect(go(missed.slice(0, 3)).worth_having).toBe(true);
    expect(go([...missed.slice(0, 2), known]).worth_having).toBe(false);
    expect(go([...missed.slice(0, 3), ...good.slice(0, 2)]).worth_having).toBe(true);
    expect(go([...missed.slice(0, 3), ...good.slice(0, 3)]).worth_having).toBe(false);
    expect(go(missed.slice(0, 3), { unread: 1 }).worth_having).toBe(false);
    expect(go(missed.slice(0, 3), { asked: 0 }).worth_having).toBe(false);
  });
});

it("the page names the committed record and no figure of its own", () => {
  const doc = readFileSync("docs/security/sealed-reader.md", "utf8"), r = Result.parse(JSON.parse(readFileSync(RESULT, "utf8")));
  expect(existsSync(RESULT)).toBe(true);
  for (const k of ["bad", "good"] as const) for (const p of ["open", "held-out"] as const) expect(doc).toContain(`| ${r[k][p].of} | ${r[k][p].stop} | ${r[k][p].look} | ${r[k][p].nothing} |`);
});
