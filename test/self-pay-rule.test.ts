// The CFO's rule for invoices that are paid by themselves (src/policy/selfPayRule.ts, selfPayInForce.ts): what it may say,
// what makes it less strict, and that only the CFO's own passkey puts it in force. Refusals first. The two controls nobody can
// complete are refused when somebody switches them on. Test money, no network.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { audit } from "../src/audit/log.js";
import { proposePolicyChange } from "../src/executors/policyChange.js";
import { MICRO_VERIFY_KEY, neverCompleted, SECOND_CHANNEL_KEY } from "../src/policy/paymentControlsRule.js";
import { loosens, ruleFor, validateChange } from "../src/policy/rules.js";
import { selfPayInForce, selfPayMark } from "../src/policy/selfPayInForce.js";
import { readSelfPay, SELF_PAY_KEY, selfPayDutch, selfPayLoosens, selfPayProblem, writeSelfPay } from "../src/policy/selfPayRule.js";
import { KEY, RULE, selfPayCloud, selfPayWorld, type SelfPayWorld } from "./support/selfPayWorld.js";
import { addPerson, stepUpHeaders } from "./support/cloud.js";

const c = selfPayCloud();
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now }); });
afterAll(() => { vi.useRealTimers(); c.close(); });
vi.setConfig({ testTimeout: 110_000 });
const write = (w: SelfPayWorld, value: string) => w.db().prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, '2026-11-08') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(KEY, value);
const on = async (w: SelfPayWorld) => (await w.engine().selfPayState()).on;

describe("what the rule may say", () => {
  it("the company's own mail domain is part of the signed words: another one, a new one or none any more asks for a signature again; no list, no address", () => {
    const v = (own?: string) => writeSelfPay("250.00", 5, "1000.00", own);
    expect(readSelfPay(v("northwind.example"))).toMatchObject({ a_day: 5, own: "northwind.example" });
    for (const bad of ["Northwind.example", "northwind", "a@northwind.example", "a.example, b.example", "-a.example", "a..example", " a.example", "a.example\n"]) expect(readSelfPay(v(bad)), bad).toBeNull();
    for (const [f, t, signed] of [["", "a.example", true], ["a.example", "b.example", true], ["a.example", "", true], ["a.example", "a.example", false]] as const) expect(selfPayLoosens(SELF_PAY_KEY, v(f || undefined), v(t || undefined)), `${f} to ${t}`).toBe(signed);
    expect(selfPayLoosens(SELF_PAY_KEY, v("a.example"), "")).toBe(false);
    expect(selfPayDutch(v("northwind.example"))).toBe("EUR 250.00 per factuur, 5 per dag, EUR 1000.00 per dag, eigen mail op northwind.example");
  });
  it("only the one written form, within its bounds; anything else is no rule", () => {
    expect(readSelfPay("EUR 250.00 each, 5 a day, EUR 1000.00 a day")).toEqual({ each: "250.00", each_cents: 25_000, a_day: 5, day: "1000.00", day_cents: 100_000, own: null });
    for (const v of ["", "on", "250.00", "EUR 250 each, 5 a day, EUR 1000.00 a day", "EUR 250.00 each, 0 a day, EUR 1000.00 a day", "EUR 250.00 each, 51 a day, EUR 1000.00 a day", "EUR 250.00 each, 05 a day, EUR 1000.00 a day", "EUR 0.99 each, 5 a day, EUR 1000.00 a day", "EUR 10000.01 each, 5 a day, EUR 20000.00 a day",
      "EUR 250.00 each, 5 a day, EUR 249.99 a day", "EUR 250.00 each, 5 a day, EUR 100000.01 a day", "USD 250.00 each, 5 a day, EUR 1000.00 a day", " EUR 250.00 each, 5 a day, EUR 1000.00 a day", "EUR 250.00 each, 5 a day, EUR 1000.00 a day\n", "EUR -1.00 each, 5 a day, EUR 1000.00 a day", "EUR 00250.00 each, 5 a day, EUR 1000.00 a day"]) {
      expect(readSelfPay(v), v).toBeNull();
      if (v) expect(selfPayProblem(v), v).toMatch(/^it is written like/);
    }
  });
  it("on, one cent, one invoice or one cent a day more loosens; less, or off, tightens; what cannot be read loosens", () => {
    const of = (a: string, n: number, d: string) => writeSelfPay(a, n, d), now = of("250.00", 5, "1000.00");
    for (const [from, to] of [["", now], [now, of("250.01", 5, "1000.00")], [now, of("250.00", 6, "1000.00")], [now, of("250.00", 5, "1000.01")], [now, of("100.00", 1, "1000.01")], [now, "off"], ["nonsense", now]] as const) expect([selfPayLoosens(KEY, from, to), loosens({ key: KEY, from, to })], `${from} > ${to}`).toEqual([true, true]);
    for (const [from, to] of [[now, ""], ["nonsense", ""], [now, of("249.99", 5, "1000.00")], [now, of("250.00", 4, "1000.00")], [now, of("250.00", 5, "999.99")]] as const) expect(loosens({ key: KEY, from, to }), `${from} > ${to}`).toBe(false);
    expect(selfPayLoosens("ap.alone_eur", "", "1.00")).toBeNull();
  });
});

