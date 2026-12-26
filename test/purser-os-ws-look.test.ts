// Purser OS Workstation's look (ROADMAP P0 26, P1 41/48/49, P2 483): the network ground behind every app page, the
// grain, the design tokens and their motion, the Security Center's one verdict and the Approvals app's "Waiting for
// Face ID". The look changes nothing about what the desk may do: the CSP stays strict (no inline script, the ground is
// served from the desk itself), the ground never takes a click, the verdict is never green without a live all-good
// answer, and no outcome of waiting for the phone is ever shown as approved.
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CALL_IDS } from "../appliance/workstation/src/actions.js";
import { createDesk, CSP, DESK_GLOBE_JS, READS, type DeskBackend } from "../appliance/workstation/src/desk.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";

const UI = resolve("appliance/workstation/ui");
const rd = (f: string) => readFileSync(join(UI, f), "utf8");
const html = rd("index.html"), deskCss = rd("desk.css"), lookCss = rd("look.css"), lookJs = rd("look.js"), deskJs = rd("desk.js");

type Verdict = { level: string; tone: string; title: string; line: string; reasons: { level: string; text: string; app: string; sub: string }[] };
type Look = { verdict: (d: unknown, o?: unknown) => Verdict; waitView: (k: unknown) => { key: string; tone: string; title: string; line: string; again: boolean } };

/** look.js run as the page runs it, on a stand-in window and document (the canvases present or not). */
function runLook(o: { ground?: boolean; pageNet?: () => void } = {}): Look {
  const window: Record<string, unknown> = { devicePixelRatio: 1, innerWidth: 800, innerHeight: 600, addEventListener: () => undefined };
  if (o.pageNet) window.__purserPageNet = o.pageNet;
  const document = { getElementById: (id: string) => (id === "desk-ground" && o.ground ? { id } : null), createElement: () => ({ getContext: () => null }) };
  runInNewContext(lookJs, { window, document, matchMedia: () => ({ matches: true }), requestAnimationFrame: () => 0 });
  return window.__purserLook as Look;
}
const look = runLook();

/** A security read in which every check answers and holds. */
const good = () => ({
  overall: "ok",
  state: { guard: { state: "ok", incidents: 0 }, vault: { state: "ready" }, n1: "authenticated", approvals: { waiting: 0 }, update: { state: "current", due: false }, keys: { rotation_due: false }, uptime: { down: [] }, integrity: { state: "ok" } },
  image: { signed: true, booted: "45", digest: "sha256:x" },
  defences: [{ name: "SELinux", value: "Enforcing", detail: "", level: "ok" }, { name: "Firewall", value: "running", detail: "", level: "ok" }],
  guard: { findings: [] }, keys: [{ name: "k", due: false }],
});

