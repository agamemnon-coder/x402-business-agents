// A function whose own source text is sent to a page or a worker (29 Dec 2026). In the deployed Worker that text is minified,
// and what it leans on outside itself has another name there, or none: on 29 December no pilot's own PDF was read for that.
// So: every place in the source that does it is on this list, and each is taken out of the page as its bundle makes it and run
// where it can see nothing but itself. The Worker's are bundled as wrangler does it (minified, names kept); the three pages of
// the site are written out before the bundle, by tsx, which keeps names and minifies nothing (src/relay/assets.ts).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { linkAllowed } from "../cloud/src/ask/core.js";
import { normaliseAmount } from "../cloud/src/try/amount.js";
import { nothingToSign, oneCentResult, payResult } from "../cloud/src/try/pilotFivePage.js";
import { callSaid, claudeCall, claudeMeter, pausedNotice, readerOf, stepNote } from "../cloud/src/try/presentMode.js";
import { adminKeyOf } from "../cloud/src/adminKeys.js";
import { uncheckedLine, verdictWords } from "../src/proof/verifyPage.js";
import { annexMarkdown } from "../src/redesign/pilotScope.js";

type Fn = (...a: never[]) => unknown;
/** Where each text goes to: a Worker's page, or a page of the site. The walk for hidden text has a test of its own, and so has the cut out of a scan's page (test/azure-whole-walk.test.ts, in the built server). */
const WORKER = ["linkAllowed", "normaliseAmount", "nothingToSign", "payResult", "oneCentResult", "callSaid", "claudeCall", "readerOf", "pausedNotice", "claudeMeter", "stepNote"], SITE = ["adminKeyEntry", "adminKeyOf", "verdictWords", "uncheckedLine", "annexMarkdown"];
const ELSEWHERE = ["scanPdfText", "besidePdfText", "named", "cropPages"];

const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name === "node_modules" ? [] : e.isDirectory() ? files(join(d, e.name)) : /(?<!\.d|\.gen)\.ts$/.test(e.name) ? [join(d, e.name)] : []));
/** Every name whose own text the source takes: a function of this file, or one it imports. */
function takenAsText(): string[] {
  const sources = ["src", "cloud/src", "worker/src", "packages", "apps"].flatMap(files).map((f) => ({ f, s: readFileSync(f, "utf8") })), all = sources.map((x) => x.s).join("\n"), found = new Set<string>();
  const imports = (s: string, name: string) => new RegExp(`import (?:type )?\\{[^}]*\\b${name}\\b[^}]*\\}`).test(s);
  const isFunction = (own: string, name: string) => new RegExp(`(?:function\\*? ${name}\\b|\\b(?:const|let) ${name}\\b[^=\\n]*= (?:async )?(?:function|\\([^\\n]*=>|\\w+ =>))`).test(imports(own, name) ? all : own);
  for (const { f, s } of sources) {
    if (!s.includes(".toString()") && !s.includes("Function.prototype.toString")) continue;
    if (/Function\.prototype\.toString/.test(s)) found.add(`${f}: Function.prototype.toString`);
    const sf = ts.createSourceFile(f, s, ts.ScriptTarget.Latest, true);
    // Only text put into text: in a template, joined to one with +, or handed to replace() for one.
    const joined = (n: ts.Node): boolean => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken && [n.left, n.right].some((x) => ts.isStringLiteralLike(x) || ts.isTemplateExpression(x) || ts.isTaggedTemplateExpression(x) || joined(x));
    const walk = (n: ts.Node, inText: boolean): void => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "toString" && !n.arguments.length && ts.isIdentifier(n.expression.expression) && inText && isFunction(s, n.expression.expression.text)) found.add(n.expression.expression.text);
      ts.forEachChild(n, (c) => { walk(c, inText || ts.isTemplateSpan(n) || joined(n) || (ts.isCallExpression(n) && /\.(?:replace|exec)$/.test(n.expression.getText()))); });
    };
    walk(sf, false);
  }
  return [...found].sort();
}

