// "Why Face ID?" (16 Dec 2026): on the console's approval card and on the dedicated approval screen, a person can open
// why the payment waits for them and what the passkey signs, in English and Dutch. The words make no claim the code does
// not hold: only a passkey approves (CLAUDE.md, invariant 1), and the execution guard re-checks the signed terms before
// any transfer (invariant 2).
import { describe, expect, it } from "vitest";
import { MESSAGES } from "../src/ui/i18n.js";
import { consolePage } from "../cloud/src/console.js";
import { approveViewPage } from "../cloud/src/approveView.js";

const KEYS = ["cs.eng.why_h", "cs.eng.why_1", "cs.eng.why_2", "cs.eng.why_3"] as const;
const cfg = { origin: "https://app.example", rpId: "app.example" };

describe("why Face ID", () => {
  it("is written in English and Dutch, and says that only the passkey approves and the terms are checked again", () => {
    for (const lang of ["en", "nl"] as const) {
      const m = MESSAGES[lang] as Record<string, string>;
      for (const k of KEYS) expect(m[k], `${lang} ${k}`).toBeTruthy();
    }
    expect(MESSAGES.en["cs.eng.why_1" as keyof typeof MESSAGES.en]).toMatch(/only your passkey/);
    expect(MESSAGES.en["cs.eng.why_2" as keyof typeof MESSAGES.en]).toMatch(/checks that signature again/);
  });

  it("is on the console's approval card and on the dedicated approval screen, closed by default", () => {
    const console = consolePage("n", { ...cfg, mailDomain: "", engine: true });
    expect(console).toContain("function whyFaceId()");
    // Under the button with the rest of what only explains (21 Dec 2026): the sign button stays in the first screen.
    expect(console).toMatch(/el\('div','acts',\[b,[^\n]*\n[^\n]*whyFaceId\(\),print\(p\)/);
    const view = approveViewPage("n", cfg);
    expect(view).toContain("el('details','why'");
    // The screen carries the words it needs, and no <details open>: the terms stay first.
    expect(view).toContain("cs.eng.why_h");
    expect(view).not.toMatch(/<details[^>]*\bopen\b/);
  });
});
