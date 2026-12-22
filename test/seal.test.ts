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
    expect(SEAL_JS).toContain("if (still() || typeof IntersectionObserver");
  });
  it("says how to check it: the site's own line, or the page's in its place", () => {
    const own = "Its proof file is on this payment's page";
    expect(S.noteSvg(NOTE)).toContain(NOTE_CHECK);
    const other = S.noteSvg({ ...NOTE, check: own });
    expect(other).toContain(own.replace("'", "&#39;")); expect(other).not.toContain(NOTE_CHECK); expect(other).toContain(NOTE_SANDBOX);
  });
});
