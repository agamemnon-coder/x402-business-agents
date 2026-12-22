// The first 5 minutes (16 Dec 2026): right after a pilot company's owner enrols their passkey, the console shows five
// steps in order, each with the page it happens on, in English and Dutch. Nothing is done for them: the steps only link.
import { describe, expect, it } from "vitest";
import { MESSAGES } from "../src/ui/i18n.js";
import { consolePage } from "../cloud/src/console.js";

const KEYS = ["cs.w5.h", "cs.w5.1", "cs.w5.2", "cs.w5.3", "cs.w5.4", "cs.w5.5"] as const;

describe("the first 5 minutes", () => {
  it("is written in English and Dutch, and says test bank accounts only", () => {
    for (const lang of ["en", "nl"] as const) {
      const m = MESSAGES[lang] as Record<string, string>;
      for (const k of KEYS) expect(m[k], `${lang} ${k}`).toBeTruthy();
    }
    expect((MESSAGES.en as Record<string, string>)["cs.w5.2"]).toMatch(/Test bank accounts only/);
    expect((MESSAGES.en as Record<string, string>)["cs.w5.4"]).toMatch(/Why Face ID\?/);
  });

  it("shows for a sandbox company after enrolment, each step linked to its page, before the Sandbox button", () => {
    const html = consolePage("n", { origin: "https://app.example", rpId: "app.example", mailDomain: "", engine: true });
    expect(html).toContain("w5.id='first-5'");
    expect(html).toMatch(/w5link\(1,'#\/sandbox'\),w5link\(2,'#\/sandbox'\),w5link\(3,'#\/invoices'\),w5link\(4,'#\/invoices'\),w5link\(5,'#\/pilot'\)/);
    // Since 16 Dec 2026 the five minutes come right after the passkey line: the paragraph before them is gone.
    expect(html).toContain("m.inbox?inbox:null,w5,go,second,");
  });
});
