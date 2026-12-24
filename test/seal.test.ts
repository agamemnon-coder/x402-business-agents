// The seal and the payment note (src/ui/seal.ts, 21 Dec 2026): the drawing is a pure function of the payment's hash, the
// note says only what a proof file shows, and always that it is test money.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { NOTE_CHECK, NOTE_SANDBOX, SEAL_CSS, SEAL_JS, type NoteFields } from "../src/ui/seal.js";

interface Ring { ink: "a" | "b"; r: number; amp: number; n: number; p: number; pa: number; lines: number; tw: number; ph: number }
interface Pure { bytes(h: unknown): number[] | null; families(s: string): string; rings(h: number[], w: string): Ring[]; radius(g: Ring, i: number, t: number): number; micro(f: Partial<NoteFields>): string; noteSvg(f: NoteFields): string }
// The module as a page runs it, without a page: loading it and drawing the pure parts touch no document.
const S = new Function(`${SEAL_JS}; return PurserSeal;`)() as Pure;

const sha = (cents: number) => createHash("sha256").update(JSON.stringify({ amount: cents, payee: "Bergtex Textil GmbH", iban: "DE89370400440532013000" })).digest("hex");
const lines = (hex: string, which = "ab") => S.rings(S.bytes(hex)!, which).flatMap((g) => [0, 1, 2.5, 4].map((t) => S.radius(g, 3, t).toFixed(6))).join(" ");
const NOTE: NoteFields = { sha: sha(185000), signatures: "passkey,pq", amount: "€1,850.00", payee: "Bergtex Textil GmbH", invoice: "BTX-2026-21", due: "8 January 2027", account: "3000", at: "21 December 2026, 21:44" };

describe("the seal is drawn from the payment's hash and nothing else", () => {
  it("the same terms give the same drawing, one cent more gives another", () => {
    expect(lines(sha(185000))).toBe(lines(sha(185000)));
    expect(lines(sha(185001))).not.toBe(lines(sha(185000)));
    const seen = new Set(Array.from({ length: 300 }, (_, i) => lines(sha(185000 + i))));
    expect(seen.size).toBe(300);
  });
  it("every line closes on itself: no seam at angle 0", () => {
    for (let c = 0; c < 40; c++) for (const g of S.rings(S.bytes(sha(c))!, "ab")) {
      for (const f of [g.n, g.p, g.lines]) expect(Number.isInteger(f)).toBe(true);
      for (let i = 0; i < g.lines; i++) expect(S.radius(g, i, Math.PI * 2)).toBeCloseTo(S.radius(g, i, 0), 9);
    }
  });
  it("stays inside its own circle and leaves the middle free for the words", () => {
    for (let c = 0; c < 60; c++) for (const g of S.rings(S.bytes(sha(c))!, "ab")) for (let t = 0; t < 6.28; t += .05) for (const i of [0, 7, 15]) {
      const r = S.radius(g, i, t); expect(r).toBeGreaterThan(.4); expect(r).toBeLessThan(1.02);
    }
  });
  it("draws one family for one signature, two for two, and never a second for a passkey alone", () => {
    expect([S.families("passkey"), S.families("passkey,pq"), S.families(""), S.families("nonsense")]).toEqual(["a", "ab", "a", "a"]);
    const inks = (w: string) => [...new Set(S.rings(S.bytes(NOTE.sha)!, w).map((g) => g.ink))].join("");
    expect([inks("a"), inks("b"), inks("ab")]).toEqual(["a", "b", "ab"]);
  });
  it("draws nothing for what is not a SHA-256", () => {
    for (const bad of [undefined, null, "", "abc", `${NOTE.sha}0`, NOTE.sha.toUpperCase(), { toString: () => "x" }]) expect(S.bytes(bad)).toBeNull();
    expect(S.noteSvg({ ...NOTE, sha: "not a hash" })).toBe("");
  });
});

describe("the empty rings of a payment nobody signed", () => {
  const blanks = (R: number, lines = 108) => {
    const src = /const strokeBlanks = (.*);$/m.exec(SEAL_JS)![1]!, at = /const BLANK = (\[[^\]]*\]);/.exec(SEAL_JS)![1]!, drawn: number[] = [];
    const g = { save() {}, restore() {}, beginPath() {}, stroke() {}, lineWidth: 0, arc: (_x: number, _y: number, r: number) => { drawn.push(r); } };
    (new Function("BLANK", "TAU", `return ${src}`) as (b: number[], t: number) => (...a: unknown[]) => void)(JSON.parse(at.replace(/(\[|,\s*)\./g, "$10.")) as number[], Math.PI * 2)(g, lines, 0, 0, R, {});
    return { drawn, width: g.lineWidth };
  };
  it("on Home's size and above: one for every four lines of the seal, from .43 to .985 of its radius, 0.9 wide", () => {
    expect(S.rings(S.bytes(NOTE.sha)!, "ab").reduce((n, r) => n + r.lines, 0)).toBe(108);
    for (const R of [125, 156, 240, 420]) {
      const b = blanks(R);
      expect(b.drawn).toEqual(Array.from({ length: 27 }, (_, k) => R * (.43 + (.985 - .43) * k / 26)));
      expect(b.width).toBe(.9);
    }
  });
  it("with one of two signatures recorded, only the left half is engraved; without that word a waiting seal is plain", () => {
    const line = SEAL_JS.split("\n").find((l) => l.includes("strokeBlanks(g, rings(sha, which)"))!;
    expect(line).toContain("if (!o.part) { plain(); return; } half(g, true, plain); half(g, false,");
  });
  it("a small one, as beside a payment in the portal, carries only as many as stay 2.6 px apart", () => {
    for (const R of [28, 40, 60, 100]) { const { drawn } = blanks(R); expect(drawn.length).toBeGreaterThanOrEqual(4); expect(drawn[1]! - drawn[0]!).toBeGreaterThanOrEqual(2.6); }
  });
});

