// No link of anyone else's reaches an alert (cloud/src/alerts.ts), also not one that is whole only after the markup and
// the characters nobody sees are taken out of it. The refusal, on every place an invoice's words go in a message.
import { describe, expect, it } from "vitest";
import { alertSubject, alertText, type ApprovalAlert } from "../cloud/src/alerts.js";

const MARKS = ["<", ">", "*", "_", "~", "`", "|", "[", "]", "\u200b", "\u202e", "\u00ad", "\ufeff"];
const ask = (words: string): ApprovalAlert => ({ kind: "approval", test_money: true, amount: "10.00", currency: "EUR", payee: words, invoice_id: "AP-1", due_date: "", why: words, link: "https://purser.test/approve" }) as unknown as ApprovalAlert;

describe("a link split by markup or by what nobody sees", () => {
  it.each(MARKS.map((m) => [`U+${m.charCodeAt(0).toString(16)}`, m]))("%s never puts a working address together", (_n, m) => {
    for (const bad of [`Acme evil-pay.c${m}om/login`, `Acme evil-pay${m}.com/login`, `Acme ht${m}tps://evil-pay.test/x`, `Acme w${m}ww.evil-pay.test`, `Acme boss@evil${m}-pay.com`, `Acme evil-pay.${m}${m}com`]) {
      const said = `${alertText(ask(bad))}\n${alertSubject(ask(bad))}`.replace("https://purser.test/approve", "");
      expect(said, JSON.stringify(bad)).not.toMatch(/evil-pay\.(?:com|test)|https?:|www\./i);
      expect(said).toContain("(link removed)");
    }
  });
  it("a name without a link keeps its words", () => { expect(alertText(ask("Bakkerij *De Molen* B.V."))).toContain("Bakkerij De Molen B.V."); });
});
