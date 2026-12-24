// "Do not pay this", "Take back" and "Open it again" by the page's own script (24 Dec 2026, cloud/src/consoleWithdraw.ts):
// what it says, in both languages, and that it says nothing nobody said. The buttons themselves: test/browser/withdraw.check.ts.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { WITHDRAW_JS, WITHDRAW_WORDS } from "../cloud/src/consoleWithdraw.js";

type Page = {
  wdSaid(w: unknown): string;
  wdOn(i: object, mine: object | null): { withdrawn?: unknown };
  wdWaits(i: object | null): boolean;
  wdHappened(e: { event: string; fields?: { by?: string } }): unknown[] | null;
};
const page = (lang: "en" | "nl") => runInNewContext(`${WITHDRAW_JS};({wdSaid,wdOn,wdWaits,wdHappened})`, { L: { lang }, stamp: (x: string) => x }) as Page;
const plain = (x: unknown): unknown => JSON.parse(JSON.stringify(x));

describe("the words of a no and of a request taken back", () => {
  it("are the same set in both languages, with the same blanks", () => {
    const { en, nl } = WITHDRAW_WORDS, blanks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    expect(Object.keys(nl)).toEqual(Object.keys(en));
    for (const k of Object.keys(en) as (keyof typeof en)[]) expect(blanks(nl[k]), k).toEqual(blanks(en[k]));
  });

  it("name the person and the time, and never a check or a refusal", () => {
    const no = { as: "no", by: "Robin", at: "T1" }, back = { as: "take_back", by: null, at: "T2" };
    expect(page("en").wdSaid(no)).toBe("Robin said not to pay this on T1.");
    expect(page("nl").wdSaid(no)).toBe("Robin zei op T1 dat dit niet betaald wordt.");
    expect(page("en").wdSaid(back)).toBe("Someone took the payment request back on T2. Nothing is paid.");
    expect(JSON.stringify(WITHDRAW_WORDS)).not.toMatch(/refused|geweigerd/i);
  });

  it("say nothing when nobody said anything, or for another event", () => {
    const p = page("en");
    expect(p.wdSaid(null)).toBe("");
    expect(p.wdHappened({ event: "proposal.rejected" })).toBeNull();
    expect(plain(p.wdHappened({ event: "ap.said_no", fields: { by: "Robin" } }))).toEqual(["Robin said: do not pay this", "Nothing is paid.", "no"]);
    // Opened again says nothing about money: it may be paid since.
    expect(plain(p.wdHappened({ event: "ap.reopened", fields: { by: "Robin" } }))).toEqual(["Robin opened it again", "", false]);
  });

  it("never say an invoice was checked while the check has not finished", () => {
    const p = page("en"), reopened = [{ code: "reopened" }];
    expect(p.wdWaits({ status: "needs_review", findings: reopened })).toBe(true);
    expect(p.wdWaits({ status: "needs_review", findings: [{ code: "duplicate" }] })).toBe(false);
    expect(p.wdWaits({ status: "ready", findings: [] })).toBe(false);
    expect(p.wdWaits(null)).toBe(false);
  });

  it("hold only while the engine and the page's list agree on where the invoice stands", () => {
    const p = page("en"), withdrawn = { as: "no" };
    expect(p.wdOn({ status: "rejected" }, { status: "rejected", withdrawn }).withdrawn).toEqual(withdrawn);
    expect(p.wdOn({ status: "paid" }, { status: "rejected", withdrawn }).withdrawn).toBeUndefined();
    expect(p.wdOn({ status: "paid" }, null).withdrawn).toBeUndefined();
  });
});
