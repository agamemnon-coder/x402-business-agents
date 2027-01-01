// What the day opens on which Microsoft's row in the register became whole (1 January 2027), and what it does not. The owner's yes
// was to one thing: on the sandbox on Azure, Azure OpenAI reads the text of made-up companies' invoices. So with the very settings
// he has, that goes on, for those companies alone; a scan, the agents, Ask and a voice stay off, each held by its own line of code;
// and on the live product, with its pilots, nothing changes at all. Nothing is asked here; no network.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { speechOff } from "../cloud/node-host/azure/speechAzure.js";
import { readTranslateSettings } from "../cloud/node-host/azure/translateSettings.js";
import { AZURE, forgetDeployment, otherReader, readerRow, useDeployment } from "../cloud/src/aiReader.js";
import { workersAiFrom } from "../cloud/src/ask/fallback.js";
import type { OtherReader } from "../cloud/src/engine/claudeAccess.js";
import { tryClaudeAccess } from "../cloud/src/engine/tryClaude.js";
import { ownInvoicesState, servicesTouching } from "../cloud/src/pilotAgreement.js";
import { whoGets } from "../cloud/src/whoGets.js";
import { askFor } from "../src/azure/ask.js";
import { azureElsewhere } from "../src/azure/elsewhere.js";
import { readersFor } from "../src/azure/readers.js";
import { fallbackRecorded, OWNER_SAID_YES } from "../src/compliance/recordedServices.js";
import { actionBudget } from "../src/engine/budget.js";
import { bedrockConfig } from "../src/lib/aiChain.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const model = (name: string, version: string) => ({ model: name, version, reasoning: true, input_usd_per_million: 1, output_usd_per_million: 5 }), none = () => ({ get: () => Promise.reject(new Error("nobody asks here")), forget: () => undefined });
/** The two that were measured, as the owner's settings name them. */
const READERS = JSON.stringify({ openai: { endpoint: "https://purser-openai-x.openai.azure.com", read: model("gpt-5.4-mini", "2026-03-17"), review: model("gpt-6.1-terra", "2026-10-26") }, document_intelligence: { endpoint: "https://purser-documents-x.cognitiveservices.azure.com", usd_per_1000_pages: 10 } });
const ASK = JSON.stringify({ endpoint: "https://purser-openai-x.openai.azure.com", model: model("gpt-5.4-mini", "2026-03-17"), day_usd: 1 });
afterEach(() => { forgetDeployment(); vi.restoreAllMocks(); });

describe("where the readers are set, with nothing but the real lists and the real register", () => {
  it("texts are read; no scan, no agent, no answer in Ask, no voice, no translation, and neither of the live product's other roads", () => {
    const r = readersFor({ AZURE_READERS: READERS }, none, { actionMicros: 500_000 });
    expect(r).toMatchObject({ on: true, scans: false, agents: null });
    if (!r.on) throw new Error("off");
    const asker = r.reader({} as never, actionBudget(1e6), {});
    // No way to hand it a page at all, and no agent comes with it.
    expect([typeof asker.ask, asker.askPdf, asker.closeUp, r.reader.agents, typeof asker.noScans]).toEqual(["function", undefined, undefined, undefined, "string"]);
    expect(askFor({ AZURE_ASK: ASK }, none)).toMatchObject({ on: false, why: expect.stringMatching(/not evaluated/) as string });
    expect(speechOff()).toMatch(/has not said yes/);
    expect(OWNER_SAID_YES).toEqual({ "azure-text": true, "azure-speech": false });
    expect(() => readTranslateSettings({ AZURE_TRANSLATE_IDENTITY: "x" })).toThrow();
    expect([fallbackRecorded("azure-translator"), fallbackRecorded("aws-bedrock"), fallbackRecorded("cloudflare-workers-ai")]).toEqual([false, false, false]);
    vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(bedrockConfig({ AI_BEDROCK_REGION: "eu-central-1", AI_BEDROCK_MODELS: '{"a":"b"}', AWS_BEARER_TOKEN_BEDROCK: "made-up" }, () => undefined)).toBeNull();
    expect(workersAiFrom({ AI: { run: vi.fn() }, AI_FALLBACK_WORKERS_AI_MODEL: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" } as never, () => undefined)).toBeNull();
  });
});

describe("whose invoices", () => {
  let c: TestCloud, MADE: TestTenant, OTHER: TestTenant, PLAIN: TestTenant;
  const asked: string[] = [], reader: OtherReader = () => ({ ask: (_a, fallback) => { asked.push("x"); return Promise.resolve({ value: fallback(), source: "azure", model: "m" }); } });
  beforeEach(async () => {
    asked.length = 0; c = testCloud();
    MADE = await c.tenant("made-up-bakery", { sandbox: true, pilot: true }); OTHER = await c.tenant("somebody-else", { sandbox: true, pilot: true }); PLAIN = await c.tenant("made-up-plain", { pilot: false });
    await c.env.sql.exec("CREATE TABLE IF NOT EXISTS try_switches (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)").catch(() => undefined);
  }, 60_000);
  afterEach(() => c.close());
  const reserve = (t: TestTenant, env: object) => tryClaudeAccess(env as never, c.env.sql, t.id)!.reserve({ task: `engine.practice:${"a".repeat(16)}` });

  it("only a made-up company that the sandbox's owner named is read there: for every other one it is as switched off, a practice invoice included", async () => {
    useDeployment({ ELSEWHERE: azureElsewhere(reader, ["made-up-bakery", "made-up-plain"]) });
    const env = { OTHER_READER: otherReader()! };
    const got = await reserve(MADE, env); expect(got.ok).toBe(true); if (got.ok) await got.reservation.settle(0);
    expect(await reserve(OTHER, env)).toEqual({ ok: false, reason: "switch_off" });
    // Named, and no sandbox company: it could have real account numbers in it.
    expect(await reserve(PLAIN, env)).toEqual({ ok: false, reason: "switch_off" });
    // A list that names nobody.
    forgetDeployment(); useDeployment({ ELSEWHERE: azureElsewhere(reader) });
    expect(await reserve(MADE, env)).toEqual({ ok: false, reason: "switch_off" });
    expect(asked).toEqual([]);
    expect(await ownInvoicesState(c.env.sql, OTHER.id, c.clock.now)).toBe("transfer_record_missing");
  });

  it("on the live product the row opens nothing: no reader of Azure's, the same services as before for a company, and none of Microsoft's AI among them", async () => {
    useDeployment({});
    expect([otherReader(), readerRow()]).toEqual([null, "anthropic"]);
    for (const t of [MADE, OTHER]) {
      expect(await servicesTouching(c.env.sql, t.id)).toEqual(["cloudflare", "anthropic"]);
      expect((await whoGets(c.env.sql, t.id)).map((p) => p.id).filter((id) => id === AZURE || id.startsWith("azure-"))).toEqual([]);
    }
    // Azure's settings in a Worker's own hands are no settings of its: it has no code that reads them.
    for (const env of [{ AZURE_READERS: READERS }, { AZURE_READERS: READERS, OTHER_READER: READERS }, { AZURE_READERS: READERS, AZURE_ASK: ASK, OTHER_READER: { fetch: () => undefined } }]) expect(tryClaudeAccess(env as never, c.env.sql, MADE.id)).toBeUndefined();
    const worker = readFileSync("cloud/src/worker.ts", "utf8") + readFileSync("cloud/src/engine/hostWorker.ts", "utf8") + readFileSync("cloud/src/engine/tryClaude.ts", "utf8");
    expect(worker).not.toMatch(/AZURE_READERS|src\/azure\//);
  });
});