describe("the note", () => {
  const svg = S.noteSvg(NOTE), text = [...svg.matchAll(/<text(?! font-size="8\.2")[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]!.replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n))));
  it("says the amount, the payee, the invoice, four digits of the account, the signatures, the time and the fingerprint", () => {
    expect(text).toEqual(["Purser", NOTE.sha.slice(0, 12).toUpperCase().replace(/(.{4})(?=.)/g, "$1 "), "€1,850.00", "to Bergtex Textil GmbH", "Invoice BTX-2026-21, due 8 January 2027, account ending 3000", "Signed with a passkey and a post-quantum key", "21 December 2026, 21:44", NOTE_SANDBOX, NOTE_CHECK]);
  });
  it("names only the signatures it is given, and never Face ID: a proof file does not show which way the device asked", () => {
    expect(S.noteSvg({ ...NOTE, signatures: "passkey" })).toContain(">Signed with a passkey<");
    expect(S.noteSvg({ ...NOTE, signatures: "passkey" })).not.toContain("post-quantum");
    expect(S.noteSvg({ ...NOTE, signatures: "pq-passkey" })).toContain(">Signed with a post-quantum passkey<");
    expect(SEAL_JS.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "")).not.toMatch(/Face ID|quantum-(proof|safe)/i);
  });
  it("always says it is test money, whatever the caller passes", () => {
    expect(S.noteSvg({ ...NOTE, sandbox: false, live: true } as unknown as NoteFields)).toContain(NOTE_SANDBOX);
    expect(NOTE_SANDBOX).toBe("Sandbox. Test money, not legal tender.");
  });
  it("shows no more of an account than four characters", () => {
    const whole = S.noteSvg({ ...NOTE, account: "DE89370400440532013000" });
    expect(whole).not.toContain("DE89"); expect(whole).not.toContain("account ending");
  });
  it("a supplier's name is text, never markup, also in the SVG", () => {
    const odd = S.noteSvg({ ...NOTE, payee: `<script>alert(1)</script>"'&` });
    expect(odd).not.toMatch(/<script|alert\(1\)<\/script/i); expect(odd).toContain("&#60;script&#62;");
  });
  it("another cent gives another note", () => { expect(S.noteSvg({ ...NOTE, sha: sha(185001) })).not.toBe(svg); });
  it("the microprint is the payment's own terms", () => { expect(S.micro(NOTE)).toBe("BERGTEX TEXTIL GMBH  €1,850.00  BTX-2026-21  DUE 8 JANUARY 2027  TEST MONEY"); });
});

describe("the module keeps to itself", () => {
  it("asks for nothing, keeps nothing and writes no markup into a page", () => {
    expect(SEAL_JS).not.toMatch(/fetch\(|XMLHttpRequest|localStorage|sessionStorage|innerHTML|insertAdjacentHTML|document\.write|import\(|https?:\/\/(?!www\.w3\.org)/);
    expect(SEAL_CSS).not.toMatch(/url\(/);
  });
  it("repaints nothing while the light moves: only opacity and transform change", () => {
    const shine = /const shift = [\s\S]*?\n/.exec(SEAL_JS)![0];
    expect(shine).toMatch(/style\.transform/); expect(shine).toMatch(/style\.opacity/); expect(shine).not.toMatch(/getContext|drawImage|stroke|fill/);
    expect(SEAL_JS).toContain("if (still() || ties() || typeof IntersectionObserver");
  });
  it("says how to check it: the site's own line, or the page's in its place", () => {
    const own = "Its proof file is on this payment's page";
    expect(S.noteSvg(NOTE)).toContain(NOTE_CHECK);
    const other = S.noteSvg({ ...NOTE, check: own });
    expect(other).toContain(own.replaceAll("'", "&#39;")); expect(other).not.toContain(NOTE_CHECK); expect(other).toContain(NOTE_SANDBOX);
  });
});

describe("its inks", () => {
  const src = /const inks = (.*);$/m.exec(SEAL_JS)![1]!;
  const inks = (theme: string | undefined, night: boolean) => (new Function("document", "matchMedia", "DARK", "LIGHT", `return ${src}`) as (...a: unknown[]) => (el?: unknown) => string)({ documentElement: { dataset: { theme } } }, () => ({ matches: night }), "dark", "light");
  const under = (theme: string) => ({ closest: (q: string) => (q === "[data-theme]" ? { dataset: { theme } } : null) }), bare = { closest: () => null };
  it("follow the nearest ground: a seal on a night band of a day page is drawn in night inks", () => {
    expect([inks("light", false)(under("dark")), inks("dark", true)(under("light"))]).toEqual(["dark", "light"]);
  });
  it("follow the page, then the system, where nothing nearer says so", () => {
    expect([inks("dark", false)(bare), inks("light", true)(bare), inks(undefined, true)(bare), inks(undefined, false)(), inks("dark", false)()]).toEqual(["dark", "light", "dark", "light", "dark"]);
  });
  it("reach the drawing with the element it is drawn in", () => {
    expect(SEAL_JS.match(/\bI = inks\((\w*)\)/g)).toEqual(["I = inks(el)", "I = inks(el)", "I = inks()"]);
  });
  it("write the note's serial number in ink: red is only for refused", () => {
    expect(S.noteSvg(NOTE)).not.toMatch(/#c42f08|#ff7a52/i);
    expect(SEAL_JS).not.toContain("serial");
  });
});
