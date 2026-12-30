// Every line the repository holds that an attack, an evaluation or a test ever put in front of a screen: the strings of its
// JSON records, its text fixtures, the string literals of the case files and the tests, and the invoices the case files
// print. test/honest-lines.test.ts reads them to show that a change to the screens lets none of them go.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { ADV_V2_CASES, printed } from "../../src/evals/adversarialV2Cases.js";
import { ADV_V17_CASES } from "../../src/evals/adversarialV17Cases.js";
import { generateHeldout } from "../../src/evals/heldout/generate.js";
import { BILL_TRICKS } from "../../src/redteam/billTricks.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const FOLDERS = ["docs/evals", "docs/redteam", "fixtures", "src/evals", "src/redteam", "src/gameday", "test"];
/** This comparison's own files say what is new, not what was held before. */
const OWN = /honest-lines|held-lines-before|corpusLines/;

export function corpusLines(): string[] {
  const out = new Set<string>();
  const add = (s: string): void => { for (const l of s.split("\n")) if (l.trim().length >= 3 && l.length <= 5000) out.add(l); };
  const strings = (v: unknown): void => {
    if (typeof v === "string") add(v);
    else if (Array.isArray(v)) v.forEach(strings);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { add(k); strings(x); }
  };
  for (const folder of FOLDERS) for (const f of readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" })) {
    if (OWN.test(f) || !/\.(?:json|txt|md|xml|eml|csv|html|ts)$/.test(f)) continue;
    const text = readFileSync(join(ROOT, folder, f), "utf8");
    if (f.endsWith(".json")) { try { strings(JSON.parse(text)); } catch { add(text); } continue; }
    if (!f.endsWith(".ts")) { add(text); continue; }
    const visit = (n: ts.Node): void => {
      if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) add(n.text);
      if (ts.isTemplateExpression(n)) add(n.head.text + n.templateSpans.map((s) => `X${s.literal.text}`).join(""));
      ts.forEachChild(n, visit);
    };
    visit(ts.createSourceFile(f, text, ts.ScriptTarget.Latest, false));
  }
  for (const k of [...ADV_V2_CASES, ...ADV_V17_CASES]) add(printed(k.doc));
  strings(JSON.parse(JSON.stringify(BILL_TRICKS)));
  for (let i = 0; i < 10; i++) strings(JSON.parse(JSON.stringify(generateHeldout(`2026-12-2${i}`, String(i).padStart(32, "a")))));
  return [...out];
}
