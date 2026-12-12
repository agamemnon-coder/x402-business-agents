/**
 * Purser Cloud's database, as its migrations build it (cloud/migrations/*.sql, in order): every table with its
 * columns, primary key, references and indexes, and which tables carry tenant_id (CLAUDE.md invariant 4: one company
 * never sees another's rows). Read from the owner's clone of the repository; nothing connects to the database.
 */
export interface Column { name: string; type: string; notNull: boolean; pk: boolean }
export interface Table { name: string; columns: Column[]; pk: string[]; refs: { column: string; table: string }[]; indexes: string[]; tenant: boolean; created: string; added: Record<string, string> }

const strip = (sql: string) => sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
/** Split on commas outside parentheses and quotes. */
function parts(s: string): string[] {
  const out: string[] = []; let depth = 0, q: string | null = null, cur = "";
  for (const ch of s) {
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === "'" || ch === '"') { q = ch; cur += ch; continue; }
    if (ch === "(") depth++; else if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
/** The body of a CREATE TABLE: from its first "(" to the matching ")". */
function body(s: string, at: number): [string, number] {
  let depth = 0, q: string | null = null;
  for (let i = at; i < s.length; i++) { const ch = s[i]!; if (q) { if (ch === q) q = null; continue; } if (ch === "'" || ch === '"') q = ch; else if (ch === "(") depth++; else if (ch === ")") { depth--; if (depth === 0) return [s.slice(at + 1, i), i]; } }
  return [s.slice(at + 1), s.length];
}
const ident = (s: string) => s.replace(/^["`[]|["`\]]$/g, "");
function column(def: string): { col: Column; ref: string | null } | null {
  const m = /^("[^"]+"|`[^`]+`|\w+)\s*(.*)$/s.exec(def); if (!m) return null;
  const name = ident(m[1]!), rest = m[2]!;
  if (/^(PRIMARY|UNIQUE|CHECK|FOREIGN|CONSTRAINT)$/i.test(name)) return null;
  const type = (/^([A-Za-z]+(?:\s*\([^)]*\))?)/.exec(rest)?.[1] ?? "").toUpperCase();
  return { col: { name, type, notNull: /\bNOT\s+NULL\b/i.test(rest) || /\bPRIMARY\s+KEY\b/i.test(rest), pk: /\bPRIMARY\s+KEY\b/i.test(rest) }, ref: /\bREFERENCES\s+("?\w+"?)/i.exec(rest)?.[1] ?? null };
}

export function parseMigrations(files: { name: string; sql: string }[]) {
  const tables = new Map<string, Table>();
  for (const f of files) {
    const sql = strip(f.sql);
    for (const stmt of sql.split(/;\s*(?=(?:[^']*'[^']*')*[^']*$)/)) {
      const s = stmt.trim(); if (!s) continue;
      let m = /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?("?\w+"?)\s*/i.exec(s);
      if (m) {
        const name = ident(m[1]!), [inner] = body(s, s.indexOf("(", m[0].length - 1)), t: Table = { name, columns: [], pk: [], refs: [], indexes: [], tenant: false, created: f.name, added: {} };
        for (const p of parts(inner)) {
          const pk = /^PRIMARY\s+KEY\s*\(([^)]*)\)/i.exec(p); if (pk) { t.pk = pk[1]!.split(",").map((x) => ident(x.trim())); continue; }
          const fk = /^FOREIGN\s+KEY\s*\(([^)]*)\)\s*REFERENCES\s+("?\w+"?)/i.exec(p); if (fk) { for (const c of fk[1]!.split(",")) t.refs.push({ column: ident(c.trim()), table: ident(fk[2]!) }); continue; }
          const c = column(p); if (!c) continue; t.columns.push(c.col); if (c.col.pk) t.pk = [c.col.name]; if (c.ref) t.refs.push({ column: c.col.name, table: ident(c.ref) });
        }
        t.tenant = t.columns.some((c) => c.name === "tenant_id"); tables.set(name, t); continue;
      }
      m = /^ALTER\s+TABLE\s+("?\w+"?)\s+RENAME\s+TO\s+("?\w+"?)/i.exec(s);
      if (m) { const t = tables.get(ident(m[1]!)); if (t) { tables.delete(t.name); t.name = ident(m[2]!); t.created = f.name; tables.set(t.name, t); for (const x of tables.values()) for (const r of x.refs) if (r.table === ident(m[1]!)) r.table = t.name; } continue; }
      m = /^ALTER\s+TABLE\s+("?\w+"?)\s+ADD\s+(?:COLUMN\s+)?(.*)$/is.exec(s);
      if (m) { const t = tables.get(ident(m[1]!)), c = column(m[2]!.trim()); if (t && c) { t.columns.push(c.col); t.added[c.col.name] = f.name; if (c.ref) t.refs.push({ column: c.col.name, table: ident(c.ref) }); t.tenant ||= c.col.name === "tenant_id"; } continue; }
      m = /^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?("?\w+"?)/i.exec(s); if (m) { tables.delete(ident(m[1]!)); continue; }
      m = /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?("?\w+"?)\s+ON\s+("?\w+"?)/i.exec(s); if (m) tables.get(ident(m[2]!))?.indexes.push(ident(m[1]!));
    }
  }
  return { migrations: files.length, tables: [...tables.values()] };
}
