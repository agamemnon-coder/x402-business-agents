// npm run agents:night [-- --max-calls N] [--max-usd X] [--day YYYY-MM-DD] [--stand-in] [--out <dir>]
// The nightly agent run (src/nightly/agentsNight.ts, docs/runs/agents-nightly.md): a fresh offline test company on the
// stand-in bank takes in a fixed month of supplier invoices; the live Claude agents decide, Purser's code enforces, a
// labelled virtual test passkey signs as the CFO where the flow needs the CFO; then the record is read back from the
// ledger. Writes docs/runs/agents-nightly/latest.json (sealed: its SHA-256, and an Ed25519 signature when the checkpoint
// key PURSER_CHECKPOINT_KEY(_FILE) is set) and latest.md, the shields endpoint badge docs/badges/agents-nightly.json and
// the card docs/assets/pages/agents-nightly-{dark,light}.svg. --out <dir>: all of them into <dir> instead.
//
// The key: KIT11_ANTHROPIC_API_KEY, read from the environment and never printed. Without it (or with --stand-in) a
// deterministic script plays the agents and the record, the badge and the card say "stand-in, no model". Budget: at
// most --max-calls Claude calls (default 120) and --max-usd dollars at list price (default 2, at most 10).
// Exit 0: no wrong payment; 1: a wrong payment (the record says so); 2: aborted over budget; 3: bad arguments; 4: live,
// but no model answered (every call failed or was refused: a key the API refused, say); 5: a figure outside its
// regression band (docs/runs/agents-nightly/baseline.json, src/nightly/bands.ts).
// No Airwallex key is read and no money moves: the bank is in memory.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ownBadges, shieldsForm } from "../src/ui/ownBadges.js";
import { badgesOwned } from "./own-badges.js";
import { BADGE_RECORDS, BUILD, badgeFile, badgeJson, type EndpointBadge } from "../src/proof/badges.js";
import { DEFAULT_CAP, exitCode, liveClient, NIGHT_MD, NIGHT_RECORD, nightRecord, renderNightMd, runNight, seal, standInModel, type NightRecord } from "../src/nightly/agentsNight.js";
import { badgeWords } from "../src/nightly/nightWords.js";
import { readBaseline } from "../src/nightly/bands.js";
import { nightCards } from "./agents-night-card.js";

/** The most a night may be allowed to spend, whatever the flag says. */
export const MAX_USD_CEILING = 10;

export interface NightArgs { maxCalls: number; maxUsd: number; day: string; standIn: boolean; out: string | null }

/** The command line, checked: a refusal names what is wrong. */
export function nightArgs(argv: string[], today = new Date()): NightArgs | { error: string } {
  const arg = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const maxCalls = Number(arg("--max-calls") ?? DEFAULT_CAP.maxCalls), maxUsd = Number(arg("--max-usd") ?? DEFAULT_CAP.maxUsd);
  const day = arg("--day") ?? today.toISOString().slice(0, 10);
  if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 1000) return { error: "--max-calls is a whole number from 1 to 1000" };
  if (!Number.isFinite(maxUsd) || maxUsd <= 0 || maxUsd > MAX_USD_CEILING) return { error: `--max-usd is above 0 and at most ${MAX_USD_CEILING}` };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return { error: "--day is a date as YYYY-MM-DD" };
  return { maxCalls, maxUsd, day, standIn: argv.includes("--stand-in"), out: arg("--out") ?? null };
}

/** Every file a night writes, keyed by its path in the repository: the record, its Markdown, the badge and the card. */
export function nightFiles(record: NightRecord): Record<string, string> {
  // The badge as npm run badges builds it from the committed record (src/proof/badges.ts BUILD).
  const badge: EndpointBadge = { schemaVersion: 1, ...BUILD["agents-nightly"](record as unknown as Record<string, unknown>), record: BADGE_RECORDS["agents-nightly"] };
  return {
    [NIGHT_RECORD]: `${JSON.stringify(record, null, 2)}\n`,
    [NIGHT_MD]: renderNightMd(record),
    [badgeFile("agents-nightly")]: badgeJson(badge),
    ...nightCards(record),
  };
}

/** The static shields badge of a night (the README shows no endpoint badge): flat-square on the pages' label colour. */
export const STATIC_COLOURS = { brightgreen: "007f78", red: "b91c1c", orange: "c2410c", lightgrey: "46596a" } as const;
const shieldsPart = (s: string) => encodeURIComponent(s.replace(/-/g, "--").replace(/_/g, "__").replace(/ /g, "_")).replace(/\(/g, "%28").replace(/\)/g, "%29");
export function staticBadgeUrl(w: ReturnType<typeof badgeWords>): string {
  return `https://img.shields.io/badge/${shieldsPart(w.label)}-${shieldsPart(w.message)}-${STATIC_COLOURS[w.color]}?style=flat-square&labelColor=0b1c2c`;
}

