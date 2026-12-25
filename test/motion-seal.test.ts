// Home's motion (src/ui/sealMotion.ts, 21 Dec 2026): the moving seal is the drawn seal, not a second one that can drift; the
// page loads it by its hash; and it can never show an engraved seal for a payment nobody signed.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { HOME_CSP, HOME_PAGE, LOGOS } from "../src/servers/dashboard.js";
import { ASSET_VERSIONS } from "../src/ui/assetVersions.js";
import { MOTION_BODY, MOTION_FILE, MOTION_JS, MOTION_SRI, SEAL_WAVE_GLSL } from "../src/ui/sealMotion.js";
import { SEAL_JS } from "../src/ui/seal.js";

interface Ring { ink: string; r: number; amp: number; n: number; p: number; pa: number; lines: number; tw: number; ph: number }
const { S, M } = new Function(`${SEAL_JS}; ${MOTION_JS.replace('"use strict";', "")}; return { S: PurserSeal, M: PurserMotion };`)() as {
  S: { bytes(h: string): number[]; rings(h: number[], w: string): Ring[]; radius(g: Ring, i: number, t: number): number };
  M: { rowsOf(sha: string, asked: string | null, which: string): { rows: Float32Array; count: number } };
};
const sha = (x: string) => createHash("sha256").update(x).digest("hex"), TAU = Math.PI * 2;
const row = (rows: Float32Array, n: number) => [...rows.slice(n * 20, n * 20 + 20)];
const key = (v: number[]) => v.map((x) => Math.fround(x).toFixed(5)).join();

describe("the moving seal is the drawn seal", () => {
  const nums = (g: Ring) => [g.r, g.amp, g.n, g.p, g.pa, g.tw, g.ph, 0];
  it.each(["passkey terms", "one cent more", "a third payment", "x"])("has the families PurserSeal.rings gives, for the signed and the asked terms (%s)", (name) => {
    for (const which of ["a", "b", "ab"]) {
      const h = S.rings(S.bytes(sha(name)), which), x = S.rings(S.bytes(sha(`${name}+1`)), which), { rows, count } = M.rowsOf(sha(name), sha(`${name}+1`), which);
      expect(count).toBe(h.reduce((n, g) => n + g.lines, 0));
      const want = h.flatMap((g, k) => Array.from({ length: g.lines }, (_, i) => key([...nums(g), ...nums(x[k]!), i / g.lines * TAU, g.ink === "a" ? 0 : 1]))).sort();
      expect(Array.from({ length: count }, (_, n) => key(row(rows, n).slice(0, 18))).sort()).toEqual(want);
    }
  });
  it("a passkey alone draws no line of the post-quantum key's family", () => {
    const { rows, count } = M.rowsOf(sha("solo"), null, "a"); expect(new Set(Array.from({ length: count }, (_, n) => row(rows, n)[17]))).toEqual(new Set([0]));
  });
  it("the graphics card's wave is PurserSeal.radius, to the last term", () => {
    // The shader's one expression, read as script: GLSL's names for the maths, its floats and its vector fields.
    const body = /return ([^;]+);/.exec(SEAL_WAVE_GLSL)![1]!.replace(/\b(sin|cos|floor)\b/g, "Math.$1").replace(/(\d)\.(?!\d)/g, "$1");
    const wave = new Function("A", "B", "t", "f", `return ${body}`) as (A: object, B: object, t: number, f: number) => number;
    for (const name of ["a", "b", "c", "d"]) for (const g of S.rings(S.bytes(sha(name)), "ab")) for (const i of [0, 3, 11]) for (const t of [0, .7, 2.9, 5.5]) {
      expect(g.r + wave({ x: g.r, y: g.amp, z: g.n, w: g.p }, { x: g.pa, y: g.tw, z: g.ph }, t, i / g.lines * TAU)).toBeCloseTo(S.radius(g, i, t), 9);
    }
  });
  it("inks a line only where it was engraved: no shader statement is lost behind a comment", () => {
    const shaders = JSON.parse(/SHADERS = (\{.*?\});\n/.exec(MOTION_JS)![1]!) as Record<string, string[]>, fs = shaders.seal![1]!;
    expect(fs).toMatch(/\n {2}float on = max\(clamp\(w, 0\., 1\.\), unw > 0\. \? 1\. : 0\.\); k = mix\(blank, k, on\);\n/);
    for (const s of Object.values(shaders).flat()) for (const line of s.split("\n")) { const c = line.indexOf("//"); if (c >= 0) expect(line.slice(c), line).not.toMatch(/[;{}]\s*$|\w \+?= \w/); }
  });
  it("reads no hash itself: the families come from PurserSeal", () => {
    expect(MOTION_JS).toContain("S.rings("); expect(MOTION_JS).not.toMatch(/% ?6\b|\/ ?255 ?\*|parseInt\([^)]*\), ?16\)[^/]*%/); expect(MOTION_JS).not.toMatch(/crypto|digest/);
  });
});

