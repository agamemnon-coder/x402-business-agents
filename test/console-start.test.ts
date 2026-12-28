// "Set up your company", the Sandbox and /pilot's first step in the site's look (cloud/src/consoleStart.ts,
// cloud/src/try/pilotFivePage.ts; 23 Dec 2026). What a drawing may never do is fixed here: the company's pass sends and
// keeps nothing and never says "signed", the practice invoices never read as counted against the pilot's own, and
// /pilot's picture is an example that asks no server.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { COMPANY_PASS_DOMAIN, COMPANY_PASS_WAITING_SHA, START_JS, START_WORDS } from "../cloud/src/consoleStart.js";
import { pilotPage } from "../cloud/src/try/pilotFivePage.js";
import { SAMPLE_SHA256 } from "../src/redesign/homeDemo.js";
import { PACKS } from "../src/sandbox/generator.js";

const part = (s: string, a: string, b: string) => { const i = s.indexOf(a); expect(i, a).toBeGreaterThan(-1); return s.slice(i, s.indexOf(b, i)); };
const html = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });

describe("the company's pass on Set up your company", () => {
  const pass = part(START_JS, "function companyPass(){", "\n}\n");
  it("is drawn in the browser from the name, and nothing of it is sent, kept or called a signature", () => {
    expect(COMPANY_PASS_WAITING_SHA).toBe(createHash("sha256").update(COMPANY_PASS_DOMAIN).digest("hex"));
    expect(pass).toContain("crypto.subtle.digest('SHA-256'");
    expect(pass).not.toMatch(/fetch\(|api\(|engineCall\(|localStorage|sessionStorage|innerHTML/);
    expect(pass).toContain("setAttribute('aria-hidden','true')");
    for (const w of [START_WORDS.en, START_WORDS.nl]) expect(Object.values(w).join(" ")).not.toMatch(/\bsigned\b|getekend/i);
  });
  it("cannot take a payment's place: its hash has its own domain", () => {
    expect(COMPANY_PASS_DOMAIN).toBe("purser/company-pass/v1");
    expect(COMPANY_PASS_DOMAIN).not.toContain("approve");
  });
  it("stands beside the steps", () => expect(part(html, "function startView(", "\n}\n")).toContain("pass.name("));
});

describe("the Sandbox page", () => {
  const sb = part(html, "async function sandboxView(){", "\n}\n");
  it("offers every practice pack of the generator, in both languages", () => {
    for (const p of PACKS) { expect(sb).toContain(`'${p}'`); for (const w of [START_WORDS.en, START_WORDS.nl]) expect((w as Record<string, string>)[p]).toBeTruthy(); }
    expect(Object.keys(START_WORDS.nl)).toEqual(Object.keys(START_WORDS.en));
  });
  it("counts a company's own invoices and says so", () => { expect(START_WORDS.en.m_inv).toBe("Your own invoices"); expect(START_WORDS.nl.m_inv).toBe("Je eigen facturen"); });
  it("shows a held invoice as held, from the answer and never from the pack", () => {
    const rows = part(START_JS, "function filedRows(filed){", "\n}\n");
    expect(rows).toContain("f.invoice.payable"); expect(rows).not.toContain("f.fraud"); expect(rows).not.toContain("innerHTML");
  });
});

describe("/pilot's picture", () => {
  for (const [lang, word] of [["en", "Example invoice"], ["nl", "Voorbeeldfactuur"]] as const) it(`is an example and says so (${lang})`, () => {
    const page = pilotPage("n", { rpId: "localhost", open: false } as never, lang);
    expect(page).toContain(word); expect(page).toContain(SAMPLE_SHA256);
    const js = part(page, "function scene(){", "// 1. Sign in.");
    expect(js).not.toMatch(/fetch\(|api\(|navigator\.credentials|sessionStorage/);
    expect(js).toContain("prefers-reduced-motion");
    expect(page).toContain('class="pilot shut"');
  });
});
