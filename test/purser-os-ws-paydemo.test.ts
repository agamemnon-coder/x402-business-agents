// The Agent payments demo app (appliance/workstation/ui/paydemo.js, src/payDemo.ts): the Turnstone proposal's story in
// Purser OS, from the same code as npm run demo:turnstone. The refusals first: the page's only action is to run the demo
// again (paydemo.run, which moves no money); a sub-passport wider than its parent, a revoked passport and a changed
// credential are refused by Purser's code in both backends; the simulated CFO signature is labelled simulated; titles
// and lines that look like markup stay text. Then: under reduced motion every step is there at once with no timer, and
// the app is registered everywhere an app must be, with its icon on a navy family tile.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { ACTIONS, APPS, CALL_IDS } from "../appliance/workstation/src/actions.js";
import { payDemoCalls } from "../appliance/workstation/src/payDemo.js";
import { familyTile } from "../appliance/workstation/branding/icons.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";
import { liveBackend } from "../appliance/workstation/src/live.js";
import { DESK_APPS } from "../appliance/workstation/rootfs/usr/share/gnome-shell/extensions/purser@purser.os/palette.js";
import { FakeDocument, textOf, type FakeElement } from "./support/fakeDom.js";

const WS = "appliance/workstation";
const NOW = Date.UTC(2026, 11, 20, 10, 0, 0);
const read = (p: string) => readFileSync(p, "utf8");
const PAGE = read(join(WS, "ui/paydemo.js"));

type Reply = { ok: boolean; data?: unknown; message?: string; code?: string };
interface Section { key: string; title: string; lines: string[]; outcomes: { step: string; outcome: string }[] }

const OUTCOMES = {
  a_passport_kya: "kya_verified", b_within: "within+receipt", b_payee_not_listed: "payee_not_allowed", c_over_limit: "needs_cfo", c_after_cfo: "cfo_approved",
  c_one_cent_changed: "needs_cfo", d_sub_within: "within", d_sub_exceeds_parent: "widened", e_revoked: "revoked", e_sub_revoked: "revoked",
  f_vc: "vc_verified", f_vc_tampered: "vc_mismatch", f_status_list: "revoked",
};

/** The page on the stand-in DOM with the desk's helpers (as desk.js makes them) and a clock for its timers. */
function page(reply: Reply, o: { reduced?: boolean; actions?: Set<string> } = {}) {
  const doc = new FakeDocument(), calls: { id: string; body: unknown }[] = [], timers: (() => void)[] = [];
  const actions = o.actions ?? new Set(ACTIONS.map((a) => a.id));
  const add = (el: FakeElement, c: unknown): void => { if (c === null || c === undefined || c === false) return; if (Array.isArray(c)) { c.forEach((x) => add(el, x)); return; } el.appendChild(typeof c === "string" || typeof c === "number" ? doc.createTextNode(String(c)) : c as FakeElement); };
  const h = (tag: string, attrs?: Record<string, unknown> | null, ...kids: unknown[]) => {
    const el = doc.createElement(tag), a = attrs ?? {};
    Object.assign(el, { style: {} as Record<string, string> });
    for (const k of Object.keys(a)) {
      const v = a[k];
      if (k === "text") el.textContent = String(v);
      else if (k === "cls") el.className = String(v);
      else if (k === "style") el.setAttribute("data-style", String(v));
      else if (k === "on") for (const [e, fn] of Object.entries(v as Record<string, () => void>)) el.addEventListener(e, fn);
      else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v === true ? "" : String(v));
    }
    add(el, kids);
    return el;
  };
  const ui = (kind: string, label: unknown, fn: () => void) => { const b = h("button", { type: "button", "data-ui": kind }); b.addEventListener("click", fn); add(b, label); return b; };
  const act = (id: string, run: (b: FakeElement) => void, x: { label?: string } = {}) => { if (!actions.has(id)) return null; const b = h("button", { type: "button", "data-action": id }); b.addEventListener("click", () => run(b)); add(b, x.label ?? id); return b; };
  const call = (id: string, body: unknown, done?: (r: Reply) => void) => { calls.push({ id, body }); if (done) done(id === "paydemo.run" ? reply : { ok: false, message: "not here" }); };
  const window: Record<string, unknown> = {
    setTimeout: (f: () => void) => { timers.push(f); return timers.length; }, clearTimeout: () => undefined,
    __purserMotion: { reduced: () => !!o.reduced },
  };
  runInNewContext(PAGE, { window });
  const app = window.PurserPayDemo as { mount: (b: FakeElement, k: unknown) => void; kindOf: (s: string) => string };
  const box = doc.createElement("div"); doc.body.append(box);
  app.mount(box, { h, ui, act, call, peek: call });
  return { doc, box, calls, timers, app };
}

