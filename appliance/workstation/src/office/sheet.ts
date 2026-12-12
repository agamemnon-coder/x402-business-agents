/**
 * Purser Office, the sheet's formula engine (OFFICE.md). A sheet is cells by name (A1 … Z200) holding what was typed;
 * a cell that starts with "=" is a formula. The engine parses formulas itself (a tokenizer and a recursive-descent
 * parser): nothing typed is ever run as code, there are no macros, no external references and no functions that reach
 * outside the sheet.
 *
 *   Numbers, text in "quotes", cell references (A1, $A$1), ranges (A1:B3), + - * / ^ & and comparisons, parentheses,
 *   unary minus; functions SUM, AVERAGE, MIN, MAX, MEDIAN, STDEV, PRODUCT, COUNT, COUNTA, SUMIF, COUNTIF, AVERAGEIF, ROUND,
 *   INT, MOD, ABS, SQRT, POWER, IF, IFERROR, AND, OR, NOT, CONCAT, LEN, UPPER, LOWER, TRIM, LEFT, RIGHT, TEXT.
 *   Errors are values, never exceptions: #DIV/0!, #REF!, #NAME?, #VALUE!, #CYCLE!, #PARSE!.
 *
 * Exported as CSV, a cell that would start a formula in another program (= + - @, tab, return) is prefixed with an
 * apostrophe, so a sheet cannot carry a formula injection out of Purser.
 */
export const COLS = 26, ROWS = 200;
export type Value = number | string | boolean | { error: string };
export const isErr = (v: Value): v is { error: string } => typeof v === "object" && v !== null && "error" in v;
const err = (e: string): Value => ({ error: e });
const REF = /^\$?([A-Z])\$?([1-9][0-9]{0,2})$/;

export function parseRef(s: string): { col: number; row: number } | null {
  const m = REF.exec(s.toUpperCase()); if (!m) return null;
  const col = m[1]!.charCodeAt(0) - 65, row = Number(m[2]) - 1;
  return col < COLS && row < ROWS ? { col, row } : null;
}
export const refName = (col: number, row: number) => `${String.fromCharCode(65 + col)}${row + 1}`;

type Tok = { t: "num"; v: number } | { t: "str"; v: string } | { t: "ref"; v: string } | { t: "name"; v: string } | { t: "op"; v: string };
function tokenize(src: string): Tok[] | null {
  const out: Tok[] = []; let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) { const m = /^[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?/.exec(src.slice(i)); if (!m) return null; out.push({ t: "num", v: Number(m[0]) }); i += m[0].length; continue; }
    if (c === '"') { const j = src.indexOf('"', i + 1); if (j < 0) return null; out.push({ t: "str", v: src.slice(i + 1, j) }); i = j + 1; continue; }
    if (/[A-Za-z$]/.test(c)) { const m = /^[A-Za-z$][A-Za-z0-9$]*/.exec(src.slice(i))!; const w = m[0]; out.push(REF.test(w.toUpperCase()) ? { t: "ref", v: w.toUpperCase().replace(/\$/g, "") } : { t: "name", v: w.toUpperCase() }); i += w.length; continue; }
    const two = src.slice(i, i + 2);
    if (["<=", ">=", "<>"].includes(two)) { out.push({ t: "op", v: two }); i += 2; continue; }
    if ("+-*/^&(),:=<>".includes(c)) { out.push({ t: "op", v: c }); i++; continue; }
    return null;
  }
  return out;
}

