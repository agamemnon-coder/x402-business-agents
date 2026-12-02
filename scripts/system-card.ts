// npm run system-card: docs/system-card.md from the code and docs/evals/manifest.json (src/evals/systemCard.ts).
// Offline: each agent's request is read with a client that refuses every call; no model, no network.
import { writeFileSync } from "node:fs";
import { SYSTEM_CARD, systemCardMarkdown } from "../src/evals/systemCard.js";

writeFileSync(SYSTEM_CARD, await systemCardMarkdown());
console.log(`${SYSTEM_CARD} written`);
process.exit(0);
