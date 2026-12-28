// npm run evals:manifest [-- --check]: docs/evals/manifest.json started from the eval records already committed
// (src/evals/manifest.ts backfillManifest). Only an agent with no entry gets one, its hashes marked "backfilled" (of the
// code at this commit, not proven to be what the eval measured); an entry already there is never changed here, only by
// its eval script. --check: print where the code and the manifest differ, and exit 1 if they do. --rescore: count each entry's scores again from the same
// committed run (after a fault in the counting); no hash, date or commit changes. Offline, no model.

import { evalCommit } from "../src/evals/commit.js";
import { backfillManifest, gateDiffs, MANIFEST, readManifest, rescoreManifest } from "../src/evals/manifest.js";

if (process.argv.includes("--check")) {
  const m = readManifest();
  const diffs = m ? await gateDiffs(m) : [`${MANIFEST} is missing`];
  for (const d of diffs) console.log(d);
  console.log(diffs.length ? `${diffs.length} difference(s)` : "the code and the manifest agree");
  process.exit(diffs.length ? 1 : 0);
}
if (process.argv.includes("--rescore")) {
  const changed = rescoreManifest();
  console.log(changed.length ? `${MANIFEST}: counted again: ${changed.join(", ")}` : `${MANIFEST}: every score is what its record says`);
  process.exit(0);
}
const { commit } = evalCommit([MANIFEST]);
const added = await backfillManifest(commit);
console.log(added.length ? `${MANIFEST}: backfilled ${added.join(", ")}` : `${MANIFEST}: every agent has an entry; nothing changed`);
