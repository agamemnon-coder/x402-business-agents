// The seal of Home's first screen, in relief, and its pen (src/ui/plate.ts, 22 Dec 2026). It is told what the engine said and
// can say nothing itself: no pen, no ink, no ring and no word "Signed" before the engine has checked the signature; the
// break only on the engine's refusal; no words in the drawing at all. And it moves by elapsed time, at any frame rate.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DEMO_COPY, DEMO_CSS, DEMO_JS, SAMPLE_SHA256, SIGNED, demoHtml, euros } from "../src/redesign/homeDemo.js";
import { HOME_CSP, HOME_PAGE, LOGOS } from "../src/servers/dashboard.js";
import { ASSET_VERSIONS } from "../src/ui/assetVersions.js";
import { PLATE_BODY, PLATE_CSS, PLATE_FILE, PLATE_JS, PLATE_SHADERS, PLATE_SRI, PLATE_STILLS, PLATE_WAVE_GLSL, glslFloat } from "../src/ui/plate.js";
import { SEAL_WAVE_GLSL } from "../src/ui/sealMotion.js";
import { SEAL_JS } from "../src/ui/seal.js";
import { OTHER_SHA, PAID, SHA, homeDemoPage, type Answer, type Ask, type DrawingPlace, type Told } from "./fakes/homeDemoPage.js";

const settled = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 1)); expect(ok()).toBe(true); };
const states = (p: { drawn: Told[] }) => p.drawn.map((d) => d.state);

describe("nothing is written before the engine has checked the signature", () => {
  it("only approve() says so, once, after its yes", () => {
    expect(DEMO_JS.match(/"signing"\)/g)).toHaveLength(1);
    const approve = DEMO_JS.slice(DEMO_JS.indexOf("async function approve("), DEMO_JS.indexOf("async function pay(")), yes = approve.indexOf("if (yes) {");
    expect(yes).toBeGreaterThan(0); expect(approve.indexOf('draw("signing")')).toBeGreaterThan(yes); expect(approve.indexOf('draw("signing")')).toBeLessThan(approve.indexOf("return pay(me, false)"));
    expect(approve.slice(0, yes)).toContain('a.status === 200 && a.json.status === "approved"');
  });
  it("the drawing waits through the passkey's window, and is told to sign with the engine's own hash, after /approve", async () => {
    const p = homeDemoPage(() => undefined, { drawing: true }); await p.press(); await p.press(); expect(new Set(states(p))).toEqual(new Set(["waiting"]));
    void p.press().catch(() => undefined); await settled(() => p.told.some(Boolean));
    const i = states(p).indexOf("signing"); expect(new Set(states(p).slice(0, i))).toEqual(new Set(["waiting"])); expect(p.drawn[i]!.after.at(-1)).toMatch(/\/P-1\/approve$/); expect(p.drawn[i]!.sha).toBe(SHA);
    // Paid by now, and still not called signed: the pen is writing. The word comes with the drawing.
    expect(p.shown()).not.toMatch(/\bSigned\b/); expect(p.button()).toBe(DEMO_COPY.busy); p.moment(); expect(p.say()).toMatch(/^Signed with/); expect(p.button()).toBe(DEMO_COPY.cheat);
  });
  const no: [string, (a: Ask) => Answer | undefined][] = [
    ["the engine refuses the signature", (a) => (a.path.endsWith("/approve") ? { status: 400, json: { error: "bad signature" } } : undefined)],
    ["no answer, and the terms say it is not approved", (a) => (a.path.endsWith("/approve") ? "lost" : undefined)],
    ["no answer to anything after the signature", (a) => (a.path.endsWith("/approve") || a.path.endsWith("/P-1/terms") ? (seen++ ? "lost" : undefined) : undefined)],
    ["an answer that says something else", (a) => (a.path.endsWith("/approve") ? { status: 200, json: { status: "pending" } } : undefined)],
  ];
  let seen = 0;
  it.each(no)("stays empty when %s", async (_n, on) => { seen = 0; const p = homeDemoPage(on, { drawing: true }); await p.sign(); expect(new Set(states(p))).toEqual(new Set(["waiting"])); expect(p.shown()).not.toMatch(/\bSigned with\b/); expect(p.told.filter(Boolean)).toHaveLength(0); });
  it("stays empty when the passkey's window is closed", async () => { const p = homeDemoPage(() => undefined, { drawing: true }); await p.press(); await p.press(); p.device.cancel = true; await p.press(); expect(p.state()).toBe("sign"); expect(new Set(states(p))).toEqual(new Set(["waiting"])); });
  it("is signed, and stays so, when the payment's answer is missing", async () => {
    const p = homeDemoPage((a) => (a.path.endsWith("/P-1/pay") ? "lost" : undefined), { drawing: true }); await p.sign(); expect(p.state()).toBe("error"); expect(states(p).slice(-2)).toEqual(["signing", "signed"]); expect(p.shown()).toMatch(/It was signed/);
  });
});

