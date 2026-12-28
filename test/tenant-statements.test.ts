// No statement without its company (P10-011; money-path rule 4: one company never sees or acts on another's data). D1 has no
// roles and no rules per row, so this reads every SQL statement written in cloud/src: one that touches a table with a
// company's rows binds that company for each such table, or stands on the reviewed list (test/support/crossCompany.ts), which
// only gets shorter. Most of the code never writes such a statement at all: it goes through TenantDb (cloud/src/tenant.ts).
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { CROSS_COMPANY } from "./support/crossCompany.js";

const ROOT = "cloud/src/";
const files = (dir: string): string[] => readdirSync(ROOT + dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}${e.name}/`) : /\.ts$/.test(e.name) && !/\.gen\.ts$|^schema\.ts$/.test(e.name) ? [dir + e.name] : []));
const text = new Map(files("").map((f) => [f, readFileSync(ROOT + f, "utf8")]));

/** The tables with a company's rows, from the schema and from every table the code makes itself. */
const TABLES = new Set([...[...text.values(), readFileSync("cloud/migrations/0001_init.sql", "utf8")].join("\n").matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([^;]*?tenant_id TEXT[^;]*)/g)].map((m) => m[1]!));

/** What is wrong with a statement, or null: it names a company's table and does not bind the company for it. */
export function unbound(sql: string): string | null {
  const touched = [...sql.matchAll(/\b(?:FROM|JOIN|UPDATE|INTO)\s+(\w+)/gi)].map((m) => m[1]!).filter((t) => TABLES.has(t));
  if (!touched.length) return null;
  if (/^\s*INSERT\b/i.test(sql) && /\([^)]*\btenant_id\b/.test(sql)) return null;
  // A value bound to it (tenant_id = ?), or a list of them; `= ''` and `= other.tenant_id` alone bind nothing.
  if (!/\btenant_id\s*(?:=\s*(?:\?|\$\{)|IN\s*\()/.test(sql)) return `${touched.join(", ")}: no company bound`;
  const said = sql.match(/\btenant_id\s*(?:=|IN\b|IS\b)|= (?:\w+\.)?tenant_id\b/g)?.length ?? 0;
  return said < touched.length ? `${touched.join(", ")}: the company is bound for ${said} of ${touched.length}` : null;
}

/** Every SQL statement a file writes, with its line; what a template puts in is kept as ${its source}. */
function statements(name: string, source: string): { line: number; sql: string }[] {
  const sf = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true), out: { line: number; sql: string }[] = [];
  const visit = (n: ts.Node): void => {
    const s = ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((x) => `\${${x.expression.getText(sf)}}${x.literal.text}`).join("") : null;
    if (s !== null && /^\s*(?:SELECT|UPDATE|DELETE FROM|INSERT)\b/.test(s)) out.push({ line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, sql: s });
    else ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("a statement on a company's rows binds the company", () => {
  it("says no to a select, an update, a delete and a join that forgot it, and yes to the same with it", () => {
    for (const bad of ["SELECT * FROM invoices WHERE id = ?", "UPDATE users SET role = ? WHERE id = ?", "DELETE FROM sessions WHERE user_id = ?", "INSERT INTO api_keys (id, name) VALUES (?, ?)",
      "SELECT u.id FROM users u JOIN credentials c ON c.user_id = u.id WHERE u.tenant_id = ?", "SELECT tenant_id, id FROM invoices WHERE id = ?", "SELECT 1 FROM users u JOIN credentials c ON c.tenant_id = u.tenant_id WHERE c.id = ?"]) expect(unbound(bad), bad).not.toBeNull();
    for (const good of ["SELECT * FROM invoices WHERE tenant_id = ? AND id = ?", "UPDATE users SET role = ? WHERE tenant_id = ? AND id = ?", "INSERT INTO api_keys (tenant_id, id) VALUES (?, ?)",
      "SELECT u.id FROM users u JOIN credentials c ON c.tenant_id = u.tenant_id AND c.user_id = u.id WHERE u.tenant_id = ?", "SELECT closed_at FROM tenants WHERE id = ?"]) expect(unbound(good), good).toBeNull();
  });

  it("every statement in cloud/src does, or is on the reviewed list, which never grows", () => {
    expect(TABLES.size).toBeGreaterThan(140);
    const found = new Map<string, string[]>();
    let all = 0;
    for (const [f, src] of text) for (const s of statements(f, src)) { all++; const why = unbound(s.sql); if (why) found.set(f, [...(found.get(f) ?? []), `${ROOT}${f}:${s.line} ${why}: ${s.sql.replace(/\s+/g, " ").slice(0, 120)}`]); }
    expect(all).toBeGreaterThan(900);
    const over = [...found].filter(([f, l]) => l.length > (CROSS_COMPANY[f]?.n ?? 0)).flatMap(([f, l]) => [`${f}: ${l.length} statements bind no company, ${CROSS_COMPANY[f]?.n ?? 0} reviewed. Bind tenant_id (or use TenantDb), or have the new one reviewed`, ...l]);
    expect(over).toEqual([]);
    // The list only shrinks: what no longer happens is taken off it, so its room is not used for something else.
    expect(Object.entries(CROSS_COMPANY).filter(([f, x]) => (found.get(f)?.length ?? 0) < x.n).map(([f, x]) => `${f}: ${found.get(f)?.length ?? 0} now, ${x.n} on the list: lower it`)).toEqual([]);
    for (const [f, x] of Object.entries(CROSS_COMPANY)) expect(x.why.length, f).toBeGreaterThan(20);
  }, 60_000);
});
