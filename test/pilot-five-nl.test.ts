// The trial in Dutch (22 Dec 2026; cloud/src/try/pilotFiveNl.ts): every word of the page and every sentence the trial's
// server says has its Dutch, the page's script and the report use the same rule, and English is untouched.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FINDING_WORDS, KEPT_WORDS, NEXT_WORDS, VERDICT_WORDS } from "../cloud/src/try/pilotFive.js";
import { COPY_NL, NL_TRY_EXACT, NL_TRY_JS, NL_TRY_PATTERNS, nlText, STEPS_NL } from "../cloud/src/try/pilotFiveNl.js";
import { COPY, pilotPage, reportGonePage, reportPage, STEPS } from "../cloud/src/try/pilotFivePage.js";

const src = (f: string) => readFileSync(new URL(`../cloud/src/try/${f}`, import.meta.url), "utf8");
const holes = (s: string) => (s.match(/\{\w\}/g) ?? []).sort().join();
const nlx = new Function(`${NL_TRY_JS.replace("__EXACT__", () => JSON.stringify(NL_TRY_EXACT)).replace("__PATTERNS__", () => JSON.stringify(NL_TRY_PATTERNS))};return nlx`)() as (s: string) => string;
const strings = (code: string) => [...code.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map((m) => m[1]!.replace(/\\'/g, "'"));

describe("the trial in Dutch", () => {
  it("has the same keys as the English page, and a step for each step", () => {
    expect(Object.keys(COPY_NL).sort()).toEqual(Object.keys(COPY).sort());
    expect(Object.keys(COPY_NL.kept)).toEqual(Object.keys(COPY.kept));
    expect(Object.keys(COPY_NL.keptHead)).toEqual(Object.keys(COPY.keptHead));
    expect(STEPS_NL).toHaveLength(STEPS.length);
  });

  it("has every short word the page's script asks for, with the same blanks", () => {
    const script = src("pilotFivePage.ts");
    // Each X(…) call: its first argument's strings, whatever ternary chooses between them.
    const asked = [...script.matchAll(/\bX\(/g)].flatMap((m) => {
      const i = m.index! + 2; let depth = 1, end = i;
      for (; depth && end < script.length; end++) { if (script[end] === "(") depth++; if (script[end] === ")") depth--; }
      const arg = script.slice(i, end - 1).replace(/,\{[a-z]:[\s\S]*$/, "");
      return strings(arg).filter((s) => /[a-z]{2}/i.test(s) && !["string", "refused", "passkey,pq", "passkey_and_pq", "passkey", "NotAllowedError"].includes(s));
    });
    expect(asked.length).toBeGreaterThan(60);
    for (const s of asked) { expect(NL_TRY_EXACT[s], s).toBeTruthy(); expect(holes(NL_TRY_EXACT[s]!), s).toBe(holes(s)); }
    // And the sentence said when an answer brings none (words(answer, sentence)).
    for (const m of script.matchAll(/words\(\w+\.json,'((?:[^'\\]|\\.)+)'\)/g)) expect(NL_TRY_EXACT[m[1]!.replace(/\\'/g, "'")], m[1]).toBeTruthy();
  });

  it("has every reason, every next step and every refusal of the trial's server", () => {
    for (const s of [...Object.values(FINDING_WORDS), ...Object.values(NEXT_WORDS), ...Object.values(VERDICT_WORDS)]) expect(nlText(s), s).not.toBe(s);
    const refusals = [...src("pilotFive.ts").matchAll(/new TryRefused\(\d+, "\w+", (?:"([^"]+)"|`([^`]+)`)\)/g)].map((m) => m[1] ?? m[2]!.replace(/\$\{euro\([^)]*\)\}/g, "€1,250").replace(/\$\{[^}]*\}/g, "2026-12-29"));
    expect(refusals.length).toBeGreaterThan(20);
    for (const s of refusals) expect(nlText(s), s).not.toBe(s);
  });

  it("has what an upload hears when there is no room for its file (cloud/src/storageQuota.ts)", async () => {
    const { PlatformStorageFull, reserveStorage, DEMO_STORAGE_QUOTA } = await import("../cloud/src/storageQuota.js");
    const { ensureSchema } = await import("../cloud/src/app.js");
    const { sqliteSql } = await import("../cloud/src/node.js");
    const sql = sqliteSql(); await ensureSchema(sql);
    const own = await reserveStorage(sql, "t_try_x", DEMO_STORAGE_QUOTA.bytes + 1, 1, new Date("2026-12-25T10:00:00Z"), DEMO_STORAGE_QUOTA).then(() => "", (e: Error) => e.message);
    expect(nlText(own)).toBe("De opslag van deze proef is vol (hooguit 200 bestanden, 40 MB). Er is niets bewaard.");
    expect(nlText(new PlatformStorageFull().message)).toMatch(/^Purser kan nu geen bestanden meer bewaren\./);
  });

  // 22 Dec 2026: two sentences of the trial's server ("You signed a test copy…") reached the Dutch report in English and
  // only the browser check saw it: a sentence is found here by its shape, wherever in the file it stands. A new one that
  // has no Dutch fails; one that no visitor reads is named below.
  it("has every sentence written in the trial's server and in its page's script, wherever it stands", () => {
    const code = (s: string) => s.replace(/^\s*(?:\/\/|\/\*|\*).*$/gm, "").replace(/\s\/\/ .*$/gm, "");
    const said = (s: string) => s.replace(/\$\{limitWords\}|\$\{euro\([^)]*\)\}/g, "€1,250").replace(/\$\{[^}]*\}/g, "3");
    const notShown = [/^(?:SELECT|INSERT|UPDATE|DELETE) /, /^You \(CFO\)$/, /^Test copy of an invoice you uploaded, made by Purser/, /^New supplier, added once by a person\. Then: $/];
    const server = [...code(src("pilotFive.ts")).matchAll(/(summary: )?(?:"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`)/g)].filter((m) => !m[1]).map((m) => said(m[2] ?? m[3]!))
      .filter((s) => /^[A-Z]\S*\s/.test(s) && !notShown.some((n) => n.test(s)) && !(Object.values(KEPT_WORDS) as string[]).includes(s)); // KEPT_WORDS: the page says COPY.kept, by its key
    expect(server.length).toBeGreaterThan(60);
    for (const s of server) expect(nlText(s), s).not.toBe(s);
    const page = src("pilotFivePage.ts"), from = page.indexOf("const SCRIPT = String.raw`"), script = strings(code(page.slice(from, page.indexOf("\n`;", from)))).filter((s) => /^[A-Z]\S*\s\S/.test(s) || /[a-z] [a-z]+ [a-z]/.test(s) && /[.!?]\s*$/.test(s));
    expect(script.length).toBeGreaterThan(60);
    for (const s of script) expect(nlText(s), s).not.toBe(s);
  });

  it("puts amounts in Dutch figures and leaves what it does not know as it came", () => {
    expect(nlText("New supplier, added once by a person. Then: Above your €1,250.50 limit")).toBe("Nieuwe leverancier, één keer toe te voegen door een persoon. Daarna: Boven je limiet van € 1.250,50");
    expect(nlText("Bakkerij Above B.V.")).toBe("Bakkerij Above B.V.");
    for (const s of ["Under your €500 limit, all checks passed", "First invoice from this supplier. Once it's on file, it would wait for your signature (above your €500 limit)", "Held", "x", "", "Invoice 3", "constructor"]) expect(nlx(s)).toBe(nlText(s));
  });

  it("says je, never u", () => {
    for (const s of [...JSON.stringify(COPY_NL).split('"'), ...Object.values(NL_TRY_EXACT), ...NL_TRY_PATTERNS.map((p) => p[1])]) expect(s).not.toMatch(/(?:^|[\s(])(?:[Uu]w?)(?=[\s.,:;?!)]|$)/);
  });

  it("draws the page and the report in the asked language, each with the way to the other", () => {
    const nl = pilotPage("n", { rpId: "localhost", open: true }, "nl"), en = pilotPage("n", { rpId: "localhost", open: true });
    expect(nl).toContain('<html lang="nl">'); expect(nl).toContain(`<h1>${COPY_NL.title}</h1>`); expect(nl).toContain('<a href="/pilot" lang="en" hreflang="en">English</a>');
    expect(en).toContain('<html lang="en">'); expect(en).toContain('<a href="/pilot?lang=nl" lang="nl" hreflang="nl">Nederlands</a>');
    expect(en).not.toContain("NLT="); expect(nl).not.toMatch(/__[A-Z]+__/); expect(en).not.toMatch(/__[A-Z]+__/);
    const body = { v: 1, company: "Veldhoven Bikes", made_at: "2026-12-22T10:00:00.000Z", limit: "500.00", reader: "parser", totals: { would_pay: 0, needs_you: 290400, held: 0 },
      invoices: [{ label: "Invoice 1", why: "Above your €500 limit", total: "2904.00", currency: "EUR", due_date: null, verdict: "needs_you" }],
      signed: { of: "Invoice 1", terms_sha256: "a3".repeat(32), asked_sha256: null, total: "2904.00", currency: "EUR", signatures: "passkey", signed_at: "2026-12-22T10:01:00.000Z", account_ending: "3000", one_cent_refused: true, paid_sandbox: true } } as Parameters<typeof reportPage>[1]["body"];
    const r = reportPage("n", { body, expires_at: "2026-12-29T10:00:00.000Z" }, "nl", "/pilot/r/abc");
    expect(r).toContain("Wat Purser zou hebben gedaan"); expect(r).toContain("Boven je limiet van € 500"); expect(r).toContain("€\u00a02.904,00"); expect(r).toContain("<b>Factuur 1</b>");
    expect(r).toContain('<a href="/pilot/r/abc" lang="en"');
    const main = /<main[\s\S]*<\/main>/.exec(r)![0].replace(/<[^>]+>/g, " ");
    expect(main).not.toMatch(/\b(?:the|your|was|with|signed|paid|invoice)\b/i);
    expect(reportGonePage("nl")).toContain("Dit rapport is er niet meer");
  });
});
