// "Why Face ID?" (16 Dec 2026): on the console's approval card and on the dedicated approval screen, a person can open
// why the payment waits for them and what the passkey signs, in English and Dutch. The words make no claim the code does
// not hold: only a passkey approves (CLAUDE.md, invariant 1), and the execution guard re-checks the signed terms before
// any transfer (invariant 2).
import { describe, expect, it } from "vitest";
import { MESSAGES } from "../src/ui/i18n.js";
import { consolePage } from "../cloud/src/console.js";
import { approveViewPage } from "../cloud/src/approveView.js";
import { SIGN_CARD_JS, TIMING_JS } from "../cloud/src/consoleSignCard.js";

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
    // In the one fold under the button, with the rest of what only explains (22 Dec 2026).
    expect(console).toMatch(/noChannel\(p\),needs,\s*el\('div','acts',\[b\]\),said,bankLine\(p\),signFold\(/);
    expect(SIGN_CARD_JS).toContain("t('cs.eng.why_h')");
    expect(SIGN_CARD_JS, "closed").not.toMatch(/\.open\s*=|'open'/);
    const view = approveViewPage("n", cfg);
    expect(view).toContain("el('details','why'");
    // The screen carries the words it needs, and no <details open>: the terms stay first.
    expect(view).toContain("cs.eng.why_h");
    expect(view).not.toMatch(/<details[^>]*\bopen\b/);
  });

  it("the fold hides nothing a signer has to know: a warning, a hold, a waiting time and a needed payment window stay above the button", () => {
    const page = consolePage("n", { ...cfg, mailDomain: "", engine: true });
    const card = /const needs=el\('div',''\);\n[^\n]*\n[^\n]*\n/.exec(page)![0], at = (x: string) => { const i = card.indexOf(x); expect(i, x).toBeGreaterThan(0); return i; };
    for (const x of ["pmw('twin_btn')", "t('cs.eng.cooling'", "...terms(p)", "noChannel(p)", "needs,"]) expect(at(x), x).toBeLessThan(at("el('div','acts',[b])"));
    expect(at("bankLine(p)")).toBeLessThan(at("signFold("));
    expect(SIGN_CARD_JS.slice(SIGN_CARD_JS.indexOf("function signFold"))).not.toMatch(/warnings|cooling|copy_held|no_channel|practice_now|second_key/);
    expect(page).toMatch(/if\(m==='needed'&&needs\)needs\.replaceChildren\(note\(w,'warn'\)\)/);
    for (const lang of ["en", "nl"] as const) expect(MESSAGES[lang]["cs.pq.made_classical"]).not.toMatch(/PRF|classical|klassiek|\bleg\b/);
  });

  it("both pages read again when it goes out right before the prompt, and open no prompt when that changed or cannot be read", async () => {
    const changed = new Function(`${TIMING_JS}return timingChanged`)() as (p: object, read: () => Promise<unknown>) => Promise<unknown>;
    const p = { kind: "invoice_payment", status: "PENDING_APPROVAL" }, now = { ...p, practice_now: true };
    expect(await changed(p, async () => now)).toBe(now); // a stop was lifted: it would go out at once
    expect(await changed(now, async () => p)).toBe(p); // a stop was put on: it would wait
    expect(await changed(p, async () => p)).toBeNull();
    expect(await changed(now, async () => now)).toBeNull();
    await expect(changed(p, async () => { throw new Error("no answer"); })).rejects.toThrow("no answer");
    for (const html of [consolePage("n", { ...cfg, mailDomain: "", engine: true }), approveViewPage("n", cfg)]) {
      const read = html.search(/await timingChanged\(p,/), prompt = html.search(/(?<!function )approvalCredential\((?:p|signed),allow/);
      expect(read).toBeGreaterThan(0); expect(prompt).toBeGreaterThan(read);
      expect(html.slice(read, prompt)).toMatch(/cs\.eng\.timing_changed'\),'warn'\)\);return\}/);
    }
  });
});
