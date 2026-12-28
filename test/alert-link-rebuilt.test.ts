// A payment alert carries one link, the approval page's (cloud/src/alerts.ts, src/integrations/approvalChat.ts). A
// supplier's name or an agent's payee may hold a link in pieces: markup, an invisible character or a full stop of another
// script between them. What cleans the text must not put the pieces together again after it looked for links.
import { describe, expect, it } from "vitest";
import { alertSubject, alertText, guardWords, noLinks, type ApprovalAlert } from "../cloud/src/alerts.js";
import { noticeHeadline, type ApprovalNotice } from "../src/integrations/approvalChat.js";

const LINK = "https://cloud.test/app#approve/P-0001";
const alert = (payee: string, why = payee): ApprovalAlert => ({ invoice_id: "AP-0001", proposal_id: "P-0001", amount: "797.30", currency: "EUR", payee, why, due_date: "2026-12-13", link: LINK, test_money: true } as ApprovalAlert);
const PIECES = [
  "Bergtex h*ttps:/*/purser-sign*.*example/ask",
  "Bergtex purser-sign_._example",
  "Bergtex purser-sign`.`example now",
  "Bergtex purser-sign\u200b.\u200bexample",
  "Bergtex purser-sign.\u2060example",
  "Bergtex purser-sign\u3002example",
  "Bergtex purser-sign\uff0eexample",
  "Bergtex pürser.example",
  "Bergtex purser-sign.\uFE0Fexample",
  "Bergtex purser-sign.\u034Fexample",
  "Bergtex purser-sign\uFE52example",
  "Bergtex sign@purser-sign~.~example",
];
/** What a mail or chat app would turn into a link: a scheme, or a name with a dot and a top-level part. */
const linkish = (s: string) => s.replace(LINK, "").replace(/\p{Cf}/gu, "").normalize("NFKC").replace(/\u3002/g, ".").match(/https?:\/\/\S+|[\p{L}\p{N}-]+\.(?:example)\b/iu)?.[0] ?? null;

describe("no link of a supplier's or an agent's reaches a message in pieces", () => {
  it.each(PIECES)("%j", (name) => {
    expect(linkish(alertSubject(alert(name)))).toBeNull();
    expect(linkish(alertText(alert(name)))).toBeNull();
    const n = { proposal_id: "P-0001", invoice_id: "AP-0001", amount: "797.30", currency: "EUR", payee: name, why: name, link: LINK, test_money: true } as unknown as ApprovalNotice;
    expect(linkish(noticeHeadline(n))).toBeNull();
    expect(alertSubject(alert(name))).toContain("Bergtex");
  });

  it("a domain under a top-level part written with vowel signs, and a word in a guard's alert", async () => {
    expect(noLinks("see पर्सर.भारत now")).toBe("see (link removed) now");
    expect(guardWords({ subject: "Held: purser-sign.\u200bexample", text: "First line\nSecond https:\u200b//purser-sign.example/x" })).toEqual({ subject: "Held: (link removed)", text: "First line\nSecond (link removed)" });
  });

  it("an ordinary name stays as it is", () => {
    for (const name of ["Müller & Söhne GmbH", "Zeeland Verpakkingen B.V.", "St. John Ltd.", "Łódź Tekstylia Sp. z o.o.", "株式会社サンプル", "S.A. de C.V."]) {
      expect(alertSubject(alert(name))).toContain(name);
      expect(noLinks(name)).toBe(name);
    }
  });
});
