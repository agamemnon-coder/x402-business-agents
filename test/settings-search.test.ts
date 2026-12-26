// Ctrl K finds settings (22 Dec 2026; cloud/src/settingsList.ts, cloud/src/consoleSettings.ts): one list draws the page
// and answers the search. Every card is findable in English and in Dutch; a person finds only the settings they see; the
// search opens a setting and changes nothing. In a browser: test/browser/whats-new.check.ts.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { SETTINGS_JS } from "../cloud/src/consoleSettings.js";
import { SHELL_JS } from "../cloud/src/consoleShell.js";
import { SETTINGS } from "../cloud/src/settingsList.js";

const script = /<script type="module" nonce="n">([\s\S]*?)<\/script>/.exec(consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true }))![1]!;
const view = script.slice(script.indexOf("async function settingsView(q){"), script.indexOf("// --- Connections (21 Nov)"));
const cards = SETTINGS.flatMap((s) => s.cards.map((c) => ({ ...c, s }))), named = cards.filter((c) => c.h);

type Me = Record<string, unknown>;
type Hit = { id: string; h: string; sec: string };
const person = (role: string, scopes: string[], over: Me = {}): Me => ({ kind: "session", role, scopes, user: { id: "u_1" }, tenant: { slug: "acme" }, signed_in_with: "passkey", demo: null, ...over });
const OWNER = person("owner", ["read", "ap", "approve", "admin"]), CFO = person("cfo", ["read", "approve"]), CLERK = person("clerk", ["read", "ap"]);
const GUEST = person("viewer", ["read"], { user: null, demo: { as_of: "2026-10-31" } }), KEY = person("", ["read"], { kind: "key", user: null, signed_in_with: undefined });
const fn = (name: string) => { const a = script.indexOf(`function ${name}(`); return script.slice(a, script.indexOf("\n", a)); };

/** The page's own search; what only the API knows is answered by `says`. */
function search(o: { nl?: boolean; engine?: boolean; says?: Record<string, unknown>; fail?: boolean } = {}) {
  const calls: string[] = [];
  const api = async (path: string, init?: unknown) => { calls.push(init ? `WRITE ${path}` : path); if (o.fail) throw new Error("down"); return { offered: ["google"], linked: [], on: true, ...o.says }; };
  const ctx = { NL: !!o.nl, CFG: { engine: o.engine ?? true }, S: { token: "s" }, api, engineStatus: async () => { calls.push("engine"); if (o.fail) throw new Error("down"); return { emergency_stop: { on: false }, continuity: {} }; }, t: (k: string) => k };
  const find = runInNewContext(`${["securityShown", "offboardingShown", "continuityShown", "keyLogShown"].map(fn).join("\n")}\n${/^const gvMay=.*$/m.exec(script)![0]}\n${SETTINGS_JS};settingsFind`, ctx) as (q: string, m: Me, then: () => void) => Hit[];
  return { calls, now: (q: string, m: Me) => [...find(q, m, () => {})], find: async (q: string, m: Me) => { find(q, m, () => {}); await new Promise((r) => setTimeout(r, 0)); return [...find(q, m, () => {})]; } };
}
const ids = (xs: Hit[]) => xs.map((x) => x.id);

