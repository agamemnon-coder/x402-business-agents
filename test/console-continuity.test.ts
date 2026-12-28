// The console's continuity card (Settings, "If a passkey or a person is lost"; cloud/src/continuityView.ts, 2 Dec 2026):
// the continuity check's warnings in plain words, the signed-in approver's own approval keys with "Add a second key" and
// "Remove (lost)", other people's keys in their cooling-off with "Stop this key" for an owner or an approver past their
// own cooling-off (never one's own), and recoveries in progress with Cancel. It acts only through the actions it is
// handed; the console carries it as it is and signs an approval with any of the person's keys past its cooling-off.
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { approveViewPage } from "../cloud/src/approveView.js";
import { CONTINUITY_VIEW_JS } from "../cloud/src/continuityView.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { scriptBlocks, scriptBody } from "./support/scriptBlocks.js";
import { ORIGIN, RP } from "./support/cloud.js";

class Node {
  kids: (Node | string)[] = [];
  attrs: Record<string, string> = {};
  id = ""; type = ""; disabled = false;
  onclick: (() => Promise<void> | void) | null = null;
  constructor(readonly tag: string, public cls: string) {}
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  replaceChildren(...k: (Node | string)[]) { this.kids = k; }
  append(...k: (Node | string)[]) { this.kids.push(...k); }
}
const el = (tag: string, cls: string, kids?: unknown): Node => {
  const n = new Node(tag, cls);
  n.kids = ([] as unknown[]).concat(kids ?? []).filter((k) => k !== null && k !== undefined && k !== false) as (Node | string)[];
  return n;
};
const btn = (label: string, cls: string) => { const b = el("button", "btn" + (cls ? " " + cls : ""), label); b.type = "button"; return b; };
const text = (n: Node | string): string => (typeof n === "string" ? n : n.kids.map(text).join(""));
const find = (n: Node | string, pick: (x: Node) => boolean, out: Node[] = []): Node[] => {
  if (typeof n === "string") return out;
  if (pick(n)) out.push(n);
  for (const k of n.kids) find(k, pick, out);
  return out;
};
const ids = (root: Node) => find(root, (n) => n.id.startsWith("cont-")).map((n) => n.id);

type Acts = { addKey: () => Promise<unknown>; revoke: (id: string) => Promise<unknown>; cancelRecovery: (id: string) => Promise<unknown>; quiet: (e: unknown) => boolean; reload: () => void };
const { continuityShown, continuityViewOf } = new Function(`${CONTINUITY_VIEW_JS.replace(/\nconst CONT_ACTS=[\s\S]*$/, "")}\nreturn { continuityShown, continuityViewOf };`)() as {
  continuityShown: (m: unknown, eng: unknown) => boolean;
  continuityViewOf: (m: unknown, eng: unknown, recs: unknown[], t: unknown, e: typeof el, b: typeof btn, a: Acts, f: unknown) => Node[] | null;
};
const tr = (lang: "en" | "nl") => {
  const m = MESSAGES[lang] as Record<string, string>;
  return (k: string, v: Record<string, unknown> = {}) => (m[k] ?? `MISSING:${k}`).replace(/\{(\w+)\}/g, (_, x: string) => String(v[x] ?? `{${x}}`));
};
const fmt = { stamp: (iso: string) => `at ${iso}` };
const calls: string[] = [];
const acts: Acts = { addKey: async () => { calls.push("add"); return { how: "endorsed", cooling_until: "2026-12-05T09:00:00Z" }; }, revoke: async (id) => { calls.push(`revoke ${id}`); return {}; },
  cancelRecovery: async (id) => { calls.push(`cancel ${id}`); return {}; }, quiet: () => false, reload: () => { calls.push("reload"); } };