const dir = mkdtempSync(join(tmpdir(), "purser-as-text-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const FORMS = { deployed: { minify: true, keepNames: true }, "minified, no names": { minify: true }, "names kept": { keepNames: true } } as const;
/** The Worker's pages' own scripts out of a bundle in one form. */
async function scripts(form: keyof typeof FORMS): Promise<string> {
  const out = join(dir, `${form.replace(/\W/g, "")}.mjs`);
  await build({ stdin: { contents: 'import { askPage } from "./cloud/src/ask/page.ts"; import { AMOUNT_JS } from "./cloud/src/try/amount.ts"; import { pilotPage } from "./cloud/src/try/pilotFivePage.ts"; import { presentExtra } from "./cloud/src/try/presentMode.ts"; export const made = () => [askPage("n", { embed: false }), AMOUNT_JS, pilotPage("n", { rpId: "localhost" }), presentExtra("public").script];', resolveDir: process.cwd(), loader: "ts" },
    bundle: true, format: "esm", platform: "neutral", mainFields: ["module", "main"], conditions: ["workerd", "worker", "browser"], external: ["node:*", "cloudflare:*"], target: "es2024", outfile: out, logLevel: "silent", ...FORMS[form] });
  return ((await import(pathToFileURL(out).href)) as { made(): string[] }).made().join("\n");
}
/** The site's pages as the relay's assets are written: by tsx itself, in a process of its own. */
const sitePages = (): string => execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e",
  'const [a, v, p] = await Promise.all([import("./src/ops/adminKeyPage.ts"), import("./src/proof/verifyPage.ts"), import("./src/redesign/pilotScope.ts")]); process.stdout.write([a.adminKeyPage(), v.verifyBundlePage({}), p.pilotScopePage()].join("\\n"));'], { encoding: "utf8", maxBuffer: 64 << 20 });
/** A function's text as the page has it, `const x=…;` or `function x(…){…}`, whole. */
function textOf(script: string, name: string): string {
  const at = new RegExp(`(?:\\b(?:const|var) ${name} ?= ?|(?:async )?function ${name}\\()`).exec(script);
  if (!at) throw new Error(`${name} is not in the page`);
  const declared = at[0].includes("function"), sf = ts.createSourceFile("x.js", script.slice(at.index), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS), first = sf.statements[0]!;
  return declared ? first.getText() : (first as ts.VariableStatement).declarationList.declarations[0]!.initializer!.getText();
}
/** Run with nothing around it but the language and what every browser has. */
const alone = (text: string): Fn => runInNewContext(`(${text})`, { URL, crypto, TextEncoder, btoa }) as Fn;

const SAY = { valid: "geldig", validRefused: "geldig, geweigerd", invalid: "ongeldig", signer: "!" }, PART = { partial: "{p} van {n}", unpinned: "u {c}", others: "o {c}" };
const F = (o: object) => o as never;
/** What each is asked: every branch it has. */
const ASKED: Readonly<Record<string, { own: Fn; with: unknown[][] }>> = {
  linkAllowed: { own: linkAllowed, with: [["https://purseragent.com/a", ["purseragent.com"]], ["https://purseragent.com.evil.example", ["purseragent.com"]], ["x", []], ["http://purseragent.com", ["purseragent.com"]]] },
  normaliseAmount: { own: normaliseAmount, with: [["10k"], ["€ 10.000,00"], ["1850.5"], ["-1"], ["1.850,01", "1.00"], ["EUR 10,000.00"], ["1.5k"]] },
  nothingToSign: { own: nothingToSign, with: [[[]], [["held"]], [["held", "would_pay"]], [["would_pay"]], [["signed"]]] },
  payResult: { own: payResult, with: [[200, "paid", false], [200, "failed", false, { transfer_status: null }], [500, undefined, false], [0, undefined, true], [409, "x", false], [200, "paid_once", false]] },
  oneCentResult: { own: oneCentResult, with: [[200, "refused"], [200, "expired"], [200, "paid"], [500, undefined]] },
  callSaid: { own: callSaid, with: [["ap.checker_decided", { request_id: "req_1", reason: " it  fits ".repeat(20), action: "pay_now" }], ["ap.payer_proposed", { request_id: "r", reason: "x", rail: "sepa", pay_on: "2026-01-01" }], ["ap.coded", { request_id: "r", reason: "x", account: "4100" }], ["x", {}]] },
  claudeCall: { own: claudeCall, with: [["claude.read", {}], ["claude.fallback", { request_id: "req_1", cost_usd_micros: 5 }], ["agent.run", { claude_ms: "10,20,x" }], ["agent.run", { cost_usd_micros: 1 }], ["x", {}]] },
  readerOf: { own: readerOf, with: [["ap.received", { read_by: "parser" }], ["ap.received", { read_by: "claude:x" }], ["claude.capped", {}], ["claude.read", {}], ["x", {}]] },
  pausedNotice: { own: pausedNotice, with: [["pool_day_cap", true, { pool_day_cap: "the cap" }], ["switch_off", false, {}], ["no_key", false, {}], ["busy", true, {}], ["y", true, {}]] },
  claudeMeter: { own: claudeMeter, with: [[[], "code"], [[], "claude"], [[{ who: "Reader", n: 2, cost: 1900, model: "claude-sonnet-5" }, { who: "Checker", cost: 10 }, { who: "Reader", cost: 5 }], "claude"]] },
  stepNote: { own: stepNote, with: ["invoice", "reading", "work", "workCash", "approve", "books", "pay", "z"].flatMap((g) => [[g, "code", 0], [g, "claude", 2], [g, "claude", 0]]) },
  verdictWords: { own: verdictWords, with: [[false, null, SAY], [true, { decision: { outcome: "refused" } }, SAY], [true, { purser_signature: {} }, SAY]] },
  uncheckedLine: { own: uncheckedLine, with: [[[{ check: "post-quantum signature", ok: false, unchecked: true }, { check: "a", ok: true }], { state: "pinned" }, PART], [[{ check: "purser signature", ok: false, unchecked: true }], { state: "unpinned" }, PART], [[{ check: "b", ok: false, unchecked: true }], { state: "pinned" }, PART]] },
};

