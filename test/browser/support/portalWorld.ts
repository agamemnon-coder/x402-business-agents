// Two companies on this machine for measuring and picturing the portal (scripts/portal-speed.ts, test/browser/portal-parts.check.ts):
// the demo company, read as its guest, grown to as many invoices as asked, and a pilot company of its own whose owner is
// signed in. The Worker's own request handler over SQLite in memory, answers compressed as Cloudflare compresses them; no
// network, test data only. The clock is fixed, so two runs of the same code draw the same page.
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { handle } from "../../../cloud/src/app.js";
import { sessionToken } from "../../../cloud/src/auth.js";
import { nodeEngines } from "../../../cloud/src/engine/node.js";
import { recordSession } from "../../../cloud/src/sessions.js";
import { TEST_CLOUD_DEFAULTS, testCloud, type TestCloud } from "../../support/cloud.js";

/** The demo company of the guest sign-in (cloud/src/guest/guest.ts). */
export const DEMO_TENANT = "t_demo_company";

/** One answer the page asked for: its path (no query), its status, and its size as sent and as read. */
export interface Asked { method: string; path: string; status: number; wire: number; bytes: number; at: number; ms: number }

export interface PortalSession { token: string; exp: number; slug: string; guest?: boolean }

export interface PortalWorld {
  origin: string; cloud: TestCloud; asked: Asked[]; guest: PortalSession; owner: PortalSession; ownerTenant: string;
  /** An answer for a path instead of the Worker's own (null: the Worker answers), for a part that does not load. */
  instead: { answer: ((path: string) => { status: number; body: string } | null) | null; /** The CSP a page is sent with, changed (a browser without a directive). */ csp?: (csp: string) => string };
  close(): Promise<void>;
}

/** Grows a company's invoices to `n`, each a copy of one it has under a new number, spread over 400 days. */
export async function growInvoices(c: TestCloud, tenant: string, n: number): Promise<void> {
  const rows = await c.env.sql.all<Record<string, string | number>>("SELECT * FROM invoices WHERE tenant_id = ? ORDER BY id", [tenant]);
  const have = rows.length, cols = Object.keys(rows[0]!), names = ["Bergtex Textil GmbH", "Lagerhaus Nord", "Zeeland Verpakking B.V.", "Aspen Freight Ltd", "Noordzee Kabels", "Atelier Morel"];
  const add: { sql: string; params: (string | number | null)[] }[] = [];
  for (let i = have; i < n; i++) {
    const from = rows[i % have]!, id = `AP-${String(i + 1000).padStart(4, "0")}`, day = (back: number) => new Date(c.clock.now.getTime() - back * 86_400_000).toISOString();
    const total = `${100 + ((i * 7919) % 90_000)}.${String((i * 37) % 100).padStart(2, "0")}`, vendor = names[i % names.length]!, received = day(i % 400), due = day((i % 400) - 30).slice(0, 10);
    const body = { ...JSON.parse(String(from.body_json)) as Record<string, unknown>, id, vendor, total, invoice_no: `T-${i}`, due_date: due, received_at: received, issue_date: received.slice(0, 10) };
    const row = { ...from, id, vendor, total, invoice_no: `T-${i}`, due_date: due, received_at: received, updated_at: received, body_json: JSON.stringify(body) } as Record<string, string | number>;
    add.push({ sql: `INSERT INTO invoices (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, params: cols.map((k) => row[k] ?? null) });
  }
  for (let i = 0; i < add.length; i += 500) await c.env.sql.batch(add.slice(i, i + 500));
}

export async function portalWorld(o: { invoices?: number; now?: Date; port?: number } = {}): Promise<PortalWorld> {
  const c = testCloud({ engine: true });
  c.clock.now = o.now ?? new Date("2026-12-14T10:00:00Z");
  const t = await c.tenant("northwind", { pilot: true, bare: true });
  const asked: Asked[] = [], instead: PortalWorld["instead"] = { answer: null };
  const file = (at: string, type: string) => new Response(readFileSync(at), { headers: { "content-type": type } });
  let origin = "";
  const server: Server = createServer((req, res) => void (async () => {
    const t0 = performance.now(), chunks: Buffer[] = [];
    for await (const x of req) chunks.push(x as Buffer);
    const path = req.url!.split("?")[0]!, own = instead.answer?.(path);
    const r = own ? new Response(own.body, { status: own.status }) : await handle(new Request(`${origin}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
    const body = Buffer.from(await r.arrayBuffer()), headers: Record<string, string> = Object.fromEntries(r.headers);
    if (instead.csp && headers["content-security-policy"]) headers["content-security-policy"] = instead.csp(headers["content-security-policy"]);
    const small = body.length > 400 && /text|json|javascript|svg/.test(headers["content-type"] ?? "") && /gzip/.test(String(req.headers["accept-encoding"] ?? "")) ? gzipSync(body, { level: 6 }) : null;
    if (small) headers["content-encoding"] = "gzip";
    asked.push({ method: req.method!, path, status: r.status, wire: (small ?? body).length, bytes: body.length, at: t0, ms: performance.now() - t0 });
    res.writeHead(r.status, headers);
    res.end(small ?? body);
  })().catch((e: unknown) => { res.writeHead(500, { "content-type": "text/plain; charset=utf-8" }); res.end("the test world failed"); console.error(e); }));
  await new Promise<void>((done) => server.listen(o.port ?? 0, "127.0.0.1", () => done()));
  origin = `http://localhost:${(server.address() as { port: number }).port}`;
  c.env.origin = origin; c.env.rpId = "localhost";
  c.env.engine = nodeEngines({ sql: c.env.sql, blobs: c.env.blobs, rpId: "localhost", companyDefaults: TEST_CLOUD_DEFAULTS, origin, now: () => c.clock.now });
  c.env.asset = async (path) => path === "/assets/pdfjs.mjs" ? file(fileURLToPath(import.meta.resolve("unpdf/pdfjs")), "text/javascript") : path === "/assets/inter.woff2" ? file("src/ui/inter.woff2", "font/woff2") : path === "/assets/mona-sans.woff2" ? file("src/ui/mona-sans.woff2", "font/woff2") : null;
  // The guest's session as the page asks for it; the owner's as a sign-in with the passkey leaves it.
  const g = await (await handle(new Request(`${origin}/v1/auth/guest`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: "{}" }), c.env)).json() as { session: string; tenant: string };
  if (o.invoices) await growInvoices(c, DEMO_TENANT, o.invoices);
  const sid = await recordSession(c.env.sql, { tenantId: t.id, userId: t.owner, userAgent: "portal", ip: null, now: c.clock.now, expiresAt: new Date(c.clock.now.getTime() + 8 * 3_600_000) });
  const token = await sessionToken(c.env.sessionSecret, { tenantId: t.id, userId: t.owner, role: "owner", gen: 0, sid }, c.clock.now);
  const exp = c.clock.now.getTime() + 14 * 60_000;
  return { origin, cloud: c, asked, instead, ownerTenant: t.id, guest: { token: g.session, exp, slug: g.tenant, guest: true }, owner: { token, exp, slug: "northwind" },
    close: async () => { await new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }); c.close(); } };
}
