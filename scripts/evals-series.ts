// npm run evals:series: writes docs/evals/series.json, the sixteen blind rounds of the adversarial invoice eval added up
// from their committed first runs, each with its SHA-256 (src/evals/series.ts). Offline: it runs no eval and no model.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSeries, checkSeries, SERIES_FILE } from "../src/evals/series.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const s = checkSeries(buildSeries(root));
writeFileSync(new URL(`../${SERIES_FILE}`, import.meta.url), `${JSON.stringify(s, null, 2)}\n`);
console.log(`wrote ${SERIES_FILE}: ${s.totals.rounds} rounds, ${s.totals.cases} invoices, ${s.totals.wrong} wrong payments with Purser's rules and ${s.totals.wrong_no_rules} without`);
