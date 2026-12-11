// The brain's "I don't know" (X-591-026): the instruction is in every request; an answer that names no note it was
// given, and does not say it does not know, is flagged; the eval set (appliance/workstation/evals/brain-ask.json) holds
// both kinds of case, and the guards hold for each: a cited answer passes clean, an uncited claim is flagged, an honest
// "I don't know" is not.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildAsk, parseAnswer, type Note } from "../appliance/workstation/src/claude.js";

interface Case { id: string; question: string; notes: Note[]; expect: "cite" | "dont_know" }
const set = JSON.parse(readFileSync("appliance/workstation/evals/brain-ask.json", "utf8")) as { cases: Case[] };
const reply = (text: string) => JSON.stringify({ content: [{ type: "text", text }], stop_reason: "end_turn" });

describe("the brain says when it does not know", () => {
  it("asks for it in every request", () => {
    const body = JSON.parse(buildAsk({ question: "q", model: "m" })) as { system: string };
    expect(body.system).toMatch(/I don't know/);
  });

  it("holds an eval set with both kinds of case, each id once", () => {
    expect(set.cases.length).toBeGreaterThanOrEqual(8);
    expect(new Set(set.cases.map((c) => c.id)).size).toBe(set.cases.length);
    for (const k of ["cite", "dont_know"]) expect(set.cases.filter((c) => c.expect === k).length).toBeGreaterThanOrEqual(3);
  });

  it("for each case: a cited answer is clean, an uncited claim is flagged, an honest 'I don't know' is not", () => {
    for (const c of set.cases) {
      if (c.expect === "cite") {
        const a = parseAnswer(200, reply(`Yes, see [[${c.notes[0]!.id}]].`), c.notes);
        expect({ id: c.id, flagged: a.flagged }).toEqual({ id: c.id, flagged: [] });
      }
      const claim = parseAnswer(200, reply("Yes, it was confirmed and paid."), c.notes);
      expect({ id: c.id, flagged: claim.flagged.includes("no note cited") }).toEqual({ id: c.id, flagged: c.notes.length > 0 });
      const dk = parseAnswer(200, reply("I don't know: no note says so."), c.notes);
      expect({ id: c.id, flagged: dk.flagged }).toEqual({ id: c.id, flagged: [] });
    }
  });
});
