import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// docs/compliance/ai-act-classification.md says "every place in the code where a model makes an output". A file that calls a
// model and is named by no row makes that untrue: classify it, then add its row.
const CALL = /v1\/messages|messages\.(?:create|stream|parse)\b|toolRunner\(|\.AI\.run|bedrock-runtime|chat\/completions|\/api\/(?:chat|generate)\b/;
const under = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.name === "node_modules" || e.name === "dist" ? [] : e.isDirectory() ? under(join(dir, e.name)) : /\.(?:ts|js|mjs|py)$/.test(e.name) ? [join(dir, e.name).replaceAll("\\", "/")] : []);
const page = readFileSync("docs/compliance/ai-act-classification.md", "utf8");

describe("the AI Act classification names every file that calls a model", () => {
  const calls = ["src", "cloud/src", "worker/src", "appliance"].flatMap(under).filter((f) => !/\.test\.ts$|\/tests?\//.test(f) && CALL.test(readFileSync(f, "utf8")));
  it("finds the calls it looks for", () => { expect(calls).toEqual(expect.arrayContaining(["src/claude/reader.ts", "src/agents/loop.ts", "cloud/src/ask/model.ts"])); });
  it("leaves none out", () => { expect(calls.filter((f) => !page.includes(`(../../${f})`))).toEqual([]); });
});
