// One Security settings area per company (X-PLAN-098, X-PLAN-099; src/policy/securitySettings.ts, GET and POST
// /v1/engine/policy/security, the console's #/security-settings). Its settings are existing CFO policy keys only. What
// tightens applies at once and is audited; what loosens is refused without a fresh passkey assertion, and with one goes
// as a policy change that changes nothing until the CFO signs its exact terms with the passkey; above
// approval.policy_sod_eur a second person signs too, and whoever asked never approves it. Every change is told to every
// owner; one company's change is never another's. Test money: the in-memory stand-in bank.
import { describe, expect, it } from "vitest";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { openDb } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { changeSecuritySettings, isSecurityKey, SECURITY_KEYS, securityArea } from "../src/policy/securitySettings.js";
import { ruleFor } from "../src/policy/rules.js";
import { stepUpHeaders, testCloud } from "./support/cloud.js";
import { notaryWorld } from "./support/notaryWorld.js";
import { consolePage } from "../cloud/src/console.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { SS_HEARS_JS, SS_KEYS, SS_WORDS } from "../cloud/src/securitySettingsView.js";

describe("the console's page", () => {
  const html = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });
  it("is #/security-settings, linked from Settings, and adds no rule of its own", () => {
    expect(html).toContain("'/security-settings':securitySettingsView");
    expect(html).toContain("securitySettingsCard(m)");
    expect(html).toContain("api('/v1/engine/policy/security',{method:'POST',body:{changes:[{key:s.key,to}]}})");
  });
  it("every policy key has its own plain words in English and Dutch, and says what it leaves open while it is off", () => {
    // X-PLAN-105: a key that can be off or empty says what that leaves open; a card's own limit always has a value, and the
    // other two only refine a rule that says it itself.
    const refines = new Set(["payee.cooling_small_eur", "payee.vop_not_possible"]);
    for (const key of Object.values(SECURITY_KEYS).flat()) {
      const m = /^(?:cap|card)\.[^.]+(?:\.(\w+))?$/.exec(key), w = SS_KEYS[m ? m[1] ?? "cap" : key];
      expect(w, key).toBeDefined();
      for (const l of [0, 1] as const) expect(w!.h[l].length, key).toBeGreaterThan(5);
      if (!refines.has(key) && !key.startsWith("card.")) expect([/^(Off|Empty): /.test(w!.off![0]), /^(Uit|Leeg): /.test(w!.off![1])], key).toEqual([true, true]);
    }
    expect(Object.keys(SS_WORDS.nl).sort()).toEqual(Object.keys(SS_WORDS.en).sort());
    for (const [k, en] of Object.entries(SS_WORDS.en)) expect((SS_WORDS.nl[k as keyof typeof SS_WORDS.nl].match(/\{\w+\}/g) ?? []).sort(), k).toEqual((en.match(/\{\w+\}/g) ?? []).sort());
    for (const k of ["cs.ss.card_h", "cs.ss.card_lede", "cs.ss.card_open"] as const) expect(MESSAGES.nl[k], k).toBeTruthy();
  });
});

const RP = "cloud.test", ORIGIN = `https://${RP}`;

function memoryDocs(): DocStore {
  const kept = new Map<string, Buffer>();
  return {
    put: (sha, bytes) => { if (!kept.has(`mem:${sha}`)) kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; },
    get: (path) => { const b = kept.get(path); if (!b) throw new Error(`no document at ${path}`); return b; },
  };
}

