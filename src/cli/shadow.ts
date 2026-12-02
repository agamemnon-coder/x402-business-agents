// npm run shadow -- <paid-invoices.csv> [--out <dir>] [--stem <name>] [--alone-limit <EUR amount>|none]
//                   [--policy <key>=<value> ...] [--new-suppliers wait] [--dates mdy] [--with-agents [--budget-usd 1.00]]
// Shadow mode, the back-test (src/shadow/replay.ts): a company's past paid supplier invoices replayed through Purser's
// own checks and the CFO policy, with no rail and no model by default. Writes <stem>.json, <stem>.md and <stem>.html
// (default stem: the CSV's name + ".shadow", in the current folder) and prints the summary. The CSV's format and its
// variants: docs/shadow/README.md. --with-agents asks the Checker agent too (KIT11_ANTHROPIC_API_KEY), within a hard
// dollar cap for the whole replay (--budget-usd, default 1.00); its decisions can only make an outcome stricter.
// Nothing is paid, proposed or booked; no ledger is written. Test money only.
// Exit 0 when written, 1 when every row was refused, 2 on a usage error or a file that cannot be read as one.

import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { runChecker } from "../ap/checkerAgent.js";
import { claudeClient } from "../claude/reader.js";
import { actionBudget, AGENT_EFFORT, AGENT_MAX_TOKENS, budgetedClient } from "../engine/budget.js";
import { ShadowCsvError } from "../shadow/csv.js";
import { shadowFiles } from "../shadow/files.js";
import type { ShadowAgents } from "../shadow/replay.js";

const args = process.argv.slice(2);
const fail = (message: string, code: number): never => { console.error(message); process.exit(code); };
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const USAGE = "usage: npm run shadow -- <paid-invoices.csv> [--out <dir>] [--stem <name>] [--alone-limit <EUR amount>|none] [--policy <key>=<value>] [--new-suppliers wait] [--dates mdy] [--with-agents [--budget-usd 1.00]]";
const VALUED = new Set(["--out", "--stem", "--alone-limit", "--policy", "--new-suppliers", "--dates", "--budget-usd"]);

const file = args.find((a, i) => !a.startsWith("--") && !VALUED.has(args[i - 1] ?? ""));
if (!file) fail(USAGE, 2);
let text = "";
try { text = readFileSync(file!, "utf8"); } catch (e) { fail(`cannot read ${file}: ${(e as Error).message}`, 2); }

const values: Record<string, string> = {};
args.forEach((a, i) => {
  if (a !== "--policy") return;
  const m = /^([a-z_.:A-Z0-9-]+)=(.*)$/.exec(args[i + 1] ?? "");
  if (!m) fail(`--policy takes <key>=<value>, like approval.anomaly_multiple=4\n${USAGE}`, 2);
  values[m![1]!] = m![2]!;
});
const limitArg = opt("--alone-limit");
const dates = opt("--dates");
if (dates && dates !== "dmy" && dates !== "mdy") fail("--dates is dmy (31/12/2026, the default) or mdy (12/31/2026)", 2);
const newSuppliers = opt("--new-suppliers");
if (newSuppliers && newSuppliers !== "wait") fail("--new-suppliers takes wait (each supplier's first invoice waits to be added)", 2);

let agents: ShadowAgents | undefined;
if (args.includes("--with-agents")) {
  const usd = Number(opt("--budget-usd") ?? "1.00");
  if (!(usd > 0 && usd <= 50)) fail("--budget-usd is a dollar amount above 0 and at most 50", 2);
  const capMicros = Math.round(usd * 1e6);
  const budget = actionBudget(capMicros);
  const inner = claudeClient();
  if (!inner) console.error("no KIT11_ANTHROPIC_API_KEY: code's checks decide every row (labelled fallback)");
  agents = { client: inner ? budgetedClient(inner, budget, AGENT_MAX_TOKENS, AGENT_EFFORT) : null, capMicros, spent: () => capMicros - budget.left(), run: runChecker };
}

let out;
try {
  out = await shadowFiles(text, {
    name: basename(file!), ...(limitArg !== undefined ? { aloneLimit: limitArg === "none" ? null : limitArg } : {}), values,
    ...(dates ? { dates: dates as "dmy" | "mdy" } : {}), ...(newSuppliers ? { onFile: "none" as const } : {}), ...(agents ? { agents } : {}),
  });
} catch (e) {
  fail(e instanceof ShadowCsvError ? `REFUSED  ${file}: ${e.message}` : `REFUSED  ${(e as Error).message}`, 2);
}
const stem = join(opt("--out") ?? ".", opt("--stem") ?? `${basename(file!).replace(/\.[^.]+$/, "")}.shadow`);
writeFileSync(`${stem}.json`, out!.json);
writeFileSync(`${stem}.md`, out!.md);
writeFileSync(`${stem}.html`, out!.html);
const s = out!.report.summary;
const tot = (o: "paid_alone" | "to_cfo" | "held") => s.outcomes[o].totals.map((t) => `${t.currency} ${t.total}`).join(", ") || "-";
console.log(`${stem}.json, .md, .html`);
console.log(`${s.rows} rows replayed, ${s.refused} refused (test money only: nothing was paid)`);
console.log(`  paid alone   ${String(s.outcomes.paid_alone.count).padStart(5)}  ${tot("paid_alone")}`);
console.log(`  to the CFO   ${String(s.outcomes.to_cfo.count).padStart(5)}  ${tot("to_cfo")}`);
console.log(`  held         ${String(s.outcomes.held.count).padStart(5)}  ${tot("held")}`);
console.log(`  caught: ${s.duplicates_caught} duplicates, ${s.possible_duplicates} possible duplicates, ${s.iban_changes_caught} IBAN changes, ${s.lookalike_names} lookalike names, ${s.above_usual} above usual, ${s.invalid_ibans} invalid IBANs`);
for (const r of out!.report.refused) console.log(`  refused line ${r.line}: ${r.reason}`);
process.exit(s.rows === 0 && s.refused > 0 ? 1 : 0);
