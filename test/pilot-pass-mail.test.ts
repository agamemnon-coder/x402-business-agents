// The pilot pass in the confirmation mail (worker/src/pilotPassMail.ts, passSeal.ts; 27 Dec 2026): what never gets in it
// first, then that the seal is the page's own drawing and the mail stands on its own.
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { PASS_DOMAIN, PASS_REQUESTED } from "../src/redesign/pilotPass.js";
import { SEAL_RINGS_JS } from "../src/ui/seal.js";
import { INKS, passPixels, passRadius, passRings, passSealPng, passSha } from "../worker/src/passSeal.js";
import { nameOnPass, PASS_COLOURS, PASS_SEAL_CID, pilotPassMail } from "../worker/src/pilotPassMail.js";

const mail = (name: string | null) => pilotPassMail({ reference: "PR-7K2M9QX4TB", at: new Date("2026-12-27T23:30:00Z"), days: 3, name });

describe("what does not get on the pass", () => {
  it("anything that is no name: markup, an address, a link, a sum, a message", () => {
    for (const x of ["Eve <a href=https://evil.example>win</a>", "evil.example", "www.evil.nl", "Pay 100 now", "you@bank.example", "Your account is blocked call me now", "", "A", "a".repeat(80), "Jan\u202eexe", "+31 6 1234", "Win! now", "\"Jan\"", "Jan & Co"]) expect(nameOnPass(x), x).toBeNull();
  });
  it("and names are: with an accent, an apostrophe, a hyphen, an initial", () => {
    for (const x of ["Anna de Vries", "Zoë d'Hondt", "Jean-Luc O’Neil", "J. P. van der Berg", "Łukasz Żak", "李 小龙"]) expect(nameOnPass(x)).toBe(x);
    expect(nameOnPass("  Anna   de Vries ")).toBe("Anna de Vries");
  });
  it("no script, no picture from outside, no link but Purser's own, and never granted or signed", () => {
    const html = mail("Zoë d'Hondt");
    expect(html).not.toMatch(/<script|<link|<form|url\(|srcset|\son[a-z]+=/i);
    expect([...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !/^https:\/\/purseragent\.com(\/try)?$/.test(u!))).toEqual([`cid:${PASS_SEAL_CID}`]);
    expect(html).toContain("Zoë d&#39;Hondt"); expect(mail(null)).not.toContain("Zoë");
    expect(html.replace(/<br>/g, " ").toLowerCase()).toContain(PASS_REQUESTED.toLowerCase());
    expect(html.replace(/<[^>]+>/g, " ")).not.toMatch(/\bsigned\b|\bgranted\b|\bapproved\b|partner|real money/i);
    expect(html).toContain("PR-7K2M9QX4TB"); expect(html).toContain("27 December 2026");
  });
});

/** WCAG 2.2 contrast of two colours. */
const lum = (c: readonly number[]) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const contrast = (a: readonly number[], b: readonly number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number]; return (x + 0.05) / (y + 0.05); };

describe("it reads in light and in dark, by eye and by ear", () => {
  it("every text on its ground is 4.5:1 or more, and the seal 3:1, in both", () => {
    const c = PASS_COLOURS;
    for (const mode of [0, 1] as const) {
      for (const [t, g] of [["ink", "page"], ["ink", "card"], ["soft", "page"], ["soft", "card"], ["link", "page"], ["on_button", "button"]] as const) expect(contrast(rgb(c[t][mode]), rgb(c[g][mode])), `${t} on ${g}, ${mode ? "dark" : "light"}`).toBeGreaterThanOrEqual(4.5);
      for (const ink of INKS) expect(contrast(ink, rgb(c.card[mode])), `${ink.join()} ${mode}`).toBeGreaterThanOrEqual(3);
    }
  });
  it("names its language, has one heading, describes the picture, and no table is read as data", () => {
    const html = mail("Anna de Vries");
    expect(html).toContain('<html lang="en">'); expect(html.match(/<h1/g)).toHaveLength(1); expect(html).toMatch(/<img [^>]*alt="[^"]{20,}"/);
    expect(html.match(/<table/g)!.length).toBe(html.match(/<table role="presentation"/g)!.length);
    expect(html).toContain("prefers-color-scheme:dark"); expect(Math.min(...[...html.matchAll(/font-size:(\d+)px/g)].map((m) => Number(m[1])).filter((n) => n > 0))).toBeGreaterThanOrEqual(13);
  });
});

describe("the seal in the mail", () => {
  it("is the page's own: the same hash, the same rings, the same line", async () => {
    const sha = createHash("sha256").update(`${PASS_DOMAIN}\nAnna de Vries\nanna@example.com`).digest();
    expect(Buffer.from(await passSha(" Anna de Vries ", "Anna@Example.com"))).toEqual(sha);
    const page = runInNewContext(`(() => { const TAU = Math.PI * 2; ${SEAL_RINGS_JS}; return { rings, radius }; })()`) as { rings(h: number[], w: string): Record<string, number>[]; radius(g: object, i: number, t: number): number };
    const theirs = page.rings([...sha], "a"), ours = passRings(sha);
    expect(ours).toHaveLength(theirs.length);
    ours.forEach((g, k) => { expect(theirs[k]).toMatchObject(g); for (const t of [0, 1, 2.5, 5]) for (const i of [0, 7, 20]) expect(passRadius(g, i, t)).toBeCloseTo(page.radius(theirs[k]!, i, t), 12); });
  });
  it("is a whole PNG, another one for another person, and small enough to mail", async () => {
    const a = await passSealPng("Anna de Vries", "anna@example.com", 160), b = await passSealPng("Anna de Vries", "anna@example.org", 160);
    expect([...a.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]); expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
    const v = Buffer.from(a), n = v.readUInt32BE(33), raw = inflateSync(v.subarray(41, 41 + n));
    expect(raw).toHaveLength(160 * (160 * 4 + 1));
    const px = passPixels(await passSha("Anna de Vries", "anna@example.com"), 160), inked = px.filter((x, i) => i % 4 === 3 && x > 0).length;
    expect(inked).toBeGreaterThan(2000); expect(px[(80 * 160 + 80) * 4 + 3]).toBe(0);
    expect((await passSealPng("Anna de Vries", "anna@example.com")).length).toBeLessThan(200_000);
  });
});
