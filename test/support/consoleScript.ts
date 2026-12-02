// Reading a page's inline module script by its syntax, not its text (test/cloud-enterprise.test.ts): the arguments of
// every call to a named function, as source text, and a top-level `const name = <arrow>` run here as a function. A
// reformatting of the minified script (spacing, quotes kept) leaves these the same; a change of what it does does not.
import ts from "typescript";

/** The page's module script (the one with the nonce), as JavaScript source. */
function scriptOf(html: string): ts.SourceFile {
  const m = /<script type="module"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) throw new Error("the page has no module script");
  return ts.createSourceFile("page.js", m[1]!, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
}

/** Every call to `name(...)` in the page's script, each as its arguments' source text. */
export function scriptCalls(html: string, name: string): string[][] {
  const sf = scriptOf(html);
  const out: string[][] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name) out.push(n.arguments.map((a) => a.getText(sf)));
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** A `const name = (…) => …` of the page's script, made a function here; it may use only its arguments and globals. */
export function pageConst<F>(html: string, name: string): F {
  const sf = scriptOf(html);
  let init: string | null = null;
  const visit = (n: ts.Node): void => {
    if (init === null && ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.initializer && ts.isArrowFunction(n.initializer)) init = n.initializer.getText(sf);
    else ts.forEachChild(n, visit);
  };
  visit(sf);
  if (init === null) throw new Error(`the page's script has no const ${name} = (…) => …`);
  return new Function(`return (${init});`)() as F;
}