const CFO = { kind: "session", signed_in_with: "passkey", demo: null, role: "cfo", scopes: ["read", "approve"], user: { id: "u_carla" } };
const OWNER = { kind: "session", signed_in_with: "passkey", demo: null, role: "owner", scopes: ["read", "admin"], user: { id: "u_olga" } };
const VIEWER = { kind: "session", signed_in_with: "passkey", demo: null, role: "viewer", scopes: ["read"], user: { id: "u_vera" } };
const one = { credential_id: "k-phone", label: "Carla CFO", person: "u_carla", cooling_until: null };
const sock = { credential_id: "k-sock", label: "Sam CFO", person: "u_sam", cooling_until: "2026-12-05T09:00:00Z" };
const ENG = {
  continuity: { ready: false, blocks: false, warnings: [{ code: "one_approver", name: "Carla CFO", message: "x" }, { code: "one_key", name: "Carla CFO", message: "x" }, { code: "cooling_only", name: "Sam CFO", until: "2026-12-05T09:00:00Z", message: "x" }] },
  my_passkeys: [one], passkeys: [one, sock],
};
const RECS = [{ id: "rr_1", owner_id: "u_olga", check: "video_call", expires_at: "2026-12-03T09:00:00Z", status: "awaiting_second_admin" }];
const render = (m: unknown, eng: unknown = ENG, lang: "en" | "nl" = "en", recs: unknown[] = RECS) => {
  const kids = continuityViewOf(m, eng, recs, tr(lang), el, btn, acts, fmt);
  return kids ? el("div", "card panel continuity", kids) : null;
};