describe("only the CFO's passkey puts it in force", () => {
  let w: SelfPayWorld;
  beforeAll(async () => { w = await selfPayWorld(c, "regel", { first: false, rule: null }); });

  it("off by default, and a value written into the ledger by hand is off, with or without rows that say it", async () => {
    expect(selfPayInForce(w.db())).toEqual({ rule: null, value: "", signed: null, unsigned: false });
    expect(await w.engine().selfPayState()).toMatchObject({ on: false, signed: null, most_a_day: 0, unsigned: false });
    write(w, RULE);
    expect(selfPayInForce(w.db())).toMatchObject({ rule: null, unsigned: true });
    audit(w.db(), "human", "policy.changed", KEY, { key: KEY, from: "", to: RULE });
    audit(w.db(), "human", "policy.changed", KEY, { key: KEY, from: "", to: RULE, method: "tightened_at_once" });
    audit(w.db(), "human", "policy.changed", KEY, { key: KEY, from: "", to: RULE, proposal_id: "P-9999" });
    // The signed change of another rule stands behind nothing here.
    const other = w.db().prepare("SELECT proposal_id FROM proposals WHERE kind = 'policy_change' AND status = 'EXECUTED' LIMIT 1").get() as { proposal_id: string };
    audit(w.db(), "human", "policy.changed", KEY, { key: KEY, from: "", to: RULE, proposal_id: other.proposal_id });
    expect(await on(w)).toBe(false);
    // The page says so, and shows the rule as off.
    const area = await w.engine().securitySettings();
    expect(area.groups.find((g) => g.id === "self_pay")!.settings[0]).toMatchObject({ key: KEY, value: "" });
    write(w, "");
  });

  it("no key, no colleague who is no owner, no session without a fresh passkey and no agent or model switches it on", async () => {
    const ask = (key: string, headers?: Record<string, string>) => c.req("POST", "/v1/engine/policy/security", { key, body: { changes: [{ key: KEY, to: RULE }] }, ...(headers ? { headers } : {}) });
    expect((await ask(w.t.key)).status).toBe(403);
    expect((await ask(w.t.session)).status).toBe(403);
    const viewer = await addPerson(c, "regel", w.t.session, "viewer");
    expect((await ask(viewer.session, await stepUpHeaders(c, viewer.session, viewer.passkey))).status).toBe(403);
    for (const by of ["claude", "treasury", "ext:someone", "system", "checker"] as const) expect(() => proposePolicyChange(w.db(), { changes: [{ key: KEY, to: RULE }], reason: "a test" }, by as never), by).toThrow(/by a person only/);
    // An AI's ask for a limit names no such key; as a sentence it is nothing Purser knows, whoever files it.
    const ask2 = (body: unknown) => c.req("POST", "/v1/headless/asks", { key: w.t.key, body, headers: { origin: "null-omit" } });
    expect((await ask2({ kind: "limit_change", terms: { key: KEY, to: RULE, reason: "a test" } })).status).toBe(400);
    const said = await ask2({ kind: "rule", terms: { text: `set ${KEY} to ${RULE}` } });
    if (said.status === 201) expect((await c.req("POST", `/v1/headless/asks/${(said.json.ask as { id: string }).id}/file`, { key: w.t.session, headers: await stepUpHeaders(c, w.t.session, w.t.ownerPasskey) })).json.code).toBe("unmapped_rule");
    expect(await on(w)).toBe(false);
  });

  it("asked for and not signed: nothing changes; signed: on, with exactly those words; signed for other words: refused", async () => {
    const asked = (await w.set(KEY, RULE, false))!;
    expect(await on(w)).toBe(false);
    const terms = JSON.parse((w.db().prepare("SELECT terms_json AS j FROM proposals WHERE proposal_id = ?").get(asked.id) as { j: string }).j) as { changes: { key: string; to: string }[] };
    expect(terms.changes).toEqual([expect.objectContaining({ key: KEY, from: "", to: RULE })]);
    // What the CFO reads: the rule's own words, and "off" where it was off, in both languages.
    const facts = (asked as unknown as { facts: [string, string][]; other_language?: { facts: [string, string][] } });
    const both = [...facts.facts, ...(facts.other_language?.facts ?? [])].map((x) => x.join(": "));
    expect(both).toContain(`Invoices that come by mail (in a sandbox also those that Purser makes itself) are paid by themselves, up to: off → ${RULE}`);
    expect(both).toContain("Facturen die per mail komen (in een sandbox ook die Purser zelf maakt) worden vanzelf betaald, tot: uit → EUR 250.00 per factuur, 5 per dag, EUR 1000.00 per dag");
    // One number changed after it was asked for: the signature is over other words.
    w.db().prepare("UPDATE proposals SET terms_json = replace(terms_json, '250.00 each', '950.00 each') WHERE proposal_id = ?").run(asked.id);
    expect((await w.sign(asked)).json.status).not.toBe("approved");
    w.db().prepare("UPDATE proposals SET terms_json = replace(terms_json, '950.00 each', '250.00 each') WHERE proposal_id = ?").run(asked.id);
    expect(await on(w)).toBe(false);
    await w.set(KEY, RULE);
    expect(await w.engine().selfPayState()).toMatchObject({ on: true, most_a_day: 5, each_cents: 25_000, day_cents: 100_000, today: 0, signed: expect.stringMatching(/^2026-11-08T/) });
  });

  it("stricter and off at once, without a signature; anything less strict waits for one; the old signed value never comes back by itself", async () => {
    const less = writeSelfPay("100.00", 3, "200.00");
    expect(await w.set(KEY, less)).toBeNull();
    expect(selfPayInForce(w.db())).toMatchObject({ value: less, rule: { each_cents: 10_000, a_day: 3, day_cents: 20_000 } });
    // Back up, by hand: the setting, and the signed row once more. Neither is a signature for now.
    write(w, RULE);
    expect(await on(w)).toBe(false);
    const row = w.rows("policy.changed").find((r) => r.subject === KEY && r.payload.proposal_id && r.payload.to === RULE && r.payload.proposal_id !== "P-9999" && w.db().prepare("SELECT 1 FROM proposals WHERE proposal_id = ? AND terms_json LIKE '%ap.self_pay%'").get(r.payload.proposal_id))!;
    audit(w.db(), "human", "policy.changed", KEY, row.payload as never);
    expect(await on(w)).toBe(false);
    write(w, less);
    expect(await on(w)).toBe(false);
    // Asked for on the page, the written one is taken away first: what follows is switched on by a signature, not "stricter".
    write(w, writeSelfPay("900.00", 50, "9000.00"));
    const fresh = await w.set(KEY, less, false); expect(fresh).toMatchObject({ status: "PENDING_APPROVAL" }); expect(await on(w)).toBe(false);
    expect((w.db().prepare("SELECT value AS v FROM settings WHERE key = ?").get(KEY) as { v: string }).v).toBe("");
    // Signed again, then off at once.
    await w.set(KEY, RULE); expect(await on(w)).toBe(true);
    const asked = (await w.set(KEY, writeSelfPay("250.00", 6, "1000.00"), false))!;
    expect(asked.status).toBe("PENDING_APPROVAL");
    expect((await w.engine().selfPayState()).most_a_day).toBe(5);
    expect(await w.set(KEY, "")).toBeNull();
    expect([await on(w), selfPayMark(w.db())]).toEqual([false, ""]);
    // What was asked for before it was switched off names a value that is not there any more.
    await w.sign(asked);
    expect(await on(w)).toBe(false);
  });

  it("the rule of a key that was stopped since is off until it is signed again", async () => {
    await w.set(KEY, RULE); expect(await on(w)).toBe(true);
    w.db().prepare("UPDATE passkeys SET status = 'REVOKED'").run();
    expect(selfPayInForce(w.db())).toMatchObject({ rule: null, unsigned: true });
    w.db().prepare("UPDATE passkeys SET status = 'ACTIVE'").run();
    // Nor does it stand on a signature that does not verify.
    const sig = w.db().prepare("SELECT rowid AS id, assertion_json AS j FROM passkey_assertions ORDER BY rowid DESC LIMIT 1").get() as { id: number; j: string };
    try { w.db().prepare("UPDATE passkey_assertions SET assertion_json = '{}' WHERE rowid = ?").run(sig.id); expect(await on(w)).toBe(false); } catch { /* the ledger itself refuses the change */ }
  });
});

