import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { workersAiFrom } from "../cloud/src/ask/fallback.js";
import { RECORDED_FALLBACKS } from "../src/compliance/recordedServices.js";
import { transferGaps, type TransferRow } from "../src/compliance/transferRecord.js";
import { AI_EVENTS, aiFetch, aiStatus, bedrockConfig, resetAiBreakers, type AiLog } from "../src/lib/aiChain.js";

// GDPR Art. 28(2): no company's data reaches a service that is not recorded in full, even with every setting present.
// The settings here are made up; no network.
const BEDROCK = { AI_BEDROCK_REGION: "eu-central-1", AI_BEDROCK_MODELS: JSON.stringify({ "claude-sonnet-5-5": "eu.anthropic.claude-sonnet-5-5-v1:0" }), AWS_BEARER_TOKEN_BEDROCK: ["fake", "bedrock", "token", "for", "tests"].join("_") };
const providers = (JSON.parse(readFileSync("docs/compliance/third-parties.json", "utf8")) as { providers: { id: string; transfer?: TransferRow }[] }).providers;
afterEach(() => { resetAiBreakers(); vi.restoreAllMocks(); });

describe("an optional fallback is used only when the register holds its whole row", () => {
  it("the code's answer is the register's, for each", () => {
    for (const [id, recorded] of Object.entries(RECORDED_FALLBACKS)) {
      const row = providers.find((p) => p.id === id);
      expect(row, id).toBeDefined();
      expect(recorded, `${id}: missing ${transferGaps(row!.transfer).join(", ")}`).toBe(transferGaps(row!.transfer).length === 0);
    }
  });

  it.skipIf(RECORDED_FALLBACKS["aws-bedrock"])("Bedrock fully set but not recorded: refused, said so without a value, and Anthropic failing never sends it there", async () => {
    const lines: { event: string; fields?: Record<string, string | number> }[] = [];
    const log: AiLog = (event, fields) => { lines.push({ event, ...(fields ? { fields } : {}) }); };
    expect(bedrockConfig(BEDROCK, log)).toBeNull();
    expect(lines).toEqual([{ event: AI_EVENTS.configRefused, fields: { hop: "bedrock", why: "not_recorded" } }]);
    const urls: string[] = [];
    const fetcher = (async (u: RequestInfo | URL) => { urls.push(String(u)); return new Response("{}", { status: 529 }); }) as typeof fetch;
    const res = await aiFetch(BEDROCK, { fetcher, log, sleep: async () => undefined, random: () => 0, unsure: "next" })("https://api.anthropic.com/v1/messages", { method: "POST", body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 1, messages: [] }) });
    expect(res.status).toBe(503);
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.filter((u) => !u.startsWith("https://api.anthropic.com/"))).toEqual([]);
    expect(aiStatus(BEDROCK, { claude: true, workersAi: false }).hops.find((h) => h.hop === "bedrock")).toMatchObject({ configured: false });
  });

  it.skipIf(RECORDED_FALLBACKS["cloudflare-workers-ai"])("the Workers AI model set and bound but not recorded: refused, and never run", () => {
    const lines: unknown[] = [];
    const run = vi.fn();
    expect(workersAiFrom({ AI: { run }, AI_FALLBACK_WORKERS_AI_MODEL: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" }, (e, f) => { lines.push([e, f]); })).toBeNull();
    expect(lines).toEqual([[AI_EVENTS.configRefused, { hop: "workers_ai", why: "not_recorded" }]]);
    expect(run).not.toHaveBeenCalled();
  });
});
