// The bank gateway in a Worker of its own (checklist P10-008, P13-030): worker/src/gatewayWorker.ts with
// worker/wrangler.gateway.jsonc. A money call without its proof is refused whatever the Worker's environment says; no
// address leads to it; what the site's gateway let through before the move still counts; the site's bundle can be built
// without the names of the bank key; and the deploy has its order and its way back.
import { build, type Plugin } from "esbuild";
import { builtinModules } from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { bindsGateway, deployGateway, deploySteps, GATEWAY, GATEWAY_SECRETS, gatewayAsked, gatewayNotReady, secretNames, TARGETS, WRANGLER, type Step } from "../scripts/deploy.js";
import { gatewayFreezeArgs } from "../scripts/freeze.js";
import type { GatewayAnswer, GatewayRequest } from "../src/airwallex/gatewayRules.js";
import type { PaymentProof } from "../src/airwallex/gatewayProof.js";
import { ALONE_DAY } from "../src/policy/withinLimit.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { OUR_HOSTS, ProofLedger, withOld, type MemoryStub, type SeenAsk } from "../worker/src/awxProof.js";
import { bill, COMPANY, signedProof, sqlOf, transfer } from "./support/gatewayProof.js";
import { stripJsonComments } from "./support/wranglerConfig.js";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} },
  WorkerEntrypoint: class { constructor(protected ctx: unknown, protected env: unknown) {} },
}));
const ENTRY = "../worker/src/gatewayWorker.js";
type Ctor<T> = new (ctx: unknown, env: unknown) => T;
const gateway = (await import(/* @vite-ignore */ ENTRY)) as { default: { fetch(): Response }; AwxGateway: Ctor<{ call(r: GatewayRequest): Promise<GatewayAnswer> }>; GatewayMemory: Ctor<MemoryStub> };

const LIVE = { rp: OUR_HOSTS[0]!, origin: `https://${OUR_HOSTS[0]}` };
const signed = (...a: [Parameters<typeof signedProof>[0], FakeAuthenticator?]) => signedProof(a[0], a[1], COMPANY, LIVE);
const alone = (t: ReturnType<typeof bill>): PaymentProof => ({ company: COMPANY, terms: t });
const today = () => new Date().toISOString().slice(0, 10);

/** The Worker with its memory, and what it sent to the bank. */
function worker(over: Record<string, unknown> = {}, old?: { known(q: unknown): Promise<unknown> }) {
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => { sent.push(`${url} ${String(init.body ?? "")}`); return String(url).endsWith("/login") ? Response.json({ token: "t" }) : Response.json({ id: "tr_1" }); });
  const memory = new gateway.GatewayMemory({ storage: { sql: sqlOf() } }, old ? { OLD_PROOFS: old } : {});
  const env = { AWX_ACT_CLIENT_ID: "id", AWX_ACT_API_KEY: "key", AWX_GATEWAY_WRITE: "on", MEMORY: { idFromName: (n: string) => n, get: () => memory }, ...over };
  return { sent, gw: new gateway.AwxGateway({}, env) };
}

describe("the gateway's own Worker", () => {
  it("pays what was signed, and refuses a money call without its proof whatever its environment says", async () => {
    const t = bill();
    const ok = worker();
    expect(await ok.gw.call({ ...transfer(t), proof: signed(t) })).toMatchObject({ ok: true });
    expect(ok.sent.filter((s) => s.includes("/transfers/create"))).toHaveLength(1);
    for (const AWX_GATEWAY_PROOF of [undefined, "off", "", "on"]) {
      const w = worker({ AWX_GATEWAY_PROOF });
      expect(await w.gw.call(transfer(t))).toMatchObject({ ok: false, status: 403, code: "gateway_unproven", refused: expect.stringMatching(/needs its signed terms/) });
      expect(await w.gw.call({ ...transfer(t, { transfer_amount: "4850.01" }), proof: signed(t) })).toMatchObject({ ok: false, code: "gateway_unproven" });
      expect(w.sent).toEqual([]);
    }
  });
  it("sends nothing without its key, with its switch off or while the platform is frozen", async () => {
    const t = bill();
    for (const [over, code] of [[{ AWX_ACT_API_KEY: undefined }, "gateway_no_key"], [{ AWX_GATEWAY_WRITE: undefined }, "gateway_writes_off"], [{ PLATFORM_FREEZE: "on" }, "platform_frozen"]] as const) {
      const w = worker(over);
      expect(await w.gw.call({ ...transfer(t), proof: signed(t) })).toMatchObject({ ok: false, code });
      expect(w.sent).toEqual([]);
    }
  });
  it("has no address: no route, no workers.dev, no preview, and a fetch answers 404", async () => {
    const c = JSON.parse(stripJsonComments(readFileSync("worker/wrangler.gateway.jsonc", "utf8"))) as Record<string, unknown>;
    expect(c).toMatchObject({ name: "purser-gateway", main: "src/gatewayWorker.ts", workers_dev: false, preview_urls: false });
    for (const k of ["routes", "route", "triggers", "assets", "vars", "d1_databases", "queues"]) expect(c).not.toHaveProperty(k);
    expect(c.services).toEqual([{ binding: "OLD_PROOFS", service: "kit11", entrypoint: "AwxProofMemory" }]);
    expect(gateway.default.fetch().status).toBe(404);
  });
});

