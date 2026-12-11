// Every list route has a hard cap (P11-036): with more rows than any page in every table the company owns, and a
// limit far above any cap asked for, no GET route answers an array longer than LIST_CAP. Two routes answer more by
// design, named here with why; a new one fails this test until it is capped or named.
import { describe, expect, it } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import { tableColumns } from "../cloud/src/tenant.js";
import { testCloud } from "./support/cloud.js";

const LIST_CAP = 200;
const ROWS = LIST_CAP + 60;
const UNCAPPED_BY_DESIGN: Record<string, string> = {
  "/v1/sync/state": "the runner's sync key only: every document's SHA-256, so the runner knows which to push (64 characters each)",
  "/v1/export": "everything the company holds, by design (admin and read); a large company uses the staged export, sent in parts",
};

const fill = (k: string, i: number): string | number =>
  k.endsWith("_json") ? "{}"
    : /(^|_)(at|date|day|from|to|until)$/.test(k) ? `2026-11-${String(1 + (i % 28)).padStart(2, "0")}T00:00:00.000Z`
      : /total|amount|cents|version|n$|count|seq/.test(k) ? i : `${k}-${String(i).padStart(4, "0")}`;
const longest = (v: unknown): number => Array.isArray(v) ? Math.max(v.length, ...v.map(longest)) : v && typeof v === "object" ? Math.max(0, ...Object.values(v).map(longest)) : 0;

describe("list routes: a hard cap on what one answer holds", () => {
  it(`no GET route answers more than ${LIST_CAP} items, whatever limit is asked, with ${ROWS} rows in every table`, async () => {
    const c = testCloud();
    try {
      const A = await c.tenant("alpha");
      const filled: string[] = [];
      for (const [table, cols] of Object.entries(tableColumns())) {
        try {
          for (let i = 0; i < ROWS; i++) await c.env.sql.run(`INSERT INTO ${table} (tenant_id, ${cols.join(", ")}) VALUES (?${", ?".repeat(cols.length)})`, [A.id, ...cols.map((k) => fill(k, i))]);
          filled.push(table);
        } catch { /* a table whose CHECK takes only named values: left with what the company has */ }
      }
      // The tables a list route reads are among those filled past any cap.
      expect(filled).toEqual(expect.arrayContaining(["invoices", "vendors", "payments", "transactions", "documents", "security_events", "api_keys", "audit_rows", "webhooks", "pilot_feedback"]));
      const over: string[] = [];
      const read: string[] = [];
      for (const r of ROUTES.filter((x) => x.method === "GET" && x.need !== "public" && x.need !== "platform")) {
        for (const key of [A.key, A.session]) {
          const res = await c.req("GET", `${r.path.replace(/\{[a-z]+\}/g, "x1")}?limit=100000`, { key });
          if (res.status !== 200) continue;
          read.push(r.path);
          const n = longest(res.json);
          if (n > LIST_CAP && !(r.path in UNCAPPED_BY_DESIGN)) over.push(`${r.path}: ${n}`);
          break;
        }
      }
      expect(read.length).toBeGreaterThan(40);
      expect(read).toEqual(expect.arrayContaining(["/v1/invoices", "/v1/transactions", "/v1/keys", "/v1/security/events"]));
      expect(over).toEqual([]);
      // The security events: the newest 200, and the older ones by before.
      const first = (await c.req("GET", "/v1/security/events", { key: A.key })).json as { items: { at: string }[]; more: boolean };
      expect(first.items).toHaveLength(LIST_CAP);
      expect(first.more).toBe(true);
      const older = (await c.req("GET", `/v1/security/events?before=${encodeURIComponent(first.items[0]!.at)}`, { key: A.key })).json as { items: { at: string }[] };
      expect(older.items.length).toBeGreaterThan(0);
      expect(older.items.every((e) => e.at < first.items[0]!.at)).toBe(true);
      expect((await c.req("GET", "/v1/security/events?before=yesterday", { key: A.key })).status).toBe(400);
    } finally { c.close(); }
  }, 120_000);
});
