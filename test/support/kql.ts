// The part of Kusto's query language that Purser's alarms are written in (infra/azure/services/monitor/*.kql), to ask them of
// sample rows without Azure. It throws on anything else, so a query that grows past it fails its test instead of passing it.
// What it follows: learn.microsoft.com/kusto/query (read 29 Dec 2026). summarize without "by" answers one row also for no
// rows; max and min leave nulls out; "contains" does not look at capitals; an ordering with a null is not true.
// It is no proof that Azure takes the query: Microsoft's own parser was asked that once, by hand (monitor.md).
type Value = string | number | boolean | Date | null | Record<string, unknown> | unknown[];
export type Row = Record<string, Value>;
type Expr = (r: Row) => Value;

/** Words Kusto keeps for itself where a name would stand: found the hard way with its own parser. */
const KEPT = new Set(["first", "last", "by", "where", "in", "and", "or", "of", "on", "with", "to", "step", "from", "kind", "table", "database", "nulls", "asc", "desc"]);
const UNIT: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };

function tokens(text: string): string[] {
  const out: string[] = [], re = /\s+|('(?:[^'\\]|\\.)*'|\d+[smhd]\b|\d+|[A-Za-z_]\w*|==|!=|>=|<=|[|(),.=<>-])/y;
  while (re.lastIndex < text.length) {
    const at = re.lastIndex, m = re.exec(text);
    if (!m) throw new Error(`kql: cannot read ${JSON.stringify(text.slice(at, at + 20))}`);
    if (m[1]) out.push(m[1]);
  }
  return out;
}

const num = (v: Value): number | null => (v instanceof Date ? v.getTime() : typeof v === "number" ? v : null);
const str = (v: Value): string => (v === null || v === undefined ? "" : typeof v === "string" ? v : v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v));

const FUNCTIONS: Record<string, (...v: Value[]) => Value> = {
  // Text that is no JSON stays the text it is, and has no fields.
  parse_json: (v = null) => { try { return JSON.parse(str(v)) as Value; } catch { return v; } },
  tostring: (v = null) => str(v),
  tolong: (v = null) => (v === null || v === "" || !Number.isFinite(Number(v)) ? null : Math.trunc(Number(v))),
  isnull: (v = null) => v === null,
  iff: (when = null, yes = null, no = null) => (when === true ? yes : no),
  extract: (pattern = null, group = null, from = null) => new RegExp(str(pattern)).exec(str(from))?.[Number(group)] ?? "",
};
const TAKES: Record<string, number> = { iff: 3, extract: 3 };
const TOTALS: Record<string, (rows: Row[], of: Expr | null) => Value> = {
  count: (rows) => rows.length,
  countif: (rows, of) => rows.filter((r) => of!(r) === true).length,
  min: (rows, of) => rows.map(of!).reduce<Value>((a, b) => (b === null ? a : a === null || num(b)! < num(a)! ? b : a), null),
  max: (rows, of) => rows.map(of!).reduce<Value>((a, b) => (b === null ? a : a === null || num(b)! > num(a)! ? b : a), null),
};

