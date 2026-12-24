// npm run evals:manifest [-- --check]: docs/evals/manifest.json started from the eval records already committed
// (src/evals/manifest.ts backfillManifest). Only an agent with no entry gets one, its hashes marked "backfilled" (of the
// code at this commit, not proven to be what the eval measured); an entry already there is never changed here, only by
// its eval script. The scores of an entry are worked out again from its own record (rescoreManifest). --check: print where the code and the manifest differ, and exit 1 if they do. Offline, no model.

import { evalCommit } from "../src/evals/commit.js";
import { backfillManifest, gateDiffs, MANIFEST, readManifest, rescoreManifest } from "../src/evals/manifest.js";

if (process.argv.includes("--check")) {
  const m = readManifest();
  const diffs = m ? await gateDiffs(m) : [`${MANIFEST} is missing`];
  for (const d of diffs) console.log(d);
  console.log(diffs.length ? `${diffs.length} difference(s)` : "the code and the manifest agree");
  process.exit(diffs.length ? 1 : 0);
}
const { commit } = evalCommit([MANIFEST]);
const added = await backfillManifest(commit);
console.log(added.length ? `${MANIFEST}: backfilled ${added.join(", ")}` : `${MANIFEST}: every agent has an entry`);
const rescored = rescoreManifest();
console.log(rescored.length ? `${MANIFEST}: scores counted again from the record: ${rescored.join(", ")}` : `${MANIFEST}: the scores are the records'`);
