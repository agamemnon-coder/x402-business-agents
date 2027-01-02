// npx tsx scripts/casework-record.ts: forty made-up held invoices with a known answer (test/support/caseForty.ts) through the real inbox, checks
// and engine, and the step the Caseworker gave each: docs/evidence/casework.json (docs/casework.md). No network; a script in the model's place.
import { writeFileSync } from "node:fs";
import { fortyRecord } from "../test/support/caseForty.js";

writeFileSync(new URL("../docs/evidence/casework.json", import.meta.url), `${JSON.stringify(await fortyRecord(), null, 2)}\n`);
console.log("docs/evidence/casework.json");
