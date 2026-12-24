// Everything the A2A front offers beside the handler, as one object to hook in (cloud/src/a2a/parts.ts): the cards of both
// versions name exactly what answers, and nothing on them approves, signs or pays.
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { a2aParts } from "../cloud/src/a2a/parts.js";
import { numberKey } from "../cloud/src/a2a/statement.js";
import { invoiceKey } from "../src/lib/invoiceKey.js";
import { a2aNext, type NextCtx } from "./support/a2aNext.js";
import { rpcOver, STOCKLINE, supplierKey, type RpcAsk } from "./support/a2aSupplier.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

let c: TestCloud, key: string, ask: RpcAsk, go: ReturnType<typeof a2aNext>;
type Skill = { id: string; description: string; tags: string[]; examples: string[]; security?: unknown; securityRequirements?: unknown };
type Card = { skills: Skill[]; capabilities: { pushNotifications?: boolean } };
const card = async (version: string | null) => await (await go("https://cloud.test/.well-known/agent-card.json", { headers: version ? { "A2A-Version": version } : {} })).json() as Card;
beforeAll(async () => {
  c = testCloud({ engine: true });
  go = a2aNext(c, { parts: a2aParts<NextCtx>(), cardKey: "test-card-secret-".padEnd(48, "x") });
  ask = rpcOver(go);
  key = await supplierKey(c, await c.tenant("a2a-parts", { pilot: true }), STOCKLINE.name);
}, 120_000);
afterAll(() => c.close());

describe("the parts, together", () => {
  it("are on the card of both versions, for the supplier's own key, and push is said there", async () => {
    for (const v of [null, "1.0"]) {
      const k = await card(v);
      expect(k.capabilities.pushNotifications, String(v)).toBe(true);
      for (const id of ["statement-of-account", "early-payment-offer"]) {
        const s = k.skills.find((x) => x.id === id)!;
        expect(JSON.stringify(s.security ?? s.securityRequirements), id).toMatch(/supplierAgentKey/);
        expect(new Set(k.skills.map((x) => x.id)).size).toBe(k.skills.length);
      }
    }
    const ext = await ask(null, key, "agent/getAuthenticatedExtendedCard", {});
    expect((ext.json.result as unknown as Card).skills.map((s) => s.id)).toEqual((await card(null)).skills.map((s) => s.id));
  });
  it("answer to the names the card gives them", async () => {
    const data = async (d: Record<string, unknown>) => (await ask("1.0", key, "SendMessage", { message: { messageId: `m-${Math.random()}`, role: "ROLE_USER", parts: [{ data: d }] } })).json;
    expect((await data({ skill: "statement_of_account", lines: [{ invoice_no: "X-1" }] })).result).toBeDefined();
    expect((await data({ skill: "early_payment_offer", task_id: `tsk_${"0".repeat(32)}`, discount_percent: "2", pay_by: "2099-01-01" })).error?.code).toBe(-32001);
    expect((await ask("1.0", key, "ListTasks", {})).json.result).toBeDefined();
    expect((await ask("1.0", key, "ListTaskPushNotificationConfigs", { taskId: `tsk_${"0".repeat(32)}` })).json.error?.code).toBe(-32001);
  });
  it("offer nothing that approves, signs, pays, raises a limit or changes an account, by name", () => {
    const p = a2aParts<NextCtx>();
    expect(Object.keys({ ...p.methods, ...p.skills }).join(" ")).not.toMatch(/approv|sign|pay_|limit|payee|bank|account_change|accept/i);
  });
  it("bring none of the engine into the Worker's start (as test/cloud-engine.test.ts holds the whole Worker to)", async () => {
    const out = await build({ entryPoints: ["cloud/src/a2a/parts.ts"], bundle: true, write: false, metafile: true, format: "esm", platform: "neutral", packages: "external", logLevel: "silent" });
    expect(Object.keys(out.metafile.inputs).filter((f) => /^src\/(engine|ap|executors|vault|passkey|db|agents|claude|cloudsync|audit|policy|redteam)\//.test(f))).toEqual([]);
  });
  it("compare an invoice's number as the engine's own duplicate check does", () => {
    for (const no of ["INV-1", "inv 1", "inv – 1", "INV\u200b-1", "ＩＮＶ－1", "a/b_c.d", " x\u00ad1 "]) expect(numberKey(no)).toBe(invoiceKey(no));
  });
});