type Node = { k: "num"; v: number } | { k: "str"; v: string } | { k: "ref"; v: string } | { k: "range"; a: string; b: string } | { k: "un"; op: string; x: Node } | { k: "bin"; op: string; a: Node; b: Node } | { k: "call"; f: string; args: Node[] };
function parse(toks: Tok[]): Node | null {
  let p = 0;
  const peek = () => toks[p], op = (v: string) => { const t = toks[p]; if (t && t.t === "op" && t.v === v) { p++; return true; } return false; };
  const cmp = (): Node | null => { let a = cat(); if (!a) return null; for (;;) { const t = peek(); if (t && t.t === "op" && ["=", "<>", "<", ">", "<=", ">="].includes(t.v)) { p++; const b = cat(); if (!b) return null; a = { k: "bin", op: t.v, a, b }; } else return a; } };
  const cat = (): Node | null => { let a = add(); if (!a) return null; while (op("&")) { const b = add(); if (!b) return null; a = { k: "bin", op: "&", a, b }; } return a; };
  const add = (): Node | null => { let a = mul(); if (!a) return null; for (;;) { const t = peek(); if (t && t.t === "op" && (t.v === "+" || t.v === "-")) { p++; const b = mul(); if (!b) return null; a = { k: "bin", op: t.v, a, b }; } else return a; } };
  const mul = (): Node | null => { let a = pow(); if (!a) return null; for (;;) { const t = peek(); if (t && t.t === "op" && (t.v === "*" || t.v === "/")) { p++; const b = pow(); if (!b) return null; a = { k: "bin", op: t.v, a, b }; } else return a; } };
  const pow = (): Node | null => { const a = unary(); if (!a) return null; if (op("^")) { const b = pow(); if (!b) return null; return { k: "bin", op: "^", a, b }; } return a; };
  const unary = (): Node | null => { if (op("-")) { const x = unary(); return x ? { k: "un", op: "-", x } : null; } if (op("+")) return unary(); return atom(); };
  const atom = (): Node | null => {
    const t = toks[p++]; if (!t) return null;
    if (t.t === "num") return { k: "num", v: t.v };
    if (t.t === "str") return { k: "str", v: t.v };
    if (t.t === "ref") { if (op(":")) { const b = toks[p++]; if (!b || b.t !== "ref") return null; return { k: "range", a: t.v, b: b.v }; } return { k: "ref", v: t.v }; }
    if (t.t === "name") { if (t.v === "TRUE" || t.v === "FALSE") return { k: "num", v: t.v === "TRUE" ? 1 : 0 }; if (!op("(")) return null; const args: Node[] = []; if (!op(")")) { for (;;) { const a = cmp(); if (!a) return null; args.push(a); if (op(")")) break; if (!op(",")) return null; } } return { k: "call", f: t.v, args }; }
    if (t.t === "op" && t.v === "(") { const x = cmp(); if (!x || !op(")")) return null; return x; }
    return null;
  };
  const n = cmp();
  return n && p === toks.length ? n : null;
}

/** A SUMIF/COUNTIF criterion: a value to equal, or a comparison such as ">10", "<>x", "<=3". */
function criterion(c: Value): (v: Value) => boolean {
  const m = typeof c === "string" ? /^(<=|>=|<>|<|>|=)(.*)$/.exec(c) : null;
  const op = m ? m[1]! : "=", rhs = m ? m[2]! : c;
  const rn = typeof rhs === "number" ? rhs : Number(rhs);
  return (v: Value) => {
    if (isErr(v)) return false;
    const numeric = typeof v === "number" && rhs !== "" && Number.isFinite(rn);
    const d = numeric ? (v as number) - rn : String(v).toLowerCase().localeCompare(String(rhs).toLowerCase());
    return op === "=" ? d === 0 : op === "<>" ? d !== 0 : op === "<" ? d < 0 : op === ">" ? d > 0 : op === "<=" ? d <= 0 : d >= 0;
  };
}

