// npm run cloud:scenarios: writes cloud/src/try/scenarios.gen.ts, the scenario library's list (ids, titles, file names and
// right answers), so a route can pick one without the texts. The texts and right answers are in src/try/scenarios/; the
// engine makes the PDFs when a scenario is played, dated by the test company's day (src/engine/host.ts uploadScenario).
// test/try-scenarios.test.ts holds the file up to date and every scenario's right answer to the engine's own answer.
import { writeFileSync } from "node:fs";
import { scenariosFile } from "../../src/try/scenarios/library.js";

writeFileSync(new URL("../src/try/scenarios.gen.ts", import.meta.url), scenariosFile());