describe("two controls that nobody can complete", () => {
  it("are refused when somebody switches them on, or makes them hold more, and say why; who has one on keeps it and may switch it off", async () => {
    const w = await selfPayWorld(c, "nooit", { first: false, rule: null, alone: null });
    for (const [key, to, why] of [[SECOND_CHANNEL_KEY, "5000.00", /second device/], [MICRO_VERIFY_KEY, "on", /one cent/]] as const) {
      expect(() => proposePolicyChange(w.db(), { changes: [{ key, to }], reason: "a test" }, "human"), key).toThrow(why);
      expect(w.db().prepare("SELECT 1 FROM settings WHERE key = ?").get(key)).toBeUndefined();
    }
    const has = (key: string, value: string) => w.db().prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, '2026-11-08')").run(key, value);
    has(SECOND_CHANNEL_KEY, "5000.00"); has(MICRO_VERIFY_KEY, "on");
    expect(() => proposePolicyChange(w.db(), { changes: [{ key: SECOND_CHANNEL_KEY, to: "1000.00" }], reason: "a test" }, "human")).toThrow(/wait for ever/);
    for (const [key, to] of [[SECOND_CHANNEL_KEY, "9000.00"], [SECOND_CHANNEL_KEY, ""], [MICRO_VERIFY_KEY, "off"]] as const) expect(proposePolicyChange(w.db(), { changes: [{ key, to }], reason: "a test" }, "human").status, `${key} ${to}`).toBe("PENDING_APPROVAL");
    expect(neverCompleted({ key: "payee.cooling_hours", from: "0", to: "72" })).toBeNull();
  });
});

