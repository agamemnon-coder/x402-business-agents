// What to do first (16 Dec 2026; shorter since the pilot walk of 22 Dec): right after a pilot company's owner makes their
// passkey, the page says four short things and has one button, in English and Dutch. Nothing is done for them.
import { describe, expect, it } from "vitest";
import { MESSAGES } from "../src/ui/i18n.js";
import { consolePage } from "../cloud/src/console.js";

const KEYS = ["cs.w5.h", "cs.w5.1", "cs.w5.2", "cs.w5.3", "cs.w5.4"] as const;

describe("what to do first", () => {
  it("is short in English and Dutch, says a real account is never paid and that a second passkey comes for signing", () => {
    for (const lang of ["en", "nl"] as const) {
      const m = MESSAGES[lang] as Record<string, string>;
      for (const k of KEYS) { expect(m[k], `${lang} ${k}`).toBeTruthy(); expect(m[k]!.split(" ").length, `${lang} ${k}`).toBeLessThanOrEqual(18); expect(m[k], `${lang} ${k}`).not.toMatch(/UBL|scenario|sandbox|programme|exit report|eindrapport/i); }
      expect(m["cs.w5.3"]).toMatch(/second passkey|tweede passkey/);
      expect(m["cs.w5.4"]).toMatch(/never pays a real account|betaalt nooit een echte rekening/);
    }
  });

  it("shows for a sandbox company after the passkey, with the one button to practice invoices", () => {
    const html = consolePage("n", { origin: "https://app.example", rpId: "app.example", mailDomain: "", engine: true });
    expect(html).toContain("w5.id='first-5'");
    expect(html).toContain("[1,2,3,4].map((n)=>w5link(n))");
    expect(html).toContain("m.inbox?inbox:null,w5,go,second,");
  });
});
