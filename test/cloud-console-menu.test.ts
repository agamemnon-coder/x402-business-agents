// The console's menu by company (12 Dec 2026; cloud/src/consolePages.ts, cloud/src/console.ts menuTabs): a pilot
// company gets its own group (Pilot programme, Sandbox, Onboarding progress), and the pages outside accounts payable
// (Receivables, Agents, Tokenisation) are left out of its menu until an owner shows them; every other company sees them
// until an owner hides them. Only the menu: every route stays.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { NAV_GROUPS, NAV_UNDER, TAB_ICONS } from "../cloud/src/consoleShell.js";
import { addPerson, ORIGIN, RP, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud;
beforeEach(() => { c = testCloud(); });
afterEach(() => c.close());
/** A POST as the owner, with the fresh passkey assertion the setting asks for (cloud/src/stepUp.ts STEP_UP_ROUTES). */
const setPages = async (t: TestTenant, body: unknown) => c.req("POST", "/v1/company/pages", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body });

describe("which pages the menu shows", () => {
  it("a pilot company: hidden by default; an ordinary company: shown; both say so in GET /v1/me", async () => {
    const p = await c.tenant("pilot-co", { pilot: true });
    const o = await c.tenant("ordinary-co");
    expect((await c.req("GET", "/v1/me", { key: p.session })).json).toMatchObject({ sandbox: { on: true, pilot: true }, pages: { non_ap: false, chosen: false, pages: ["receivables", "agents", "tokenisation"] } });
    expect((await c.req("GET", "/v1/me", { key: o.session })).json.pages).toMatchObject({ non_ap: true, chosen: false });
  });

  it("an owner shows or hides them; the routes stay either way; the change is a security event", async () => {
    const p = await c.tenant("pilot-co", { pilot: true });
    const on = await setPages(p, { non_ap: true });
    expect(on.status, JSON.stringify(on.json)).toBe(200);
    expect(on.json).toMatchObject({ non_ap: true, chosen: true });
    expect((await c.req("GET", "/v1/company/pages", { key: p.session })).json).toMatchObject({ non_ap: true, chosen: true });
    expect((await setPages(p, { non_ap: false })).json).toMatchObject({ non_ap: false });
    // Hidden from the menu, still served: the receivables read answers as before.
    expect((await c.req("GET", "/v1/receivables", { key: p.session })).status).toBe(200);
    const events = (await c.req("GET", "/v1/security/events", { key: p.session })).json.items as { kind: string; detail: Record<string, unknown> }[];
    expect(events.filter((e) => e.kind === "console.pages_set").map((e) => e.detail.non_ap)).toEqual(expect.arrayContaining([true, false]));
    expect(await c.env.sql.all("SELECT kind FROM security_log WHERE route = 'POST /v1/company/pages'")).toEqual([{ kind: "policy.change" }, { kind: "policy.change" }]);
  });

  it("is refused to anyone who does not manage the company, and to a body that is not exactly { non_ap: boolean }", async () => {
    const p = await c.tenant("pilot-co", { pilot: true });
    const v = await addPerson(c, "pilot-co", p.session, "viewer");
    expect((await c.req("POST", "/v1/company/pages", { key: v.session, body: { non_ap: true } })).status).toBe(403);
    // An owner's session past its sign-in's five fresh minutes, without a passkey assertion, is asked for one
    // (STEP_UP_ROUTES), and nothing changes.
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    expect((await c.req("POST", "/v1/company/pages", { key: p.session, body: { non_ap: true } })).json.code).toBe("step_up_required");
    expect((await setPages(p, { non_ap: "yes" })).status).toBe(400);
    expect((await setPages(p, { non_ap: true, pages: ["x"] })).status).toBe(400);
    expect((await c.req("GET", "/v1/me", { key: p.session })).json.pages).toMatchObject({ non_ap: false, chosen: false });
    // Another company's setting is its own: one company's choice changes nothing for another.
    const o = await c.tenant("ordinary-co");
    expect((await setPages(o, { non_ap: false })).status).toBe(200);
    expect((await c.req("GET", "/v1/me", { key: p.session })).json.pages).toMatchObject({ chosen: false });
  });

  it("the onboarding page reads GET /v1/pilot/progress, which answers the checklist from the company's records", async () => {
    const p = await c.tenant("pilot-co", { pilot: true });
    const r = await c.req("GET", "/v1/pilot/progress", { key: p.session });
    expect(r.status).toBe(200);
    expect((r.json.steps as { n: number; state: string }[]).find((s) => s.n === 3)).toMatchObject({ state: "done" });
  });
});

describe("the console's menu", () => {
  it("has the pilot's page with its tabs, hidden until the company is a pilot, and hides the non-AP pages by GET /v1/me", () => {
    // 12 Dec 2026 (fewer groups): the pilot's exit report moved into the pilot's own group; it stays hidden until
    // sandboxBar shows it for a pilot company.
    // 21 Dec 2026 (the owner's design): one page in the menu, "Your pilot", under Connect; the other three are its tabs.
    // 27 Dec 2026 (the owner: "a clear pilot button in the menu"): "Your pilot" and the Sandbox stand right under Home, for every sandbox company.
    expect(NAV_GROUPS[0]![1]).toEqual(["overview", "pilot", "sandbox", "onboarding", "exit"]);
    expect(NAV_GROUPS.find((g) => g[0] === "connect")?.[1]).toEqual(["connections", "airwallex", "claude", "settings"]);
    expect(NAV_UNDER).toMatchObject({ onboarding: "pilot", exit: "pilot" });
    expect(NAV_UNDER.sandbox).toBeUndefined();
    for (const k of ["pilot", "sandbox", "onboarding", "exit"]) expect(TAB_ICONS[k]).toBeTruthy();
    const html = consolePage("n", { origin: ORIGIN, rpId: RP, mailDomain: "", engine: true });
    for (const k of ["pilot", "sandbox", "onboarding", "exit"]) expect(html).toContain(`<a href="#/${k}" data-tab="${k}" data-t="cs.nav.${k}" hidden>`);
    expect(html).toContain("show('pilot',!!sb&&!!CFG.engine);show('sandbox',!!sb&&!!CFG.engine);show('airwallex',!sb||ME.demo);show('onboarding',pilot);show('exit',pilot);");
    expect(html).toContain("const NON_AP_TABS=['receivables','agents','tokenisation'];");
    expect(html).toContain("nonAp=!(ME.pages&&ME.pages.non_ap===false)");
    expect(html).toContain("'/onboarding':onboardingView");
    expect(html).toContain("const [P,U]=await Promise.all([api('/v1/pilot/progress'),ppUsage()]);");
    // The hidden pages keep their routes in the console too.
    expect(html).toContain("'/receivables':receivablesView");
    expect(html).toContain("'/tokenisation':tokensView");
  });
});
