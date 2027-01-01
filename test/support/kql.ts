// The part of Kusto's query language that Purser's alarms and its picture in Azure are written in (infra/azure/services/monitor/*.kql
// and monitor-board/*.kql), to ask them of sample rows without Azure. It throws on anything else, so a query that grows past it fails its test instead of passing it.
// What it follows: learn.microsoft.com/kusto/query (read 29 Dec 2026). summarize without "by" answers one row also for no
// rows; max and min leave nulls out; "contains" does not look at capitals; an ordering with a null is not true.
// Read 31 Dec 2026, for the picture: let, union, datatable, arg_max, maxif, take_anyif, bin, case, ago, datetime_diff, top, sort. A column
// that one side of a union does not have is null in its rows. avg leaves nulls out; dcount counts exactly here, and nearly in Azure.
// And for the rules of Microsoft Sentinel (services/sentinel/): join (inner, leftouter; a right column whose name is taken gets a 1), prev over sorted rows,
// ingestion_time (a row's own $here, else its TimeGenerated), split, make_set, matches regex, startswith (no capitals), hourofday, and the two geo functions: the place of an
// address is asked of the test, the distance is worked out on a sphere.
// It is no proof that Azure takes the query: Microsoft's own parser is asked that by hand (monitor.md).
type Value = string | number | boolean | Date | null | Record<string, unknown> | unknown[];
export type Row = Record<string, Value>;
type Expr = (r: Row) => Value;

/** Words Kusto keeps for itself where a name would stand: found the hard way with its own parser. */
const KEPT = new Set(["first", "last", "by", "where", "in", "and", "or", "of", "on", "with", "to", "step", "from", "kind", "table", "database", "nulls", "asc", "desc", "let", "union", "datatable"]);
const UNIT: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };

function tokens(text: string): string[] {
  const out: string[] = [], re = /\s+|('(?:[^'\\]|\\.)*'|\d+[smhd]\b|\d+(?:\.\d+)?|[A-Za-z_]\w*|!contains\b|==|!=|>=|<=|[|(),.=<>;:+*/[\]-])/y;
  while (re.lastIndex < text.length) {
    const at = re.lastIndex, m = re.exec(text);
    if (!m) throw new Error(`kql: cannot read ${JSON.stringify(text.slice(at, at + 20))}`);
    if (m[1]) out.push(m[1]);
  }
  return out;
}

const num = (v: Value): number | null => (v instanceof Date ? v.getTime() : typeof v === "number" ? v : null);
const str = (v: Value): string => (v === null || v === undefined ? "" : typeof v === "string" ? v : v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v));

const day = (v: Value): Date | null => { if (v instanceof Date) return v; const s = str(v), ms = /^\d{4}-\d{2}-\d{2}/.test(s) ? Date.parse(s) : NaN; return Number.isNaN(ms) ? null : new Date(ms); };
const PART: Record<string, number> = { minute: 60_000, hour: 3_600_000, day: 86_400_000 };

