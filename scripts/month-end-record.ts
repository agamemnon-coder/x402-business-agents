// npx tsx scripts/month-end-record.ts: a made-up December with planted faults (test/support/monthEndWorld.ts) through the real engine, and what
// the month-end clerk lists: docs/evidence/month-end.json (docs/month-end.md). No network, no model. Every figure is traced to its papers and,
// for what is booked, to its ledger entries; test/month-end.test.ts makes it again and compares.
import { writeFileSync } from "node:fs";
import { plantedRecord } from "../test/support/monthEndWorld.js";

writeFileSync(new URL("../docs/evidence/month-end.json", import.meta.url), `${JSON.stringify(await plantedRecord(), null, 2)}\n`);
console.log("docs/evidence/month-end.json");
