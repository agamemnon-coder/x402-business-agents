// The console's continuity card (Settings, "If a passkey or a person is lost"; cloud/src/continuityView.ts, 2 Dec 2026):
// the continuity check's warnings in plain words, the signed-in approver's own approval keys with "Add a second key" and
// "Remove (lost)", other people's keys in their cooling-off with "Stop this key" for an owner or an approver past their
// own cooling-off (never one's own), and recoveries in progress with Cancel. It acts only through the actions it is
// handed; the console carries it as it is and signs an approval with any of the person's keys past its cooling-off.
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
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