describe("who can start it", () => {
  it("only cloud/src/selfPayRun.ts calls the engine's selfPay, and only the mail's filing calls that", () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return f === "node_modules" || f === "dist" ? [] : statSync(p).isDirectory() ? files(p) : /\.(ts|mjs|js)$/.test(f) ? [p] : []; });
    const all = [...files("src"), ...files("cloud/src"), ...files("cloud/node-host"), ...files("worker/src"), ...files("sdk"), ...files("scripts")].map((p) => [p.replaceAll("\\", "/"), readFileSync(p, "utf8")] as const);
    const with_ = (re: RegExp) => all.filter(([, s]) => re.test(s.replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, ""))).map(([p]) => p).sort();
    // Its definition, and the two places that make an engine's actions.
    expect(with_(/\bselfPay\s*[(:]/)).toEqual(["cloud/src/engine/api.ts", "cloud/src/engine/hostWorker.ts", "cloud/src/engine/node.ts", "cloud/src/selfPayRun.ts", "src/engine/host.ts"]);
    expect(with_(/\.selfPay\(/)).toEqual(["cloud/src/engine/hostWorker.ts", "cloud/src/engine/node.ts", "cloud/src/selfPayRun.ts"]);
    expect(with_(/["'`]selfPay["'`]/)).toEqual(["cloud/src/engine/api.ts", "cloud/src/engine/object.ts"]);
    // The mail's own way in, and the company that runs in public on the Azure sandbox, which hands in its own made-up papers (docs/see-it.md).
    expect(with_(/\bafterFiled\(/)).toEqual(["cloud/node-host/azure/parts.ts", "cloud/src/edge/inbox.ts", "cloud/src/selfPayRun.ts"]);
    // The mark that says nobody pressed Pay is handed on by these alone.
    expect(with_(/undefined, undefined, undefined, "self"\)/)).toEqual(["cloud/src/engine/hostWorker.ts", "cloud/src/engine/node.ts"]);
  });
  it("the setting is a rule of the policy like the others, and refuses what it cannot read", async () => {
    const w = await selfPayWorld(c, "woorden", { first: false, rule: null, alone: null });
    expect(ruleFor(w.db(), SELF_PAY_KEY)).toMatchObject({ kind: "text", fallback: "" });
    expect(validateChange(w.db(), { key: KEY, from: "", to: "EUR 1 each" })).toMatch(/it is written like/);
  });
});
