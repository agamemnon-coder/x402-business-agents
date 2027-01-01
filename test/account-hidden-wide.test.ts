// What hides an account knows it also in the forms only a log or a note has (1 Jan 2027): with an upright stroke, a colon or a comma between its groups, with signs without a width,
// in full-width letters, and over an end of a line in JSON that stands in JSON. The checks of a bill read none of these from the same rule (src/policy/accountsNamed.ts).
import { describe, expect, it } from "vitest";
import { redact } from "../cloud/src/log.js";
import { withholdPaymentDetails } from "../src/autonomy/bus.js";
import { masked } from "../src/engine/events.js";
import { accountsAt } from "../src/lib/iban.js";
import { accountsMasked, accountsMaskedJson, holdsAccountOrAddress, withoutAccountsOrAddresses } from "../src/lib/personalData.js";
import { foreignIbans } from "../src/negotiate/rails.js";
import { accountsPrinted } from "../src/ap/accountPrinted.js";
import { ibansIn } from "../src/ap/checkerCore.js";

const GROUPS = ["NL44 RABO 0123 4567 89", "DE89 3704 0044 0532 0130 00", "BE68 5390 0754 7034", "NO93 8601 1117 947", "nl44 rabo 0123 4567 89"], flat = (s: string): string => s.replaceAll(" ", "").toUpperCase();
const full = (s: string): string => s.replace(/[A-Za-z\d]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
/** No six signs of it are left. */
const shows = (text: string, iban: string): boolean => { const t = text.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\\+(?:u[\da-f]{4}|[nrt])/g, "").replace(/[^A-Za-z\d]/g, "").toUpperCase(); for (let i = 4; i + 6 <= iban.length; i++) if (t.includes(iban.slice(i, i + 6))) return true; return false; };
const HIDES: Record<string, (t: string) => string> = { "the audit log": accountsMasked, "a payer's text": withoutAccountsOrAddresses, "the cloud's log": redact, "a page": (t) => masked(t, 9_000)!, "agents' messages": (t) => withholdPaymentDetails(t).text };

describe("an account in a form only a log has", () => {
  for (const [place, hide] of Object.entries(HIDES)) it(`is hidden in ${place}`, () => {
    for (const g of GROUPS) {
      const iban = flat(g), forms = [...["|", " | ", ":", ": ", ", ", ",", "\u200b", "\u2060", "\u00ad", "\ufeff", "-\u200b", "\\n", "\\\\n", "\\\\r\\\\n", "\\\\\\\\n", "\\u200b", "\\\\u2013"].map((j) => g.replaceAll(" ", j)), full(g), full(g).replaceAll(" ", ""), full(g).replaceAll(" ", "\u200b")];
      for (const form of forms) for (const says of ["Bank: # please", "{\"memo\":\"#\"}", "paid to #."]) { const out = hide(says.replace("#", () => form)); expect([form, out, shows(out, iban)]).toEqual([form, out, false]); expect(out).toMatch(says === "paid to #." ? /^paid to / : /^Bank: |^\{"memo":"/); }
    }
  });
  it("is told of wherever it is only looked for, and named where it is withheld", () => {
    for (const j of ["|", ": ", ", "]) { const t = `pay ${GROUPS[0]!.replaceAll(" ", j)} now`; expect(holdsAccountOrAddress(t)).toBe(true); expect(foreignIbans(t, "x")).toContain(flat(GROUPS[0]!)); expect(withholdPaymentDetails(t).withheld).toEqual([flat(GROUPS[0]!)]); }
  });
  it("in a value inside JSON inside JSON", () => {
    const inner = JSON.stringify({ note: GROUPS[0]!.replaceAll(" ", "\n") }), row = accountsMaskedJson({ body: JSON.stringify({ inner }) }); expect(shows(JSON.stringify(row), flat(GROUPS[0]!))).toBe(false); expect(JSON.parse(JSON.parse(row.body).inner)).toEqual({ note: "\u20266789" });
  });
});

describe("what it leaves", () => {
  it("times, lists and numbers with those signs", () => {
    for (const s of ["at 12:30, 2026-11-02, 14:45", "no. 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11", "{\"no\":93,\"at\":\"2026-11-02T12:30:00.000Z\",\"de\":1234567}", "FR 10:20 | 11:30 | 12:40 | 13:50", "\u200bhello\u200b", "\uff28\uff49", "C:\\\\new\\\\reports\\\\2026"]) expect([s, accountsMasked(s)]).toEqual([s, s]);
    // A number in a list that has an account's check number, behind a word and not right behind it.
    for (const s of ["no 93, 8601, 1117, 947", "be 68: 5390, 0754, 7034"]) expect([s, accountsMasked(s)]).toEqual([s, s]);
  });
  it("a path still hides the account it begins a name with", () => { expect(shows(accountsMasked("{\"file\":\"C:\\\\docs\\\\nl44rabo0123456789.pdf\"}"), flat(GROUPS[0]!))).toBe(false); expect(holdsAccountOrAddress("C:\\\\nl44rabo0123456789.pdf")).toBe(true); });
  it("the checks of a bill, which keep to the signs an account is printed with", () => { for (const t of ["NL44, RABO, 0123, 4567, 89", "NL44|RABO|0123|4567|89"]) { expect(ibansIn(t)).toEqual([]); expect(accountsPrinted(t)).toEqual([]); } });
  it("and a long text takes no longer than its length asks", () => {
    const time = (s: string): number => { const a = process.cpuUsage(); accountsMasked(s); const u = process.cpuUsage(a); return (u.user + u.system) / 1000; };
    for (const p of ["NL44|", "a1:", "\\\\n", "\\", "\u200b", "\uff2e\uff2c", "NL91, ", "1,", "NL44RABO0123456789|"]) { const one = time(p.repeat(Math.ceil(50_000 / p.length))), two = time(p.repeat(Math.ceil(100_000 / p.length))); expect([p, two < 40 || two < one * 3.4]).toEqual([p, true]); expect(two).toBeLessThan(6_000); }
    expect(accountsAt(`x${" ".repeat(50_000)}`, "wide")).toEqual([]);
  }, 60_000);
});