describe("a function sent as its own text", () => {
  it("is one of these, and a new one is told here first", () => {
    expect(takenAsText()).toEqual([...WORKER, ...SITE, ...ELSEWHERE].sort());
    expect(Object.keys(ASKED).sort()).toEqual([...WORKER, "verdictWords", "uncheckedLine"].sort());
  });

  describe.each(Object.keys(FORMS) as (keyof typeof FORMS)[])("in the Worker's pages, %s", (form) => {
    let page = "";
    beforeAll(async () => { page = await scripts(form); }, 90_000);
    it.each(WORKER)("%s runs by itself and says the same", (name) => {
      const sent = alone(textOf(page, name)), { own, with: asked } = ASKED[name]!;
      for (const a of asked) expect(JSON.stringify(sent(...(a as never[]))), JSON.stringify(a)).toBe(JSON.stringify(own(...(a as never[]))));
    });
  });

  describe("in the site's pages, as they are written out", () => {
    let page = "";
    beforeAll(() => { page = sitePages(); }, 90_000);
    it.each(["verdictWords", "uncheckedLine"])("%s runs by itself and says the same", (name) => {
      const sent = alone(textOf(page, name)), { own, with: asked } = ASKED[name]!;
      for (const a of asked) expect(sent(...(a as never[])), JSON.stringify(a)).toBe(own(...(a as never[])));
    });
    it("annexMarkdown has inner functions, so its page brings the bundler's helper along; with that it says the same", () => {
      const text = textOf(page, "annexMarkdown"), helper = /var __name = function \(f\) \{ return f; \};/.exec(page)?.[0];
      expect(helper).toBeTruthy(); expect(text).toContain("__name(");
      const sent = runInNewContext(`(() => { ${helper} return (${text}); })()`, {}) as Fn;
      for (const a of [{}, { company: "Bakkerij De Korrel B.V.", flows: ["supplier-invoices"], rails: ["simulated-bank"], perPayment: "1000", monthly: "500", currency: "EUR", approvers: "Max", weeks: "4", start: "2027-01-04", success: ["effort"], exit: "x" }]) expect(sent(F(a))).toBe(annexMarkdown(F(a)));
    });
    it("adminKeyOf makes the same key as the command, and its page refuses to be made with a helper in the text", async () => {
      expect(textOf(page, "adminKeyOf")).not.toMatch(/\b__[A-Za-z]+\(/);
      const sent = runInNewContext(`${textOf(page, "adminKeyEntry")}\n${textOf(page, "adminKeyOf")}\nadminKeyOf`, { URL, crypto, TextEncoder, btoa, Uint8Array, Date }) as typeof adminKeyOf;
      const a = { id: "max-2026q4", scopes: ["read"], days: 30, now: Date.UTC(2026, 11, 29), random: Uint8Array.from({ length: 32 }, (_x, i) => i), allScopes: ["read", "tenants"], maxDays: 100 };
      expect(await sent(a)).toEqual(await adminKeyOf(a));
    });
  });
});
