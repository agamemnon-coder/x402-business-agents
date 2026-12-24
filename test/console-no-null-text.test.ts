// No "null" on a console page (12 Dec 2026). The DOM's own replaceChildren, append, prepend, after and before turn a null
// argument into the text "null" (the console's el() skips null children; these do not): the Invoices page showed "null"
// under its totals, and the Pay selected panel would have once its batch was signed. This reads the page's one script
// by its syntax and refuses any such call with a null, a `cond ? x : null` or a `cond && x` among its arguments.
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";

const html = consolePage("n0nce", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });
const src = /<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(html)![1]!;
const sf = ts.createSourceFile("page.js", src, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const unwrap = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) ? unwrap(e.expression) : e);
const isNull = (e: ts.Expression) => unwrap(e).kind === ts.SyntaxKind.NullKeyword;
/** Every DOM call of the script that would write "null" (or "false") as text. */
function nullTexts(): string[] {
  const bad: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ["replaceChildren", "append", "prepend", "after", "before"].includes(n.expression.name.text)) {
      for (const a of n.arguments) {
        const x = unwrap(a);
        if (isNull(x) || (ts.isConditionalExpression(x) && (isNull(x.whenTrue) || isNull(x.whenFalse))) || (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)) bad.push(n.getText(sf).slice(0, 200));
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return bad;
}

describe("the console writes no 'null' into a page", () => {
  it("no replaceChildren, append, prepend, after or before gets a null, a cond ? x : null or a cond && x", () => {
    expect(nullTexts()).toEqual([]);
  });
  it("the Invoices totals and the batch card spread their optional parts instead", () => {
    expect(src).toContain("totals.replaceChildren(line,...(ct.skipped?[el('p','sub',t('cs.il.skipped',{n:ct.skipped}))]:[]));");
    expect(src).toContain("...(st?[...(extra||[]),batchTable(ids,r,st,rows),batchHash(p)]");
    // What stands above that table is optional too: every empty part is dropped before it is handed over.
    expect(src).toContain("a.settled&&a.settled.error?note(a.settled.error,'warn'):null].filter(Boolean));");
  });
});
