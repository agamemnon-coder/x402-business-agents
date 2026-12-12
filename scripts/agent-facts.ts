// npm run agent-facts: writes docs/evidence/agent-facts.json, the figures an AI can check, each with its record's
// SHA-256 (src/redesign/agentFacts.ts). Run it when a record it reads changes; test/agent-guide.test.ts holds it.
import { readFileSync, writeFileSync } from "node:fs";
import { buildAgentFacts } from "../src/redesign/agentFacts.js";

const out = "docs/evidence/agent-facts.json";
writeFileSync(out, `${JSON.stringify(buildAgentFacts((p) => readFileSync(p, "utf8")), null, 2)}\n`);
console.log(`wrote ${out}`);
