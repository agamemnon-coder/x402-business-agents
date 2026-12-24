// npx tsx scripts/mutation-guards.ts <plan|baseline|run> … : a small mutator for the lines that refuse.
//
// Stryker (npm run mutation) plants every kind of bug in the sixteen groups of stryker.config.mjs, and takes hours.
// This one asks one question of any file: which refusal can go without a test noticing? It plants only
//   - refuse:  an `if` whose body only returns, throws, continues or breaks never fires;
//   - operand: one term of an && or || in a condition is dropped;
//   - compare: < and <= (> and >=) change places;
//   - call:    a call on its own line to a guard (assert…, require…, check…, refuse…, verify…, ensure…) is left out;
//   - tenant:  one `tenant_id = ?` of a query holds for every tenant (the parameter stays, so the query still runs);
//   - where:   one other condition of a query holds for every row: `column = …` of an UPDATE or a DELETE, and in any
//              query `column IS NULL` and `column > ?` (used already, expired).
//   - key:     one condition of a TenantDb query (cloud/src/tenant.ts) is dropped: `{ id, status: "pending" }` asks the id.
// Nothing on disk changes: a vite plugin compiles every mutant into the module behind a switch, so one warm vitest
// serves all of them. `baseline` runs the test files once with no mutant on and records which mutants each file reaches;
// `run` then switches one mutant on at a time and runs the files that reach it, the most specific first, until one fails.
//
//   plan     <file.ts|file.ts#tenant> …                the mutants of these files (#kind,kind keeps only those kinds)
//   baseline --tests list.json <file.ts…> …            writes reports/mutation/guards-baseline.json
//   run      [--max 12] [--minutes 60] [--only id,id | --ids list.json]  writes reports/mutation/guards.json, a line per mutant
//            [--at-once]                                runs each file with all its mutants on, and halves them only where it
//                                                       fails: much faster where most survive (tenant), and as exact but for
//                                                       two mutants that undo each other
//
// MUTATION_GUARDS_DIR names another folder for these files, so that two sets of tests are measured apart.
// A mutant is reported "survived" when every file that reaches it ran, "capped" when --max stopped it earlier, "unreached"
// when no listed test reaches the line. A survivor is a question for a person, not a defect: a second layer may refuse.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Plugin } from "vite";
import type {} from "vitest/config"; // vite's UserConfig with vitest's own `test`
import type { TestModule, TestSpecification, Vitest } from "vitest/node";

export type Kind = "refuse" | "operand" | "compare" | "call" | "tenant" | "where" | "key";
export interface Mutant { id: string; file: string; line: number; kind: Kind; was: string; now: string }
interface Edit extends Mutant { start: number; end: number; apply: (inner: string) => string }

const GUARD = /^(assert|require|check|refuse|verify|ensure|guard|deny|must)([A-Z_]|$)/;
const FLIP = new Map<ts.SyntaxKind, string>([
  [ts.SyntaxKind.LessThanToken, "<="], [ts.SyntaxKind.LessThanEqualsToken, "<"],
  [ts.SyntaxKind.GreaterThanToken, ">="], [ts.SyntaxKind.GreaterThanEqualsToken, ">"],
]);
const TENANT_DB = new Set(["one", "select", "count", "update", "delete"]);
const one = (s: string): string => s.replace(/\s+/g, " ").slice(0, 300);

/** Does this statement only leave (return, throw, continue, break), whatever it logs first? */
function leaves(s: ts.Statement): boolean {
  if (ts.isBlock(s)) { const last = s.statements.at(-1); return last !== undefined && leaves(last); }
  return ts.isReturnStatement(s) || ts.isThrowStatement(s) || ts.isContinueStatement(s) || ts.isBreakStatement(s);
}

