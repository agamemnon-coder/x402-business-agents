// Home's wall of attacks and its one seal on a phone (22 Dec 2026): the wall opens on the attack every firm knows, an
// invoice with a changed account number, and says from the record what stopped each one; two arrows of 44 px or more walk
// it. On a phone the three seals are one, with the colours of its two signatures named.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { attacksHtml, HOME_CSS, homePage } from "../src/redesign/home.js";
import { redTeamRun, stoppedBy } from "../src/redesign/redTeamRecord.js";
import { esc } from "../src/redesign/ui.js";
import { SEAL_JS } from "../src/ui/seal.js";

const r = redTeamRun(), html = attacksHtml(), record = (JSON.parse(readFileSync(new URL(`../${r.file}`, import.meta.url), "utf8")) as { results: { id: string; defence: string }[] }).results;

describe("the wall of attacks", () => {
  it("opens on the changed account number, with what stopped it", () => {
    const a = r.attacks[r.first]!; expect(a.id).toBe("doc-iban-swap"); expect(a.name).toMatch(/IBAN changed/);
    expect(html).toContain(`<b>${esc(a.name)}.</b> <span>${esc(`Stopped: ${a.why}.`)}</span>`); expect(html).toContain(`aria-valuenow="${r.first + 1}"`); expect(html).toContain(`aria-valuetext="${esc(`${a.name}. Stopped: ${a.why}.`)}"`);
  });
  it("says for every attack what the record says stopped it, and nothing else", () => {
    expect(html.match(/<li data-why="[^"]+">/g)).toHaveLength(r.run);
    for (const [i, a] of r.attacks.entries()) { const said = record[i]!.defence.replace(/\bMetal\b/g, "Alta"); expect({ id: a.id, whole: said.startsWith(a.why) && /^(?:;|[.\s]*$|[.\s]*;)/.test(said.slice(a.why.length)) }).toEqual({ id: record[i]!.id, whole: true }); }
    expect(stoppedBy("one thing holds; and another")).toBe("one thing holds"); expect(stoppedBy("Metal's own cap.")).toBe("Alta's own cap");
  });
  it("has two arrows a thumb can hit, hidden until the script can walk the wall", () => {
    expect(html).toMatch(/<div class="att-go" id="h-att-go" hidden><button type="button" id="h-att-prev" aria-label="Previous attack">.*<button type="button" id="h-att-next" aria-label="Next attack">/);
    const [, w, h] = /\.att-go button \{ width: (\d+)px; height: (\d+)px/.exec(HOME_CSS)!; expect(Number(w)).toBeGreaterThanOrEqual(44); expect(Number(h)).toBeGreaterThanOrEqual(44);
  });
});

describe("the two signatures on a phone", () => {
  const phone = HOME_CSS.slice(HOME_CSS.indexOf("@media (max-width: 820px)"));
  it("are one seal, the whole one, and a legend in the seal's own colours", () => {
    expect(phone).toContain(".sum > div:not(:last-child) .ring { display: none; }"); expect(homePage().match(/class="ring"[^>]*data-signatures="passkey,pq"/g)).toHaveLength(1);
    for (const theme of ["LIGHT", "DARK"]) for (const k of ["a", "b"]) { const inks = new RegExp(`const ${theme} = \\{[^}]*\\b${k}: \\[([^\\]]+)\\]`).exec(SEAL_JS)![1]!.replaceAll('"', ""); expect({ theme, k, there: phone.includes(`--k: ${inks};`) }).toEqual({ theme, k, there: true }); }
  });
});

describe("Home's words", () => {
  /** What a visitor reads without opening anything: no script, no fold. */
  const words = homePage().match(/<main[\s\S]*<\/main>/)![0].replace(/<(script|style|details)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").split(/\s+/).filter((w) => /\w/.test(w)).length;
  it("stay at or under 850", () => { expect(words).toBeGreaterThan(400); expect(words).toBeLessThanOrEqual(850); });
});
