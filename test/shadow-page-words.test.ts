// Shadow mode and Log-in and keys in the portal (cloud/src/consoleShadow.ts, cloud/src/consolePq.ts): what the server says
// of an invoice and of a key is told in the reader's own language, never as a code, a name of a table or of a setting.
import { describe, expect, it } from "vitest";
import { PQ_WORDS } from "../cloud/src/consolePq.js";
import { SHADOW_WORDS } from "../cloud/src/consoleShadow.js";
import { shadowOf } from "../cloud/src/valueRoutes.js";
import { no, openConsole } from "./support/consoleRun.js";

const page = (lang: "en" | "nl") => openConsole<{ f: (r: object) => string }>("{f:sdWhy}", () => no(404, "none"), { lang }).f;
const limit = { currency: "EUR", cents: 50_000 };
const inv = (status: string, total = "100.00", currency = "EUR") => ({ status, total, currency, unsure: false });
const held = (...codes: string[]) => ({ findings: codes.map((code) => ({ code, level: "review", detail: "x" })) }) as never;

describe("Shadow mode, in the reader's words", () => {
  const cases = [
    shadowOf(inv("needs_review"), held("new_supplier", "unheard_of_code"), new Set(), limit), shadowOf(inv("blocked"), null, new Set(), limit),
    shadowOf(inv("paid"), null, new Set(["proposal.within_limit"]), limit), shadowOf(inv("ready"), null, new Set(), limit), shadowOf(inv("ready", "900.00"), null, new Set(), limit),
    shadowOf(inv("ready", "9.00", "GBP"), null, new Set(), limit), shadowOf(inv("ready", "nine"), null, new Set(), limit), shadowOf(inv("ready"), null, new Set(), null),
    shadowOf(inv("blocked"), null, new Set(), null, {}, { say: "check", because: "not_listed" } as never),
  ];
  it.each(["en", "nl"] as const)("why Purser would: every reason the server gives has a sentence, and no code is shown (%s)", (lang) => {
    const f = page(lang), said = cases.map((c, i) => f({ ...c, status: i === 0 ? "needs_review" : "ready", currency: i === 5 ? "GBP" : "EUR" }));
    for (const [i, s] of said.entries()) { expect(s, cases[i]!.why).not.toBe(cases[i]!.why); expect(s).not.toMatch(/_|undefined|\{/); }
    expect(new Set(said).size).toBe(cases.length);
    expect(said[4]).toContain("EUR 500.00");
    if (lang === "nl") for (const s of said) expect(s).not.toMatch(/\b(the|supplier|limit)\b/i);
  });
  it("what the company did: every answer of the server has its words in both languages", () => {
    for (const did of ["marked_paid", "marked_would_pay", "marked_rejected", "csv_paid", "paid_signed", "signed", "released", "rejected", "paid_alone", "paid", "waiting_cfo", "held", "open", "other"]) {
      for (const w of [SHADOW_WORDS.en, SHADOW_WORDS.nl]) expect((w as Record<string, string>)[`d_${did}`], did).toBeTruthy();
    }
  });
});

describe("Log-in and keys", () => {
  it("says in both languages how each thing is protected", () => {
    for (const w of [PQ_WORDS.en, PQ_WORDS.nl] as Record<string, string>[]) for (const s of ["hybrid", "partial", "classical", "off", "broken"]) expect(w[`s_${s}`]).toBeTruthy();
  });
});
