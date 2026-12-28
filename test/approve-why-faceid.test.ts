// "Why Face ID?" (16 Dec 2026): on the console's approval card and on the dedicated approval screen, a person can open
// why the payment waits for them and what the passkey signs, in English and Dutch. The words make no claim the code does
// not hold: only a passkey approves (CLAUDE.md, invariant 1), and the execution guard re-checks the signed terms before
// any transfer (invariant 2).
import { describe, expect, it } from "vitest";
import { MESSAGES } from "../src/ui/i18n.js";
import { consolePage } from "../cloud/src/console.js";
import { approveViewPage } from "../cloud/src/approveView.js";
import { WAITS_KINDS } from "../cloud/src/batchCard.js";
import { COOLDOWN_KINDS } from "../src/policy/cooldown.js";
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
    expect(console).toMatch(/const say=mine\?signSay\(signTerms\(p\),b,\{/);
    expect(console).toMatch(/noChannel\(p\),needs,p\.spc&&mine&&!keyNext\?el\('p','sub',t\('cs\.spc\.check'\)\):null,\s*say,earlierNote\(p,was\),mine\?made\?two\(2\):null:two\(1\),el\('div','acts',\[b\]\),mine\?otherWay\(\):null,said,bankLine\(p\),signFold\(/);
    expect(SIGN_CARD_JS).toContain("t('cs.eng.why_h')");
    expect(SIGN_CARD_JS, "closed").not.toMatch(/\.open\s*=|'open'/);
    const view = approveViewPage("n", cfg);
    expect(view).toContain("el('details','why'");
    // The screen carries the words it needs, and no <details open>: the terms stay first.
    expect(view).toContain("cs.eng.why_h");
    expect(view).not.toMatch(/<details[^>]*\bopen\b/);
  });

  it("says that a second confirmation follows only for what waits for one: never for a new supplier, which is on file at once", () => {
    expect([...WAITS_KINDS].sort()).toEqual([...COOLDOWN_KINDS].sort());
    const page = consolePage("n", { ...cfg, mailDomain: "", engine: true }), line = /const noChannel=.*;/.exec(page)![0];
    const said = new Function("eng", "t", "el", "note", "channelLink", "WAITS_KINDS", `${line}return noChannel`)({ cancel_window: { minutes: 10 }, alert_channels: 0 }, (k: string) => k, (_t: string, _c: string, x: string[]) => x[0], (x: string) => x, () => "", WAITS_KINDS) as (p: object) => string | null;
    for (const kind of COOLDOWN_KINDS) expect(said({ kind }), kind).toBe("cs.eng.no_channel ");
    for (const kind of ["payee_add", "payee_change", "policy_change", "agent_onboard", "fx_conversion"]) expect(said({ kind }), kind).toBeNull();
    expect(approveViewPage("n", cfg)).toContain("else if(WAITS_KINDS.includes(p.kind)&&eng.cancel_window&&eng.cancel_window.minutes>0&&eng.alert_channels===0)");
    expect(approveViewPage("n", cfg)).toMatch(/WAITS_KINDS=\[/);
  });

  it("the fold hides nothing a signer has to know: a warning, a hold, a waiting time and a needed payment window stay above the button", () => {
    const page = consolePage("n", { ...cfg, mailDomain: "", engine: true });
    const card = /const needs=el\('div',''\),[^\n]*;\n[^\n]*\n[^\n]*\n/.exec(page)![0], at = (x: string) => { const i = card.indexOf(x); expect(i, x).toBeGreaterThan(0); return i; };
    for (const x of ["pmw('twin_btn')", "t('cs.eng.cooling'", "...shown", "noChannel(p)", "needs,"]) expect(at(x), x).toBeLessThan(at("el('div','acts',[b])"));
    expect(at("bankLine(p)")).toBeLessThan(at("signFold("));
    expect(SIGN_CARD_JS.slice(SIGN_CARD_JS.indexOf("function signFold"))).not.toMatch(/warnings|cooling|copy_held|no_channel|practice_now|second_key/);
    expect(page).toMatch(/if\(m==='needed'&&needs\)needs\.replaceChildren\(note\(w,'warn'\)\)/);
    for (const lang of ["en", "nl"] as const) expect(MESSAGES[lang]["cs.pq.made_classical"]).not.toMatch(/PRF|classical|klassiek|\bleg\b/);
  });

  it("both pages read again when it goes out right before the prompt, and open no prompt when that changed or cannot be read", async () => {
    class Expired extends Error {}
    type P = { kind: string; status: string; terms_sha256: string; practice_now?: true };
    const { changed, words } = new Function("t", "Expired", `${TIMING_JS}return {changed:timingChanged,words:changedWords}`)((k: string, v?: { n: string }) => k + (v ? ` ${v.n}` : ""), Expired) as { changed: (p: P, read: () => Promise<P | undefined>) => Promise<P | null>; words: (p: P, q: P, eng: object) => string };
    const p: P = { kind: "invoice_payment", status: "PENDING_APPROVAL", terms_sha256: "a" }, now: P = { ...p, practice_now: true };
    expect(await changed(p, async () => now)).toBe(now); // a stop was lifted: it would go out at once
    expect(await changed(now, async () => p)).toBe(p); // a stop was put on: it would wait
    expect(await changed(p, async () => p)).toBeNull();
    expect(await changed(now, async () => now)).toBeNull();
    // Cancelled, signed by another or other terms: no prompt either, for a payment and for a change of the rules.
    for (const kind of ["invoice_payment", "policy_change"]) for (const x of [{ status: "REJECTED" }, { status: "APPROVED" }, { terms_sha256: "b" }]) {
      const q = { ...p, kind, ...x }; expect(await changed({ ...p, kind }, async () => q), JSON.stringify(x)).toBe(q); expect(words({ ...p, kind }, q, {})).toBe("cs.eng.changed_open");
    }
    const eng = (alert_channels: number) => ({ alert_channels, cancel_window: { minutes: 10 } });
    expect(words(now, p, eng(1)), "it says how long it waits").toBe("cs.eng.timing_waits 10");
    expect(words(now, p, eng(0)), "the page's own line says what it waits for").toBe("cs.eng.timing_changed");
    expect(words(p, now, eng(1))).toBe("cs.eng.timing_changed");
    // The read failed: nothing was sent, so it says that this press signed nothing and is no lost answer (./approvalAnswer.ts answerLost).
    for (const e of [new TypeError("Failed to fetch"), Object.assign(new Error("x"), { status: 502 })]) {
      const said = await changed(p, async () => { throw e; }).catch((x: unknown) => x as Error & { status?: number });
      expect(said).toMatchObject({ name: "Error", message: "cs.eng.not_checked" }); expect(said).not.toHaveProperty("status");
    }
    await expect(changed(p, async () => undefined)).rejects.toThrow("cs.eng.not_checked");
    await expect(changed(p, async () => { throw new Expired("over"); })).rejects.toBeInstanceOf(Expired);
    // About this press only: an earlier one, a first key or a first person may have signed (test/cloud-second-key.test.ts).
    for (const k of ["cs.eng.not_checked", "cs.eng.changed_open", "cs.eng.timing_waits", "cs.eng.timing_changed"] as const) {
      expect(MESSAGES.en[k], k).toMatch(/^This press signed nothing\. .*(try again|do anything else|if you agree|to sign)\.$/); expect(MESSAGES.en[k], k).not.toMatch(/nothing is signed/i);
      expect(MESSAGES.nl[k], k).toMatch(/^Met deze druk is niets getekend\. .*(probeer het opnieuw|voordat je verdergaat|als je akkoord bent|om te tekenen)\.$/); expect(MESSAGES.nl[k], k).not.toMatch(/er is (nog )?niets getekend/i);
    }
    for (const html of [consolePage("n", { ...cfg, mailDomain: "", engine: true }), approveViewPage("n", cfg)]) {
      const read = html.search(/await timingChanged\(p,/), prompt = html.search(/(?<!function )approvalCredential\((?:p|signed),allow/);
      expect(read).toBeGreaterThan(0); expect(prompt).toBeGreaterThan(read);
      expect(html.slice(read, prompt)).toMatch(/note\(changedWords\(p,other,(?:eng|now)\),'warn'\)\);(?:if\(movedOn\(p,other\)\)await o\.moved\(\);)?return\}/);
    }
  });
});
