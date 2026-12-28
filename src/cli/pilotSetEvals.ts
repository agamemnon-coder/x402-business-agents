// The pilot set (src/evals/pilotSet.ts), scored:
//   npx tsx src/cli/pilotSetEvals.ts                       the answers in docs/evals/pilot-set.json, no network, no key
//   npx tsx src/cli/pilotSetEvals.ts --live --max-usd 1    a person's own run on the models, with the product's settings
// --live needs KIT11_ANTHROPIC_API_KEY and spends real money: at most --max-usd, which has no default, so it never starts
// without one. It writes its answers, models, settings, cost and commit to docs/evals/pilot-set.json, and its cost to the
// API budget (block ap-agents, docs/runs/api-budget.jsonl). Never part of npm test.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BUDGET_BLOCKS, BUDGET_STOP_USD, budgetStatus, recordSpend } from "../claude/budget.js";
import { claudeClient } from "../claude/reader.js";
import { evalCommit } from "../evals/commit.js";
import { PILOT_SET } from "../evals/pilotSet.js";
import { PILOT_SET_RECORD, pilotScore, pilotScoreText, PilotRecordSchema, runPilotLive, scoreRecord } from "../evals/pilotSetScore.js";

const ROOT = resolve(import.meta.dirname, "../..");
const OUT = resolve(ROOT, PILOT_SET_RECORD), SPEND = resolve(ROOT, "docs/runs/api-budget.jsonl");
const args = process.argv.slice(2);
const fail = (why: string): never => { console.error(why); process.exit(2); };
const strange = args.filter((a, i) => a !== "--live" && a !== "--max-usd" && args[i - 1] !== "--max-usd");
if (strange.length) fail(`unknown: ${strange.join(" ")} (--live, --max-usd N)`);

const dir = mkdtempSync(join(tmpdir(), "pilot-set-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));

if (!args.includes("--live")) {
  const { score } = await scoreRecord(PilotRecordSchema.parse(JSON.parse(readFileSync(OUT, "utf8"))), dir);
  console.log(pilotScoreText(score));
} else {
  const maxUsd = args.includes("--max-usd") ? Number(args[args.indexOf("--max-usd") + 1]) : NaN;
  if (!Number.isFinite(maxUsd) || maxUsd <= 0) fail("--live spends real money: say the most it may spend, for example --max-usd 1. Nothing was asked.");
  const client = claudeClient() ?? fail("KIT11_ANTHROPIC_API_KEY is not set: no live run, and nothing written");
  const spent = budgetStatus(SPEND);
  const room = Math.min(BUDGET_BLOCKS["ap-agents"] - spent.blocks["ap-agents"].spentUsd, BUDGET_STOP_USD - spent.totalUsd);
  if (room < maxUsd) fail(`the API budget has ${Math.max(0, room).toFixed(2)} USD left for this block: give --max-usd that or less`);
  const { rows, record } = await runPilotLive(client, {
    maxUsd, dir, ...evalCommit([PILOT_SET_RECORD, "docs/runs/api-budget.jsonl"]), at: new Date().toISOString(),
    spent: (micros, id) => { if (micros > 0) recordSpend(SPEND, { block: "ap-agents", usd_micros: micros, what: `pilot-set ${id}` }); },
  });
  if (!rows.some((r) => r.answered.reader || r.answered.checker || r.answered.coder)) fail("no model answered: nothing to measure, and nothing written");
  writeFileSync(OUT, `${JSON.stringify(record, null, 2)}\n`);
  console.log(pilotScoreText(pilotScore(rows, PILOT_SET.filter((c) => c.group !== "trouble"), record.answers_by)));
  console.log(`Cost: ${((record.cost_usd_micros ?? 0) / 1e6).toFixed(4)} USD at list price (limit ${maxUsd}).${record.stopped ? ` Ended early: ${record.stopped}.` : ""}`);
}
