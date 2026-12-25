// The end of a pilot on the console (24 Dec 2026, cloud/src/consoleClosing.ts): the rules that need no browser. Three choices
// of one size and no trick in stopping; no price, no promise; the owner by first name only and only behind the sign-in;
// a quote is a no at first. The whole walk is test/browser/pilot-closing.check.ts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { CLOSING_JS, CLOSING_WORDS } from "../cloud/src/consoleClosing.js";
import { FIGURE_WORDS } from "../cloud/src/consoleShadow.js";
import { MIN_FINISHED } from "../cloud/src/savings.js";
import { SAVINGS_PDF_WORDS } from "../cloud/src/savingsPdf.js";
import { TODAY_WORDS } from "../cloud/src/consoleToday.js";
import { WELCOME_JS, WELCOME_WORDS } from "../cloud/src/consoleWelcome.js";
import { WANTS } from "../cloud/src/pilotNext.js";
import { endWords } from "../cloud/src/pilotEnd.js";

const page = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });
const all = [...Object.values(CLOSING_WORDS.en), ...Object.values(CLOSING_WORDS.nl)].join("\n");

describe("the closing page", () => {
  it("has the same words in both languages, none empty, each with the same blanks", () => {
    expect(Object.keys(CLOSING_WORDS.nl)).toEqual(Object.keys(CLOSING_WORDS.en));
    for (const k of Object.keys(CLOSING_WORDS.en) as (keyof typeof CLOSING_WORDS.en)[]) {
      const [en, nl] = [CLOSING_WORDS.en[k], CLOSING_WORDS.nl[k]];
      expect(nl.length * en.length, k).toBeGreaterThan(0);
      expect([...nl.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), k).toEqual([...en.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort());
    }
    for (const w of WANTS) expect(CLOSING_WORDS.en).toHaveProperty(`w_${w}`);
  });

  it("says no price, no promise of real money, no percentage and no other company", () => {
    expect(all).not.toMatch(/€|%|price|prijs|discount|korting|contract|real money|echt geld|partner|certified|quantum|guarantee|garantie/i);
    // The owner by his first name, never more; and not on the page before somebody signs in, which only loads the words.
    expect(all).not.toMatch(/Max [A-Z]/);
  });

  it("makes stopping as easy as going on: the same button, and it says that doing nothing stops it too", () => {
    expect(CLOSING_JS).toMatch(/DEF=\[\['go','go_p'.*\['talk','talk_p'.*\['stop','stop_p'/);
    expect(CLOSING_JS.match(/el\('button','pc-c'/g)).toHaveLength(1);
    expect(CLOSING_WORDS.en.stop_p).toBe("Now, or by doing nothing.");
    expect(all).not.toMatch(/are you sure|weet je het zeker|we will miss you|don't leave|last chance|laatste kans/i);
  });

  it("asks before it quotes: the box is off until the company ticks it", () => {
    expect(CLOSING_JS).toContain("q.checked=!!(a&&a.quote_ok)");
    expect(CLOSING_WORDS.en.q_quote_p).toContain("without my written yes");
  });

  it("is on the page, sets what people wrote as text, and carries no style attribute", () => {
    expect(page).toContain("'/closing':closingView");
    expect(CLOSING_JS).not.toMatch(/innerHTML|insertAdjacentHTML|\.style\.|setAttribute\('style'/);
    expect(readFileSync("cloud/src/consoleClosing.ts", "utf8").split("String.raw`")[1]!.split("`")[0]).not.toContain("${");
  });

  it("while Max has not answered, no place says the company closes on its ordinary day: each says it waits, and until when", () => {
    const x = { ends: "2026-12-08", closes: "2026-12-22", latest: "2027-02-20", deletes: "", receipt: "https://c.test/r", waits: true };
    for (const nl of [false, true]) { const t = endWords("ended", nl, x); expect(t).toContain("2027-02-20"); expect(t).not.toContain("2026-12-22"); }
    for (const k of ["waits", "stop_wait_a", "d_ask"] as const) { expect(CLOSING_WORDS.en[k]).toContain("at the latest"); expect(CLOSING_WORDS.nl[k]).toMatch(/uiterlijk/); }
    expect(page).toContain("E.waits?'p_over_ask':'p_over'"); expect(CLOSING_JS).toContain("C.waits?'stop_wait_a':'stop_wait_p'"); expect(CLOSING_JS).toContain("over&&!C.waits?pcDay(d):pcw(over?'d_late':'d_early'");
  });

  it("a bill the supplier collects itself has its own line, on the page and in the checks' table, apart from fraud", () => {
    expect(CLOSING_JS).toMatch(/\['k_collected',O\.collected\],\['k_stopped',O\.stopped\]/); expect(page).toContain("C.all.collected?[row('collected','collected_s','vx-part')]:[]");
    expect(CLOSING_WORDS.en.k_collected).toBe("Your supplier collects this itself"); expect(FIGURE_WORDS.nl.collected).toMatch(/schrijft/);
    for (const w of [CLOSING_WORDS.en.k_collected, CLOSING_WORDS.nl.k_collected, FIGURE_WORDS.en.collected_s, FIGURE_WORDS.nl.collected_s]) expect(w).not.toMatch(/fraud|double|dubbel/i);
  });

  it("an own invoice whose supplier is not on file is read and checked, and never counted as passed", () => {
    expect(CLOSING_JS).toMatch(/\['k_clean',O\.clean\],\['k_unknown',O\.unknown\]/);
    expect(CLOSING_WORDS.en.k_unknown).toBe("Read and checked, supplier not known yet"); expect(CLOSING_WORDS.nl.k_unknown).toBe("Gelezen en gecontroleerd, leverancier nog niet bekend");
    for (const w of [CLOSING_WORDS.en.k_unknown, CLOSING_WORDS.nl.k_unknown, SAVINGS_PDF_WORDS.en.f_new_supplier, SAVINGS_PDF_WORDS.nl.f_new_supplier]) expect(w).not.toMatch(/passed|every|elke|nothing wrong|niets mis/i);
  });

  it("hours a month are said to be projected, and from how many practice invoices, on the closing page and the Welcome page", () => {
    for (const [w, re] of [[CLOSING_WORDS.en, /project|as your \{n\}/], [CLOSING_WORDS.nl, /doorgerekend|zoals je \{n\}/]] as const) { for (const k of ["p_hours", "prac_time"] as const) { expect(w[k]).toMatch(re); expect(w[k]).toContain("{n}"); } expect(w.s_saved).toMatch(re); expect(w.prac_few).toContain("{n}"); }
    for (const [w, re] of [[WELCOME_WORDS.en, /project/i], [WELCOME_WORDS.nl, /doorgerekend/i]] as const) for (const k of ["t_basis", "s_saved_h"] as const) expect(w[k], k).toMatch(re);
    // Under five there is no month (./savings.ts), and the Welcome page says when there will be one, never "from your first payment".
    expect(MIN_FINISHED).toBe(5); expect(WELCOME_WORDS.en.t_none).toContain("five practice invoices"); expect(WELCOME_WORDS.nl.t_none).toContain("vijf oefenfacturen");
    expect(WELCOME_JS).toContain("return s&&s.month&&"); expect(WELCOME_JS).toContain("if(!s||!s.month||");
  });

  it("a company that did little is led to what is worth trying; the report as a PDF only when an invoice is in it", () => {
    expect(CLOSING_JS).toMatch(/if\(C\.little\)\{const t=tries\[0\]/);
    expect(CLOSING_JS).toMatch(/link\(pcw\(t\[0\]\),t\[1\],' primary'\)/); expect(CLOSING_JS).toMatch(/told&&O\.total\+P\.total\?/);
    expect(CLOSING_JS.indexOf("const tries=")).toBeLessThan(CLOSING_JS.indexOf("if(C.little)"));
  });

  it("Home and the messages to the owners lead to it", () => {
    expect(page).toContain("a.href='#/closing'");
    for (const w of [TODAY_WORDS.en, TODAY_WORDS.nl]) expect(Object.keys(w)).toEqual(expect.arrayContaining(["p_n", "p_day", "p_last", "p_data", "p_over", "p_over_ask", "p_over_wait"]));
    const x = { ends: "2026-12-08", closes: "2026-12-22", latest: "2027-02-20", deletes: "2027-01-21", receipt: "https://c.test/r" };
    for (const kind of ["ending", "ended"] as const) { expect(endWords(kind, false, x)).toContain("go on, talk to Max, or stop"); expect(endWords(kind, true, x)).toContain("verder gaan, met Max praten of stoppen"); }
  });
});