describe("the CSP stays strict: nothing inline, the ground served from the desk itself", () => {
  let port = 0, server: ReturnType<typeof createDesk>;
  const backend: DeskBackend = {
    role: () => "auditor",
    reads: Object.fromEntries(READS.map((r) => [r, async () => ({})])) as DeskBackend["reads"],
    calls: Object.fromEntries(CALL_IDS.map((c) => [c, async () => ({ ok: true })])) as unknown as DeskBackend["calls"],
    task: async () => ({ ok: true }) as never,
  };
  beforeAll(async () => {
    const probe = (await import("node:net")).createServer().listen(0, "127.0.0.1");
    await once(probe, "listening"); port = (probe.address() as AddressInfo).port; probe.close();
    server = createDesk({ uiDir: UI, backend, port }).listen(port, "127.0.0.1");
    await once(server, "listening");
  });
  afterAll(() => { server?.close(); });

  it("the policy allows only the desk's own scripts, styles and images: no inline, no eval, no data: or blob:", () => {
    expect(CSP).toMatch(/default-src 'none'/);
    expect(CSP).toMatch(/script-src 'self'(;|$)/);
    expect(CSP).toMatch(/style-src 'self'(;|$)/);
    expect(CSP).toMatch(/img-src 'self'(;|$)/);
    expect(CSP).not.toMatch(/unsafe-inline|unsafe-eval|unsafe-hashes|data:|blob:|\*/);
  });
  it("the page has no inline script, style or handler; the look is two files of its own origin", () => {
    expect(html).not.toMatch(/<script(?![^>]*\bsrc="\/[a-z0-9._-]+\.js")[^>]*>/);
    expect(html).not.toMatch(/<style\b|\sstyle="|\son[a-z]+="/i);
    expect(html).toMatch(/<link rel="stylesheet" href="\/look\.css">/);
    expect(html).toMatch(/<script src="\/look\.js" defer><\/script>/);
    // look.js runs after /globe.js, which defines the ground.
    expect(html.indexOf('src="/look.js"')).toBeGreaterThan(html.indexOf('src="/globe.js"'));
  });
  it("every page, the look and the ground are served under that exact policy, and /globe.js is byte for byte what desk.ts built", async () => {
    for (const p of ["/", "/look.js", "/look.css", "/globe.js", "/desk.css"]) {
      const r = await fetch(`http://127.0.0.1:${port}${p}`);
      // "/" is the page, or the page that names a missing file (the bundle check): under the same policy either way.
      if (p === "/") expect([200, 503], p).toContain(r.status); else expect(r.status, p).toBe(200);
      const csp = r.headers.get("content-security-policy") ?? "";
      // The page naming a missing file carries no script at all: stricter still (one hashed style, nothing else).
      if (r.status === 503) { expect(csp).toMatch(/^default-src 'none'; style-src 'sha256-[A-Za-z0-9+/=]+';/); expect(csp).not.toMatch(/script-src|unsafe/); } else expect(csp, p).toBe(CSP);
      if (p === "/globe.js") {
        const body = Buffer.from(await r.arrayBuffer());
        expect(createHash("sha256").update(body).digest("hex")).toBe(createHash("sha256").update(DESK_GLOBE_JS).digest("hex"));
      } else await r.arrayBuffer();
    }
  });
});