describe("the seal breaks on the engine's refusal alone", () => {
  const paid = async (cent?: Answer) => { const p = homeDemoPage((a) => (cent && a.path.endsWith("/pay") && (a.body?.terms as { amount?: string } | undefined)?.amount === "1850.01" ? cent : undefined), { drawing: true }); void p.sign().catch(() => undefined); await settled(() => p.told.some(Boolean)); p.moment(); expect(p.state()).toBe("paid"); return p; };
  it("shows the asked amount while it asks, not in the refusal's words; then the halves, then the words", async () => {
    const p = await paid(); void p.press().catch(() => undefined); expect(p.state()).toBe("cheating"); expect(p.amount()).toBe(euros(SIGNED.cents + 1)); expect(p.tryIt()).toBe(false);
    await settled(() => states(p).at(-1) === "refused"); expect(p.drawn.at(-1)).toMatchObject({ sha: SHA, asked: OTHER_SHA }); expect(p.state()).toBe("cheating"); expect(p.shown()).not.toContain("Refused");
    p.moment(); expect(p.state()).toBe("refused"); expect(p.say()).toMatch(/^Refused\. You signed €1,850\.00/); expect(p.tryIt()).toBe(true);
  });
  const odd: [string, Answer][] = [["lost", "lost"], ["paid once", { status: 200, json: { outcome: "paid_once", transfers_before: 1, transfers_after: 1 } }], ["refused, but a transfer more", { status: 200, json: { outcome: "refused", transfers_before: 1, transfers_after: 2, sent_sha256: OTHER_SHA } }], ["paid", PAID()], ["an error", { status: 500, json: { error: "x y" } }]];
  it.each(odd)("stays whole when the answer is: %s", async (_n, cent) => { const p = await paid(cent); await p.press(); expect(p.state()).toBe("paid"); expect(states(p)).not.toContain("refused"); expect(p.amount()).toBe(euros(SIGNED.cents)); });
});

describe("the words never hang on the drawing", () => {
  it("come at once where nothing is drawn", async () => { const p = homeDemoPage(() => undefined); await p.sign(); expect(p.state()).toBe("paid"); await p.press(); expect(p.state()).toBe("refused"); expect(p.button()).toBe(DEMO_COPY.again); });
  it("come by themselves when the drawing says nothing, and never after a new start", async () => {
    const p = homeDemoPage(() => undefined, { drawing: true }); void p.sign().catch(() => undefined); await settled(() => p.told.some(Boolean)); expect(p.state()).toBe("paying"); expect(p.late()).toEqual([6500]); expect(p.state()).toBe("paid");
    void p.press().catch(() => undefined); await settled(() => states(p).at(-1) === "refused"); expect(p.late()).toEqual([3000]); expect(p.state()).toBe("refused"); const old = p.place.word; await p.press(); expect(p.state()).toBe("idle"); old?.(); expect(p.state()).toBe("idle"); expect(states(p).at(-1)).toBe("waiting");
  });
});

