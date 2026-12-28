// "Booked and matched" was said of a receipt that belongs to no invoice (24 Dec 2026). The ledger check behind it only
// says that the amount booked is the amount the rail moved; such a receipt is booked too, on a suspense account. So the
// words say just that, everywhere, and the Payments list asks for a person's look.
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { RECONCILIATION_WORDS } from "../src/money/registerShape.js";
import { MESSAGES } from "../src/ui/i18n.js";

const page = consolePage("n0nce", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "" });
const from = page.indexOf("const TX_IN="), code = page.slice(from, page.indexOf("function txRow(", from));
const state = (nl: boolean, r: object): [string, string] => new Function("inLang", "tk", "cap", "data", `${code};return txState`)(
  (w: string[]) => w[nl ? 1 : 0], (_k: string, w: string) => w, (s: string) => s.charAt(0).toUpperCase() + s.slice(1), (_k: string, v: string) => v)(r);
const receipt = (status: string, over: object = {}) => ({ flow: "in", moved: true, status, status_words: status.toLowerCase(), reconciliation: "matched", ...over });

describe("a payment is called matched only when it is", () => {
  it("the ledger check's words claim the amount, not an invoice, in every language and in the API", () => {
    expect(RECONCILIATION_WORDS.matched).toBe("Booked for the same amount");
    for (const lang of ["en", "nl"] as const) expect((MESSAGES[lang] as Record<string, string>)["rec.matched"]).not.toMatch(/match|afgeletterd|gekoppeld|aangesloten/i);
  });

  it("a receipt with no invoice, a part and too much each ask for a look, and none says matched", () => {
    for (const nl of [false, true]) for (const status of ["REVIEW", "PARTIAL", "OVERPAID"]) {
      const [tone, words] = state(nl, receipt(status));
      expect({ status, tone }).toEqual({ status, tone: "look" });
      expect(words).not.toMatch(/match|gekoppeld|received|ontvangen/i);
    }
    expect(state(false, receipt("REVIEW"))[1]).toBe("No invoice for this yet");
  });

  it("a fault in the books comes before anything else, and a plain receipt is just received", () => {
    expect(state(false, receipt("REVIEW", { reconciliation: "amount_mismatch", reconciliation_words: "amounts differ" }))).toEqual(["look", "amounts differ"]);
    expect(state(false, receipt("MATCHED"))).toEqual(["", "Received"]);
  });
});