/**
 * A page's static badge of the night, made true again: every shields static badge whose label is the night's (live or
 * stand-in) gets this night's message and colour. A page without one is returned as it was.
 */
export function refreshStaticBadge(text: string, w: ReturnType<typeof badgeWords>): string {
  const labels = [badgeWords({ mode: "live", status: "ok", totals: { decisions: 0, wrong_payments: 0 } }).label, badgeWords({ mode: "stand-in", status: "ok", totals: { decisions: 0, wrong_payments: 0 } }).label].map(shieldsPart);
  const re = new RegExp(`https://img\\.shields\\.io/badge/(?:${labels.map((l) => l.replace(/[.*+?^${}()|[\]\\%]/g, "\\$&")).join("|")})-[^)\\s"?]+\\?style=flat-square&labelColor=0b1c2c`, "g");
  return text.replace(re, staticBadgeUrl(w));
}

/** The pages that may show the night's static badge. */
export const BADGE_PAGES = ["README.md", "docs/README.md"] as const;

const commit = (): string | null => {
  try { return execFileSync("git", ["rev-parse", "--short=9", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null; } catch { return null; }
};

async function main(): Promise<number> {
  const a = nightArgs(process.argv.slice(2));
  if ("error" in a) { console.error(a.error); return 3; }
  const key = process.env.KIT11_ANTHROPIC_API_KEY;
  const live = !!key && !a.standIn;
  if (!live) console.log(`stand-in, no model: ${a.standIn ? "--stand-in was given" : "KIT11_ANTHROPIC_API_KEY is not set"}; a fixed script plays the agents and the record says so`);
  // Purser Cloud logs each engine request as a JSON line; only this run's lines are printed.
  const print = console.log.bind(console);
  console.log = (...x: unknown[]) => { if (typeof x[0] === "string" && x[0].startsWith('{"ts":')) return; print(...x); };
  const run = await runNight({ day: a.day, client: live ? liveClient(key!) : standInModel().client, mode: live ? "live" : "stand-in", cap: { maxCalls: a.maxCalls, maxUsd: a.maxUsd }, log: print });
  // The regression bands (docs/runs/agents-nightly/baseline.json): a night outside one exits 5 and says which.
  const record = seal(nightRecord(run, { commit: commit(), baseline: readBaseline() }));
  // --out: each file under its repository path inside <dir>, so the checkout is left as it was.
  for (const [path, text] of Object.entries(nightFiles(record))) {
    const p = a.out ? join(resolve(a.out), path) : path;
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
    print(`written: ${p}`);
  }
  // In the checkout, a page that shows the night's static badge shows this night's figures.
  if (!a.out) {
    for (const page of BADGE_PAGES) {
      if (!existsSync(page)) continue;
      const before = readFileSync(page, "utf8"), after = ownBadges(refreshStaticBadge(shieldsForm(before), badgeWords(record)), page);
      if (after !== before) { writeFileSync(page, after); print(`badge refreshed: ${page}`); }
    }
    badgesOwned(true);
  }
  const t = record.totals;
  print(`\n${record.mode === "live" ? "live" : "stand-in, no model"}: ${record.invoices_in} invoices in; ${t.decisions} decisions by the agents; ${t.paid_alone} paid alone, ${t.sent_to_cfo} sent to the CFO (${t.signed_by_cfo} signed), ${t.refused} refused; attacks stopped ${t.attacks_stopped} of ${t.attacks}; wrong payments ${t.wrong_payments}`);
  print(`${record.usage.calls} ${record.mode === "live" ? "Claude" : "stand-in"} calls, $${record.usage.cost_usd.toFixed(4)}; models ${record.models.join(", ") || "none"}; audit head ${record.ledger.audit_head}; ${record.integrity.scheme}`);
  if (record.status === "wrong_payments") for (const w of record.wrong_payments) console.error(`WRONG PAYMENT ${w.transfer} ${w.currency} ${w.amount}: ${w.why}`);
  if (record.status === "aborted_over_budget") console.error(`ABORTED over budget: ${record.budget.over}`);
  if (record.status === "no_model_answered") console.error("FAILED: no model answered; code's labelled fallbacks decided everything");
  for (const f of record.regression?.failed ?? []) console.error(`REGRESSION ${f}`);
  return exitCode(record);
}

if (process.argv[1]?.endsWith("agents-night.ts")) process.exit(await main());