describe("the network ground behind every page", () => {
  it("is the site's network (netScript, placement page) on #desk-ground, inside /globe.js", () => {
    expect(DESK_GLOBE_JS).toMatch(/window\.__purserPageNet = function \(\) \{/);
    const ground = DESK_GLOBE_JS.slice(DESK_GLOBE_JS.indexOf("window.__purserPageNet"));
    expect(ground).toContain('document.querySelector("#desk-ground")');
    expect(ground).toContain('var PLACE = "page"');
    // Paused when hidden or off screen; one still frame under reduced motion.
    expect(ground).toMatch(/visibilitychange/);
    expect(ground).toMatch(/IntersectionObserver/);
    expect(ground).toMatch(/prefers-reduced-motion: reduce[\s\S]*if \(still\) \{ frame\(9000\); return; \}/);
  });
  it("never takes a click: no pointer handler in its script, aria-hidden canvases, pointer-events none", () => {
    const ground = DESK_GLOBE_JS.slice(DESK_GLOBE_JS.indexOf("window.__purserPageNet"));
    expect(ground).not.toMatch(/addEventListener\("(click|pointer\w*|mouse\w*|touch\w*|key\w*|wheel)"/);
    expect(html).toMatch(/<canvas id="desk-ground" class="desk-ground" aria-hidden="true"><\/canvas>/);
    expect(html).toMatch(/<canvas id="desk-grain" class="desk-grain" aria-hidden="true"><\/canvas>/);
    const rule = /\.desk-ground, \.desk-grain \{([^}]*)\}/.exec(lookCss)?.[1] ?? "";
    expect(rule).toMatch(/pointer-events: none/);
    expect(rule).toMatch(/position: fixed/);
    expect(lookJs).not.toMatch(/addEventListener\("(click|pointer\w*|mouse\w*|touch\w*|key\w*)"/);
    // Hidden (so paused) under the opening screen, which draws its own network; and in print.
    expect(lookCss).toMatch(/body:has\(#overlay\.home-on:not\(\[hidden\]\)\) \.desk-ground \{ display: none; \}/);
  });
  it("look.js mounts it once where the page has the canvas, and not at all where it has none", () => {
    let n = 0;
    runLook({ ground: true, pageNet: () => { n++; } });
    expect(n).toBe(1);
    runLook({ ground: false, pageNet: () => { n++; } });
    expect(n).toBe(1);
    // A ground that throws never stops the page.
    expect(() => runLook({ ground: true, pageNet: () => { throw new Error("no canvas 2d"); } })).not.toThrow();
  });
});

describe("one set of design tokens, motion from them, transform and opacity only", () => {
  const root = /:root \{([\s\S]*?)\n\}/.exec(deskCss)![1]!;
  const tokens = [...root.matchAll(/(--(?:c|r|sp|fs|lh|fw|elev|dur|ease)-[a-z0-9-]+):/g)].map((m) => m[1]!);
  it("desk.css :root holds colour, radius, spacing, type, elevation and motion tokens, and every one is used", () => {
    for (const fam of ["--c-", "--r-", "--sp-", "--fs-", "--elev-", "--dur-", "--ease-"]) expect(tokens.some((t) => t.startsWith(fam)), fam).toBe(true);
    for (const t of tokens) expect(`${deskCss}\n${lookCss}`, t).toContain(`var(${t})`);
    expect(root).toMatch(/--dur-fast: 120ms; --dur-base: 200ms; --dur-slow: 320ms;/);
    expect(root).toMatch(/--grain-opacity: [0-9.]+;/);
  });
  it("every token look.css reads is defined, and look.css carries no colour of its own", () => {
    for (const m of lookCss.matchAll(/var\((--[a-z0-9-]+)\)/g)) expect(`${deskCss}\n${lookCss}`, m[1]).toMatch(new RegExp(`${m[1]!}:`));
    expect(lookCss).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
  it("look.css moves transform and opacity only, and reduced motion stops it (the duration tokens go to 0)", () => {
    for (const m of lookCss.matchAll(/transition: ([^;}]+)/g)) for (const part of m[1]!.split(",")) expect(part.trim(), m[0]).toMatch(/^(transform|opacity|none !important)\b/);
    for (const m of lookCss.matchAll(/@keyframes [\w-]+ \{([^@]*?)\}\s*\n/g)) for (const p of m[1]!.matchAll(/([a-z-]+):/g)) expect(["transform", "opacity"], m[0]).toContain(p[1]);
    expect(lookCss).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*animation: none !important/);
    expect(deskCss).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ :root \{ --dur-fast: 0ms; --dur-base: 0ms; --dur-slow: 0ms; \} \}/);
  });
  it("the grain is drawn on a canvas once per size (the CSP allows no data: image), still, below the apps", () => {
    expect(lookJs).toMatch(/createPattern\(tile, "repeat"\)/);
    expect(lookJs).not.toMatch(/toDataURL|url\(|requestAnimationFrame\(loop|setInterval/);
    expect(lookCss).toMatch(/\.desk-grain \{ z-index: 1; opacity: var\(--grain-opacity\); \}/);
  });
});

describe("the Security Center's one verdict: green only on a live all-good answer", () => {
  it("all good, live: green", () => {
    const v = look.verdict(good(), { live: true });
    expect(v).toMatchObject({ level: "ok", tone: "ok", title: "All good" });
    expect(v.reasons).toEqual([]);
  });
  it("refuses green without a live answer: the same all-good state from the sample, or with no word on liveness", () => {
    for (const o of [{ live: false }, undefined, {}, { live: "true" }, { live: 1 }]) {
      const v = look.verdict(good(), o);
      expect(v.tone, JSON.stringify(o)).not.toBe("ok");
      expect(v.level).not.toBe("ok");
    }
    expect(look.verdict(good(), { live: false })).toMatchObject({ tone: "info", title: "All good in the sample" });
  });
  it("refuses green when any check is missing, unknown or stale, even live", () => {
    const cases: [string, (d: ReturnType<typeof good>) => void][] = [
      ["no state's own verdict", (d) => { delete (d as { overall?: string }).overall; }],
      ["stale (unknown)", (d) => { d.overall = "unknown"; }],
      ["wrong case", (d) => { d.overall = "OK"; }],
      ["image signature not answered", (d) => { delete (d.image as { signed?: boolean }).signed; }],
      ["no image", (d) => { delete (d as { image?: unknown }).image; }],
      ["no defences", (d) => { d.defences = []; }],
      ["a defence not checked", (d) => { d.defences[1]!.level = "off"; }],
      ["guard not checked", (d) => { d.state.guard = { state: "unknown", incidents: 0 }; }],
      ["vault not checked", (d) => { d.state.vault = { state: "unknown" }; }],
      ["N1 not checked", (d) => { d.state.n1 = "unknown"; }],
    ];
    for (const [why, f] of cases) { const d = good(); f(d); const v = look.verdict(d, { live: true }); expect(v.tone, why).not.toBe("ok"); expect(v.level, why).not.toBe("ok"); }
    for (const d of [null, undefined, "ok", 42, [], [good()], { overall: "ok" }]) expect(look.verdict(d, { live: true }).level, JSON.stringify(d)).toBe("unknown");
  });
  it("act now on what is refused or broken; attention on what waits; each reason names where to act", () => {
    const unsigned = good(); unsigned.image.signed = false;
    expect(look.verdict(unsigned, { live: true })).toMatchObject({ level: "act", tone: "bad", reasons: [{ level: "act", app: "security", sub: "updates" }] });
    const incident = good(); incident.overall = "alert"; incident.state.guard = { state: "incident", incidents: 2 };
    expect(look.verdict(incident, { live: true }).reasons[0]).toMatchObject({ level: "act", text: "2 open guard incidents", app: "security", sub: "guard" });
    const fw = good(); fw.defences[1]!.level = "bad";
    expect(look.verdict(fw, { live: true }).level).toBe("act");
    const alertOnly = good(); alertOnly.overall = "alert";
    expect(look.verdict(alertOnly, { live: true }).level).toBe("act");
    const waiting = good(); waiting.overall = "attention"; waiting.state.approvals = { waiting: 3 };
    expect(look.verdict(waiting, { live: true })).toMatchObject({ level: "attention", tone: "warn", reasons: [{ app: "approvals", text: "3 approvals waiting for the CFO" }] });
    const sealed = good(); sealed.state.vault = { state: "sealed" };
    expect(look.verdict(sealed, { live: true }).level).toBe("attention");
    // Act now outranks attention, and a sample's problems are still shown.
    const both = good(); both.image.signed = false; both.state.approvals = { waiting: 1 };
    expect(look.verdict(both, { live: false }).level).toBe("act");
  });
  it("whatever the state, green means every check held and the answer was live (exhaustive over the fields)", () => {
    const overall = ["ok", "attention", "alert", "unknown", undefined], signed = [true, false, undefined], lv = ["ok", "warn", "bad", "off"], vault = ["ready", "sealed", "down", "unknown"], n1 = ["authenticated", "connecting", "down", "unknown"], gs = ["ok", "incident", "unknown"];
    let greens = 0;
    for (const o of overall) for (const s of signed) for (const l of lv) for (const vs of vault) for (const n of n1) for (const g of gs) for (const live of [true, false]) {
      const d = good() as Record<string, unknown> & ReturnType<typeof good>;
      if (o === undefined) delete (d as { overall?: string }).overall; else d.overall = o;
      (d.image as { signed?: boolean }).signed = s; d.defences[0]!.level = l; d.state.vault = { state: vs }; d.state.n1 = n; d.state.guard = { state: g, incidents: g === "incident" ? 1 : 0 };
      const v = look.verdict(d, { live });
      const all = o === "ok" && s === true && l === "ok" && vs === "ready" && n === "authenticated" && g === "ok" && live;
      expect(v.tone === "ok", JSON.stringify({ o, s, l, vs, n, g, live })).toBe(all);
      if (v.tone === "ok") greens++;
    }
    expect(greens).toBe(1);
  });
  it("the renderer's sample is never green, in either variant", async () => {
    for (const variant of ["healthy", "incident"] as const) {
      const d = await sampleBackend(Date.parse("2026-12-19T09:00:00Z"), variant).reads.security();
      expect(look.verdict(d, { live: false }).tone, variant).not.toBe("ok");
    }
  });
  it("the page draws it above the Security Center's tabs, with the desk's own sample flag, and its buttons are real", () => {
    expect(deskJs).toMatch(/add\(box, verdictBand\(r\.ok \? r\.data : null\)\);\n\s+box\.appendChild\(tabs\(\[\["home", "Home"\]/);
    expect(deskJs).toMatch(/L\.verdict\(d, \{ live: !SAMPLE \}\)/);
    // A reason is a button only when the role may open where it points; otherwise it is text.
    expect(deskJs).toMatch(/ACTIONS\["open\." \+ x\.app\] \? ui\("nav"/);
    // Supplier or device text in a reason is data: written with textContent, never as markup.
    expect(deskJs).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
  });
});

describe("Approvals: waiting for Face ID on the CFO's iPhone, display only", () => {
  const outcomes = (/export type PhoneWaitOutcome = ([^;]+);/.exec(readFileSync(resolve("appliance/workstation/src/phoneWait.ts"), "utf8"))![1]!).match(/"([a-z_]+)"/g)!.map((x) => x.slice(1, -1));
  it("says it waits for Face ID on your iPhone, or your Purser Key, and that this machine cannot approve", () => {
    expect(look.waitView("waiting")).toMatchObject({ title: "Waiting for Face ID on your iPhone", tone: "info" });
    expect(look.waitView("waiting").line).toMatch(/Purser Key[\s\S]*cannot approve/);
    expect(deskJs).toMatch(/"Display only · this machine cannot approve"/);
  });
  it("every outcome of the wait has its words, and none is green or says approved", () => {
    expect(outcomes.length).toBeGreaterThanOrEqual(5);
    for (const k of [...outcomes, "waiting", "failed"]) {
      const w = look.waitView(k);
      expect(w.key, k).toBe(k);
      expect(w.tone, k).not.toBe("ok");
      expect(`${w.title} ${w.line}`.replace(/Nothing is assumed approved\./g, ""), k).not.toMatch(/approved|\bpaid\b|success/i);
    }
  });
  it("an outcome it does not know, or a name off the prototype, is shown as a failed wait (never approved)", () => {
    for (const k of ["approved", "signed", "__proto__", "constructor", "toString", "", null, 7, {}]) expect(look.waitView(k)).toMatchObject({ key: "failed", tone: "warn" });
  });
  it("the page offers the wait beside the Cloud link, as the registry's own action, and draws the panel from waitView", () => {
    expect(deskJs).toMatch(/act\("call\.approvals\.wait", function \(b\) \{ startWait\(b\); \}/);
    // With the hash of the exact terms it showed, so other terms are never waited on (X-591-047).
    expect(deskJs).toMatch(/call\("approvals\.wait", \{ proposal_id: p\.proposal_id, terms_sha256: shown \|\| undefined \}/);
    expect(deskJs).toMatch(/L\.waitView\(key\)/);
    // The outcome is read from the answer's data only; anything else is a failed wait.
    expect(deskJs).toMatch(/r2 && r2\.ok && r2\.data && typeof r2\.data\.outcome === "string" \? r2\.data\.outcome : "failed"/);
  });
});