async function sampleRun(): Promise<Reply> {
  return sampleBackend(NOW).calls["paydemo.run"]({}, { role: "auditor" });
}

describe("the demo's call, in both backends: Purser's own passport code, offline", () => {
  it("the sample backend runs the story: allowed, waits for the CFO, refused, each step with Purser's real answer", async () => {
    const r = await sampleRun();
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const d = r.data as { sample: boolean; simulated_cfo: string; rule: string; sections: Section[]; steps: { step: string; outcome: string }[] };
    expect(d.sample).toBe(true);
    expect(d.sections.map((s) => s.key)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(Object.fromEntries(d.steps.map((s) => [s.step, s.outcome]))).toEqual(OUTCOMES);
    expect(d.simulated_cfo).toMatch(/simulated with Purser's test passkey fake/);
    expect(d.rule).toMatch(/test money only/i);
  }, 30_000);

  it("the live backend runs the same code and says it is not the sample", async () => {
    const r: Reply = await liveBackend().calls["paydemo.run"]({}, { role: "auditor" });
    expect(r.ok).toBe(true);
    const d = r.data as { sample: boolean; steps: { step: string; outcome: string }[] };
    expect(d.sample).toBe(false);
    expect(Object.fromEntries(d.steps.map((s) => [s.step, s.outcome]))).toEqual(OUTCOMES);
  }, 30_000);

  it("a demo that throws answers a refusal that says nothing was paid", async () => {
    const r = await payDemoCalls({ sample: true, run: async () => { throw new Error("boom"); } })["paydemo.run"]({});
    expect(r).toEqual({ ok: false, code: "demo_failed", message: "The demo did not run to the end; nothing was paid." });
  });
});

describe("the page", () => {
  it("shows every step with its outcome, the waiting and the refusals, and labels the CFO's signature simulated", async () => {
    const p = page(await sampleRun(), { reduced: true });
    const text = textOf(p.box);
    for (const o of Object.values(OUTCOMES)) expect(text).toContain(o);
    expect(p.box.querySelectorAll("article.pd-step").map((e) => e.getAttribute("data-key"))).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(p.box.querySelectorAll(".pd-sim").length).toBeGreaterThanOrEqual(1);
    expect(p.box.querySelector('article[data-key="c"] .pd-sim')).not.toBeNull();
    expect(p.box.querySelector('[data-step="d_sub_exceeds_parent"]')!.getAttribute("data-kind")).toBe("stop");
    expect(p.box.querySelector('[data-step="c_over_limit"]')!.getAttribute("data-kind")).toBe("wait");
    expect(p.box.querySelector('[data-step="b_within"]')!.getAttribute("data-kind")).toBe("ok");
    expect(text).toContain("Offline demo, test money only");
    expect(text).toContain("not a partnership");
  }, 30_000);

  it("its only action is the demo's run, and pressing every button sends nothing else", async () => {
    const used = [...PAGE.matchAll(/act\("([a-z0-9_.]+)"/g)].map((m) => m[1]);
    expect(used).toEqual(["call.paydemo.run"]);
    expect(PAGE).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/);
    expect(PAGE).not.toMatch(/approvals\.|agents\.resume|\.pay\b|vault/);
    const p = page(await sampleRun(), { reduced: true });
    for (const b of p.box.querySelectorAll("button")) await b.click();
    expect(new Set(p.calls.map((c) => c.id))).toEqual(new Set(["paydemo.run"]));
    expect(p.calls.length).toBe(2);
  }, 30_000);

  it("a role without the action still sees the story, and no button", async () => {
    const p = page(await sampleRun(), { reduced: true, actions: new Set() });
    expect(p.box.querySelectorAll("button").length).toBe(0);
    expect(p.box.querySelectorAll("article.pd-step").length).toBe(6);
  }, 30_000);

  it("titles, lines and outcomes that look like markup are shown as that literal text, and no element is made of them", () => {
    const evil = "<img src=x onerror=alert(1)>";
    const p = page({ ok: true, data: { sample: true, rule: evil, simulated_cfo: evil, sections: [{ key: "a", title: evil, lines: [evil, "simulated by the test passkey fake"], outcomes: [{ step: evil, outcome: evil }] }] } }, { reduced: true });
    expect(textOf(p.box)).toContain(evil);
    expect(p.box.querySelectorAll("img").length).toBe(0);
    expect(p.box.querySelector('[data-kind="stop"]')).not.toBeNull();
  });

  it("an answer it cannot read, or a refusal, is said in words, with no step drawn", () => {
    expect(textOf(page({ ok: true, data: { sections: "nope" } }).box)).toContain("could not be read");
    expect(textOf(page({ ok: false, code: "demo_failed", message: "The demo did not run to the end; nothing was paid." }).box)).toContain("nothing was paid");
  });

  it("with motion, the steps come in one by one; under reduced motion all at once, with no timer and no transition", async () => {
    const r = await sampleRun();
    const moving = page(r);
    expect(moving.timers.length).toBe(6);
    expect(moving.box.querySelector("article.pd-step")!.getAttribute("data-style")).toMatch(/opacity:0/);
    moving.timers.forEach((t) => t());
    for (const a of moving.box.querySelectorAll("article.pd-step")) expect((a as unknown as { style: Record<string, string> }).style.opacity).toBe("1");
    const still = page(r, { reduced: true });
    expect(still.timers.length).toBe(0);
    for (const a of still.box.querySelectorAll("article.pd-step")) expect(a.getAttribute("data-style")).not.toMatch(/opacity|transition/);
  }, 30_000);
});

describe("the Agent payments demo is an app of the desk: a view, a window, a launcher, an icon, a folder", () => {
  it("is registered everywhere an app must be", () => {
    expect(APPS).toContain("paydemo");
    expect(CALL_IDS).toContain("paydemo.run");
    expect(ACTIONS.find((a) => a.id === "open.paydemo")).toMatchObject({ app: "paydemo", kind: "open", gate: "none" });
    expect(ACTIONS.find((a) => a.id === "call.paydemo.run")).toMatchObject({ app: "paydemo", kind: "call", gate: "none" });
    const desk = read(join(WS, "ui/desk.js"));
    expect(desk).toMatch(/\["paydemo", viewPayDemo\]/);
    expect(desk).toMatch(/paydemo: "Agent payments demo"/);
    expect(desk).toMatch(/\["paydemo", "Agent payments demo", ""\]/);
    expect(desk).toMatch(/window\.PurserPayDemo\.mount\(box,/);
    expect(read(join(WS, "rootfs/usr/libexec/purser/purser-app"))).toMatch(/\bpaydemo: "PayDemo"/);
    const dt = read(join(WS, "rootfs/usr/share/applications/os.purser.PayDemo.desktop"));
    expect(dt).toMatch(/^Exec=\/usr\/libexec\/purser\/purser-app paydemo$/m);
    expect(dt).toMatch(/^Icon=os\.purser\.PayDemo$/m);
    expect(read(join(WS, "ui/index.html"))).toContain('<script src="/paydemo.js" defer></script>');
    expect(read(join(WS, "src/desk.ts"))).toContain('"paydemo.js"');
    expect(read(join(WS, "rootfs/etc/dconf/db/local.d/00-purser"))).toMatch(/'os\.purser\.HQ\.desktop', 'os\.purser\.PayDemo\.desktop'/);
    expect(DESK_APPS.find((a) => a.id === "paydemo")).toMatchObject({ desktop: "os.purser.PayDemo.desktop", title: "Agent payments demo" });
  });
  it("its icon is the desk's own glyph on a navy family tile (branding/icons.ts familyTile)", () => {
    const glyph = JSON.parse(/\n {4}paydemo: (\[[^\n]*\]),\n/.exec(read(join(WS, "ui/desk.js")))![1]!) as string[];
    expect(readdirSync(join(WS, "rootfs/usr/share/icons/hicolor/scalable/apps"))).toContain("os.purser.PayDemo.svg");
    expect(read(join(WS, "rootfs/usr/share/icons/hicolor/scalable/apps/os.purser.PayDemo.svg"))).toBe(familyTile(glyph, "navy", "pPayDemo"));
  });
});