describe("what the site's gateway let through before the move", () => {
  const ask = (t: ReturnType<typeof bill>, over: Partial<SeenAsk> = {}): SeenAsk => ({ company: COMPANY, request_id: String(t.transfer_request_id), approval: "a".repeat(64), day: today(), alone_cents: 0, what: "transfer", at: Date.now(), moves: [], key: null, ...over });
  it("a request_id used there for another approval stays used, a key keeps its public key, and the day's sum goes on", async () => {
    const was = new ProofLedger(sqlOf()), t = bill(), by = new FakeAuthenticator();
    was.seen(ask(t, { key: { credential_id: by.credentialId, public_key: "first" } }));
    was.seen(ask(bill(2), { alone_cents: ALONE_DAY }));
    was.seen(ask(bill(3), { company: "t_other", alone_cents: 1 }));
    const old = { known: async (q: never) => was.known(q) };
    const w = worker({}, old);
    expect(await w.gw.call({ ...transfer(t), proof: signed(t) })).toMatchObject({ code: "gateway_unproven", refused: expect.stringMatching(/used for another approval/) });
    const next = bill(4);
    expect(await w.gw.call({ ...transfer(next), proof: signed(next, by) })).toMatchObject({ refused: expect.stringMatching(/another public key/) });
    const small = bill(5, { amount: "1.00" });
    expect(await w.gw.call({ ...transfer(small), proof: alone(small) })).toMatchObject({ refused: expect.stringMatching(/day limit/) });
    expect(w.sent).toEqual([]);
    // Taken over for good: a memory that is asked no more still knows them. Another company's rows never come along.
    const now = new ProofLedger(sqlOf());
    expect(await withOld(now, old).seen(ask(t))).toBeNull();
    expect(now.seen(ask(t, { approval: "b".repeat(64) }))).toMatch(/another approval/);
    expect(now.known({ company: "t_other", request_id: "none", day: today() })).toEqual({ calls: [], keys: [], moves: [], listed: null, head: null });
  });
  it("a memory that cannot be asked: nothing is sent", async () => {
    const t = bill(), w = worker({}, { known: async () => { throw new Error("no answer"); } });
    expect(await w.gw.call({ ...transfer(t), proof: signed(t) })).toMatchObject({ ok: false, code: "gateway_unproven", refused: expect.stringMatching(/could not be asked/) });
    expect(w.sent).toEqual([]);
  });
});

describe("the two bundles", () => {
  const stub = (files: RegExp, contents: string): Plugin => ({ name: "stub", setup: (b) => { b.onResolve({ filter: files }, (a) => ({ path: a.path, namespace: "stub" })); b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents })); } });
  const bundle = async (entry: string, plugins: Plugin[] = []) => (await build({ entryPoints: [resolve(entry)], bundle: true, write: false, format: "esm", target: "es2024", platform: "neutral", mainFields: ["browser", "module", "main"], conditions: ["workerd", "worker", "browser"], external: ["cloudflare:*", "node:*", ...builtinModules], logLevel: "silent", plugins })).outputFiles[0]!.text;
  const pages = stub(/pages\.gen\.js$/, "export const PAGES = { csp: {} };");
  it("the gateway's holds no page, no form and no relay; the site's can be built without the bank key's names", async () => {
    const own = await bundle("worker/src/gatewayWorker.ts");
    expect(own).toContain("AWX_ACT_API_KEY");
    for (const other of ["RELAY_TOKEN", "AIRWALLEX_API_KEY", "PILOT_EMAIL", "ANTHROPIC_API_KEY", "<!doctype"]) expect(own, other).not.toContain(other);
    const site = await bundle("worker/src/index.ts", [pages]);
    expect(site).toContain("AWX_ACT_API_KEY");
    const without = await bundle("worker/src/index.ts", [pages, stub(/siteGateway\.js$/, "export const AwxGateway = 0, AwxProofMemory = 0;")]);
    expect(without).toContain("RELAY_TOKEN");
    expect(without).not.toMatch(/AWX_ACT_|AWX_GATEWAY_WRITE/);
  }, 60_000);
});