describe("the continuity card", () => {
  it("shows only to a person signed in with their passkey, in a company whose engine answers", () => {
    expect(continuityShown(CFO, ENG)).toBe(true);
    expect(continuityShown({ ...CFO, signed_in_with: "oidc" }, ENG)).toBe(false);
    expect(continuityShown({ ...CFO, demo: { as_of: "x" } }, ENG)).toBe(false);
    expect(continuityShown(CFO, null)).toBe(false);
  });

  it("a key of a kind reported unsafe: which one, that it approves nothing, and the way back, in both languages; never offered to sign", () => {
    const off = { credential_id: "k-bad", label: "Carla CFO", person: "u_carla", cooling_until: null, model_stopped: { model: "Bad Key 5", status: "REVOKED" } };
    const codes = ["stopped_other", "stopped_leaves", "stopped_waits", "stopped_cfo_soon", "stopped_cfo_asks", "stopped_cfo_alone", "stopped_cfo_each", "stopped_asks", "stopped_alone", "stopped_unused", "stopped_second"];
    for (const lang of ["en", "nl"] as const) {
      const eng = { continuity: { ready: false, warnings: codes.map((code) => ({ code, name: "Carla", key: "Carla CFO", model: "Bad Key 5", until: "2026-12-05T09:00:00Z", message: "x" })) }, my_passkeys: [off], passkeys: [off], my_security_keys: [{ ...off, credential_id: "k-usb" }] };
      const said = text(render(CFO, eng, lang, [])!);
      expect(said).not.toMatch(/MISSING:|\{\w+\}/);
      expect(said.split(lang === "en" ? "is on the FIDO Alliance's list of unsafe keys. What it signed before stands." : "staat op de lijst van onveilige sleutels van de FIDO Alliance. Wat er eerder mee getekend is, blijft gelden.")).toHaveLength(codes.length + 1);
      expect(said).toContain(lang === "en" ? "Carla CFO · approves nothing: this kind of key is unsafe" : "Carla CFO · keurt niets goed: deze soort sleutel is onveilig");
      expect(said).not.toContain(` · ${MESSAGES[lang]["cs.cont.active"]} · `);
      // The only approval key cannot be removed here (nothing would be left to go back to); the security key can.
      expect(ids(render(CFO, eng, lang, [])!).filter((i) => i.startsWith("cont-remove"))).toEqual(["cont-remove-k-usb"]);
      // Beside one that works, the stopped one goes and the working one stays.
      expect(ids(render(CFO, { ...eng, my_passkeys: [off, one], my_security_keys: [] }, lang, [])!).filter((i) => i.startsWith("cont-remove"))).toEqual(["cont-remove-k-bad"]);
    }
    const { myAllow } = new Function("fromB64u", `${CONTINUITY_VIEW_JS}\nreturn { myAllow };`)((x: string) => x) as { myAllow: (eng: unknown, mine: unknown) => { id: string }[] };
    expect(myAllow({ my_passkeys: [off, one] }, null).map((k) => k.id)).toEqual(["k-phone"]);
    // The approval page of one payment has a copy of its own.
    const page = approveViewPage("n", { rpId: RP } as never), own = /function myAllow\(eng,mine\)\{.*\}/.exec(page)![0];
    const there = (new Function("fromB64u", `${own}\nreturn myAllow;`)((x: string) => x)) as typeof myAllow;
    expect(there({ my_passkeys: [off, one] }, null).map((k) => k.id)).toEqual(["k-phone"]);
    expect(there({ my_passkeys: [off] }, null).map((k) => k.id)).toEqual(["k-bad"]);
  });

  it("says each warning in plain advice, in English and Dutch, every word from the catalogue", () => {
    for (const lang of ["en", "nl"] as const) {
      const words = text(render(CFO, ENG, lang)!);
      expect(words).not.toMatch(/MISSING:|\{\w+\}/);
    }
    const en = text(render(CFO)!);
    expect(en).toMatch(/Only Carla CFO can approve payments/);
    expect(en).toMatch(/security key .* company safe/);
    expect(en).toMatch(/Sam CFO's only approval key is in its cooling-off until at 2026-12-05/);
    expect(en).toMatch(/Purser has no recovery codes/);
    expect(text(render(CFO, { ...ENG, continuity: { ready: true, warnings: [] } })!)).toMatch(/^If a passkey or a person is lost.*Ready: at least two people/);
  });

  it("an approver adds a second key; one key past its cooling-off is never removed here", async () => {
    calls.length = 0;
    const card = render(CFO)!;
    expect(ids(card)).toEqual(["cont-add", "cont-stop-k-sock", "cont-rec-rr_1"]);
    await find(card, (n) => n.id === "cont-add")[0]!.onclick!();
    expect(calls).toEqual(["add", "reload"]);
    expect(text(card)).toMatch(/The new key is added\. It approves from at 2026-12-05/);
    // With two keys past their cooling-off, each can be removed (a lost phone); a third is still allowed, a fourth not.
    const two = { ...ENG, my_passkeys: [one, { ...one, credential_id: "k-safe", label: "Carla CFO (key 2)" }] };
    expect(ids(render(CFO, two)!)).toEqual(["cont-remove-k-phone", "cont-remove-k-safe", "cont-add", "cont-stop-k-sock", "cont-rec-rr_1"]);
    const three = { ...two, my_passkeys: [...two.my_passkeys, { ...one, credential_id: "k-3" }] };
    expect(find(render(CFO, three)!, (n) => n.id === "cont-add")[0]!.disabled).toBe(true);
  });

  it("a key in its cooling-off on one's own account can be stopped by the person who holds another that approves (24 Dec 2026)", async () => {
    calls.length = 0;
    const planted = { ...one, credential_id: "k-planted", label: "Carla CFO (key 2)", cooling_until: "2026-12-05T09:00:00Z" };
    const card = render(CFO, { ...ENG, my_passkeys: [one, planted] })!;
    expect(ids(card)).toEqual(["cont-remove-k-planted", "cont-add", "cont-stop-k-sock", "cont-rec-rr_1"]);
    expect(text(find(card, (n) => n.id === "cont-remove-k-planted")[0]!)).toBe("Stop this key");
    await find(card, (n) => n.id === "cont-remove-k-planted")[0]!.onclick!();
    expect(calls).toEqual(["revoke k-planted", "reload"]);
  });

  it("a lost post-quantum key: the button where a payment needs that key, the wait with Stop for every owner and the CFO, and the new key after it", async () => {
    calls.length = 0;
    const NEED = { ...ENG, require_hybrid: { on: true, enforced: true, large_above: "10000.00" } };
    const pq = { pqEnrol: async () => { calls.push("make"); return {}; }, pqRemove: async () => ({}), pqLost: async (id: string) => { calls.push(`lost ${id}`); return { not_before: "2026-12-29T09:00:00Z" }; }, pqLostStop: async (id: string) => { calls.push(`stop ${id}`); return {}; } };
    const card = (m: unknown, eng: unknown, lang: "en" | "nl" = "en") => el("div", "", continuityViewOf(m, eng, [], tr(lang), el, btn, { ...acts, ...pq } as Acts, fmt)!);
    const lostIds = (n: Node) => ids(n).filter((i) => /^cont-pq-(lost|stop|make)$/.test(i));
    const run = { recovery_id: "R-1", partner_credential_id: "k-phone", confirmed_by: ["Carla CFO"], not_before: "2026-12-29T09:00:00Z", use_until: "2027-01-05T09:00:00Z", ready: false };
    expect([ENG, NEED].map((e) => lostIds(card(CFO, e)))).toEqual([[], ["cont-pq-lost"]]);
    // An owner who does not approve is not stuck; a viewer sees nothing of it, also while it runs.
    expect(lostIds(card(OWNER, { ...NEED, my_passkeys: [] }))).toEqual([]);
    const waits = { ...NEED, pq_recovery: run }, ready = { ...NEED, pq_recovery: { ...run, ready: true } };
    expect([CFO, OWNER, VIEWER].map((m) => lostIds(card(m, waits)))).toEqual([["cont-pq-stop"], ["cont-pq-stop"], []]);
    expect(lostIds(card(CFO, ready))).toEqual(["cont-pq-make", "cont-pq-stop"]);
    expect(lostIds(card(OWNER, { ...ready, my_passkeys: [] }))).toEqual(["cont-pq-stop"]);
    for (const lang of ["en", "nl"] as const) for (const e of [NEED, waits, ready]) expect(text(card(CFO, e, lang))).not.toMatch(/MISSING:|\{\w+\}/);
    expect(text(card(CFO, NEED))).toMatch(/72 hours later you can make a new one/);
    expect(text(card(CFO, NEED, "nl"))).toMatch(/Na 72 uur kun je een nieuwe maken/);
    for (const [e, id] of [[NEED, "cont-pq-lost"], [waits, "cont-pq-stop"], [ready, "cont-pq-make"]] as const) await find(card(CFO, e), (n) => n.id === id)[0]!.onclick!();
    expect(calls).toEqual(["lost k-phone", "reload", "stop R-1", "reload", "make", "reload"]);
  });

  it("a lost post-quantum key beside a key that takes no new one: asked for the key that does, else the card says what comes first", async () => {
    calls.length = 0;
    const acts2 = { ...acts, pqEnrol: async () => ({}), pqRemove: async () => ({}), pqLost: async (id: string) => { calls.push(`lost ${id}`); return { not_before: "2026-12-29T09:00:00Z" }; }, pqLostStop: async () => ({}) } as Acts;
    const card = (mine: unknown[], lang: "en" | "nl" = "en") => el("div", "", continuityViewOf(CFO, { ...ENG, my_passkeys: mine, require_hybrid: { on: true, enforced: true } }, [], tr(lang), el, btn, acts2, fmt)!);
    const off = { ...one, credential_id: "k-bad", model_stopped: { model: "Bad Key 5", status: "REVOKED" }, no_leg: true }, cosigned = { ...one, credential_id: "k-new", no_leg: true }, waits = { ...one, credential_id: "k-soon", cooling_until: "2026-12-05T09:00:00Z" };
    await find(card([off, one]), (n) => n.id === "cont-pq-lost")[0]!.onclick!();
    expect(calls).toEqual(["lost k-phone", "reload"]);
    for (const [mine, en, nl] of [[[off], /First you need an approval key that approves/, /Eerst heb je een goedkeuringssleutel nodig/], [[off, waits], /First you need an approval key that approves/, /Eerst heb je/], [[off, cosigned], /First add another approval key here, and confirm it with the one you have/, /Voeg hier eerst nog een goedkeuringssleutel toe/]] as const) {
      expect(ids(card([...mine]))).not.toContain("cont-pq-lost");
      expect(text(card([...mine]))).toMatch(en);
      expect(text(card([...mine], "nl"))).toMatch(nl);
    }
    // The stopped one still has its post-quantum key: it signs for the other's first, and only then goes.
    const first = [/First add post-quantum protection to your other key/, /Voeg eerst post-kwantumbescherming toe aan je andere sleutel/] as const;
    for (const [i, lang] of (["en", "nl"] as const).entries()) {
      expect(text(card([{ ...off, kind: "hybrid" }, one], lang))).toMatch(first[i]!);
      for (const mine of [[off, one], [{ ...off, kind: "hybrid" }, { ...one, kind: "hybrid" }], [{ ...off, kind: "hybrid" }, cosigned]]) expect(text(card(mine, lang))).not.toMatch(first[i]!);
    }
  });

  it("a CFO whose own key is of a kind reported unsafe still stops somebody else's new key", async () => {
    const off = { ...one, model_stopped: { model: "Bad Key 5", status: "REVOKED" } };
    calls.length = 0;
    const card = render(CFO, { ...ENG, my_passkeys: [off] })!;
    await find(card, (n) => n.id === "cont-stop-k-sock")[0]!.onclick!();
    expect(calls).toEqual(["revoke k-sock", "reload"]);
  });

  it("one's own security key is shown and removed, also with no approval key left (a lost phone) and without the approve scope", async () => {
    const usb = { credential_id: "k-usb", label: "Carla CFO" };
    expect(ids(render(CFO, { ...ENG, my_security_keys: [usb] })!)).toEqual(["cont-remove-k-usb", "cont-add", "cont-stop-k-sock", "cont-rec-rr_1"]);
    const lost = render(CFO, { ...ENG, my_passkeys: [], my_security_keys: [usb] })!;
    expect(ids(lost)).toEqual(["cont-remove-k-usb", "cont-add"]);
    expect(text(lost)).toMatch(/You have no approval key yet/);
    expect(ids(render(VIEWER, { ...ENG, my_passkeys: [], my_security_keys: [usb] })!)).toEqual(["cont-remove-k-usb"]);
    calls.length = 0;
    await find(lost, (n) => n.id === "cont-remove-k-usb")[0]!.onclick!();
    expect(calls).toEqual(["revoke k-usb", "reload"]);
  });

  it("the veto and recoveries: an owner sees them; a viewer does not; an approver whose own key still cools off does not; never one's own key", async () => {
    calls.length = 0;
    const card = render(OWNER)!;
    expect(ids(card)).toEqual(["cont-stop-k-sock", "cont-rec-rr_1"]);
    await find(card, (n) => n.id === "cont-stop-k-sock")[0]!.onclick!();
    await find(card, (n) => n.id === "cont-rec-rr_1")[0]!.onclick!();
    expect(calls).toEqual(["revoke k-sock", "reload", "cancel rr_1", "reload"]);
    expect(ids(render(VIEWER)!)).toEqual([]);
    // Sam, signed in: his only key cools off, so he stops nobody's key, and his own is not offered to anyone as his.
    const sam = { ...CFO, user: { id: "u_sam" } };
    expect(ids(render(sam, { ...ENG, my_passkeys: [sock] })!)).toEqual(["cont-add"]);
  });

  it("shows a refusal word for word", async () => {
    const card = continuityViewOf(OWNER, ENG, RECS, tr("en"), el, btn, { ...acts, revoke: async () => { throw new Error("this key is not in its cooling-off: nothing changed"); } }, fmt)!;
    const root = el("div", "", card);
    await find(root, (n) => n.id === "cont-stop-k-sock")[0]!.onclick!();
    expect(text(root)).toContain("this key is not in its cooling-off: nothing changed");
  });
});

describe("the console carries it", () => {
  const html = consolePage("n0nce", { origin: ORIGIN, rpId: RP, mailDomain: "in.cloud.test" });
  const script = scriptBody(scriptBlocks(html)[0]!);
  it("as it is, on Settings for everyone it shows to, and signs an approval with any of the person's keys past its cooling-off", () => {
    expect(html).toContain(CONTINUITY_VIEW_JS.trim());
    const settings = script.slice(script.indexOf("async function settingsView(q){"), script.indexOf("// --- Connections (21 Nov)"));
    expect(settings.match(/continuityCard\(\)/g)).toHaveLength(1);
    // One set of cards for an owner and for everyone else, by the list both are drawn from (test/settings-search.test.ts).
    expect(settings.match(/,continuity:cont,/g)).toHaveLength(1);
    expect(settings.indexOf(",continuity:cont,")).toBeLessThan(settings.indexOf("if(!owner){"));
    expect(script).toContain("engineCall('/v1/engine/passkey/start',add?{method:'POST',body:{add:true}}:{method:'POST'})");
    expect(script).not.toContain("allowCredentials:[{type:'public-key',id:fromB64u(mine.credential_id)}]");
    expect(script.match(/myAllow\(eng,mine\)/g)!.length).toBeGreaterThanOrEqual(4);
  });
});
