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
import { isSecurityKey, SECURITY_KEYS } from "../src/policy/securitySettings.js";
import { ruleFor } from "../src/policy/rules.js";
import { stepUpHeaders, testCloud } from "./support/cloud.js";
import { consolePage } from "../cloud/src/console.js";
import { MESSAGES } from "../src/ui/i18n.js";

describe("the console's page", () => {
  it("is #/security-settings, linked from Settings, with every group's words in English and Dutch, and adds no rule of its own", () => {
    const html = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });
    expect(html).toContain("'/security-settings':securitySettingsView");
    expect(html).toContain("securitySettingsCard(m)");
    expect(html).toContain("api('/v1/engine/policy/security',{method:'POST',body:{changes}})");
    const keys = Object.keys(MESSAGES.en).filter((k) => k.startsWith("cs.ss."));
    // Each group also says what switching it off (or setting it high) leaves open (X-PLAN-105), shown under its heading.
    for (const g of Object.keys(SECURITY_KEYS)) expect(keys).toEqual(expect.arrayContaining([`cs.ss.g.${g}`, `cs.ss.h.${g}`, `cs.ss.off.${g}`]));
    for (const g of Object.keys(SECURITY_KEYS)) expect(MESSAGES.en[`cs.ss.off.${g}` as keyof typeof MESSAGES.en]).toMatch(/^Off/);
    expect(html).toContain("el('p','muted ss-off',t('cs.ss.off.'+g.id))");
    for (const k of keys) expect(MESSAGES.nl[k as keyof typeof MESSAGES.nl], k).toBeTruthy();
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

describe("the area holds existing policy keys only", () => {
  it("every key is a rule of the CFO policy, and the area names every topic: agent, card and payee limits, four eyes, cooling-off, the PQ leg, the call-back, the second person", async () => {
    const w = await world();
    for (const key of Object.values(SECURITY_KEYS).flat()) expect(ruleFor(w.db, key), key).toBeDefined();
    const area = await w.host.securitySettings();
    expect(area.groups.map((g) => g.id)).toEqual(["agent_limits", "card_limits", "payee_limits", "four_eyes", "cooling_off", "pq_leg", "callback", "second_person"]);
    for (const g of area.groups) expect(g.settings.length, g.id).toBeGreaterThan(0);
    expect(isSecurityKey("approval.pq_required") && isSecurityKey("payee.callback_verify") && isSecurityKey("approval.four_eyes_eur")).toBe(true);
    // Not a parallel setting, and not every policy key: the emergency stop and the fee are not here.
    expect(isSecurityKey("freeze") || isSecurityKey("platform.fee_bps") || isSecurityKey("security.four_eyes")).toBe(false);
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