describe("the deploy: its order and its way back", () => {
  const sha = "a".repeat(40), WAS = "11111111-1111-4111-8111-111111111111";
  const bound = readFileSync("cloud/wrangler.jsonc", "utf8").replace('"service": "kit11"', '"service": "purser-gateway"');
  it("goes by its own name only, and a Purser Cloud that binds it waits until it serves with its secrets", () => {
    expect(TARGETS.some((t) => t.name === GATEWAY.name)).toBe(false);
    expect([["--only", "purser-gateway"], ["--only=purser-gateway"], ["--only", "kit11"], []].map(gatewayAsked)).toEqual([true, true, false, false]);
    const cloud = TARGETS.find((t) => t.name === "purser-cloud")!, now = readFileSync(cloud.config, "utf8");
    expect(gatewayNotReady(cloud, { config: now, serving: null, secrets: null })).toBeNull();
    expect(bindsGateway(bound)).toBe(true);
    expect(bindsGateway(`  // "service": "purser-gateway"\n${now}`)).toBe(false);
    expect(gatewayNotReady(cloud, { config: bound, serving: null, secrets: [] })).toMatch(/does not serve yet/);
    expect(gatewayNotReady(cloud, { config: bound, serving: WAS, secrets: ["AWX_ACT_CLIENT_ID"] })).toMatch(/lacks AWX_ACT_API_KEY, AWX_GATEWAY_WRITE/);
    expect(gatewayNotReady(cloud, { config: bound, serving: WAS, secrets: null })).toMatch(/could not be asked/);
    expect(gatewayNotReady(cloud, { config: bound, serving: WAS, secrets: [...GATEWAY_SECRETS] })).toBeNull();
    expect(secretNames('[{"name":"AWX_ACT_API_KEY","type":"secret_text"}]')).toEqual(["AWX_ACT_API_KEY"]);
    expect([secretNames(null), secretNames("no")]).toEqual([null, null]);
  });
  it("uploads its bundle, is right only when Cloudflare names this commit, and otherwise goes back by id", async () => {
    expect(deploySteps(GATEWAY, "/b", [], undefined, "node")).toEqual([{ cmd: "node", args: [WRANGLER, "deploy", "/b/purser-gateway/worker/gatewayWorker.js", "--no-bundle", "-c", "worker/wrangler.gateway.jsonc"] }]);
    const run = async (commit: string | null, before: string | null) => {
      const steps: Step[] = [];
      const r = await deployGateway({ dir: "/b", stamp: [], sha }, { run: (s) => void steps.push(...s), serving: () => before, commit: () => commit, tries: 2, wait: async () => undefined });
      return { ok: r.ok, said: r.lines.join("\n"), did: steps.map((s) => s.args[1] === "rollback" ? `rollback ${s.args[2]}` : s.args[1]) };
    };
    expect(await run(sha.slice(0, 12), WAS)).toMatchObject({ ok: true, did: ["deploy"] });
    expect(await run("b".repeat(12), WAS)).toMatchObject({ ok: false, did: ["deploy", `rollback ${WAS}`], said: expect.stringContaining(`rolled back to ${WAS}`) });
    expect(await run(null, null)).toMatchObject({ ok: false, did: ["deploy"], said: expect.stringMatching(/nothing was rolled back/) });
  });
  it("the platform freeze reaches it as soon as a Purser Cloud binds to it", () => {
    expect(gatewayFreezeArgs([readFileSync("cloud/wrangler.jsonc", "utf8")])).toBeNull();
    expect(gatewayFreezeArgs(["{}", bound])).toEqual(["wrangler", "secret", "put", "PLATFORM_FREEZE", "--config", "worker/wrangler.gateway.jsonc"]);
  });
});
