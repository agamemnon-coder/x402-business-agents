// The Agents page's roster (cloud/src/agentRoster.ts) says only what the code holds: each model is its code's constant,
// each file exists, each switch is read by the code, and every agent the company's records can name is in it.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PAPER_ROSTER, ROSTER } from "../cloud/src/agentRoster.js";
import { WALLET_JS } from "../cloud/src/agentWallet.js";
import { PAPER_CAN, PAPER_DID, workerOf } from "../cloud/src/consoleData.js";
import { PAPER_NL } from "../cloud/src/consoleNl.js";
import { PILOT_READER_MODELS, READER_MODELS } from "../cloud/src/engine/claudeAccess.js";
import { CODER_MODEL } from "../src/ap/coderCore.js";
import { SECOND_READER_ROLE } from "../src/ap/secondReader.js";
import { consolePage } from "../cloud/src/console.js";
import { MODELS } from "../src/claude/reader.js";
import { CHECKER_MODEL } from "../src/ap/checkerCore.js";
import { PAYER_MODEL } from "../src/ap/payerCore.js";
import { NEGOTIATE_MODEL } from "../src/negotiate/claude.js";
import { AGENT_DISPLAY, AP_AGENT_DISPLAY } from "../src/config/brand.js";

const root = new URL("../", import.meta.url);
const by = (id: string) => ROSTER.find((r) => r.id === id)!;

describe("every agent in Purser", () => {
  it("names each model as its code sets it", () => {
    expect(by("sourcing").model).toBe(NEGOTIATE_MODEL);
    expect(readFileSync(new URL("src/agents/sourcingAgent.ts", root), "utf8")).toContain("MODELS.classify");
    expect(by("sourcing").model).toBe(MODELS.classify);
    expect(by("checker").model).toBe(CHECKER_MODEL);
    expect(by("payer").model).toBe(PAYER_MODEL);
    expect(by("treasury").model).toBe(MODELS.review);
    expect(by("support").model).toBe(MODELS.act);
    expect(by("dispute_desk").model).toBe(MODELS.review);
    expect(by("controller").model).toBe(MODELS.act);
    expect(by("books").model).toBe(MODELS.act);
    expect(by("x402_desk").model).toBeNull();
  });
  it("names the models of the three without a card as the cloud's code sets them", () => {
    const paper = (id: string) => PAPER_ROSTER.find((r) => r.id === id)!;
    for (const m of [READER_MODELS, PILOT_READER_MODELS]) { expect(paper("reader").model).toBe(m.act); expect(paper("second_reader").model).toBe(m[SECOND_READER_ROLE as keyof typeof m]); }
    expect(paper("reader").model).toBe(MODELS.classify);
    expect(paper("coder").model).toBe(CODER_MODEL);
    // The Caseworker asks the Checker's model (src/engine/casework.ts).
    expect(paper("caseworker").model).toBe(CHECKER_MODEL);
  });
  it("points at files that exist, and at switches its code reads", () => {
    for (const r of [...ROSTER, ...PAPER_ROSTER]) {
      expect(r.code.length).toBeGreaterThan(0);
      for (const p of r.code) expect(existsSync(new URL(p, root)), `${r.id}: ${p}`).toBe(true);
      if (r.switch) expect(r.code.some((p) => readFileSync(new URL(p, root), "utf8").includes(r.switch!)) || readFileSync(new URL("src/config/agents.ts", root), "utf8").includes(r.switch), `${r.id}: ${r.switch}`).toBe(true);
    }
  });
  it("holds every agent the company's records can name, under the same id and name", () => {
    for (const [id, d] of Object.entries({ ...AGENT_DISPLAY, ...AP_AGENT_DISPLAY })) expect(by(id)?.name).toBe(d.name);
  });
  it("is in the console's script, with its words in English and Dutch", () => {
    const html = consolePage("n0nce", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "" });
    // In Dutch its words are cloud/src/consoleNl.ts's (27 Nov): the page puts the roster, Purser's own words, through nxOwn,
    // which an English page skips.
    expect(html).toContain("const ROSTER=nxOwn([");
    // 26 Nov: the Overview's Agent status card reads it (the count under the agents); the Agents page is the cards.
    expect(html).toContain("function agentStrip(agents)");
    expect(html).toContain('"act_more":"{n} agents in Purser"');
  });
  it("brings the reader, the second reader and the Coder in both languages, with the page that shows them", () => {
    expect(PAPER_ROSTER.map((r) => r.id)).toEqual(Object.keys(PAPER_DID));
    for (const r of PAPER_ROSTER) {
      const nl = PAPER_NL[r.id as keyof typeof PAPER_NL];
      expect(ROSTER.some((x) => x.id === r.id)).toBe(false);
      for (const word of [r.name, r.job, r.limit, nl.name, nl.job, nl.limit, nl.did]) expect(WALLET_JS).toContain(word);
      expect(nl.may).toHaveLength(PAPER_CAN[r.id as keyof typeof PAPER_CAN].may.length); expect(nl.may_not).toHaveLength(PAPER_CAN[r.id as keyof typeof PAPER_CAN].may_not.length);
      expect(JSON.stringify([r, nl])).not.toMatch(/[–—]/);
    }
  });
});

describe("whose work a row of the log is", () => {
  const row = (event: string, subject: string, p: object = {}) => workerOf({ event, subject, payload_json: JSON.stringify(p) });
  it("a reading by its task, the Coder's run by its name, a coding by where it came from; everything else stays with whoever it names", () => {
    for (const t of ["ap.classify:ab", "ap.read:ab", "ap.reread:ab", "ap.scan:forward:ab", "ap.scan:reverse:ab"]) for (const e of ["claude.read", "claude.fallback", "claude.asking", "azure_ai.read", "own.read"]) expect(row(e, t), `${e} ${t}`).toBe("reader");
    for (const t of ["ap.scan:second:ab", "ap.scan:second:ab:again"]) expect(row("claude.read", t)).toBe("second_reader");
    for (const e of ["agent.run", "agent.tool", "claude.asking"]) expect(row(e, "ap.code.AP-1", { agent: "treasury", role: "coder" })).toBe("coder");
    expect([row("ap.coded", "AP-1", { source: "claude" }), row("ap.coded", "AP-1", { source: "fallback", overridden_by: "vat_mismatch" }), row("ap.coded", "AP-1", { source: "fallback" })]).toEqual(["coder", "coder", null]);
    for (const [e, t] of [["ap.case_made", "AP-1"], ["agent.run", "ap.case.AP-1"], ["claude.asking", "ap.case.AP-1"]] as const) expect(row(e, t, { agent: "caseworker" }), `${e} ${t}`).toBe("caseworker");
    for (const [e, t] of [["claude.read", "ap.review:AP-1"], ["claude.read", "read_task"], ["agent.run", "treasury.plan"], ["proposal.created", "P-1"], ["ap.checker_decided", "AP-1"], ["agent.run", "ap.check.ab"], ["agent.run", "ap.pay.AP-1"]] as const) expect(row(e, t), `${e} ${t}`).toBeNull();
  });
});
