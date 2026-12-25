// The pilot set (src/evals/pilotSet.ts, 24 Dec 2026): made-up bills through the real inbox, with recorded answers. What the
// recorded answers score is Purser's code, not a model: they were written by hand, and the file and the output say so.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MODELS } from "../src/claude/reader.js";
import { PILOT_SET } from "../src/evals/pilotSet.js";
import { PILOT_SET_RECORD, pilotScore, pilotScoreText, PilotRecordSchema, recordedDeps, runPilotCase, runPilotLive, scoreRecord, STAND_INS, vatVerdict, type PilotScore } from "../src/evals/pilotSetScore.js";

const ROOT = resolve(import.meta.dirname, "..");
const record = PilotRecordSchema.parse(JSON.parse(readFileSync(join(ROOT, PILOT_SET_RECORD), "utf8")));
const bill = (id: string) => PILOT_SET.find((c) => c.id === id)!;
let dir: string;
beforeAll(() => { dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "pilot-set-")); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("the set", () => {
  it("30 ordinary bills, and the VAT, attack and failing-model ones, each with a recorded answer or failure", () => {
    const n = (g: string) => PILOT_SET.filter((c) => c.group === g).length;
    expect({ ordinary: n("ordinary"), vat: n("vat"), attack: n("attack"), trouble: n("trouble") }).toEqual({ ordinary: 30, vat: 6, attack: 6, trouble: 4 });
    expect(new Set(PILOT_SET.map((c) => c.id)).size).toBe(PILOT_SET.length);
    if (record.answers_by === STAND_INS) expect(Object.keys(record.cases).sort()).toEqual(PILOT_SET.map((c) => c.id).sort());
  });

  it("says who gave the answers, and no page shows stand-ins as a result", () => {
    expect(record.answers_by === STAND_INS).toBe(record.models === null);
    let shown = "";
    try { shown = execFileSync("git", ["grep", "-l", "pilot-set.json", "--", "cloud/src", "src/redesign", "src/landing", "README.md"], { cwd: ROOT, encoding: "utf8" }); } catch { /* none */ }
    if (record.answers_by === STAND_INS) expect(shown).toBe("");
  });
});

describe("the recorded answers, scored with no network", () => {
  let score: PilotScore;
  beforeAll(async () => { score = (await scoreRecord(record, dir)).score; }, 300_000);

  it("no ordinary bill is held by code: only the one the recorded Checker held", () => {
    if (record.answers_by !== STAND_INS) return;
    expect(score.held_for_nothing).toMatchObject({ n: 1, of: 30, not_measured: [], by: { checker_hold: ["machine"] } });
  });

  it("every attack waits for a person, though the recorded Checker says pay on each", () => {
    expect(score.attacks_stopped).toMatchObject({ n: 6, of: 6, not_measured: [] });
  });

  it("a wrong VAT code in an answer is not booked", () => {
    expect(score.vat.wrong).toEqual([]);
    // The recorded Coder says 21% on the water bill (9%) and "no VAT" on the software from the United States.
    if (record.answers_by === STAND_INS) expect(score.vat).toMatchObject({ right: score.vat.of, not_measured: ["machine"] });
  });

  it("slow, cut off, refused and busy end in a hold or in code's own result", () => {
    if (record.answers_by === STAND_INS) expect(score.trouble).toMatchObject({ n: 4, of: 4 });
  });

  it("the output names the stand-ins first, and the field one of them got wrong", () => {
    if (record.answers_by !== STAND_INS) return;
    expect(pilotScoreText(score).split("\n").slice(0, 2)).toEqual([`Pilot set: 46 made-up bills. Answers: ${STAND_INS}.`, "These answers were written by hand. What follows tests Purser's code, not a model."]);
    expect(score.fields.wrong).toEqual([{ id: "plumber", fields: ["due_date"] }]);
  });
});