describe("the list and the page", () => {
  it("a warning on the overview is its first sentence, never cut inside a name; the section has it in full", () => {
    const f = runInNewContext(`${/^const settingsBrief=.*$/m.exec(SETTINGS_JS)![0]};settingsBrief`) as (x: string) => string;
    expect(f("Only Sam can approve payments. If their passkey breaks, nothing is approved.")).toBe("Only Sam can approve payments.");
    expect(f("Alleen de heer J. de Vries kan betalingen goedkeuren. Gaat die passkey kapot, dan niet.")).toBe("Alleen de heer J. de Vries kan betalingen goedkeuren.");
    expect(f("No full stop in this warning")).toBe("No full stop in this warning");
  });

  it("are one: the page draws exactly these cards and names no section of its own", () => {
    expect(view).not.toMatch(/settingsSection\(/);
    expect(view.match(/settingsPage\(settingsOf\(cards,m\)\)/g)).toHaveLength(2);
    const literal = view.slice(view.indexOf("const cards={"), view.indexOf("};", view.indexOf("const cards={"))), later = /Object\.assign\(cards,\{([\s\S]*?)\}\);\n/.exec(view)![1]!;
    const given = new Set([...`${literal.slice("const cards={".length)},${later}`.replace(/\([^()]*\)/g, "").split(",").map((x) => x.split(":")[0]!.trim().replace(/'/g, "")), ...[...view.matchAll(/cards\['([a-z-]+)'\]=/g)].map((m) => m[1]!)]);
    expect([...given].sort()).toEqual(cards.filter((c) => !c.row).map((c) => c.id).sort());
    for (const c of cards.filter((x) => x.row)) expect(script, `the row ${c.id} has its address`).toMatch(new RegExp(`id[:=]'${c.id}'`));
  });

  it("has each setting once, with its words in both languages", () => {
    expect(new Set(cards.map((c) => c.id)).size).toBe(cards.length);
    for (const c of cards) expect(c.id).toMatch(/^[a-z-]{1,30}$/);
    for (const c of named) for (const words of [...c.h!, ...c.s.h]) expect(words, c.id).toBeTruthy();
    expect(cards.filter((c) => !c.h).map((c) => c.id), "a sentence, not a setting").toEqual(["owner-only"]);
  });
});

describe("every setting is found", () => {
  const seenBy = (id: string) => (id === "security-key" ? CFO : OWNER);
  it.each(named.map((c) => [c.id, c.h![0], c.h![1]] as const))("%s, as %s and as %s, in a portal in either language", async (id, en, nl) => {
    for (const lang of [false, true]) for (const typed of [en, nl, en.toUpperCase()]) {
      const hit = (await search({ nl: lang }).find(typed, seenBy(id))).find((x) => x.id === id);
      expect(hit, `${typed} in ${lang ? "Dutch" : "English"}`).toMatchObject({ h: lang ? nl : en });
      expect(hit!.sec).toBeTruthy();
    }
  });

  it.each([
    ["limit", "policy"], ["limiet", "policy"], ["limit", "security-settings"], ["passkey", "continuity"], ["passkey", "security"], ["language", "my-language"], ["language", "company-language"],
    ["taal", "my-language"], ["taal", "company-language"], ["iban", "own-bank"], ["noodstop", "estop"], ["collega", "people"], ["encryption", "encrypted"], ["versleuteld", "encrypted"],
  ])("'%s' finds %s", async (q, id) => { for (const nl of [false, true]) expect(ids(await search({ nl }).find(q, OWNER))).toContain(id); });

  it("puts the title that starts with what was typed first", async () => {
    expect(ids(await search().find("sess", OWNER))[0]).toBe("sessions");
    expect(ids(await search({ nl: true }).find("mijn taal", OWNER))[0]).toBe("my-language");
  });
});

describe("only what this person sees", () => {
  const every = async (m: Me, o = {}) => { const s = search(o), out = new Set<string>(); for (const c of named) for (const x of await s.find(c.h![0], m)) out.add(x.id); return out; };

  it("a clerk and a CFO find no owner's setting, a guest of the demo nothing of an account", async () => {
    const clerk = await every(CLERK), cfo = await every(CFO), guest = await every(GUEST), key = await every(KEY);
    for (const id of ["people", "keys", "data", "company-language", "notify", "menu-pages", "security", "security-centre", "encrypted", "offboarding", "own-security-key"]) for (const [who, xs] of [["clerk", clerk], ["cfo", cfo], ["guest", guest], ["key", key]] as const) expect(xs.has(id), `${who} ${id}`).toBe(false);
    expect([clerk.has("security-key"), cfo.has("security-key"), clerk.has("my-language"), cfo.has("policy")]).toEqual([false, true, true, true]);
    for (const id of ["identities", "sessions", "keylog", "continuity", "my-language", "own-bank", "feedback"]) expect(guest.has(id), id).toBe(false);
    for (const id of ["identities", "sessions", "keylog", "continuity", "my-language", "security-settings"]) expect(key.has(id), id).toBe(false);
  });

  it("offers no setting this cloud does not have, and none the API did not answer for", async () => {
    const bare = await every(OWNER, { engine: false });
    for (const id of ["own-bank", "security-settings", "own-security-key", "keylog"]) expect(bare.has(id), id).toBe(false);
    const down = await every(OWNER, { fail: true });
    for (const id of ["identities", "estop", "continuity", "keylog"]) expect(down.has(id), id).toBe(false);
    expect(down.has("people")).toBe(true);
    expect((await every(OWNER, { says: { offered: [], linked: [], on: false } })).has("identities")).toBe(false);
    // The two logs are off here: the page behind the setting would have nothing to show.
    expect((await every(OWNER, { says: { on: false } })).has("keylog")).toBe(false);
  });

  it("asks nothing until such a setting is looked for, then once, and never writes", async () => {
    const s = search();
    expect(s.now("", OWNER)).toEqual([]);
    expect(s.now("p", OWNER)).toEqual([]);
    s.now("feedback", OWNER);
    expect(s.calls).toEqual([]);
    for (let i = 0; i < 3; i++) await s.find("google", OWNER);
    expect(s.calls).toEqual(["/v1/me/identities"]);
    await every(OWNER);
    expect(s.calls.filter((c) => c.startsWith("WRITE"))).toEqual([]);
  });
});

describe("a setting is opened, never changed", () => {
  it("the search only goes to its address, and landing puts the focus on the card, not on what is in it", () => {
    const line = SHELL_JS.split("\n").find((l) => l.includes("for(const x of sets)"))!;
    expect(line).toContain("()=>go('#/settings?at='+x.id)");
    expect(line).not.toMatch(/click|api\(|POST/);
    const land = SETTINGS_JS.slice(SETTINGS_JS.indexOf("function settingsLand("), SETTINGS_JS.indexOf("// One setting as a row"));
    expect(land).toMatch(/d\.open=true/);
    expect(land).toMatch(/n\.focus\(/);
    expect(land.slice(0, land.indexOf("\n// ") > 0 ? land.indexOf("\n// ") : undefined)).not.toMatch(/\.click\(|querySelector\('(button|input|select)/);
  });
});
