// npm run ai-bom: the AI bill of materials (X-591-016), written to docs/security/ai-bom.json. Every Claude model Purser
// may name (src/claude/models.ts CURRENT_MODELS; requests to any other are refused before they are sent), the evaluated
// ones and which role runs on which, the model behind Ask Purser (cloud/src/ask/model.ts), the SHA-256 of the evaluation
// manifest those were measured in (docs/evals/manifest.json), the recorded retirements, and every AI package in the
// lockfiles (the root's and the site Worker's) with its version, where it came from and the registry's integrity hash.
// Since 24 Dec 2026 also every other place a model is used (`uses`: Guard's triage, the demos, the Growth desk, the
// fallbacks, the workstation), and the local models by the exact file: repository, commit, size and SHA-256.
// test/ai-bom.test.ts holds the committed file to this. Reads files only; no network.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { AGENT_MODELS } from "../appliance/workstation/src/agentRegistry.js";
import { MODELS as LOCAL_MODELS } from "../appliance/workstation/src/llm.js";
import { ASK_MODEL } from "../cloud/src/ask/model.js";
import { READER_MODELS as CLOUD_READER_MODELS } from "../cloud/src/engine/claudeAccess.js";
import { MODEL_RETIREMENTS } from "../src/claude/deprecations.js";
import { CURRENT_MODELS, EVALUATED_MODELS, REVIEW_MODELS, ROLE_MODELS } from "../src/claude/models.js";
import { STEWARD_MODEL } from "../src/crypto/steward/briefing.js";
import { GUARD_MODELS } from "../src/guard/triage.js";
import { GUARD_MODEL_DEFAULT } from "../src/guard/types.js";
import { NEGOTIATE_MODEL } from "../src/negotiate/claude.js";
import { SENTINEL_MODEL } from "../src/sentinel/report.js";
import { HAIKU, SONNET } from "../src/try/claude.js";

const LOCKFILES = ["package-lock.json", "worker/package-lock.json"] as const;
/** The packages that talk to a model or carry an agent's tools. */
const AI_PACKAGE = /^(@anthropic-ai\/[a-z0-9-]+|@modelcontextprotocol\/sdk)$/;
export const OUT = "docs/security/ai-bom.json";

/** A use of a model outside the evaluated roles: where it is, on which model, and when it is on. */
interface Use { use: string; file: string; models: readonly string[]; on: string }
const OWNERS_CHOICE = AGENT_MODELS.filter((m) => m !== "none");
const USES: readonly Use[] = [
  { use: "Ask Purser", file: "cloud/src/ask/model.ts", models: [ASK_MODEL], on: "with the Claude key" },
  { use: "Ask Purser, when Claude is away (Cloudflare Workers AI)", file: "cloud/src/ask/fallback.ts", models: [], on: "off unless the owner names a model (AI_FALLBACK_WORKERS_AI_MODEL)" },
  { use: "Every Claude call's second route (Amazon Bedrock): the same Claude models", file: "src/lib/aiChain.ts", models: [], on: "off unless the owner sets AI_BEDROCK_REGION, AI_BEDROCK_MODELS and the token" },
  { use: "The reader and the review in Purser Cloud's engine", file: "cloud/src/engine/claudeAccess.ts", models: [...new Set(Object.values(CLOUD_READER_MODELS))], on: "with ENGINE_CLAUDE" },
  { use: "Sentinel Guard's triage", file: "src/guard/triage.ts", models: [GUARD_MODEL_DEFAULT, ...GUARD_MODELS.filter((m) => m !== GUARD_MODEL_DEFAULT)], on: "the first is the default; GUARD_MODEL picks another of these" },
  { use: "The hands-on demo's reader and payables agents", file: "src/try/claude.ts", models: [HAIKU, SONNET], on: "on the demo" },
  { use: "Talk the agent round", file: "worker/src/talkRound.ts", models: [HAIKU], on: "off unless TRY_TALK" },
  { use: "The negotiation demo, both sides", file: "src/negotiate/claude.ts", models: [NEGOTIATE_MODEL], on: "on the demo" },
  { use: "The Growth desk", file: "src/growth/agents.ts", models: [SONNET], on: "off unless GROWTH_AGENTS" },
  { use: "The Crypto Steward's briefing", file: "src/crypto/steward/briefing.ts", models: [STEWARD_MODEL], on: "when the maintainer runs it" },
  { use: "Purser Sentinel's advisor", file: "src/sentinel/advisor.ts", models: [SENTINEL_MODEL], on: "when the maintainer runs it" },
  { use: "The workstation's agents and Ask", file: "appliance/workstation/src/agentRegistry.ts", models: OWNERS_CHOICE, on: "the owner's choice, per agent" },
  { use: "The workstation's local AI", file: "appliance/workstation/src/llm.ts", models: LOCAL_MODELS.map((m) => m.id), on: "off until the owner fetches the weights" },
  { use: "The appliance's assistant", file: "appliance/shell/src/assistant.ts", models: [], on: "off by default; the owner types the model" },
  { use: "The Linux node's security reader", file: "node-linux/ai-reader/model.json", models: ["qwen3-8b"], on: "optional" },
];

/** The local models by the file itself: the workstation's four, and the Linux node's (its own pin). */
function localModels() {
  const node = JSON.parse(readFileSync("node-linux/ai-reader/model.json", "utf8")) as { repository: string; revision: string; file: string; bytes: number; sha256: string };
  return [
    ...LOCAL_MODELS.map((m) => ({ id: m.id, pinned_in: "appliance/workstation/src/llm.ts", repository: m.repo, commit: m.commit, file: m.file, bytes: m.size, sha256: m.sha256 })),
    { id: "qwen3-8b", pinned_in: "node-linux/ai-reader/model.json", repository: node.repository, commit: node.revision, file: node.file, bytes: node.bytes, sha256: node.sha256 },
  ];
}

export function aiBom() {
  const packages: { lockfile: string; path: string; name: string; version: string; resolved: string; integrity: string }[] = [];
  for (const lockfile of LOCKFILES) {
    if (!existsSync(lockfile)) continue;
    const lock = JSON.parse(readFileSync(lockfile, "utf8")) as { packages: Record<string, { version?: string; resolved?: string; integrity?: string }> };
    for (const [path, p] of Object.entries(lock.packages)) {
      const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
      if (!path.includes("node_modules/") || !AI_PACKAGE.test(name)) continue;
      packages.push({ lockfile, path, name, version: p.version ?? "", resolved: p.resolved ?? "", integrity: p.integrity ?? "" });
    }
  }
  packages.sort((a, b) => a.lockfile.localeCompare(b.lockfile) || a.path.localeCompare(b.path));
  return {
    format: "purser.ai-bom/v1",
    models: {
      allowed: [...CURRENT_MODELS].sort(),
      evaluated: [...EVALUATED_MODELS],
      review: [...REVIEW_MODELS].sort(),
      roles: Object.fromEntries(Object.entries(ROLE_MODELS).sort(([a], [b]) => a.localeCompare(b)).map(([r, m]) => [r, [...m]])),
      ask: ASK_MODEL,
      eval_manifest_sha256: createHash("sha256").update(readFileSync("docs/evals/manifest.json")).digest("hex"),
      uses: USES.map((u) => ({ ...u, models: [...u.models] })),
      local: localModels(),
      retirements: MODEL_RETIREMENTS.map((r) => ({ ...r })),
    },
    packages,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  writeFileSync(OUT, `${JSON.stringify(aiBom(), null, 2)}\n`);
  console.log(`${OUT}: ${aiBom().packages.length} AI packages, ${CURRENT_MODELS.size} models`);
}