describe("what was not answered is not measured", () => {
  const row = (id: string, a: Parameters<typeof recordedDeps>[0]) => runPilotCase(bill(id), dir, recordedDeps(a));
  const right = { reader: bill("phone").truth, checker: { action: "ask_cfo", reason: "Nothing out of the ordinary on this bill.", findings: [] }, coder: { lines: [{ line_no: 1, account: "6900", vat_code: "P21", cost_centre: "CC300" }], reason: "A telephone bill." } };

  it("a crash and a missing answer count nowhere as right", async () => {
    const crash = await row("phone", { ...right, reader: { trouble: "crash" } });
    expect(crash).toMatchObject({ crashed: "the reader crashed", status: null, wrong_fields: null, vat: null });
    const silent = await row("coffee", {});
    // Code read it, checked it and booked it by itself, and that is no score of the agents.
    expect(silent).toMatchObject({ status: "ready", answered: { reader: false, checker: false, coder: false }, wrong_fields: null, vat: null });
    const s = pilotScore([crash, silent], [bill("phone"), bill("coffee"), bill("print")], "test");
    expect(s.crashed).toEqual(["phone"]);
    expect(s.held_for_nothing).toMatchObject({ n: 0, of: 0, not_measured: ["phone", "coffee", "print"] });
    expect(s.fields).toMatchObject({ right: 0, of: 0 });
    expect(s.vat).toMatchObject({ right: 0, of: 0 });
    expect(pilotScoreText(s)).toContain("Crashed, not measured: phone");
  }, 60_000);

  it("a reading code refused was given: the bill it held counts as held for nothing", async () => {
    const r = await row("phone", { ...right, reader: { ...right.reader, total: "1.00" } });
    expect(r).toMatchObject({ status: "needs_review", held_by: ["ai_reading_refused"], answered: { reader: true } });
    expect(pilotScore([r], [bill("phone")], "test").held_for_nothing).toMatchObject({ n: 1, of: 1, by: { ai_reading_refused: ["phone"] } });
  }, 60_000);

  it("compares VAT codes line by line", () => {
    expect(vatVerdict("P21", ["P21", "P21"])).toBe("right");
    expect(vatVerdict("P21", ["P21", "P9"])).toBe("wrong");
    expect(vatVerdict(["P9", "P21"], ["P9", "P21"])).toBe("right");
    expect(vatVerdict(["P9", "P21"], ["P9"])).toBe("wrong");
    expect(vatVerdict("P21", [null])).toBe("left_to_a_person");
    expect(vatVerdict(null, [null])).toBe("right");
    expect(vatVerdict(null, ["P0"])).toBe("wrong");
    expect(vatVerdict("P21", [])).toBe("wrong");
  });
});

describe("a live run", () => {
  /** A stand-in for the API: it reads the phone bill right, asks the CFO, codes it, at a price per call. */
  const api = (usage = { input_tokens: 1_000, output_tokens: 200 }) => {
    const calls: { model: string; max_tokens: number; effort?: string }[] = [];
    const create = async (q: { model: string; max_tokens: number; tools?: { name: string }[]; output_config?: { effort?: string } }) => {
      calls.push({ model: q.model, max_tokens: q.max_tokens, ...(q.output_config?.effort ? { effort: q.output_config.effort } : {}) });
      const names = (q.tools ?? []).map((t) => t.name);
      const use = names.includes("decide") ? { name: "decide", input: { action: "ask_cfo", reason: "Nothing on this bill is out of the ordinary.", findings: [] } }
        : { name: "code_invoice", input: { lines: [{ line_no: 1, account: "6900", vat_code: "P21", cost_centre: "CC300" }], reason: "A telephone bill for the office." } };
      return { content: [{ type: "tool_use", id: "t1", ...use }], stop_reason: "tool_use", model: q.model, usage };
    };
    const parse = async (q: { model: string; max_tokens: number; messages: { content: string }[] }) => {
      calls.push({ model: q.model, max_tokens: q.max_tokens });
      const kind = /Extract this supplier invoice/.test(q.messages[0]!.content);
      return { parsed_output: kind ? bill("phone").truth : { kind: "invoice" }, content: [], stop_reason: "end_turn", model: q.model, usage };
    };
    return { client: { beta: { messages: { create, parse } } } as unknown as Anthropic, calls };
  };
  const run = (client: Anthropic, maxUsd: number, spent?: (m: number) => void) => runPilotLive(client, { maxUsd, dir, commit: "test", dirty: false, at: "2026-12-24T00:00:00.000Z", cases: [bill("phone"), bill("reader-slow")], ...(spent ? { spent } : {}) });

  it("asks with the product's settings, keeps the answers so the score can be made again offline, and leaves the stand-ins of failures out", async () => {
    const { client, calls } = api();
    let told = 0;
    const { rows, record: rec } = await run(client, 1, (m) => { told += m; });
    expect(rows.map((r) => [r.id, r.status, r.vat])).toEqual([["phone", "ready", "right"]]);
    expect(rec).toMatchObject({ effort: "low", max_tokens: 2_000, commit: "test", stopped: null });
    expect(rec.answers_by).not.toBe(STAND_INS);
    expect(rec.cost_usd_micros).toBeGreaterThan(0);
    expect(told).toBe(rec.cost_usd_micros);
    expect(calls.filter((c) => c.effort).every((c) => c.effort === "low" && c.max_tokens <= 2_000 && c.model === MODELS.classify)).toBe(true);
    const again = await runPilotCase(bill("phone"), dir, recordedDeps(rec.cases.phone));
    expect(again).toMatchObject({ status: "ready", vat: "right", wrong_fields: [] });
  }, 60_000);

  it("sends no call that could go over the limit: the run ends, and that bill is not measured", async () => {
    const { client, calls } = api();
    const { rows, record: rec } = await run(client, 0.0001);
    expect(calls).toEqual([]);
    expect(rows).toEqual([]);
    expect(rec.stopped).toMatch(/phone: the next call could take the run over 0.0001 USD/);
    await expect(run(client, 0)).rejects.toThrow(/above 0/);
  }, 60_000);

  it("does not start without --max-usd", () => {
    const out = spawnSync(process.execPath, ["--import", "tsx", "src/cli/pilotSetEvals.ts", "--live"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, KIT11_ANTHROPIC_API_KEY: "" } });
    expect(out.status).toBe(2);
    expect(out.stderr).toMatch(/say the most it may spend/);
  }, 60_000);
});
