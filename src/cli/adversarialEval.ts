// npm run eval:adversarial -- --version vN [--check]: one round of the held-out adversarial evals, v2 to v17, from its
// data (src/evals/adversarialVersions.ts), through the same runner and scorer (src/evals/adversarialV2.ts). The round's
// first run, held out, is kept as it was recorded; this writes the run on today's code beside it (and, for v2 to v4,
// the report). --check writes nothing and fails when the committed record no longer matches this run. The names
// npm run eval:adversarial-vN, which the frozen records cite, run this with --version vN.
// Offline: no model, no network, no key, no money.

import { ADV_VERSIONS, advVersion, evalVersion } from "../evals/adversarialVersions.js";

const args = process.argv.slice(2);
const i = args.indexOf("--version");
const name = i >= 0 ? args[i + 1] : undefined;
if (!name) {
  console.error(`usage: npm run eval:adversarial -- --version <${Object.keys(ADV_VERSIONS).join("|")}> [--check]`);
  process.exit(2);
}
await evalVersion(advVersion(name), args);
