// Home's first screen, its month and its one-cent section (24 Dec 2026): src/redesign/homePaper.ts and src/ui/paper.ts.
// No network, no browser: what is served, what it says, and what the script may never do.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PAPER_BIG, PAPER_BILLS, PAPER_COPY, PAPER_CSS, PAPER_LIMIT, PAPER_MONTH, PAPER_REC, centHtml, monthHtml, paperEuros, paperHeight, paperHtml } from "../src/redesign/homePaper.js";
import { HOME_CSP, HOME_PAGE, LOGOS, NL_CSP, NL_PAGE } from "../src/servers/dashboard.js";
import { ASSET_VERSIONS } from "../src/ui/assetVersions.js";
import { PAPER_BODY, PAPER_FILE, PAPER_JS, PAPER_SRI, PEN_STILL, paperTag } from "../src/ui/paper.js";

const LANGS = ["en", "nl"] as const;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex").slice(0, 12);

describe("the example month", () => {
  it("is a committed record that says it is made up, and the page's count is the record's", () => {
    const rec = JSON.parse(readFileSync(new URL(`../${PAPER_REC}`, import.meta.url), "utf8")) as { what: string; limit: string; bills: { amount: string }[]; more_amounts: string[] };
    expect(rec.what).toMatch(/made-up example/);
    const all = [...rec.bills.map((b) => b.amount), ...rec.more_amounts].map(Number), above = all.filter((a) => a > Number(rec.limit)).length;
    expect([all.length, above]).toEqual([24, 3]);
    expect(monthHtml("en")).toContain(`Purser pays ${all.length - above}.<br>You sign ${above}.`);
    expect(monthHtml("nl")).toContain(`Purser betaalt er ${all.length - above}.<br>Jij tekent er ${above}.`);
    expect(monthHtml("en").match(/<i data-c="\d+" class="me">/g)).toHaveLength(above);
    expect(PAPER_BILLS.at(-1)!.cents).toBe(PAPER_BIG); expect(PAPER_BIG).toBeGreaterThan(PAPER_LIMIT);
  });
  it("is called an example, in both languages", () => {
    expect(PAPER_COPY.en.month).toMatch(/^An example month/); expect(PAPER_COPY.nl.month).toMatch(/^Een voorbeeldmaand/);
    expect(paperHtml("en")).toContain("An example."); expect(paperHtml("nl")).toContain("Een voorbeeld.");
  });
  it("has a height rule for every bar, the one the script counts with", () => {
    PAPER_MONTH.forEach((c, i) => expect(PAPER_CSS).toContain(`.p-bars i:nth-child(${i + 1}) { height: ${paperHeight(c).toFixed(2)}%; }`));
    const rule = /const part = \(c\) => (.*?), back = /.exec(PAPER_JS)![1]!;
    const part = new Function("c", "W", "clamp", `return ${rule};`) as (c: number, w: { big: number }, clamp: (v: number, a: number, b: number) => number) => number;
    for (const c of [0, PAPER_LIMIT, ...PAPER_MONTH, 200_000]) expect(part(c, { big: PAPER_BIG }, (v, a, b) => Math.min(b, Math.max(a, v)))).toBeCloseTo(paperHeight(c), 9);
  });
});

describe("one cent more", () => {
  it("as served, without a script, shows the refusal and claims no check", () => {
    for (const lang of LANGS) { const h = centHtml(lang), C = PAPER_COPY[lang]; expect(h).toContain(`role="status">${C.off}<`); expect(h).toContain('data-fits="0"'); expect(h).toContain(`${paperEuros(PAPER_BIG, lang).slice(0, -1)}<i>1</i>`); expect(h).toContain('id="p-key" hidden'); expect(h).toContain('id="p-add" hidden'); }
  });
  it("calls its key a throwaway key, never the visitor's passkey, and says it only after a real check", () => {
    expect(PAPER_COPY.en.key).toMatch(/throwaway key, not your passkey/); expect(PAPER_COPY.nl.key).toMatch(/wegwerpsleutel, niet met je passkey/);
    expect(PAPER_JS).toContain('ok = await fits(cents); real = true;'); expect(PAPER_JS).toContain("key.hidden = !real");
    expect(PAPER_JS).toContain('generateKey(ALG, false, ["sign", "verify"])'); // the private key can not be taken out
  });
  it("signs the amount: another cent is another signature", async () => {
    const alg = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" }, terms = (c: number) => new TextEncoder().encode(JSON.stringify({ for: "Van repair", amount_cents: c, currency: "EUR" }));
    const k = await crypto.subtle.generateKey(alg, false, ["sign", "verify"]), s = await crypto.subtle.sign(alg, k.privateKey, terms(PAPER_BIG));
    expect(await crypto.subtle.verify(alg, k.publicKey, s, terms(PAPER_BIG))).toBe(true); expect(await crypto.subtle.verify(alg, k.publicKey, s, terms(PAPER_BIG + 1))).toBe(false);
  });
});

describe("the script and its pictures", () => {
  it("are served under their hashes, and both pages' policies name the script", () => {
    expect(LOGOS[PAPER_FILE]!.body.equals(PAPER_BODY)).toBe(true); expect(sha(PAPER_BODY)).toBe(ASSET_VERSIONS[PAPER_FILE]);
    for (const f of [PEN_STILL.light, PEN_STILL.dark]) { const b = LOGOS[f]!.body; expect(b.toString("latin1", 8, 12)).toBe("WEBP"); expect(b.length).toBeLessThan(30_000); expect(sha(b)).toBe(ASSET_VERSIONS[f]); }
    for (const [page, csp] of [[HOME_PAGE, HOME_CSP], [NL_PAGE, NL_CSP]] as const) { expect(page).toContain(paperTag()); expect(csp).toContain(`'${PAPER_SRI}'`); expect(csp).not.toContain("unsafe"); }
  });
  it("reaches nothing, keeps nothing, writes no HTML, and stays under 70 kB", () => {
    expect(PAPER_JS).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|innerHTML|import\(|eval\(|new Function|navigator\.credentials/);
    expect(PAPER_JS.replaceAll("http://www.w3.org/2000/svg", "")).not.toMatch(/https?:/);
    expect(PAPER_BODY.length).toBeLessThan(70_000);
  });
  it("steps back to the light drawing by itself when the drawing is slow", () => { expect(PAPER_JS).toMatch(/lighten/); expect(PAPER_JS).toContain("failIfMajorPerformanceCaveat"); });
  it("stands complete before it runs: every word is in the page, nothing in an inline style", () => {
    for (const lang of LANGS) { const h = paperHtml(lang) + monthHtml(lang) + centHtml(lang), C = PAPER_COPY[lang]; expect(h).not.toMatch(/ style="/); for (const w of [C.waits, C.alone, C.sign, C.held, C.month, C.limit]) expect(h).toContain(w); for (const r of C.rows) expect(h).toContain(r.name); }
    for (const id of ["p-desk", "p-stage", "p-flat", "p-big", "p-pen", "p-sign", "p-real", "d-pause", "d-go", "p-month", "p-range", "p-cut", "p-cutn", "p-grip", "p-light", "p-mine", "p-over", "p-add", "p-fits", "p-key", "h-how"]) for (const page of [HOME_PAGE, NL_PAGE]) expect(page.split(`id="${id}"`), id).toHaveLength(2);
    expect(existsSync(new URL(`../${PAPER_REC}`, import.meta.url))).toBe(true);
  });
});
