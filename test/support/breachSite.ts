// The breach desk behind a real browser, on this machine alone: a local copy of Purser Cloud with two made-up companies,
// and an admin whose passkey is a software one (what it signs is what a real one signs).
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { BrowserContext, Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { breachAdmin, LEAK_CONTACTS, madeUpBooks } from "./breach.js";
import { signInAssertion, testCloud } from "./cloud.js";

export async function breachSite() {
  const c = testCloud();
  const font = (n: string) => new Response(readFileSync(`src/ui/${n}.woff2`), { headers: { "content-type": "font/woff2" } });
  c.env.asset = async (p: string) => (/mona/.test(p) ? font("mona-sans") : /inter/.test(p) ? font("inter") : new Response("not found", { status: 404 }));
  c.env.now = () => new Date();
  c.clock.now = new Date();
  const alder = await c.tenant("alder"); await c.tenant("birch");
  await madeUpBooks(c, alder.id, { suppliers: 14, invoices: 60, people: 5, from: new Date(Date.now() - 80 * 86_400_000).toISOString() });
  // Whom to call: on file for alder (made up), for birch nobody. The table is the pilot records' own (migration 0085).
  await c.env.sql.run(LEAK_CONTACTS, []);
  await c.env.sql.run("INSERT OR REPLACE INTO pilot_leak_contacts (tenant_id, name, email, phone, recorded_by, recorded_at) VALUES (?, 'Made-up contact', 'contact@example.com', '+31 20 000 0000', 'test', ?)", [alder.id, new Date().toISOString()]);
  const admin = await breachAdmin(c);
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const x of req) chunks.push(x as Buffer);
    const r = await handle(new Request(`${c.env.origin}${req.url}`, { method: req.method, headers: { ...(req.headers as Record<string, string>), ...(req.headers.origin ? { origin: c.env.origin } : {}) }, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const at = `http://localhost:${(server.address() as { port: number }).port}`;
  const birch = await c.env.sql.first<{ id: string }>("SELECT id FROM tenants WHERE slug = 'birch'", []);
  return { c, alder, birch: birch!.id, admin, at, close: () => server.close() };
}

// In the page: the passkey answers with the software key's signature over the challenge just handed out.
const passkey = `(()=>{const un=(s)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),(x)=>x.charCodeAt(0)).buffer;let last='';const f=window.fetch;
window.fetch=async(...x)=>{const r=await f(...x);if(/challenge$/.test(String(x[0])))last=(await r.clone().json()).challenge;return r};
Object.defineProperty(navigator,'credentials',{value:{get:async()=>{const s=await window.softSign(last);return{rawId:un(s.id),response:{authenticatorData:un(s.authenticatorData),clientDataJSON:un(s.clientDataJSON),signature:un(s.signature)}}}}})})()`;

/** The admin's passkey answers in this browser as a phone's would, without anybody touching it. */
export async function usePasskey(ctx: BrowserContext, p: Page, admin: Awaited<ReturnType<typeof breachAdmin>>): Promise<void> {
  await ctx.exposeFunction("softSign", (ch: string) => ({ ...signInAssertion(admin.passkey, ch), id: admin.passkey.credential_id }));
  await p.addInitScript(passkey);
}
