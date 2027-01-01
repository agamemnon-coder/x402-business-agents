// The pages of "Ask for the key" (cloud/src/askKeyPage.ts): that the page signs the very words the server checks, under its own tag and no other;
// what its own policy lets in; that an address holds nothing but letters and digits; and that the line on Home is there only for whoever is asked.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { keyStatement } from "../cloud/src/askKey.js";
import { KEY_SAYS_JS, keyPage, keyPageCsp, keyPageOf } from "../cloud/src/askKeyPage.js";
import { KEY_WORDS } from "../cloud/src/askKeyView.js";
import * as domain from "../src/lib/challengeDomain.js";
import { ORIGIN, testCloud } from "./support/cloud.js";

const page = (kind: "ask" | "answer" | "stage") => keyPage("N", { rpId: "app.example", kind, id: "A".repeat(24), nl: false });

it("signs word for word what the server checks", () => {
  const s = { company: "t_\"x", check: "c-1", asked_by: "u_1", asked_of: "u_2", asked_at: "2026-11-10T14:00:00.000Z", ends_at: "2026-11-10T14:03:00.000Z" };
  for (const [answer, code] of [["here", "42"], ["not_me", ""]] as const) expect(runInNewContext(`${KEY_SAYS_JS};keySays(${JSON.stringify(s)},${JSON.stringify(answer)},${JSON.stringify(code)})`)).toBe(keyStatement({ ...s, answer, code }));
});
it("knows its own tag and no other ceremony's; only the page of who is asked can use a passkey", () => {
  expect(page("answer")).toContain(`TAG="${domain.ITS_ME_TAG}"`);
  for (const tag of [domain.APPROVE_TAG, domain.SIGNIN_TAG, domain.CFO_STOP_TAG, domain.SECOND_PERSON_TAG, domain.ACCESS_REVIEW_TAG]) for (const k of ["ask", "answer", "stage"] as const) expect(page(k)).not.toContain(tag);
  for (const k of ["ask", "stage"] as const) expect(page(k)).not.toContain("navigator.credentials");
});
it("lets in one script of its own, no frame, no other address and no markup made of a word", async () => {
  const csp = keyPageCsp("N"); for (const x of ["default-src 'none'", "script-src 'nonce-N'", "frame-ancestors 'none'", "connect-src 'self'", "trusted-types 'none'"]) expect(csp).toContain(x); expect(csp).not.toMatch(/unsafe|\*|https:/);
  for (const k of ["ask", "answer", "stage"] as const) expect(page(k)).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write|eval\(/);
  const c = testCloud(); try { for (const p of ["/key", "/key/", `/key/a/${"A".repeat(32)}`, `/key/s/${"b".repeat(32)}`]) { const r = await c.fetch(`${ORIGIN}${p}`); expect([r.status, r.headers.get("x-frame-options"), r.headers.get("cache-control")], p).toEqual([200, "DENY", "no-store"]); expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'"); } } finally { c.close(); }
});
it("an address that is no id is no page of these", () => { for (const p of ["/key/a", "/key/a/x", "/key/b/AAAAAAAAAAAAAAAAAAAA", "/key/a/AAAAAAAAAAAAAAAAAAA\"", "/keys", "/key/a/AAAAAAAAAAAAAAAAAAAA/x"]) expect(keyPageOf(p), p).toBeNull(); expect(keyPageOf(`/key/s/${"A".repeat(20)}`)).toEqual({ kind: "stage", id: "A".repeat(20) }); });
describe("its words", () => {
  it("the same in both languages, nobody is \"he\" or \"she\", silence is no fake, and no word promises a payment", () => {
    expect(Object.keys(KEY_WORDS.nl)).toEqual(Object.keys(KEY_WORDS.en)); const holes = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().filter((x, i, a) => a.indexOf(x) === i);
    for (const [k, en] of Object.entries(KEY_WORDS.en)) expect(holes(KEY_WORDS.nl[k as keyof typeof KEY_WORDS.nl]), k).toEqual(holes(en));
    // What a key does not prove stands beside it, and nothing says that only the people of the call can know the digits.
    for (const l of ["en", "nl"] as const) { const w = KEY_WORDS[l]; expect(w.here_w, l).toMatch(/\{n\}.*(?:does not prove|bewijst niet).*(?:read|voorgelezen).*(?:not pay on this alone|Betaal niet alleen hierop)/); expect(w.phoned, l).toMatch(l === "en" ? /phone.*That is not me/ : /gebeld.*Dat ben ik niet/); expect(JSON.stringify(w), l).not.toMatch(/Only people|Alleen wie|knows it is you|weet dat jij/i); expect(w.phoned, l).toContain(w.not); }
    // {t} brings its own "at", or "on" and a date.
    for (const l of ["en", "nl"] as const) for (const [k, v] of Object.entries(KEY_WORDS[l])) if (k !== "on" && k !== "at") expect(v, `${l} ${k}`).not.toMatch(/\b(?:at|om|on|op) \{t\}/i);
    const all = JSON.stringify(KEY_WORDS); expect(JSON.stringify(KEY_WORDS.en)).not.toMatch(/\b(?:she|her|he|his|him)\b/i); expect(JSON.stringify(KEY_WORDS.nl)).not.toMatch(/\b(?:zij|haar|zijn sleutel)\b/i); expect(all).not.toMatch(/[\u2013\u2014]/); for (const l of ["en", "nl"] as const) expect(`${KEY_WORDS[l].none} ${KEY_WORDS[l].none_p} ${KEY_WORDS[l].none_d} ${KEY_WORDS[l].none_1}`).not.toMatch(/fake|fraud|nep|vals/i);
  });
});