describe("how the page loads it", () => {
  it("one file of this site, by its hash; the policy names the hash and no address", () => {
    const tag = /<script src="([^"]+)" integrity="([^"]+)" crossorigin="anonymous" defer><\/script>/.exec(HOME_PAGE)!; expect(HOME_PAGE.match(/<script[^>]+src=/g)).toHaveLength(3) /* 22 Dec 2026: and the hero's seal (test/plate.test.ts), and the four scenes' file (test/rail-scenes.test.ts) */;
    expect(tag[1]).toBe(`/assets/${MOTION_FILE}?v=${ASSET_VERSIONS[MOTION_FILE]}`); expect(tag[2]).toBe(MOTION_SRI);
    expect(MOTION_SRI).toBe(`sha256-${createHash("sha256").update(LOGOS[MOTION_FILE]!.body).digest("base64")}`);
    expect(createHash("sha256").update(MOTION_BODY).digest("hex").slice(0, 12)).toBe(ASSET_VERSIONS[MOTION_FILE]);
    const src = /script-src ([^;]+)/.exec(HOME_CSP)![1]!.split(" "); expect(src).toHaveLength(4); for (const s of src) expect(s).toMatch(/^'sha256-[A-Za-z0-9+/=]+'$/); expect(src).toContain(`'${MOTION_SRI}'`);
  });
  it("sends nothing, keeps nothing, writes no markup and names no other site", () => {
    expect(MOTION_JS).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB|innerHTML|insertAdjacentHTML|https?:|import\(|eval\(|credentials/);
  });
  it("stands aside for reduced motion, data saver, a hidden tab and print, and keeps at most two drawings", () => {
    for (const w of ["prefers-reduced-motion: reduce", "saveData", "document.hidden", "beforeprint", "webglcontextlost", "MOST = 2"]) expect(MOTION_JS).toContain(w);
  });
});

describe("the flat seal", () => {
  it("a payment nobody signed is drawn as empty rings, with no pattern and no words of the seal", () => {
    // A recording 2D context: waiting may only draw circles.
    const calls: string[] = [], g = new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 5 }) : k === "createConicGradient" ? () => ({ addColorStop() {} }) : () => { calls.push(String(k)); }), set: () => true });
    const el = () => { const e: Record<string, unknown> = { style: {}, clientWidth: 600, clientHeight: 600, setAttribute() {}, append() {}, prepend() {}, remove() {}, getContext: () => g, dataset: {} }; return e; };
    const doc = { createElement: el, documentElement: { dataset: {} } }, noop = class { observe() {} disconnect() {} };
    const make = new Function("document", "matchMedia", "MutationObserver", "devicePixelRatio", `${SEAL_JS}; return PurserSeal;`) as (...a: unknown[]) => { seal(el: unknown, o: object): { set(o: object): void } };
    const P = make(doc, () => ({ matches: true, addEventListener() {}, removeEventListener() {} }), noop, 1);
    const box = P.seal(el(), { sha: sha("terms"), signatures: "passkey,pq", state: "waiting", text: "BERGTEX" });
    expect(calls.filter((c) => c === "arc")).toHaveLength(27); expect(calls).not.toContain("lineTo"); expect(calls).not.toContain("fillText"); expect(calls).not.toContain("drawImage");
    calls.length = 0; box.set({ state: "signed" }); expect(calls).toContain("lineTo"); expect(calls).toContain("fillText");
  });
});