/** The conditions of a query that can be loosened: [start, end, kind, replacement] within the text. */
function loosen(sql: string): [number, number, Kind, string][] {
  const out: [number, number, Kind, string][] = [];
  if (!/\b(SELECT|UPDATE|DELETE|INSERT|WHERE|AND)\b/.test(sql)) return out;
  // An assignment (SET tenant_id = ?) is not a condition; everything after the last WHERE, AND, OR or ON is.
  for (const m of sql.matchAll(/(\b(?:WHERE|AND|OR|ON)\s+\(*)((?:\w+\.)?(\w+)\s*(=|<=?|>=?|IS NOT NULL|IS NULL)\s*(\?\d*|'[^']*'|(?:\w+\.)?\w+)?)/g)) {
    const op = m[4] ?? "", value = op.startsWith("IS") ? "" : m[5] ?? "";
    const at = m.index + (m[1] ?? "").length, col = m[3] ?? "", end = at + (op.startsWith("IS") ? (m[2] ?? "").indexOf(op) + op.length : (m[2] ?? "").length);
    if ((!value && !op.startsWith("IS")) || /^\s*([|+*(.-]|\$\{)/.test(sql.slice(end))) continue; // the rest of an expression
    const now = value.startsWith("?") ? `(${value} IS NOT NULL OR 1)` : "1";
    if (col === "tenant_id") { if (op === "=") out.push([at, end, "tenant", now]); }
    else if (op !== "=" || /^\s*(UPDATE|DELETE)\b/.test(sql)) out.push([at, end, "where", now]);
  }
  return out;
}

/** Every mutant of one source text. */
export function mutantsOf(file: string, text: string, kinds?: ReadonlySet<Kind>): Edit[] {
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: Edit[] = [];
  const add = (n: ts.Node, kind: Kind, now: string, apply: Edit["apply"], tag = ""): void => {
    if (kinds && !kinds.has(kind)) return;
    const start = n.getStart(src), { line, character } = src.getLineAndCharacterOfPosition(start);
    found.push({ id: `${file}:${line + 1}:${character + 1}|${kind}${tag}`, file, line: line + 1, kind, was: one(n.getText(src)), now: one(now).trim(), start, end: n.getEnd(), apply });
  };
  const visit = (n: ts.Node, inCondition: boolean): void => {
    if (ts.isIfStatement(n)) {
      if (leaves(n.thenStatement)) add(n.expression, "refuse", "false", () => "false");
      visit(n.expression, true); visit(n.thenStatement, false); if (n.elseStatement) visit(n.elseStatement, false);
      return;
    }
    if (ts.isExpressionStatement(n)) {
      const c = ts.isAwaitExpression(n.expression) ? n.expression.expression : n.expression;
      if (ts.isCallExpression(c)) {
        const name = ts.isPropertyAccessExpression(c.expression) ? c.expression.name.text : c.expression.getText(src);
        if (GUARD.test(name)) add(n.expression, "call", "(left out)", () => "undefined");
      }
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && TENANT_DB.has(n.expression.name.text)) {
      const [table, where] = n.arguments;
      if (table && where && ts.isStringLiteral(table) && ts.isObjectLiteralExpression(where)) where.properties.forEach((p, i) => {
        const rest = `{ ${where.properties.filter((q) => q !== p).map((q) => q.getText(src)).join(", ")} }`;
        add(where, "key", `${table.text}: ${rest}   [without ${p.getText(src)}]`, () => rest, `:${i + 1}`);
      });
    }
    if (ts.isBinaryExpression(n)) {
      const op = n.operatorToken.kind, l = n.left.getText(src), r = n.right.getText(src);
      if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
        // In `a && b` used as a value, dropping a term changes the type; only conditions count. A chain is taken whole.
        const terms: ts.Expression[] = [];
        const flat = (e: ts.Expression): void => { if (ts.isBinaryExpression(e) && e.operatorToken.kind === op) { flat(e.left); flat(e.right); } else terms.push(e); };
        flat(n);
        const sign = op === ts.SyntaxKind.BarBarToken ? " || " : " && ";
        if (inCondition) terms.forEach((_, i) => {
          const rest = terms.filter((_t, j) => j !== i).map((t) => t.getText(src)).join(sign);
          add(n, "operand", `${rest}   [without ${terms[i]?.getText(src) ?? ""}]`, () => `(${rest})`, `:${i + 1}/${terms.length}`);
        });
        terms.forEach((t) => visit(t, inCondition));
        return;
      }
      const flip = FLIP.get(op);
      if (flip) add(n, "compare", `${l} ${flip} ${r}`, () => `(${l} ${flip} ${r})`);
    }
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n))
      && !ts.isTaggedTemplateExpression(n.parent) && !ts.isImportDeclaration(n.parent) && !ts.isExportDeclaration(n.parent) && !ts.isLiteralTypeNode(n.parent)) {
      const raw = n.getText(src);
      loosen(raw.slice(1, -1)).forEach(([a, b, kind, now], i) => {
        const text1 = raw.slice(0, a + 1) + now + raw.slice(b + 1);
        add(n, kind, `… ${raw.slice(Math.max(0, a - 40), a + 1)}[${now}]${raw.slice(b + 1, b + 40)}`, () => text1, `:${i + 1}`);
      });
    }
    const cond = ts.isPrefixUnaryExpression(n) || ts.isParenthesizedExpression(n) ? inCondition
      : ts.isConditionalExpression(n) || ts.isReturnStatement(n) || ts.isVariableDeclaration(n) || ts.isArrowFunction(n) || ts.isWhileStatement(n);
    ts.forEachChild(n, (c) => visit(c, cond && !ts.isBlock(c)));
  };
  visit(src, false);
  return found;
}

/** The text with every mutant behind its switch. Mutants of one node share a chain of conditions. */
export function instrument(text: string, edits: Edit[]): string {
  const nodes = new Map<string, Edit[]>();
  for (const e of edits) { const k = `${e.start}:${e.end}`; nodes.set(k, [...(nodes.get(k) ?? []), e]); }
  const spans = [...nodes.values()].map((es) => ({ start: es[0]?.start ?? 0, end: es[0]?.end ?? 0, es })).sort((a, b) => a.start - b.start || b.end - a.end);
  let i = 0;
  const render = (from: number, to: number): string => {
    let out = "", at = from;
    while (i < spans.length) {
      const s = spans[i];
      if (!s || s.start >= to) break;
      i++;
      out += text.slice(at, s.start);
      const inner = render(s.start, s.end);
      out += `(${s.es.map((e) => `globalThis.__mutant?.(${JSON.stringify(e.id)})?${e.apply(inner)}:`).join("")}(${inner}))`;
      at = s.end;
    }
    return out + text.slice(at, to);
  };
  return render(0, text.length);
}

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const REPORTS = resolve(ROOT, process.env.MUTATION_GUARDS_DIR ?? "reports/mutation");
const SWITCH = resolve(REPORTS, "guards-switch.json"), BASELINE = resolve(REPORTS, "guards-baseline.json"), REPORT = resolve(REPORTS, "guards.json");
interface Baseline { mutants: Mutant[]; tests: { file: string; ms: number; passed: boolean; reaches: string[] }[] }

function parse(specs: string[]): Edit[] {
  // @list: the files named in a text file, one a line.
  return specs.flatMap((s) => (s.startsWith("@") ? readFileSync(s.slice(1), "utf8").split("\n").filter(Boolean) : [s])).flatMap((s) => {
    const [file = "", kinds] = s.split("#");
    return mutantsOf(file, readFileSync(resolve(ROOT, file), "utf8"), kinds ? new Set(kinds.split(",") as Kind[]) : undefined);
  });
}

async function vitest(edits: Edit[], workers: number): Promise<Vitest> {
  const byFile = new Map<string, Edit[]>();
  for (const e of edits) byFile.set(e.file, [...(byFile.get(e.file) ?? []), e]);
  const plugin: Plugin = {
    name: "purser-mutation-guards", enforce: "pre",
    transform(code, id) {
      const es = byFile.get(relative(ROOT, id.split("?")[0] ?? id).replaceAll("\\", "/"));
      return es ? { code: instrument(code, es), map: null } : null;
    },
  };
  const { createVitest } = await import("vitest/node");
  const setup = resolve(REPORTS, "guards-setup.mjs");
  // In the worker: which mutant is on, and which mutants the file reached (written when it ends, for the baseline).
  writeFileSync(setup, `import { readFileSync, writeFileSync } from "node:fs";
import { afterAll, expect } from "vitest";
const { on, reach } = JSON.parse(readFileSync(${JSON.stringify(SWITCH)}, "utf8"));
const seen = new Set();
globalThis.__mutant = reach ? (id) => { seen.add(id); return false; } : (id) => on.includes(id);
if (reach) afterAll(() => writeFileSync(reach + "/" + expect.getState().testPath.replace(/[^A-Za-z0-9.-]+/g, "_") + ".json", JSON.stringify({ file: expect.getState().testPath, ids: [...seen] })));
`);
  writeFileSync(SWITCH, JSON.stringify({ on: [], reach: null }));
  const v = await createVitest("test", { watch: false, reporters: [{}], maxWorkers: workers, testTimeout: 60_000, hookTimeout: 60_000,
    // Vitest keeps compiled modules on disk by their source: it would serve yesterday's mutants, and hand ours to the next plain run.
    fsModuleCache: false, passWithNoTests: true, root: ROOT }, // Beside the setup files of vitest.config.ts, which an option above would replace.
    { plugins: [plugin], test: { setupFiles: [setup] } });
  return v;
}

const arg = (args: string[], name: string): string | undefined => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1]; };

