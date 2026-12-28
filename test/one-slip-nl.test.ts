// The full demo in Dutch (/try/full?lang=nl, 24 Dec 2026): the page a Dutch reader gets from /nl is in Dutch from the first
// screen to the receipt, and says so where a part is still in English.
import { describe, expect, it } from "vitest";
import { SLIP_COPY } from "../cloud/src/try/oneSlipCopy.js";
import { tryPageResponse } from "../cloud/src/tryPage.js";
import type { CloudEnv } from "../cloud/src/app.js";
import { nlPage } from "../src/redesign/nl.js";
import { openSlip, SENT, SHA } from "./support/slipPage.js";

const E = SLIP_COPY.en, N = SLIP_COPY.nl;
const paths = (o: object, at = ""): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? paths(v as object, `${at}${k}.`) : [`${at}${k}`]));
const get = (o: object, p: string) => p.split(".").reduce<unknown>((x, k) => (x as Record<string, unknown>)[k], o) as string;
const get2 = (q: string) => tryPageResponse(new Request(`https://try.example.invalid/try/full${q}`), new URL(`https://try.example.invalid/try/full${q}`), { origin: "https://try.example.invalid", rpId: "try.example.invalid" } as CloudEnv).text();

describe("the full demo in Dutch", () => {
  it("has every sentence of the English page, each with the same places to fill in", () => {
    expect(paths(N).sort()).toEqual(paths(E).sort());
    const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const p of paths(E)) expect({ p, holes: holes(get(N, p)) }).toEqual({ p, holes: holes(get(E, p)) });
  });
  it("is a Dutch page: its language, its title, and a way to the English one", async () => {
    const [nl, en] = await Promise.all([get2("?lang=nl"), get2("")]);
    expect(nl).toContain('<html lang="nl">'); expect(nl).toContain(`<title>${N.title}</title>`);
    expect(en).toContain('<html lang="en">'); expect(en).toContain(`<title>${E.title}</title>`);
    const s = await openSlip({ lang: "nl" }); expect(s.one("sl-lang")!.lang).toBe("en"); expect(s.one("sl-lang")!.href).not.toContain("lang=nl");
    const t = await openSlip(); expect(t.one("sl-lang")!.lang).toBe("nl"); expect(t.one("sl-lang")!.href).toContain("?lang=nl");
  });
  it("runs in Dutch from start to receipt, with Dutch amounts and dates", async () => {
    let n = 0;
    const s = await openSlip({ lang: "nl", answer: (m, path) => (m === "POST" && path.endsWith("/P-1/pay") ? { status: 200, json: n++ ? { outcome: "paid", transfers_before: 0, transfers_after: 1, settled: {} } : { outcome: "refused", signed_sha256: SHA, sent_sha256: SENT, transfers_before: 0, transfers_after: 0 } } : undefined) });
    await s.press(N.startGo); expect(s.text()).toContain(N.signHead); expect(s.text()).toContain("€ 1.850,00"); expect(s.text()).toContain("8 januari 2027");
    await s.press(N.make); await s.press(/^Teken € 1\.850,00 met /); expect(s.text()).toContain(N.centHead);
    await s.press(N.centGo); expect(s.text()).toContain(N.refusedHead); expect(s.text()).toContain("€ 1.850,01");
    await s.press(N.pay); expect(s.text()).toContain(N.paidHead); expect(s.text()).toContain(N.factCent);
    for (const w of [E.startHead, E.signHead, E.paidHead, E.factCent, E.own]) expect(s.text()).not.toContain(w);
  });
  it("the Dutch page of the site leads there, and no longer calls it English", () => {
    const html = /<main[\s\S]*<\/main>/.exec(nlPage())![0], links = [...html.matchAll(/<a [^>]*href="([^"]*\/try\/full[^"]*)"[^>]*>([\s\S]*?)<\/a>/g)];
    expect(links.length).toBeGreaterThan(1);
    for (const [, href, words] of links) { expect(href).toContain("lang=nl"); expect(words).not.toContain("(Engels)"); }
  });
});