/** The rows a query answers, asked of these tables. */
export function kql(query: string, tables: Record<string, Row[]>): Row[] {
  const t = tokens(query.replace(/^\s*\/\/.*$/gm, ""));
  let i = 0;
  const peek = () => t[i], next = (): string => { const x = t[i++]; if (x === undefined) throw new Error("kql: it ends too soon"); return x; };
  const eat = (x: string): void => { const got = next(); if (got !== x) throw new Error(`kql: ${got} where ${x} should be`); };
  const isName = (x: string | undefined): x is string => x !== undefined && /^[A-Za-z_]/.test(x);
  const name = (): string => { const x = next(); if (!isName(x) || KEPT.has(x)) throw new Error(`kql: ${x} is no name`); return x; };

  const either = (): Expr => { let a = both(); while (peek() === "or") { next(); const l = a, r = both(); a = (x) => l(x) === true || r(x) === true; } return a; };
  const both = (): Expr => { let a = compared(); while (peek() === "and") { next(); const l = a, r = compared(); a = (x) => l(x) === true && r(x) === true; } return a; };
  const compared = (): Expr => {
    const l = minus(), op = peek();
    if (op === "in") {
      next(); eat("(");
      const of: Expr[] = [minus()];
      while (peek() === ",") { next(); of.push(minus()); }
      eat(")");
      return (x) => of.some((o) => str(o(x)) === str(l(x)));
    }
    if (op === "contains") { next(); const r = minus(); return (x) => str(l(x)).toLowerCase().includes(str(r(x)).toLowerCase()); }
    if (op === "==" || op === "!=") {
      next();
      const r = minus();
      return (x) => { const a = l(x), b = r(x); return (typeof a === "string" || typeof b === "string" ? str(a) === str(b) : num(a) === num(b)) === (op === "=="); };
    }
    if (op === ">=" || op === ">" || op === "<=" || op === "<") {
      next();
      const r = minus();
      return (x) => { const a = num(l(x)), b = num(r(x)); return a !== null && b !== null && (op === ">=" ? a >= b : op === ">" ? a > b : op === "<=" ? a <= b : a < b); };
    }
    return l;
  };
  const minus = (): Expr => { let a = field(); while (peek() === "-") { next(); const l = a, r = field(); a = (x) => { const p = num(l(x)), q = num(r(x)); return p === null || q === null ? null : p - q; }; } return a; };
  const field = (): Expr => {
    let a = one();
    while (peek() === ".") { next(); const l = a, k = next(); a = (x) => { const o = l(x); return o !== null && typeof o === "object" && !Array.isArray(o) && !(o instanceof Date) && Object.hasOwn(o, k) ? (o[k] as Value) : null; }; }
    return a;
  };
  const one = (): Expr => {
    const x = next();
    if (x === "(") { const e = either(); eat(")"); return e; }
    if (x.startsWith("'")) { const v = x.slice(1, -1).replace(/\\(.)/g, "$1"); return () => v; }
    if (/^\d/.test(x)) { const m = /^(\d+)([smhd]?)$/.exec(x)!, v = Number(m[1]) * (m[2] ? UNIT[m[2]]! : 1); return () => v; }
    if (!isName(x)) throw new Error(`kql: ${x} is no value`);
    if (peek() === "(") {
      const f = Object.hasOwn(FUNCTIONS, x) ? FUNCTIONS[x]! : null;
      if (!f) throw new Error(`kql: the function ${x} is not known here`);
      next();
      const of = list(either);
      eat(")");
      if (of.length !== (TAKES[x] ?? 1)) throw new Error(`kql: ${x} is asked wrongly`);
      return (r) => f(...of.map((e) => e(r)));
    }
    if (KEPT.has(x)) throw new Error(`kql: ${x} is no name`);
    return (r) => { if (!Object.hasOwn(r, x)) throw new Error(`kql: there is no column ${x}`); return r[x]!; };
  };
  const list = <T>(item: () => T): T[] => { const out = [item()]; while (peek() === ",") { next(); out.push(item()); } return out; };
  const named = (): [string, Expr] => { const n = name(); if (peek() !== "=") return [n, (r) => { if (!Object.hasOwn(r, n)) throw new Error(`kql: there is no column ${n}`); return r[n]!; }]; next(); return [n, either()]; };

  const table = name();
  if (!Object.hasOwn(tables, table)) throw new Error(`kql: there is no table ${table}`);
  let rows = tables[table]!;
  while (i < t.length) {
    eat("|");
    const op = next();
    if (op === "where") { const e = either(); rows = rows.filter((r) => e(r) === true); }
    // A name made here cannot be read by the one beside it, as in Kusto.
    else if (op === "extend") { const made = list(named), before = rows; rows = before.map((r) => ({ ...r, ...Object.fromEntries(made.map(([n, e]) => [n, e(r)])) })); }
    else if (op === "project") { const made = list(named), before = rows; rows = before.map((r) => Object.fromEntries(made.map(([n, e]) => [n, e(r)]))); }
    else if (op === "summarize") {
      const totals = list(() => {
        const n = name();
        eat("=");
        const f = next();
        if (!Object.hasOwn(TOTALS, f)) throw new Error(`kql: the total ${f} is not known here`);
        eat("(");
        const of = peek() === ")" ? null : either();
        eat(")");
        if ((f === "count") !== (of === null)) throw new Error(`kql: ${f} is asked wrongly`);
        return [n, (rs: Row[]) => TOTALS[f]!(rs, of)] as const;
      });
      let by: string[] | null = null;
      // A group may be made here: its column is there before the rows are put together.
      if (peek() === "by") { next(); const made = list(named), before = rows; by = made.map(([n]) => n); rows = before.map((r) => ({ ...r, ...Object.fromEntries(made.map(([n, e]) => [n, e(r)])) })); }
      const groups = new Map<string, Row[]>();
      if (!by) groups.set("", rows);
      else for (const r of rows) { const k = JSON.stringify(by.map((b) => r[b])); groups.set(k, [...(groups.get(k) ?? []), r]); }
      rows = [...groups.values()].map((rs) => ({ ...Object.fromEntries((by ?? []).map((b) => [b, rs[0]![b]!])), ...Object.fromEntries(totals.map(([n, f]) => [n, f(rs)])) }));
    } else throw new Error(`kql: the step ${op} is not known here`);
  }
  return rows;
}