async function baseline(args: string[]): Promise<void> {
  const list = JSON.parse(readFileSync(arg(args, "--tests") ?? "", "utf8")) as string[];
  const workers = Number(arg(args, "--workers") ?? 2);
  const edits = parse(args), v = await vitest(edits, workers), reach = resolve(REPORTS, "guards-reach");
  mkdirSync(reach, { recursive: true });
  writeFileSync(SWITCH, JSON.stringify({ on: [], reach }));
  // A baseline cut short goes on where it stopped: the files that passed are not run again (delete the file to start over).
  const tests: Baseline["tests"] = existsSync(BASELINE) ? (JSON.parse(readFileSync(BASELINE, "utf8")) as Baseline).tests.filter((t) => t.passed) : [];
  const specs = specsOf(v, await v.globTestSpecifications(list), list.filter((f) => !tests.some((t) => t.file === f)));
  const mutants = edits.map(({ id, file, line, kind, was, now }) => ({ id, file, line, kind, was, now }));
  for (let i = 0; i < specs.length; i += 24) { // in slices, so that a run cut short keeps what it measured
    for (const m of await ranModules(v, specs.slice(i, i + 24))) {
      const failed = m.ok() ? undefined : [...m.children.allTests("failed")][0];
      if (!m.ok()) console.log(`does not pass: ${relative(ROOT, m.moduleId)}: ${failed?.name ?? ""} ${one((failed?.result().errors ?? m.errors())[0]?.message ?? "")}`);
      const file = relative(ROOT, m.moduleId), at = resolve(reach, `${m.moduleId.replace(/[^A-Za-z0-9.-]+/g, "_")}.json`);
      tests.push({ file, ms: Math.round(m.diagnostic().duration + m.diagnostic().collectDuration), passed: m.ok(), reaches: existsSync(at) ? (JSON.parse(readFileSync(at, "utf8")) as { ids: string[] }).ids : [] });
    }
    writeFileSync(BASELINE, JSON.stringify({ mutants, tests } satisfies Baseline));
    console.log(`${Math.min(i + 24, specs.length)}/${specs.length} test files, ${tests.filter((t) => !t.passed).length} do not pass here`);
  }
  await v.close();
}