// The file itself, with a graphics card that takes everything and draws nothing.
type Item = { up(): unknown; down(): void; paint(dt: number): boolean; print(on: boolean): void };
const card = () => new Proxy({}, { get: (_t, k) => (k === "isContextLost" ? () => false : k === "getParameter" ? () => 16384 : typeof k === "string" && /^[A-Z0-9_]+$/.test(k) ? 1 : () => ({})), set: () => true });
function stage(now: Partial<Told>) {
  const says: DrawingPlace = { now: { sha: SAMPLE_SHA256, asked: OTHER_SHA, signatures: "passkey,pq", state: "waiting", ...now }, told: null, due: true, word: null };
  const el = (over: object = {}) => ({ dataset: {} as Record<string, string>, style: {}, clientWidth: 700, clientHeight: 700, offsetLeft: -98, offsetTop: -98, hidden: false, width: 0, height: 0, append() {}, remove() {}, setAttribute() {}, addEventListener() {}, getContext: () => card(), ...over });
  const root = el({ seal: says }), box = el({ parentElement: el() }); let item: Item | null = null, reads = 0; const noop = class { observe() {} disconnect() {} };
  const kit = { add: (it: Item) => { item = it; Object.assign(it, { loop: { go() {} } }); return it; }, program: () => ({ p: {}, ready: () => true, u: () => ({}) }), drop() {}, guard() {}, follow: () => false, pointer: { x: 0, y: 0 }, ratio: () => 1 };
  const doc = { getElementById: (i: string) => (i === "demo" ? root : i === "d-seal" ? box : null), createElement: () => el(), documentElement: el() };
  const css = { matches: false, addEventListener() {} }, make = new Function("document", "matchMedia", "MutationObserver", "ResizeObserver", "innerWidth", "devicePixelRatio", "Path2D", "PurserMotion", `${SEAL_JS}; ${PLATE_JS.replace('"use strict";', "")}; return PurserPlate;`);
  make(doc, () => css, noop, noop, 1440, 1, class { addPath() {} }, { join: (g: (k: object) => unknown) => g(kit) }); expect(item).not.toBeNull();
  for (const k of ["clientWidth", "clientHeight", "offsetLeft", "offsetTop"] as const) for (const e of [box, (box as unknown as { parentElement: ReturnType<typeof el> }).parentElement]) { const v = e[k]; Object.defineProperty(e, k, { get: () => { reads++; return v; } }); }
  return { says, root, item: item!, reads: () => reads, run: (seconds: number, hz: number | "mixed") => {
    let more = true; if (hz !== "mixed") { for (let i = 0; i < Math.round(seconds * hz); i++) more = item!.paint(1 / hz); return more; }
    // A screen that changes its rate by itself: two beats of 120, one of 60, one of 40.
    for (let t = 0, i = 0; t < seconds - 1e-9;) { const g = Math.min(seconds - t, [1 / 120, 1 / 120, 1 / 60, 1 / 40][i++ % 4]!); more = item!.paint(g); t += g; } return more;
  } };
}
const signing = (sha = SHA): Told => ({ sha, signatures: "passkey,pq", state: "signing", asked: OTHER_SHA });

describe("the drawing on the page", () => {
  it.each([60, 120, 240, "mixed"] as const)("tells its moment by elapsed time, not by frames (%s a second)", (hz) => {
    const s = stage({}); expect(s.item.up()).toBe(true); s.run(.5, hz); let said = 0; s.says.word = () => { said++; }; s.says.told!(signing()); expect(s.says.due).toBe(false);
    s.run(4.8, hz); expect(said).toBe(0); s.run(.2, hz); expect(said).toBe(1); s.says.told!({ ...signing(), state: "signed" }); expect(s.says.due).toBe(true); s.run(1, hz); expect(said).toBe(1); expect(s.run(1 / 60, hz)).toBe(false); // written: no frame more
    s.says.told!({ ...signing(), state: "refused" }); expect(s.says.due).toBe(false); s.run(1.2, hz); expect(said).toBe(1); s.run(.2, hz); expect(said).toBe(2);
  });
  it("signed says nothing new while the pen writes, and a page that opens on a signed payment has no pen to wait for", () => {
    const s = stage({}); s.item.up(); s.run(.1, 60); s.says.told!(signing()); s.run(1, 60); s.says.told!({ ...signing(), state: "signed" }); expect(s.says.due).toBe(false); s.run(4.2, 60); expect(s.says.due).toBe(true);
    const o = stage({ state: "signed" }); o.item.up(); expect(o.says.due).toBe(true); expect(o.run(.1, 60)).toBe(false);
  });
  it("a lost drawing gives the page its word at once, and the still comes back", () => { const s = stage({}); s.item.up(); s.run(.1, 60); expect(s.root.dataset.live).toBe("1"); let said = 0; s.says.word = () => { said++; }; s.says.told!(signing()); s.item.down(); expect(said).toBe(1); expect(s.says.told).toBeNull(); expect(s.root.dataset.live).toBeUndefined(); });
  it("asks for no layout in a frame", () => { const s = stage({}); s.item.up(); const before = s.reads(); s.says.told!(signing()); s.run(6, 60); expect(s.reads()).toBe(before); expect(PLATE_JS).not.toMatch(/getBoundingClientRect|getComputedStyle|innerText|textContent/); });
  it("keeps the site's rules for a moving drawing: it joins the motion file, and has no clock or frames of its own", () => { expect(PLATE_JS).toContain("PurserMotion.join(main)"); expect(PLATE_JS).not.toMatch(/requestAnimationFrame|setInterval|setTimeout|performance\.now|Date\b/); });
});

