// What the payment day's page says on top (cloud/src/consolePayday.ts pdHead), from what GET /v1/payday answers: it never says
// that nothing is due while something waits, is stopped or is due, and never promises one signature for more than one batch.
// The page's own script, run here as text; the page itself is walked in test/browser/payday.check.ts. No network.
import { describe, expect, it } from "vitest";
import { PAYDAY_JS, PAYDAY_WORDS } from "../cloud/src/consolePayday.js";

interface Head { h: string; once: string; l: string; wait: string }
const headIn = (nl: boolean) => new Function("NL", "nb", "mc", "toCents", `${PAYDAY_JS}\nreturn pdHead`)(nl, (s: string) => s, (c: string, n: number) => `${c} ${(n / 100).toFixed(2)}`, (s: string) => Math.round(Number(s) * 100)) as (d: unknown, rows: unknown[], signs: boolean) => Head;
const nl = headIn(true), en = headIn(false), rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `AP-${i}`, amount: "10.00", currency: "EUR" }));
const day = (o: object = {}) => ({ on: true, today: "2026-11-13", next_payday: null, now: [], later: [], first: [], first_all: 0, waiting: 0, quiet: true, may_file: true, ...o });

describe("nothing to pay now", () => {
  it("nothing is due: said only when the answer says so", () => {
    expect(nl(day(), [], true)).toEqual({ h: "Er hoeft nu niets betaald.", once: "", l: "De komende zeven dagen vervalt er niets.", wait: "" });
    expect(en(day({ next_payday: "2026-11-20" }), [], true)).toMatchObject({ h: "Nothing has to be paid now.", l: expect.stringMatching(/^The next payment day is Friday/) });
  });
  it("something waits for a signature: that is what it says", () => {
    expect(nl(day({ waiting: 1, quiet: false }), [], true)).toEqual({ h: "1 factuur wacht op een handtekening.", once: "", l: "Zonder handtekening wordt er niets betaald.", wait: "Naar de handtekening" });
    expect(en(day({ waiting: 3, quiet: false, next_payday: "2026-11-20" }), [], false)).toEqual({ h: "3 invoices wait for a signature.", once: "", l: "Nothing is paid without a signature.", wait: "Go to the signature" });
  });
  it("something is stopped, or due on the seventh day: only that nothing is ready to pay now", () => {
    expect(nl(day({ first_all: 2, quiet: false }), [], true)).toEqual({ h: "Er staat nu niets klaar om te betalen.", once: "", l: "Kijk eerst naar wat is tegengehouden.", wait: "" });
    expect(en(day({ quiet: false }), [], true)).toEqual({ h: "Nothing is ready to pay now.", once: "", l: "", wait: "" });
    expect(nl(day({ quiet: false, next_payday: "2026-11-20" }), [], true).h).toBe("Er staat nu niets klaar om te betalen.");
  });
});

describe("one signature", () => {
  it("is promised for one batch, to the one who files and to the one who reads, and not for more than twenty", () => {
    for (const [n, once] of [[1, true], [20, true], [21, false], [45, false]] as const) {
      const now = rows(n);
      expect(nl(day({ now }), now, true).once, `${n}`).toBe(once ? "Je tekent één keer." : "");
      expect(en(day({ now }), now, false).once, `${n}`).toBe(once ? "The CFO signs once." : "");
      expect(en(day({ now, may_file: false }), [], false).once, `${n}`).toBe(once ? "The CFO signs once." : "");
    }
    const now = rows(25);
    expect(nl(day({ now }), now, true)).toMatchObject({ h: "25 facturen, EUR 250.00.", l: "De eerste 20 gaan nu. De volgende 5 kunnen na de handtekening." });
    expect(nl(day({ now }), now.slice(0, 3), true)).toMatchObject({ h: "3 facturen, EUR 30.00.", once: "Je tekent één keer." });
    expect(nl(day({ now }), [], true)).toEqual({ h: "Vink aan wat je wilt betalen.", once: "", l: "Zonder handtekening wordt er niets betaald.", wait: "" });
    expect(nl(day({ now, waiting: 20 }), now, true).wait).toBe("20 facturen wachten op een handtekening.");
  });
});

it("a list that is read again keeps what the person took off and what they ticked, and a new warning takes an automatic tick away", () => {
  const { pdOn, pdRead } = new Function("NL", "nb", "mc", "toCents", `${PAYDAY_JS}\nreturn {pdOn,pdRead}`)(true) as { pdOn(d: object, own: Map<string, string>, off: Set<string>): Set<string>; pdRead(r: object): string };
  const line = (id: string, tick: boolean, note: object | null = null, amount = "1.00") => ({ id, tick, note, amount, currency: "EUR" }), D = { now: [line("A", true), line("B", true), line("C", false), line("D", false)] }, none = new Map<string, string>();
  expect([...pdOn(D, none, new Set())]).toEqual(["A", "B"]); expect([...pdOn(D, new Map([["C", pdRead(line("C", false))]]), new Set(["B"]))]).toEqual(["A", "C"]);
  // Read again while it was away, and there again: still off.
  expect([...pdOn({ now: [line("B", true)] }, none, new Set(["B"]))]).toEqual([]);
  // A warning came: what the list had ticked by itself goes, and what a person ticked before they could read it goes too.
  const warned = { now: [line("A", false, { nl: "Kan dezelfde zijn" }), line("C", false, { nl: "Kan dezelfde zijn" })] };
  expect([...pdOn(warned, new Map([["C", pdRead(line("C", false))]]), new Set())]).toEqual([]); expect([...pdOn(warned, new Map([["C", pdRead(warned.now[1]!)]]), new Set())]).toEqual(["C"]);
  expect([...pdOn({ now: [line("C", false, null, "2.00")] }, new Map([["C", pdRead(line("C", false))]]), new Set())]).toEqual([]);
});

it("who is told is said as far as it is known", () => {
  for (const w of [PAYDAY_WORDS.en, PAYDAY_WORDS.nl]) { expect(w.cfo).not.toMatch(/was told|heeft bericht/); expect(w.cfo_no).not.toMatch(/could not|kon niemand/); }
});