/** The value of every cell: formulas evaluated with references followed, cycles caught. */
export function evaluate(cells: Readonly<Record<string, string>>): Record<string, Value> {
  const out: Record<string, Value> = {}, busy = new Set<string>();
  const cell = (name: string): Value => {
    if (name in out) return out[name]!;
    if (busy.has(name)) return err("#CYCLE!");
    const raw = cells[name];
    if (raw === undefined || raw === "") return "";
    if (!raw.startsWith("=")) { const n = Number(raw.replace(/,/g, "")); const plain = raw.trim() !== "" && Number.isFinite(n) && /^[\s+-]*[0-9.,]+(e[+-]?\d+)?\s*$/i.test(raw) ? n : raw; out[name] = plain; return plain; }
    busy.add(name);
    const toks = tokenize(raw.slice(1)), ast = toks && parse(toks);
    const v = ast ? ev(ast) : err("#PARSE!");
    busy.delete(name);
    const flat = Array.isArray(v) ? err("#VALUE!") : v;
    out[name] = flat; return flat;
  };
  const range = (a: string, b: string): Value[] | null => {
    const x = parseRef(a), y = parseRef(b); if (!x || !y) return null;
    const vals: Value[] = [];
    for (let r = Math.min(x.row, y.row); r <= Math.max(x.row, y.row); r++) for (let c = Math.min(x.col, y.col); c <= Math.max(x.col, y.col); c++) vals.push(cell(refName(c, r)));
    return vals;
  };
  const num = (v: Value): number | { error: string } => isErr(v) ? v : typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : v === "" ? 0 : Number.isFinite(Number(v)) ? Number(v) : { error: "#VALUE!" };
  const nums = (vs: Value[]): number[] | { error: string } => { const out2: number[] = []; for (const v of vs) { if (isErr(v)) return v; if (typeof v === "number") out2.push(v); } return out2; };
  const args = (ns: Node[]): Value[] => ns.flatMap((n) => { const v = ev(n); return Array.isArray(v) ? v : [v]; });
  function ev(n: Node): Value | Value[] {
    switch (n.k) {
      case "num": return n.v;
      case "str": return n.v;
      case "ref": return parseRef(n.v) ? cell(n.v) : err("#REF!");
      case "range": return range(n.a, n.b) ?? err("#REF!");
      case "un": { const x = ev(n.x); if (Array.isArray(x)) return err("#VALUE!"); const v = num(x); return isErr(v as Value) ? v as Value : -(v as number); }
      case "bin": {
        const a = ev(n.a), b = ev(n.b); if (Array.isArray(a) || Array.isArray(b)) return err("#VALUE!");
        if (isErr(a)) return a; if (isErr(b)) return b;
        if (n.op === "&") return `${a}${b}`;
        if (["=", "<>", "<", ">", "<=", ">="].includes(n.op)) { const x = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b)); return n.op === "=" ? x === 0 : n.op === "<>" ? x !== 0 : n.op === "<" ? x < 0 : n.op === ">" ? x > 0 : n.op === "<=" ? x <= 0 : x >= 0; }
        const x = num(a), y = num(b); if (isErr(x as Value)) return x as Value; if (isErr(y as Value)) return y as Value;
        const p = x as number, q = y as number;
        if (n.op === "/" && q === 0) return err("#DIV/0!");
        const r = n.op === "+" ? p + q : n.op === "-" ? p - q : n.op === "*" ? p * q : n.op === "/" ? p / q : Math.pow(p, q);
        return Number.isFinite(r) ? r : err("#VALUE!");
      }
      case "call": {
        const f = n.f;
        if (f === "IFERROR") { const x = ev(n.args[0]!); if (Array.isArray(x)) return err("#VALUE!"); if (!isErr(x)) return x; const y = n.args[1] ? ev(n.args[1]) : ""; return Array.isArray(y) ? err("#VALUE!") : y; }
        if (f === "SUMIF" || f === "COUNTIF" || f === "AVERAGEIF") {
          const r = n.args[0] && ev(n.args[0]), crit = n.args[1] && ev(n.args[1]), sumR = n.args[2] ? ev(n.args[2]) : r;
          if (!Array.isArray(r) || crit === undefined || Array.isArray(crit) || !Array.isArray(sumR)) return err("#VALUE!");
          if (isErr(crit)) return crit;
          const test = criterion(crit);
          const hits = r.map((v, i) => (test(v) ? sumR[i] : undefined)).filter((v): v is Value => v !== undefined);
          if (f === "COUNTIF") return hits.length;
          const ns2 = nums(hits); if (isErr(ns2 as Value)) return ns2 as Value;
          const a2 = ns2 as number[], sum = a2.reduce((x, y) => x + y, 0);
          return f === "SUMIF" ? sum : a2.length ? sum / a2.length : err("#DIV/0!");
        }
        if (f === "IF") { const c = ev(n.args[0]!); if (Array.isArray(c)) return err("#VALUE!"); if (isErr(c)) return c; const t = c === true || (typeof c === "number" && c !== 0) || (typeof c === "string" && c !== ""); const x = n.args[t ? 1 : 2]; return x ? (() => { const v = ev(x); return Array.isArray(v) ? err("#VALUE!") : v; })() : t; }
        const vs = args(n.args);
        const ns = nums(vs);
        switch (f) {
          case "SUM": return isErr(ns as Value) ? ns as Value : (ns as number[]).reduce((s, x) => s + x, 0);
          case "AVERAGE": { if (isErr(ns as Value)) return ns as Value; const a = ns as number[]; return a.length ? a.reduce((s, x) => s + x, 0) / a.length : err("#DIV/0!"); }
          case "MIN": return isErr(ns as Value) ? ns as Value : (ns as number[]).length ? Math.min(...(ns as number[])) : 0;
          case "MAX": return isErr(ns as Value) ? ns as Value : (ns as number[]).length ? Math.max(...(ns as number[])) : 0;
          case "COUNT": return vs.filter((v) => typeof v === "number").length;
          case "COUNTA": return vs.filter((v) => v !== "").length;
          case "ROUND": { const x = num(vs[0] ?? 0), d = num(vs[1] ?? 0); if (isErr(x as Value)) return x as Value; if (isErr(d as Value)) return d as Value; const k = Math.pow(10, Math.trunc(d as number)); return Math.round((x as number) * k) / k; }
          case "ABS": { const x = num(vs[0] ?? 0); return isErr(x as Value) ? x as Value : Math.abs(x as number); }
          case "AND": return vs.every((v) => v === true || (typeof v === "number" && v !== 0));
          case "OR": return vs.some((v) => v === true || (typeof v === "number" && v !== 0));
          case "NOT": return !(vs[0] === true || (typeof vs[0] === "number" && vs[0] !== 0));
          case "CONCAT": return vs.map((v) => (isErr(v) ? v.error : String(v))).join("");
          case "LEN": return String(vs[0] ?? "").length;
          case "UPPER": return String(vs[0] ?? "").toUpperCase();
          case "MEDIAN": { if (isErr(ns as Value)) return ns as Value; const a = [...(ns as number[])].sort((x, y) => x - y); if (!a.length) return err("#DIV/0!"); const m = Math.floor(a.length / 2); return a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2; }
          case "STDEV": { if (isErr(ns as Value)) return ns as Value; const a = ns as number[]; if (a.length < 2) return err("#DIV/0!"); const mean = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - mean) ** 2, 0) / (a.length - 1)); }
          case "PRODUCT": return isErr(ns as Value) ? ns as Value : (ns as number[]).reduce((x, y) => x * y, 1);
          case "INT": { const x = num(vs[0] ?? 0); return isErr(x as Value) ? x as Value : Math.floor(x as number); }
          case "MOD": { const x = num(vs[0] ?? 0), d = num(vs[1] ?? 1); if (isErr(x as Value)) return x as Value; if (isErr(d as Value)) return d as Value; if (d === 0) return err("#DIV/0!"); return (x as number) - (d as number) * Math.floor((x as number) / (d as number)); }
          case "SQRT": { const x = num(vs[0] ?? 0); if (isErr(x as Value)) return x as Value; return (x as number) < 0 ? err("#VALUE!") : Math.sqrt(x as number); }
          case "POWER": { const x = num(vs[0] ?? 0), y = num(vs[1] ?? 1); if (isErr(x as Value)) return x as Value; if (isErr(y as Value)) return y as Value; const r = Math.pow(x as number, y as number); return Number.isFinite(r) ? r : err("#VALUE!"); }
          case "TRIM": return String(vs[0] ?? "").replace(/\s+/g, " ").trim();
          case "LEFT": return String(vs[0] ?? "").slice(0, Math.max(0, Number(vs[1] ?? 1)));
          case "RIGHT": { const t = String(vs[0] ?? ""), n2 = Math.max(0, Number(vs[1] ?? 1)); return n2 ? t.slice(-n2) : ""; }
          case "TEXT": { const x = num(vs[0] ?? 0), d = Math.max(0, Math.min(10, Number(vs[1] ?? 2))); return isErr(x as Value) ? x as Value : (x as number).toFixed(d); }
          case "LOWER": return String(vs[0] ?? "").toLowerCase();
          default: return err("#NAME?");
        }
      }
    }
  }
  for (const name of Object.keys(cells)) if (parseRef(name)) cell(name);
  return out;
}

export const show = (v: Value): string => isErr(v) ? v.error : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : typeof v === "number" ? (Number.isInteger(v) ? String(v) : String(Math.round(v * 1e10) / 1e10)) : v;

/** The sheet as CSV of its values, every cell that could start a formula elsewhere defused with an apostrophe. */
export function toCsv(cells: Readonly<Record<string, string>>): string {
  const vals = evaluate(cells);
  let maxR = -1, maxC = -1;
  for (const k of Object.keys(cells)) { const r = parseRef(k); if (r && cells[k] !== "") { maxR = Math.max(maxR, r.row); maxC = Math.max(maxC, r.col); } }
  const lines: string[] = [];
  for (let r = 0; r <= maxR; r++) {
    const row: string[] = [];
    for (let c = 0; c <= maxC; c++) {
      let s = show(vals[refName(c, r)] ?? "");
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
      row.push(/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    }
    lines.push(row.join(","));
  }
  return lines.join("\r\n") + (lines.length ? "\r\n" : "");
}
