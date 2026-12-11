// npm run ai-bom: the AI bill of materials (X-591-016), written to docs/security/ai-bom.json. Every Claude model Purser
// may name (src/claude/models.ts CURRENT_MODELS; requests to any other are refused before they are sent), the evaluated
// ones and which role runs on which, the model behind Ask Purser (cloud/src/ask/model.ts), the SHA-256 of the evaluation
// manifest those were measured in (docs/evals/manifest.json), the recorded retirements, and every AI package in the
// lockfiles (the root's and the site Worker's) with its version, where it came from and the registry's integrity hash.
// test/ai-bom.test.ts holds the committed file to this. Reads files only; no network.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { ASK_MODEL } from "../cloud/src/ask/model.js";
import { MODEL_RETIREMENTS } from "../src/claude/deprecations.js";
import { CURRENT_MODELS, EVALUATED_MODELS, REVIEW_MODELS, ROLE_MODELS } from "../src/claude/models.js";

const LOCKFILES = ["package-lock.json", "worker/package-lock.json"] as const;
/** The packages that talk to a model or carry an agent's tools. */
const AI_PACKAGE = /^(@anthropic-ai\/[a-z0-9-]+|@modelcontextprotocol\/sdk)$/;
export const OUT = "docs/security/ai-bom.json";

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
      retirements: MODEL_RETIREMENTS.map((r) => ({ ...r })),
    },
    packages,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  writeFileSync(OUT, `${JSON.stringify(aiBom(), null, 2)}\n`);
  console.log(`${OUT}: ${aiBom().packages.length} AI packages, ${CURRENT_MODELS.size} models`);
}