const FUNCTIONS: Record<string, (...v: Value[]) => Value> = {
  // Text that is no JSON stays the text it is, and has no fields.
  parse_json: (v = null) => { try { return JSON.parse(str(v)) as Value; } catch { return v; } },
  tostring: (v = null) => str(v),
  tolower: (v = null) => str(v).toLowerCase(),
  tolong: (v = null) => (v === null || v === "" || !Number.isFinite(Number(v)) ? null : Math.trunc(Number(v))),
  isnull: (v = null) => v === null,
  isnotnull: (v = null) => v !== null,
  isempty: (v = null) => str(v) === "",
  isnotempty: (v = null) => str(v) !== "",
  tobool: (v = null) => (typeof v === "boolean" ? v : str(v) === "true" ? true : str(v) === "false" ? false : null),
  todouble: (v = null) => (v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v)),
  todatetime: (v = null) => day(v),
  strcat: (...v) => v.map(str).join(""),
  coalesce: (...v) => v.find((x) => x !== null && x !== undefined) ?? null,
  round: (v = null, to = 0) => { const n = num(v); return n === null ? null : Number(n.toFixed(Number(to))); },
  bin: (v = null, size = null) => { const n = num(v), s = num(size)!; if (n === null) return null; const at = Math.floor(n / s) * s; return v instanceof Date ? new Date(at) : at; },
  // Crossed boundaries, as Kusto counts them: 10:59 to 11:01 is one hour.
  datetime_diff: (part = null, to = null, from = null) => { const u = PART[str(part)], a = num(to), b = num(from); if (!u) throw new Error(`kql: datetime_diff by ${str(part)} is not known here`); return a === null || b === null ? null : Math.floor(a / u) - Math.floor(b / u); },
  // The first condition that is true; the last value when none is.
  case: (...v) => { for (let n = 0; n + 1 < v.length; n += 2) if (v[n] === true) return v[n + 1]!; return v.at(-1)!; },
  iff: (when = null, yes = null, no = null) => (when === true ? yes : no),
  not: (v = null) => (typeof v === "boolean" ? !v : null),
  toint: (v = null) => (typeof v === "boolean" ? Number(v) : v === null || v === "" || !Number.isFinite(Number(v)) ? null : Math.trunc(Number(v))),
  split: (v = null, by = null) => str(v).split(str(by)),
  hourofday: (v = null) => (v instanceof Date ? v.getUTCHours() : null),
  strcat_array: (v = null, by = null) => (Array.isArray(v) ? v.map((x) => str(x as Value)).join(str(by)) : null),
  set_has_element: (v = null, x = null) => (Array.isArray(v) ? v.some((y) => str(y as Value) === str(x)) : null),
  geo_distance_2points: (lon1 = null, lat1 = null, lon2 = null, lat2 = null) => {
    const [a, b, c, d] = [lon1, lat1, lon2, lat2].map((v) => (num(v) === null ? null : (num(v)! * Math.PI) / 180)) as (number | null)[];
    if (a == null || b == null || c == null || d == null) return null;
    return 2 * 6_371_000 * Math.asin(Math.sqrt(Math.sin((d - b) / 2) ** 2 + Math.cos(b) * Math.cos(d) * Math.sin((c - a) / 2) ** 2));
  },
  extract: (pattern = null, group = null, from = null) => new RegExp(str(pattern)).exec(str(from))?.[Number(group)] ?? "",
};
/** How many it takes; an odd number of three or more for case, and one or more for the two that take any. */
const TAKES: Record<string, number | ((n: number) => boolean)> = { iff: 3, extract: 3, split: 2, strcat_array: 2, set_has_element: 2, geo_distance_2points: 4, bin: 2, datetime_diff: 3, round: (n) => n === 1 || n === 2, case: (n) => n >= 3 && n % 2 === 1, strcat: (n) => n >= 1, coalesce: (n) => n >= 2 };
/** Those that take a condition last. */
const IF = new Set(["countif", "maxif", "take_anyif"]);
const TOTALS: Record<string, (rows: Row[], of: Expr | null) => Value> = {
  count: (rows) => rows.length,
  countif: (rows) => rows.length,
  maxif: (rows, of) => TOTALS.max!(rows, of),
  take_anyif: (rows, of) => rows.map(of!).find((v) => v !== null && v !== undefined) ?? null,
  sum: (rows, of) => rows.reduce((a, r) => a + (num(of!(r)) ?? 0), 0),
  avg: (rows, of) => { const v = rows.map((r) => num(of!(r))).filter((x) => x !== null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; },
  dcount: (rows, of) => new Set(rows.map((r) => str(of!(r)))).size,
  make_set: (rows, of) => [...new Map(rows.map(of!).filter((v) => v !== null && v !== undefined).map((v) => [str(v), v])).values()],
  take_any: (rows, of) => rows.map(of!)[0] ?? null,
  min: (rows, of) => rows.map(of!).reduce<Value>((a, b) => (b === null ? a : a === null || num(b)! < num(a)! ? b : a), null),
  max: (rows, of) => rows.map(of!).reduce<Value>((a, b) => (b === null ? a : a === null || num(b)! > num(a)! ? b : a), null),
};

/** The rows a query answers, asked of these tables. `clock`: what now() and ago() go by; a query that asks for them without one throws. */
export function kql(query: string, tables: Record<string, Row[]>, clock?: number, places: (address: string) => { country: string; latitude: number; longitude: number } | null = () => null): Row[] {
  /** Of rows that were sorted: the one before each. */
  const earlier = new WeakMap<Row, Row | null>();
  /** The columns of what a step gave, also when it gave no row: a join still has them then. */
  const headed = new WeakMap<Row[], string[]>();
  const made = new Map<string, Row[]>(), fixed = new Map<string, Value>();
  const time = (): number => { if (clock === undefined) throw new Error("kql: what time is it?"); return clock; };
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
    if (op === "startswith") { next(); const r = minus(); return (x) => str(l(x)).toLowerCase().startsWith(str(r(x)).toLowerCase()); }
    if (op === "matches") { next(); eat("regex"); const r = minus(); return (x) => new RegExp(str(r(x))).test(str(l(x))); }
    if (op === "contains" || op === "!contains") { next(); const r = minus(); return (x) => str(l(x)).toLowerCase().includes(str(r(x)).toLowerCase()) === (op === "contains"); }
    if (op === "==" || op === "!=") {
      next();
      const r = minus();
      // Two nulls are neither the same nor different; a null and something else are different (kusto/query/scalar-data-types/null-values).
      return (x) => { const a = l(x), b = r(x); if ((a ?? null) === null || (b ?? null) === null) return typeof (a ?? b ?? null) === "string" ? (str(a) === str(b)) === (op === "==") : (a ?? b ?? null) !== null && op === "!="; if (typeof a === "boolean" || typeof b === "boolean") return (a === b) === (op === "=="); return (typeof a === "string" || typeof b === "string" ? str(a) === str(b) : num(a) === num(b)) === (op === "=="); };
    }
    if (op === ">=" || op === ">" || op === "<=" || op === "<") {
      next();
      const r = minus();
      return (x) => { const a = num(l(x)), b = num(r(x)); return a !== null && b !== null && (op === ">=" ? a >= b : op === ">" ? a > b : op === "<=" ? a <= b : a < b); };
    }
    return l;
  };
  const times = (): Expr => { let a = field(); while (peek() === "*" || peek() === "/") { const by = next(), l = a, r = field(); a = (x) => { const p = num(l(x)), q = num(r(x)); return p === null || q === null || (by === "/" && q === 0) ? null : by === "*" ? p * q : p / q; }; } return a; };
  const minus = (): Expr => { let a = times(); while (peek() === "-" || peek() === "+") { const by = next(), l = a, r = times(); a = (x) => { const p = num(l(x)), q = num(r(x)); return p === null || q === null ? null : by === "-" ? p - q : p + q; }; } return a; };
  const field = (): Expr => {
    let a = one();
    while (peek() === "." || peek() === "[") {
      if (peek() === "[") { next(); const l = a, k = minus(); eat("]"); a = (x) => { const o = l(x), n = num(k(x)); return Array.isArray(o) && n !== null ? (o[n] as Value) ?? null : null; }; continue; }
      next(); const l = a, k = next(); a = (x) => { const o = l(x); return o !== null && typeof o === "object" && !Array.isArray(o) && !(o instanceof Date) && Object.hasOwn(o, k) ? (o[k] as Value) : null; }; }
    return a;
  };
  const one = (): Expr => {
    const x = next();
    if (x === "(") { const e = either(); eat(")"); return e; }
    if (x.startsWith("'")) { const v = x.slice(1, -1).replace(/\\(.)/g, (_a, c: string) => (c === "n" ? "\n" : c)); return () => v; }
    if (/^\d/.test(x)) { const m = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(x)!, v = Number(m[1]) * (m[2] ? UNIT[m[2]]! : 1); return () => v; }
    if (!isName(x)) throw new Error(`kql: ${x} is no value`);
    if (x === "true" || x === "false") return () => x === "true";
    if (peek() === "(" && (x === "now" || x === "ago")) {
      next();
      const back = x === "ago" ? minus() : null;
      eat(")");
      return (r) => new Date(time() - (back ? num(back(r))! : 0));
    }
    if (peek() === "(" && x === "ingestion_time") { next(); eat(")"); return (r) => r.$here ?? r.TimeGenerated ?? null; }
    if (peek() === "(" && x === "prev") {
      next(); const of = name(); eat(")");
      return (r) => { if (!earlier.has(r)) throw new Error("kql: prev over rows that nobody sorted"); return earlier.get(r)?.[of] ?? null; };
    }
    if (peek() === "(" && x === "geo_info_from_ip_address") { next(); const of = minus(); eat(")"); return (r) => places(str(of(r))); }
    if (peek() === "(") {
      const f = Object.hasOwn(FUNCTIONS, x) ? FUNCTIONS[x]! : null;
      if (!f) throw new Error(`kql: the function ${x} is not known here`);
      next();
      const of = list(either);
      eat(")");
      const takes = TAKES[x] ?? 1;
      if (typeof takes === "number" ? of.length !== takes : !takes(of.length)) throw new Error(`kql: ${x} is asked wrongly`);
      return (r) => f(...of.map((e) => e(r)));
    }
    if (KEPT.has(x)) throw new Error(`kql: ${x} is no name`);
    return (r) => { if (Object.hasOwn(r, x)) return r[x]!; if (fixed.has(x)) return fixed.get(x)!; throw new Error(`kql: there is no column ${x}`); };
  };
  const list = <T>(item: () => T): T[] => { const out = [item()]; while (peek() === ",") { next(); out.push(item()); } return out; };
  const named = (): [string, Expr] => { const n = name(); if (peek() !== "=") return [n, (r) => { if (!Object.hasOwn(r, n)) throw new Error(`kql: there is no column ${n}`); return r[n]!; }]; next(); return [n, either()]; };

  /** Where rows come from: a table, one made with let, several under each other, or rows written out. */
  const source = (): Row[] => {
    if (peek() === "(") { next(); const rows = pipe(); eat(")"); return rows; }
    if (peek() === "union") {
      next();
      const parts = list(source), columns = [...new Set(parts.flatMap((rs) => rs.flatMap((r) => Object.keys(r))))];
      return parts.flat().map((r) => Object.fromEntries(columns.map((c) => [c, r[c] ?? null])));
    }
    if (peek() === "datatable") {
      next(); eat("(");
      const columns = list(() => { const n = name(); eat(":"); const kind = next(); if (kind !== "string" && kind !== "long") throw new Error(`kql: a column of the kind ${kind} is not known here`); return n; });
      eat(")"); eat("[");
      const values = list(() => one()({}));
      eat("]");
      if (values.length % columns.length) throw new Error("kql: a row of the datatable is not whole");
      return Array.from({ length: values.length / columns.length }, (_x, r) => Object.fromEntries(columns.map((c, n) => [c, values[r * columns.length + n]!])));
    }
    const table = name();
    if (made.has(table)) return made.get(table)!;
    if (!Object.hasOwn(tables, table)) throw new Error(`kql: there is no table ${table}`);
    return tables[table]!;
  };
  const sorted = (rows: Row[], of: Expr, down: boolean): Row[] => rows.map((r) => ({ r, v: of(r) })).sort((a, b) => {
    // As Kusto: nulls last going down, first going up.
    if (a.v === null || b.v === null) return a.v === b.v ? 0 : (a.v === null) === down ? 1 : -1;
    const x = num(a.v), y = num(b.v), d = x !== null && y !== null ? x - y : str(a.v) < str(b.v) ? -1 : str(a.v) > str(b.v) ? 1 : 0;
    return down ? -d : d;
  }).map((x) => x.r);
  const way = (): boolean => { if (peek() === "asc") { next(); return false; } if (peek() === "desc") next(); return true; };

  const pipe = (): Row[] => {
    let rows = source();
    while (peek() === "|") {
      eat("|");
      const op = next();
      if (op === "where") { const e = either(), had = headed.get(rows); rows = rows.filter((r) => e(r) === true); if (had) headed.set(rows, had); }
      // A name made here cannot be read by the one beside it, as in Kusto.
      else if (op === "extend") { const cols = list(named), before = rows; rows = before.map((r) => ({ ...r, ...Object.fromEntries(cols.map(([n, e]) => [n, e(r)])) })); }
      else if (op === "project") { const cols = list(named), before = rows; rows = before.map((r) => Object.fromEntries(cols.map(([n, e]) => [n, e(r)]))); headed.set(rows, cols.map(([n]) => n)); }
      else if (op === "distinct") { const cols = list(named), seen = new Map(rows.map((r) => { const row = Object.fromEntries(cols.map(([n, e]) => [n, e(r)])); return [JSON.stringify(row), row] as const; })); rows = [...seen.values()]; }
      else if (op === "sort") {
        eat("by");
        const by = list((): readonly [Expr, boolean] => { const of = minus(); return [of, way()]; });
        for (const [of, down] of [...by].reverse()) rows = sorted(rows, of, down);
        rows.forEach((r, n) => earlier.set(r, rows[n - 1] ?? null));
      }
      else if (op === "join") {
        eat("kind"); eat("=");
        const kind = next();
        if (kind !== "inner" && kind !== "leftouter") throw new Error(`kql: a join of the kind ${kind} is not known here`);
        const right = source();
        eat("on");
        const on = list(name), key = (r: Row): string => JSON.stringify(on.map((c) => { if (!Object.hasOwn(r, c)) throw new Error(`kql: there is no column ${c}`); return r[c]; })), columns = headed.get(right) ?? [...new Set(right.flatMap((r) => Object.keys(r)))];
        rows = rows.flatMap((l) => {
          const same = right.filter((r) => key(r) === key(l)), put = (r: Row | null): Row => ({ ...l, ...Object.fromEntries(columns.map((c) => [Object.hasOwn(l, c) ? `${c}1` : c, r?.[c] ?? null])) });
          return same.length ? same.map(put) : kind === "inner" ? [] : [put(null)];
        });
      }
      else if (op === "top") { const n = Number(next()); eat("by"); const of = minus(); rows = sorted(rows, of, way()).slice(0, n); }
      else if (op === "summarize") {
        const totals = list((): readonly [string, (rs: Row[]) => Value | Row] => {
          // The newest row of each group: its time, and the columns that are named, each under its own name.
          if (peek() === "arg_max") {
            next(); eat("(");
            const of = name();
            eat(",");
            const cols = list(name);
            eat(")");
            return ["", (rs) => { const best = rs.reduce<Row | null>((a, r) => { const v = num(r[of]!); return v === null || (a && num(a[of]!)! >= v) ? a : r; }, null); return Object.fromEntries([of, ...cols].map((c) => { if (rs.length && !Object.hasOwn(rs[0]!, c)) throw new Error(`kql: there is no column ${c}`); return [c, best?.[c] ?? null]; })); }];
          }
          const n = name();
          eat("=");
          const f = next();
          if (!Object.hasOwn(TOTALS, f)) throw new Error(`kql: the total ${f} is not known here`);
          eat("(");
          const of = peek() === ")" ? [] : list(either);
          eat(")");
          if (!(f === "make_set" && of.length === 2) && of.length !== (f === "count" ? 0 : f !== "countif" && IF.has(f) ? 2 : 1)) throw new Error(`kql: ${f} is asked wrongly`);
          const when = IF.has(f) ? of.at(-1)! : null, what = f === "countif" ? null : of[0] ?? null;
          return [n, (rs) => TOTALS[f]!(when ? rs.filter((r) => when(r) === true) : rs, what)];
        });
        let by: string[] | null = null;
        // A group may be made here: its column is there before the rows are put together.
        if (peek() === "by") { next(); const cols = list(named), before = rows; by = cols.map(([n]) => n); rows = before.map((r) => ({ ...r, ...Object.fromEntries(cols.map(([n, e]) => [n, e(r)])) })); }
        const groups = new Map<string, Row[]>();
        if (!by) groups.set("", rows);
        else for (const r of rows) { const k = JSON.stringify(by.map((b) => r[b])); groups.set(k, [...(groups.get(k) ?? []), r]); }
        rows = [...groups.values()].map((rs) => ({ ...Object.fromEntries((by ?? []).map((b) => [b, rs[0]![b]!])), ...Object.assign({}, ...totals.map(([n, f]) => (n ? { [n]: f(rs) } : f(rs)))) as Row }));
        headed.set(rows, [...by ?? [], ...totals.flatMap(([n]) => n || [])]);
      } else throw new Error(`kql: the step ${op} is not known here`);
    }
    return rows;
  };

  while (peek() === "let") {
    next();
    const n = name();
    eat("=");
    const x = peek();
    if (x === "toscalar") { next(); eat("("); const rows = pipe(); eat(")"); fixed.set(n, rows.length ? Object.values(rows[0]!)[0] ?? null : null); }
    else if (x === "(" || x === "union" || x === "datatable" || (x !== undefined && (made.has(x) || Object.hasOwn(tables, x)))) made.set(n, pipe());
    else if (x !== undefined && isName(x) && !fixed.has(x) && t[i + 1] !== "(") throw new Error(`kql: there is no table ${x}`);
    else fixed.set(n, either()({}));
    eat(";");
  }
  const rows = pipe();
  if (i < t.length) throw new Error(`kql: ${t[i]!} where | or the end should be`);
  return rows;
}