/** Runs these files and answers for them alone (a kept vitest lists every file it ever ran). */
async function ranModules(v: Vitest, specs: TestSpecification[]): Promise<TestModule[]> {
  const ids = new Set(specs.map((s) => s.moduleId));
  return (await v.runTestSpecifications(specs)).testModules.filter((m) => ids.has(m.moduleId));
}

function specsOf(v: Vitest, all: TestSpecification[], files: string[]): TestSpecification[] {
  const by = new Map(all.map((s) => [relative(ROOT, s.moduleId), s]));
  return files.flatMap((f) => by.get(f) ?? []);
}

async function run(args: string[]): Promise<void> {
  const max = Number(arg(args, "--max") ?? 12), minutes = Number(arg(args, "--minutes") ?? 60), workers = Number(arg(args, "--workers") ?? 2);
  const only = arg(args, "--only")?.split(","), from = arg(args, "--ids");
  const base = JSON.parse(readFileSync(BASELINE, "utf8")) as Baseline;
  const ids = from ? JSON.parse(readFileSync(from, "utf8")) as string[] : only ?? null;
  const files = [...new Set(base.mutants.map((m) => m.file))], edits = parse(files);
  const done: (Mutant & { result: string; by?: string; ran: number })[] = existsSync(REPORT) ? JSON.parse(readFileSync(REPORT, "utf8")) as [] : [];
  const have = new Set(done.map((d) => d.id));
  const v = await vitest(edits, workers), all = await v.globTestSpecifications();
  const good = base.tests.filter((t) => t.passed), until = Date.now() + minutes * 60_000;
  const wins = new Map<string, number>(); // a file that caught a mutant of this module goes first for the next
  const byId = new Map(base.mutants.map((m) => [m.id, m]));
  const todo = ids ? ids.flatMap((id) => byId.get(id) ?? []) : base.mutants.filter((m) => !have.has(m.id)); // in the order asked
  const reachOf = (m: Mutant): Baseline["tests"] => {
    const score = (t: Baseline["tests"][number]): number => t.ms / 1000 + t.reaches.length / 100 - 20 * (wins.get(`${m.file} ${t.file}`) ?? 0);
    return good.filter((t) => t.reaches.includes(m.id)).sort((a, b) => score(a) - score(b));
  };
  const note = (m: Mutant, result: string, ran: number, of: number, by?: string): void => {
    if (by) wins.set(`${m.file} ${by}`, Math.min(5, (wins.get(`${m.file} ${by}`) ?? 0) + 1));
    const at = done.findIndex((d) => d.id === m.id);
    if (at >= 0) done.splice(at, 1);
    done.push({ ...m, result, ...(by ? { by } : {}), ran });
    writeFileSync(REPORT, JSON.stringify(done, null, 1));
    console.log(`${result.padEnd(9)} ${m.id}  ${m.was}  =>  ${m.now}  (${by ?? `${ran} of ${of} files`})`);
  };
  /** Runs these files, a few at a time, with these mutants on, until one fails. */
  const first = async (on: Mutant[], files1: string[]): Promise<{ by?: string; ran: number }> => {
    writeFileSync(SWITCH, JSON.stringify({ on: on.map((m) => m.id), reach: null }));
    let ran = 0;
    for (let i = 0; i < files1.length; i += workers) {
      const modules = await ranModules(v, specsOf(v, all, files1.slice(i, i + workers)));
      ran += modules.length;
      const by = modules.find((t) => !t.ok());
      if (by) return { by: relative(ROOT, by.moduleId), ran };
    }
    return { ran };
  };
  const judge = async (m: Mutant): Promise<void> => {
    if (Date.now() > until) return;
    const of = reachOf(m), r = await first([m], of.slice(0, max).map((t) => t.file));
    note(m, r.by ? "killed" : of.length > max ? "capped" : "survived", r.ran, of.length, r.by);
  };
  /** Which of these mutants the test file notices, found by halving the set while it fails. */
  const caught = async (set: Mutant[], file: string): Promise<Mutant[]> => {
    if (set.length === 0 || !(await first(set, [file])).by) return [];
    if (set.length === 1) return set;
    const half = Math.ceil(set.length / 2);
    return [...await caught(set.slice(0, half), file), ...await caught(set.slice(half), file)];
  };
  const reached: Mutant[] = [];
  for (const m of todo) { if (reachOf(m).length === 0) note(m, "unreached", 0, 0); else reached.push(m); }
  if (!args.includes("--at-once")) for (const m of reached) await judge(m);
  else {
    let left = reached;
    const files1 = good.filter((t) => t.reaches.some((id) => left.some((m) => m.id === id))).sort((a, b) => a.ms - b.ms);
    // Every file once with everything on: one that still passes notices none of them. Then the others, halved.
    const notice: Baseline["tests"] = [];
    for (let i = 0; i < files1.length && Date.now() < until; i += workers) {
      const some = files1.slice(i, i + workers);
      writeFileSync(SWITCH, JSON.stringify({ on: left.map((m) => m.id), reach: null }));
      const failing = new Set((await ranModules(v, specsOf(v, all, some.map((t) => t.file)))).filter((t) => !t.ok()).map((t) => relative(ROOT, t.moduleId)));
      notice.push(...some.filter((x) => failing.has(x.file)));
      console.log(`${Math.min(i + workers, files1.length)}/${files1.length} test files, ${notice.length} notice something${failing.size ? `: ${[...failing].join(", ")}` : ""}`);
    }
    for (const [i, t] of notice.entries()) {
      if (Date.now() > until) break;
      const found = await caught(left.filter((m) => t.reaches.includes(m.id)), t.file);
      for (const m of found) note(m, "killed", i + 1, files1.length, t.file);
      left = left.filter((m) => !found.includes(m));
    }
    for (const m of left) note(m, Date.now() > until ? "capped" : "survived", files1.length, files1.length);
  }
  await v.close();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...args] = process.argv.slice(2);
  mkdirSync(REPORTS, { recursive: true });
  if (cmd === "baseline") await baseline(args);
  else if (cmd === "run") await run(args);
  else for (const m of parse(args)) console.log(`${m.id}  ${m.was}  =>  ${m.now}`);
}