async function world(settings: [string, string][] = []) {
  const db = openDb(":memory:");
  useDocStore(db, memoryDocs());
  const store = { text: null as string | null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const bank = standInBank(store);
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: RP, origin: ORIGIN }, company: { name: "Settings Co", lang: "en" }, vault: null, feed: null });
  const keys: Record<string, FakeAuthenticator> = {};
  for (const label of ["Carla CFO", "Olaf Owner"]) {
    keys[label] = new FakeAuthenticator();
    const start = await host.passkeyStart(undefined, label === "Carla CFO" ? undefined : { person: "u_olaf" });
    const done = await host.passkeyFinish({ code: start.code, credential: keys[label]!.register({ challenge: start.challenge, origin: ORIGIN, rpId: RP }), label, ...(label === "Carla CFO" ? { person: "u_carla" } : { person: "u_olaf", cosigned: { by: "Carla CFO" }, coolingOffMs: 0 }) });
    if (!done.ok) throw new Error(done.reason);
  }
  for (const [key, value] of settings) db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, '2026-12-01') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  let counter = 0;
  const approve = (who: string, p: { id: string; terms_sha256: string; challenge: string }) => host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: keys[who]!.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) });
  const value = (key: string) => (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? "";
  const audits = (event: string) => db.prepare("SELECT payload_json AS payload FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { payload: string }[];
  return { db, host, approve, value, audits };
}

describe("who hears that a payment waits: only what hears it now is counted", () => {
  const hears = new Function(`${SS_HEARS_JS}\nreturn ssHears`)() as (a: unknown, h: unknown) => { n: number; soon: boolean } | null;
  const ALL = { email: true, slack: true, teams: true, ntfy: true, webhook: false }, at = (channel: string, pending = false) => ({ channel, pending });
  it("not a channel that still waits its day, nor e-mail where Purser cannot send it; Slack, Teams and the webhook count", () => {
    expect(hears(null, null)).toBeNull();
    expect(hears({ targets: [], channels: ALL, pending: [] }, null)).toBeNull();
    expect(hears({ targets: [], channels: ALL, pending: [] }, { hooks: { slack: null, teams: null } })).toEqual({ n: 0, soon: false });
    expect(hears({ targets: [at("email"), at("slack", true)], channels: ALL, pending: [{ id: "alert.x" }] }, { hooks: { slack: null, teams: null } })).toEqual({ n: 1, soon: true });
    expect(hears({ targets: [at("email")], channels: { ...ALL, email: false }, pending: [] }, { hooks: { slack: null, teams: null } })).toEqual({ n: 0, soon: false });
    expect(hears({ targets: [], channels: { ...ALL, webhook: true }, pending: [{ id: "webhook.main" }] }, { hooks: { slack: { status: "on" }, teams: { status: "switched_off" } } })).toEqual({ n: 1, soon: true });
    expect(hears({ targets: [], channels: ALL, pending: [{ id: "chat.slack" }] }, { hooks: { slack: { status: "on" }, teams: null } })).toEqual({ n: 0, soon: true });
  });
});

describe("the area holds existing policy keys only", () => {
  it("every key is a rule of the CFO policy, and the area names every topic: agent, card and payee limits, four eyes, cooling-off, the PQ leg, the call-back, the second person", async () => {
    const w = await world();
    for (const key of Object.values(SECURITY_KEYS).flat()) expect(ruleFor(w.db, key), key).toBeDefined();
    const area = await w.host.securitySettings();
    expect(area.groups.map((g) => g.id)).toEqual(["agent_limits", "card_limits", "payee_limits", "four_eyes", "cooling_off", "pq_leg", "callback", "second_person", "name_check", "unusual_amount", "self_pay"]);
    // Co-signers: this company has none, so the bank key that opens only with them is not offered (below).
    expect(area.cosigners).toBeNull();
    for (const g of area.groups) expect(g.settings.length, g.id).toBeGreaterThan(0);
    expect(isSecurityKey("approval.pq_required") && isSecurityKey("payee.callback_verify") && isSecurityKey("approval.four_eyes_eur")).toBe(true);
    // Not a parallel setting, and not every policy key: the emergency stop and the fee are not here.
    expect(isSecurityKey("freeze") || isSecurityKey("platform.fee_bps") || isSecurityKey("security.four_eyes")).toBe(false);
  });
});

describe("the fraud rules and the co-signers (X-PLAN-101, X-PLAN-102)", () => {
  it("the name check on, an unusual amount lower: at once; off, higher or let through: signed first", async () => {
    const w = await world([["payee.vop", "off"], ["approval.anomaly_multiple", "5"], ["approval.two_people_multiple", "off"]]);
    const tight = await w.host.changeSecurity([{ key: "payee.vop", to: "on" }, { key: "approval.anomaly_multiple", to: "3" }, { key: "approval.two_people_multiple", to: "5" }], { by: "Carla CFO", byId: "u_carla", freshPasskey: false });
    expect(tight).toMatchObject({ ok: true, proposal: null, proposed: [] });
    expect([w.value("payee.vop"), w.value("approval.anomaly_multiple"), w.value("approval.two_people_multiple")]).toEqual(["on", "3", "5"]);
    for (const loosen of [{ key: "payee.vop", to: "off" }, { key: "payee.vop_not_possible", to: "allow" }, { key: "approval.anomaly_multiple", to: "10" }, { key: "approval.anomaly_multiple", to: "off" }, { key: "approval.two_people_multiple", to: "off" }]) {
      expect(await w.host.changeSecurity([loosen], { by: "Carla CFO", byId: "u_carla", freshPasskey: false }), `${loosen.key} ${loosen.to}`).toMatchObject({ ok: false, code: "fresh_passkey_required" });
    }
    const asked = await w.host.changeSecurity([{ key: "payee.vop", to: "off" }], { by: "Olaf Owner", byId: "u_olaf", freshPasskey: true });
    if (!asked.ok || !asked.proposal) throw new Error(JSON.stringify(asked));
    expect(w.value("payee.vop")).toBe("on");
    expect((await w.approve("Carla CFO", asked.proposal)).status).toBe("approved");
  });

  it("without co-signers the bank key cannot be made to wait for them: that would stop every payout", async () => {
    const w = await world();
    for (const to of ["on", "auto", "off"]) expect(await w.host.changeSecurity([{ key: "bank_key.quorum", to }], { by: "Carla CFO", byId: "u_carla", freshPasskey: true })).toMatchObject({ ok: false, code: "refused", reason: expect.stringMatching(/no co-signers yet/) });
    expect(w.value("bank_key.quorum")).toBe("");
  });

  it("with co-signers the area says how many sign above what, and offers the bank key; a chain that does not stand says so", async () => {
    const n = await notaryWorld();
    expect(securityArea(n.db)).toMatchObject({ cosigners: { count: 3, currency: "EUR", stands: true } });
    expect(securityArea(n.db).cosigners!.tiers.map((t) => t.sign)).toEqual([1, 2]);
    expect(securityArea(n.db).groups.at(-1)).toMatchObject({ id: "cosigners", settings: [{ key: "bank_key.quorum", value: "auto" }] });
    n.db.prepare("UPDATE notary_policy_links SET policy_sha256 = ?").run("0".repeat(64));
    expect(securityArea(n.db)).toMatchObject({ cosigners: { stands: false, count: 0 } });
  });

  it("co-signers alone are not enough for \"on\": without a bank key sealed to them no payout could ever run", async () => {
    // With one sealed it is allowed: test/bank-key-quorum.test.ts.
    const n = await notaryWorld();
    expect(changeSecuritySettings(n.db, [{ key: "bank_key.quorum", to: "on" }], { by: "Carla CFO", byId: "u_carla", freshPasskey: true })).toMatchObject({ ok: false, code: "refused", reason: expect.stringMatching(/no bank key is sealed/) });
    expect(securityArea(n.db).groups.at(-1)).toMatchObject({ settings: [{ key: "bank_key.quorum", value: "auto" }] });
  });
});

describe("tightening applies at once; loosening goes through the CFO's passkey", () => {
  it("four eyes on, the call-back and the PQ leg on: written at once and audited, no proposal", async () => {
    const w = await world([["payee.callback_verify", "off"], ["approval.pq_required", "off"], ["approval.four_eyes_eur", ""]]);
    const out = await w.host.changeSecurity([{ key: "approval.four_eyes_eur", to: "10000.00" }, { key: "payee.callback_verify", to: "on" }, { key: "approval.pq_required", to: "on" }], { by: "Carla CFO", byId: "u_carla", freshPasskey: false });
    expect(out).toMatchObject({ ok: true, proposal: null, proposed: [] });
    expect([w.value("approval.four_eyes_eur"), w.value("payee.callback_verify"), w.value("approval.pq_required")]).toEqual(["10000.00", "on", "on"]);
    const rows = w.audits("policy.changed").map((r) => JSON.parse(r.payload) as Record<string, string>);
    expect(rows.map((r) => [r.key, r.from, r.to, r.method, r.by])).toEqual([
      ["approval.four_eyes_eur", "", "10000.00", "tightened_at_once", "Carla CFO"],
      ["payee.callback_verify", "off", "on", "tightened_at_once", "Carla CFO"], ["approval.pq_required", "off", "on", "tightened_at_once", "Carla CFO"],
    ]);
  });

  it("the limit an agent pays alone counts only once signed: lowering it is a policy change, and the area shows the limit in force", async () => {
    const w = await world([["ap.alone_eur", "500.00"]]);
    const shown = async () => (await w.host.securitySettings()).groups.find((g) => g.id === "agent_limits")!.settings.find((x) => x.key === "ap.alone_eur")!.value;
    // 500.00 written by hand was never signed: no limit is in force, and the area says so.
    expect(await shown()).toBe("");
    const out = await w.host.changeSecurity([{ key: "ap.alone_eur", to: "200.00" }], { by: "Carla CFO", byId: "u_carla", freshPasskey: false });
    if (!out.ok || !out.proposal) throw new Error(JSON.stringify(out));
    expect(out.applied).toEqual([]);
    expect(out.proposed.map((c) => [c.key, c.from, c.to])).toEqual([["ap.alone_eur", "500.00", "200.00"]]);
    expect(w.value("ap.alone_eur")).toBe("500.00");
    expect(await shown()).toBe("");
    const ok = await w.approve("Carla CFO", out.proposal);
    expect(ok.status, ok.message).toBe("approved");
    expect(await shown()).toBe("200.00");
  });

  it("is all or nothing: when a write inside the request fails, no tightening stays written and no policy change stays filed", async () => {
    const w = await world([["approval.four_eyes_eur", ""], ["cap.sourcing", "10.00"]]);
    // The tightening's write fails (a disk error, say) after the request began.
    w.db.exec("CREATE TRIGGER fail_four_eyes BEFORE INSERT ON settings WHEN NEW.key = 'approval.four_eyes_eur' BEGIN SELECT RAISE(ABORT, 'write failed'); END");
    const out = await w.host.changeSecurity([{ key: "cap.sourcing", to: "15.00" }, { key: "approval.four_eyes_eur", to: "9000.00" }], { by: "Carla CFO", byId: "u_carla", freshPasskey: true });
    expect(out).toMatchObject({ ok: false, code: "refused" });
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
    w.db.exec("DROP TRIGGER fail_four_eyes");
    // The policy change is refused (above the second-person threshold, a name that is no person's): the tightening is not kept.
    w.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.policy_sod_eur', '50.00', '2026-12-01') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
    const forged = await w.host.changeSecurity([{ key: "cap.sourcing", to: "15.00" }, { key: "approval.four_eyes_eur", to: "9000.00" }], { by: "Treasury", freshPasskey: true });
    expect(forged).toMatchObject({ ok: false, code: "refused" });
    expect(w.value("approval.four_eyes_eur")).toBe("");
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
  });

  it("an empty value where one was set counts as loosening, never applied at once; a malformed amount is refused", async () => {
    const set: [string, string][] = [["cap.sourcing", "10.00"], ["card.sourcing.per_tx", "500.00"], ["approval.policy_sod_eur", "1000.00"], ["payee.cooling_hours", "48"], ["payee.cooling_small_eur", "50.00"], ["approval.four_eyes_eur", "9000.00"]];
    const w = await world(set);
    for (const [key, was] of set) {
      const out = await w.host.changeSecurity([{ key, to: "" }], { by: "Carla CFO", byId: "u_carla", freshPasskey: false });
      expect(out.ok, key).toBe(false);
      expect(["fresh_passkey_required", "refused"], key).toContain((out as { code: string }).code);
      expect(w.value(key), key).toBe(was);
    }
    for (const [key] of set.filter(([k]) => k !== "payee.cooling_hours")) for (const bad of ["-1.00", "100.0", "NaN", "1e3", " 100.00"]) {
      const out = await w.host.changeSecurity([{ key, to: bad }], { by: "Carla CFO", byId: "u_carla", freshPasskey: true });
      expect(out, `${key} ${bad}`).toMatchObject({ ok: false, code: "refused" });
    }
    for (const bad of ["-1", "47", "NaN", "48.0"]) expect(await w.host.changeSecurity([{ key: "payee.cooling_hours", to: bad }], { by: "Carla CFO", freshPasskey: true }), bad).toMatchObject({ ok: false, code: "refused" });
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
    expect(set.map(([k]) => w.value(k))).toEqual(set.map(([, v]) => v));
  });

  it("refuses a loosening without a fresh passkey check, and changes nothing, not even what the same request tightens", async () => {
    const w = await world([["ap.alone_eur", "500.00"], ["approval.pq_required", "on"], ["payee.callback_verify", "on"], ["approval.cooldown_minutes", "10"], ["approval.four_eyes_eur", ""]]);
    const audited = w.audits("policy.changed").length;
    for (const loosen of [{ key: "ap.alone_eur", to: "5000.00" }, { key: "approval.pq_required", to: "off" }, { key: "payee.callback_verify", to: "off" }, { key: "approval.cooldown_minutes", to: "0" }]) {
      const out = await w.host.changeSecurity([loosen, { key: "approval.four_eyes_eur", to: "9000.00" }], { by: "Carla CFO", byId: "u_carla", freshPasskey: false });
      expect(out, loosen.key).toMatchObject({ ok: false, code: "fresh_passkey_required" });
    }
    expect([w.value("ap.alone_eur"), w.value("approval.pq_required"), w.value("approval.four_eyes_eur")]).toEqual(["500.00", "on", ""]);
    expect(w.audits("policy.changed")).toHaveLength(audited);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
  });

  it("with the fresh check, a loosening is a policy change: nothing changes until the CFO signs its exact terms with the passkey", async () => {
    const w = await world([["ap.alone_eur", "500.00"], ["approval.pq_required", "on"], ["approval.four_eyes_eur", ""]]);
    const out = await w.host.changeSecurity([{ key: "ap.alone_eur", to: "800.00" }, { key: "approval.four_eyes_eur", to: "9000.00" }], { by: "Olaf Owner", byId: "u_olaf", freshPasskey: true });
    if (!out.ok || !out.proposal) throw new Error(JSON.stringify(out));
    // The tightening at once, the loosening waiting.
    expect(out.applied.map((c) => c.key)).toEqual(["approval.four_eyes_eur"]);
    expect(out.proposed.map((c) => [c.key, c.from, c.to])).toEqual([["ap.alone_eur", "500.00", "800.00"]]);
    expect(out.proposal).toMatchObject({ kind: "policy_change", status: "PENDING_APPROVAL", loosens: true });
    expect(w.value("ap.alone_eur")).toBe("500.00");
    const terms = JSON.parse((w.db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(out.proposal.id) as { terms_json: string }).terms_json) as { changes: { key: string; from: string; to: string }[] };
    expect(terms.changes).toEqual([{ key: "ap.alone_eur", label: expect.any(String), from: "500.00", to: "800.00" }]);
    // A signature over other terms is refused; the CFO's over these applies them.
    const forged = await w.approve("Carla CFO", { ...out.proposal, challenge: Buffer.from("x".repeat(32)).toString("base64url") });
    expect(forged.status).not.toBe("approved");
    expect(w.value("ap.alone_eur")).toBe("500.00");
    const ok = await w.approve("Carla CFO", out.proposal);
    expect(ok.status, ok.message).toBe("approved");
    expect(w.value("ap.alone_eur")).toBe("800.00");
  });

  it("above the second-person threshold a loosening needs two people, and whoever asked never approves it", async () => {
    const w = await world([["approval.policy_sod_eur", "1000.00"], ["ap.alone_eur", "500.00"]]);
    const out = await w.host.changeSecurity([{ key: "ap.alone_eur", to: "5000.00" }], { by: "Carla CFO", byId: "u_carla", freshPasskey: true });
    if (!out.ok || !out.proposal) throw new Error(JSON.stringify(out));
    // The one who asked: refused, whatever their role.
    const own = await w.approve("Carla CFO", out.proposal);
    expect(own.status).not.toBe("approved");
    expect(own.message).toMatch(/proposed .*Carla CFO/);
    // One other person: not enough above the threshold.
    const one = await w.approve("Olaf Owner", out.proposal);
    expect(one.status).not.toBe("approved");
    expect(w.value("ap.alone_eur")).toBe("500.00");
    expect((w.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(out.proposal.id) as { status: string }).status).toBe("PENDING_APPROVAL");
  });

  it("refuses a key that is not one of the area's, a value the rule refuses, and a change of nothing", async () => {
    const w = await world();
    expect(await w.host.changeSecurity([{ key: "freeze", to: "off" }], { by: "Carla CFO", freshPasskey: true })).toMatchObject({ ok: false, code: "unknown_setting" });
    expect(await w.host.changeSecurity([{ key: "security.four_eyes", to: "on" }], { by: "Carla CFO", freshPasskey: true })).toMatchObject({ ok: false, code: "unknown_setting" });
    expect(await w.host.changeSecurity([{ key: "approval.pq_required", to: "maybe" }], { by: "Carla CFO", freshPasskey: true })).toMatchObject({ ok: false, code: "refused" });
    expect(await w.host.changeSecurity([{ key: "approval.four_eyes_eur", to: "1,000.00" }], { by: "Carla CFO", freshPasskey: true })).toMatchObject({ ok: false, code: "refused" });
    expect(await w.host.changeSecurity([{ key: "ap.alone_eur", to: "1.00" }, { key: "ap.alone_eur", to: "2.00" }], { by: "Carla CFO", freshPasskey: true })).toMatchObject({ ok: false, code: "refused" });
    const pq = ((await w.host.securitySettings()).groups.find((g) => g.id === "pq_leg")!.settings[0]!).value;
    expect(await w.host.changeSecurity([{ key: "approval.pq_required", to: pq }], { by: "Carla CFO", freshPasskey: true })).toMatchObject({ ok: false, code: "nothing_changes" });
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
  });
});

describe("the route: a signed-in person's, a fresh passkey for a loosening, every owner told, one company's only", () => {
  it("a key cannot change it; a loosening without the fresh assertion is 403 step_up_required; with it, a proposal; every change is a security event", async () => {
    const c = testCloud({ engine: true });
    try {
      const A = await c.tenant("northwind"), B = await c.tenant("othercorp");
      const get = async (t: typeof A) => ((await c.req("GET", "/v1/engine/policy/security", { key: t.session })).json.groups as { settings: { key: string; value: string }[] }[]).flatMap((g) => g.settings);
      const before = (await get(A)).find((s) => s.key === "approval.four_eyes_eur")!.value;
      // A key: refused (a control route needs a person's fresh passkey check).
      const byKey = await c.req("POST", "/v1/engine/policy/security", { key: A.key, body: { changes: [{ key: "approval.four_eyes_eur", to: "9000.00" }] } });
      expect(byKey.status).toBeGreaterThanOrEqual(400);
      // A tightening: at once.
      const tight = await c.req("POST", "/v1/engine/policy/security", { key: A.session, body: { changes: [{ key: "approval.four_eyes_eur", to: "9000.00" }] } });
      expect(tight.status, JSON.stringify(tight.json)).toBe(200);
      expect(tight.json.proposal).toBeNull();
      expect((await get(A)).find((s) => s.key === "approval.four_eyes_eur")!.value).toBe("9000.00");
      // Another company's area is its own.
      expect((await get(B)).find((s) => s.key === "approval.four_eyes_eur")!.value).toBe(before);
      // A loosening with the sign-in alone: refused, nothing changed.
      const loose = await c.req("POST", "/v1/engine/policy/security", { key: A.session, body: { changes: [{ key: "approval.four_eyes_eur", to: "" }] } });
      expect(loose.status).toBe(403);
      expect(loose.json.code ?? loose.json.error).toMatch(/step_up_required|fresh passkey/);
      expect((await get(A)).find((s) => s.key === "approval.four_eyes_eur")!.value).toBe("9000.00");
      // With a fresh passkey assertion: a policy change for the CFO's passkey, nothing changed yet.
      const fresh = await c.req("POST", "/v1/engine/policy/security", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { changes: [{ key: "approval.four_eyes_eur", to: "" }] } });
      expect(fresh.status, JSON.stringify(fresh.json)).toBe(200);
      expect(fresh.json.proposal).toMatchObject({ kind: "policy_change", status: "PENDING_APPROVAL" });
      expect((await get(A)).find((s) => s.key === "approval.four_eyes_eur")!.value).toBe("9000.00");
      // Every owner is told: both changes are in the company's security events; none in the other company's.
      const kinds = async (t: typeof A) => ((await c.req("GET", "/v1/security/events", { key: t.session })).json.items as { kind: string }[]).map((e) => e.kind);
      expect(await kinds(A)).toEqual(expect.arrayContaining(["security_settings.tightened", "security_settings.change_proposed"]));
      expect((await kinds(B)).filter((k) => k.startsWith("security_settings."))).toEqual([]);
    } finally { c.close(); }
  });
});