describe("what is drawn", () => {
  it("has no words, no supplier, no date, no amount and no invoice number: only lines from the fingerprint", () => {
    const all = PLATE_JS.toLowerCase(); for (const w of [SIGNED.vendor, SIGNED.vendor.split(" ")[0]!, SIGNED.no, SIGNED.due, SIGNED.dueLong, "test money", "1,850", "1850", "gmbh", "airwallex"]) expect(all, w).not.toContain(w.toLowerCase());
    expect(PLATE_JS).not.toMatch(/fillText|strokeText|measureText|\.font\b|micro\(/); expect(DEMO_JS).not.toMatch(/\.micro\(|askedText/);
  });
  it("is the site's own seal: the same wave, and every line from PurserSeal.rings", () => {
    const plain = (g: string) => g.replace(/\/\/.*$/gm, "").replace(/\s+/g, ""); expect(plain(PLATE_WAVE_GLSL)).toBe(plain(SEAL_WAVE_GLSL)); expect(PLATE_JS).toContain("PurserSeal.rings(PurserSeal.bytes(sha), sig)"); expect(PLATE_JS).not.toMatch(/crypto|digest/);
    const { S, P } = new Function("matchMedia", "document", `${SEAL_JS}; ${PLATE_JS.replace('"use strict";', "")}; return { S: PurserSeal, P: PurserPlate.Plate };`)(() => ({ matches: false }), { documentElement: { dataset: {} } }) as { S: { bytes(h: string): number[]; rings(h: number[], w: string): { lines: number; ink: string; r: number }[] }; P: { rowsOf(a: string, b: string | null, s: string): { rows: Float32Array; count: number } } };
    for (const w of ["ab", "a", "b"]) { const { rows, count } = P.rowsOf(SHA, null, w), g = S.rings(S.bytes(SHA), w); expect(count).toBe(g.reduce((n, x) => n + x.lines, 0)); expect(new Set(Array.from({ length: count }, (_, i) => rows[i * 20 + 17]))).toEqual(new Set(g.map((x) => (x.ink === "a" ? 0 : 1)))); }
  });
  it("closes without a seam at the top, and without ink the asked line is the same empty ring as every other", () => {
    const { cutVs, cutFs, litFs } = PLATE_SHADERS; expect(cutVs).toContain("smoothstep(0., .05, near) * smoothstep(0., .05, 1. - near)"); // both ends of a pass fade
    expect(cutVs).toMatch(/r = mix\(r, mix\(open\(a\.x \+ g\.z \* a\.y \* \.92\), open\(d\.x \+ wave\(d, e, t, g\.x\)\), on\), m\)/); // "Start again" leaves no grey waves
    expect(cutFs).toContain("uniform float px, side, layer, size, ext, dark, wet;"); expect(litFs).not.toMatch(/wetA|wetB/); // the shine belongs to the pass, not to a place on the clock
    for (const g of Object.values(PLATE_SHADERS)) for (const [, from, to] of g.matchAll(/smoothstep\((-?[\d.]+), (-?[\d.]+),/g)) expect(Number(from), g.slice(0, 40)).toBeLessThan(Number(to)); // the other way round is undefined
  });
  it("the ring goes the way of the last pass: clockwise with a passkey alone, back with a second key", () => { expect(PLATE_SHADERS.litFs).toContain("(enam - (ahead > .5 ? an : 1. - an))"); expect(PLATE_JS).toContain('p.ahead = which() === "a" ? 1 : 0;'); });
  it("has room for the button in its middle at every width of a desktop's stage", () => {
    const num = (re: RegExp, t: string) => { const m = re.exec(t); expect(m, String(re)).not.toBeNull(); return m!.slice(1).map(Number); };
    const [hub] = num(/g\.hub = small \? [\d.]+ : ([\d.]+);/, PLATE_JS), [R] = num(/g\.R = w \* \(small \? [\d.]+ : ([\d.]+)\)/, PLATE_JS), wide = DEMO_CSS.slice(0, DEMO_CSS.indexOf("@media (max-width: 1180px) {\n  .pay"));
    const [top] = num(/\.go \{[^}]*top: ([\d.]+)cqw/, wide), [h0, h1, h2, p0, p1, p2, p3, f0, f1, f2] = num(/\.go \.btn \{ height: clamp\((\d+)px, ([\d.]+)cqw, (\d+)px\); padding: 0 clamp\((\d+)px, ([\d.]+)cqw - (\d+)px, (\d+)px\); font-size: clamp\((\d+)px, ([\d.]+)cqw, (\d+)px\)/, wide), clamp = (a: number, v: number, b: number) => Math.max(a, Math.min(b, v));
    for (let w = 560; w <= 806; w += 6) { // the widest line, "Sign with passkey" with its mark, is 10.5 times its letter's size
      const cq = w / 100, h = clamp(h0!, h1! * cq, h2!), half = clamp(p0!, p1! * cq - p2!, p3!) + 5.25 * clamp(f0!, f1! * cq, f2!), low = top! * cq + h - w / 2, rx = hub! * R! * w, ry = rx * Math.cos(.34);
      expect(rx * Math.sqrt(1 - (low / ry) ** 2) - half, `${w} px`).toBeGreaterThan(4); expect(h).toBeGreaterThanOrEqual(44);
    }
  });
  it("gives the graphics card floats, and leaves no statement behind a comment", () => {
    expect([glslFloat(11), glslFloat(1.1), glslFloat(0)]).toEqual(["11.0", "1.1", "0.0"]); expect(() => glslFloat(NaN)).toThrow();
    for (const s of Object.values(PLATE_SHADERS)) { expect(s.startsWith("#version 300 es")).toBe(true); expect(s).not.toMatch(/\/\*(BREAK|FORM|G)\*\/|undefined|NaN|\$\{/); for (const line of s.split("\n")) { const c = line.indexOf("//"); if (c >= 0) expect(line.slice(c), line).not.toMatch(/[;{}]\s*$/); } }
  });
});

describe("how the page has it", () => {
  it("loads it by its hash, which Home's policy names; it reaches nothing and keeps nothing", () => {
    expect(HOME_PAGE).toContain(`<script src="/assets/${PLATE_FILE}?v=${ASSET_VERSIONS[PLATE_FILE]}" integrity="${PLATE_SRI}" crossorigin="anonymous" defer></script>`); expect(HOME_CSP).toContain(`'${PLATE_SRI}'`);
    expect(createHash("sha256").update(PLATE_BODY).digest("hex").slice(0, 12)).toBe(ASSET_VERSIONS[PLATE_FILE]); expect(LOGOS[PLATE_FILE]!.body.equals(PLATE_BODY)).toBe(true);
    expect(PLATE_JS).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|innerHTML|https?:|import\(|eval\(|new Function|credentials/);
  });
  it("has a still for each state, theme and width, and shows no signed one before the page says so", () => {
    expect(PLATE_STILLS).toHaveLength(28); for (const { file } of PLATE_STILLS) { const b = LOGOS[file]!.body; expect(b.toString("latin1", 8, 12)).toBe("WEBP"); expect(b.length).toBeLessThan(150_001); expect(createHash("sha256").update(b).digest("hex").slice(0, 12)).toBe(ASSET_VERSIONS[file]); expect(PLATE_CSS).toContain(`/assets/${file}?v=`); }
    expect(PLATE_CSS).toMatch(/\.d-stage::before \{[^}]*var\(--s-waiting\)/); expect(demoHtml()).not.toMatch(/data-(seal|live|keys)/); expect(demoHtml()).toContain(`aria-label="${DEMO_COPY.seal.waiting}"`);
  });
});
