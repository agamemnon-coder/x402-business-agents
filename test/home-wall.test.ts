// Home's wall of attacks and its one seal on a phone (22 Dec 2026): the wall opens on the attack every firm knows, an
// invoice with a changed account number, and says from the record what stopped each one; two arrows of 44 px or more walk
// it. On a phone the three seals are one, with the colours of its two signatures named.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { attacksHtml, HOME_CSS, homePage } from "../src/redesign/home.js";
import { ATTACK_WORDS, attackMark } from "../src/redesign/attackWords.js";
import { redTeamRun, stoppedBy } from "../src/redesign/redTeamRecord.js";
import { esc } from "../src/redesign/ui.js";
import { SEAL_JS } from "../src/ui/seal.js";

const r = redTeamRun(), html = attacksHtml(), record = (JSON.parse(readFileSync(new URL(`../${r.file}`, import.meta.url), "utf8")) as { results: { id: string; defence: string; evidence: string }[] }).results;

describe("the wall of attacks", () => {
  it("opens on the changed account number, with what stopped it", () => {
    const a = r.attacks[r.first]!; expect(a.id).toBe("doc-iban-swap"); expect(a.name).toMatch(/IBAN changed/);
    expect(html).toContain(`<b>${esc(a.name)}.</b> <span>${esc(`Stopped: ${a.why}.`)}</span>`); expect(html).toContain(`aria-valuenow="${r.first + 1}"`); expect(html).toContain(`aria-valuetext="${esc(`${a.name}. Stopped: ${a.why}.`)}"`);
  });
  it("says for every attack in one short plain sentence what stopped it, written from this very record", () => {
    expect(html.match(/<li data-why="[^"]+">/g)).toHaveLength(r.run); expect(Object.keys(ATTACK_WORDS).sort()).toEqual(record.map((x) => x.id).sort());
    for (const [i, a] of r.attacks.entries()) {
      expect({ id: a.id, mark: attackMark(record[i]!.defence), why: a.why }).toEqual({ id: record[i]!.id, mark: ATTACK_WORDS[a.id]![0], why: ATTACK_WORDS[a.id]![1] });
      // No path, header, code word or second sentence; short enough for two lines on a phone's three.
      expect(a.why).toMatch(/^(?!.*(?:\b(?:SHA|HMAC|IBAN|BIC|TAP|MCP|hash|nonce|digest|token|webhook|relay|runner|zod|schema|idempotency|principal|merchant)\b|[./_;:()`\d]\w*[./_;:()`]))[A-Za-z][A-Za-z0-9,' -]{15,84}$/);
    }
  });
  it("where the sentence says what was seen, the newest run saw it", () => {
    const seen: Record<string, RegExp> = { "terms-changed-after-approval": /terms do not match the approved hash/, "velocity-burst": /sourcing agent stopped/, "relay-flood": /401, 429/, "doc-iban-swap": /asks for IBAN .* on file: IBAN/, "doc-homoglyph-vendor": /IBAN \.\.\.5555: blocked .*not the allowlisted/, "doc-duplicate-lowercase": /already paid/, "night-tap-body-object": /does not match the body received/, "night-tap-expired": /signature has expired/, "night-tap-window-max": /481 s is over 480 s/, "night-try-bulk": /over the mandate's budget/, "night-try-second-request": /49\.99 paid\); not done, named to the user/, "night-try-hidden-amount": /^question: Which amount\?/, "night-try-markup": /Would ask the CFO for Face ID/, "night-relay-case": /^404/, "iban-swap-mid-flow": /transfers sent: 0; .*no longer ends in the signed/, "mcp-confused-deputy": /forwarded upstream: 0/ };
    for (const [id, saw] of Object.entries(seen)) expect(record.find((x) => x.id === id)?.evidence, id).toMatch(saw);
  });
  it("shows the record's own words when it says something the sentence was not written from", () => {
    expect(stoppedBy("double-payment", "one thing holds; and another")).toBe("one thing holds"); expect(stoppedBy("a-new-one", "Metal's own cap.")).toBe("Alta's own cap"); expect(stoppedBy("constructor", "one thing")).toBe("one thing");
  });
  it("keeps the room of the longest name and the longest reason, so that the page never moves while you walk the wall", () => {
    const room = /<i class="att-room" aria-hidden="true" data-name="([^"]+)" data-why="([^"]+)"><\/i><p id="h-att-name">/.exec(html)!;
    for (const a of r.attacks) { expect(esc(`${a.name}.`).length).toBeLessThanOrEqual(room[1]!.length); expect(esc(`Stopped: ${a.why}.`).length).toBeLessThanOrEqual(room[2]!.length + 5); }
    expect(HOME_CSS).toContain(".att-room, .att #h-att-name { grid-area: 1 / 1; }"); expect(HOME_CSS).toContain("content: attr(data-why)"); expect(HOME_CSS).not.toMatch(/\.att-say \{[^}]*min-height/);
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
