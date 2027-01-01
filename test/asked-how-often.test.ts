// How often a company is asked "is this it?" for nothing (1 Jan 2027): too many warnings teach people to skip the true one. A supplier with a
// bill every month, of which one each quarter is wrong and gets a corrected one under another number, each settled as people do. Counted is on
// how many of the twelve good bills somebody is asked about when it comes in, and apart from that on how many a sentence only tells something. The numbers stand here, so that they cannot grow unseen; that a
// second version is still caught: ./same-bill.test.ts and below. The real engine, with every bill paid by a signature.
import { describe, expect, it } from "vitest";
import { company, lined, settle, status, type Company, type Double } from "./support/questionCompany.js";

const DAY = 86_400_000, FIRST = Date.parse("2027-01-04T09:00:00Z"), at = (d: number) => new Date(FIRST + d * DAY).toISOString();
const long = (d: number) => new Date(FIRST + d * DAY).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const bring = (x: Company, no: string, total: string, d: number, over = 0) => x.bill("", "", "", { text: lined(no, total, (Number(total) + over).toFixed(2), undefined, `Date: ${long(d)}`).replace("15 January 2027", long(d + 25)) });
const double = async (x: Company, id: string): Promise<Double | undefined> => (await x.list()).find((i) => i.id === id)!.double;
const pay = async (x: Company, id: string) => { const f = await x.batch([id]); expect(f.status, JSON.stringify(f.json)).toBe(201); const p = f.json.proposal as { id: string }; expect((await x.sign(p.id)).json.status).toBe("approved"); await settle(x); expect(await status(x, id)).toBe("paid"); };
const press = async (x: Company, asked: string, body: object) => { const r = await x.c.req("POST", `/v1/invoices/${asked}/question`, { key: x.keys["owner"]!, body }); expect(r.status, JSON.stringify(r.json)).toBe(200); };

type Ending = "the corrected one takes its place" | "the same, under the same number" | "refused, and nobody named" | "let go and paid";
/** Twelve months: how many of the twelve good bills somebody is asked about as they come in, and of how many a sentence only tells something ("told": no question, and the tick stays). `pressed`: "no other one is coming", on the first of them that is asked about. */
async function year(ending: Ending, pressed: boolean): Promise<{ asked: number; told: number }> {
  const x = await company(at(0)); let asked = 0, told = 0; const seen = (was: Double | undefined): boolean => { if (was?.answered) told++; else if (was) asked++; return !!was && !was.answered; };
  const good = async (no: string, total: string, d: number) => {
    await x.at(at(d)); const id = await bring(x, no, total, d); expect(await status(x, id), no).toBe("ready"); const was = await double(x, id);
    if (seen(was) && pressed) { await x.at(at(d + 1 / 12)); await press(x, was!.asked, { act: "no_other" }); }
    return id;
  };
  for (let m = 0; m < 12; m++) {
    const d = m * 30, total = (310 + m * 13).toFixed(2);
    if (m % 3) { await pay(x, await good(`NK-${500 + m}`, total, d)); await x.night(); continue; }
    // The wrong one, asked about the same day; the corrected one comes four days later.
    await x.at(at(d)); const wrong = await bring(x, `NK-${500 + m}`, total, d, 35); expect((await x.ask(wrong)).status).toBe(200);
    if (ending === "let go and paid") { await x.carryOn(wrong); await pay(x, wrong); await x.night(); continue; }
    if (ending === "the same, under the same number") {
      // The engine knows it as the same bill, and an owner lets it go once it took the place of the wrong one.
      await x.at(at(d + 4)); const right = await bring(x, `NK-${500 + m}`, total, d); expect((await x.replace(wrong, right)).status).toBe(200); await x.carryOn(right);
      seen(await double(x, right)); await pay(x, right); await x.night(); continue;
    }
    const right = await good(`NK-${500 + m}-B`, total, d + 4);
    if (ending === "the corrected one takes its place") expect((await x.replace(wrong, right)).status).toBe(200);
    else { expect((await x.c.req("POST", `/v1/engine/invoices/${wrong}/do-not-pay`, { key: x.keys["owner"]!, body: { reason: "the total is wrong" } })).status).toBe(200); await x.sync(); }
    await pay(x, right); await x.night();
  }
  return { asked, told };
}
describe("how many of twelve good bills somebody is asked about", { timeout: 110_000 }, () => {
  it("the corrected one takes the place of the wrong one, under its own number or the same: the next bill after each of the four, and no more", async () => { expect([await year("the corrected one takes its place", false), await year("the same, under the same number", false)]).toEqual([{ asked: 4, told: 0 }, { asked: 4, told: 0 }]); });
  it("the wrong one is refused and nobody is named: eleven, and four with one press each; of the four after the press a sentence tells, and asks nothing", async () => { expect([await year("refused, and nobody named", false), await year("refused, and nobody named", true)]).toEqual([{ asked: 11, told: 0 }, { asked: 4, told: 4 }]); });
  it("the wrong one is let go and paid, and nothing corrected comes: all eight that come, and four with one press each; of the four after the press a sentence tells, and asks nothing", async () => { expect([await year("let go and paid", false), await year("let go and paid", true)]).toEqual([{ asked: 8, told: 0 }, { asked: 4, told: 4 }]); });
});
