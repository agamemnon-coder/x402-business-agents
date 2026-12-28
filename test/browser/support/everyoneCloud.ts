// A company in Purser Cloud for the accessibility walks (test/browser/everyone*.check.ts): test money, the stand-in bank,
// answered on this machine by the cloud's own request handler. Its owner's sign-in and approval keys are made in Chromium's
// virtual authenticator, so the walk signs a payment the way a person does.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Browser, BrowserContextOptions, Page } from "playwright";
import { ORIGIN as TEST_ORIGIN, testCloud } from "../../support/cloud.js";

export type Item = { id: string; status: string; vendor: string; invoice_no: string; total: string; currency: string; proposal?: { id: string; terms_sha256: string } };

export async function everyoneCloud() {
  process.env.OAUTH_TOKEN_KEY ??= "dml0ZXN0LWZpZWxkLXNlYWwta2V5LW5vdC1zZWNyZXQ=";
  const c = testCloud({ engine: true });
  c.clock.now = new Date();
  const t = await c.tenant("veldhoven-bikes", { pilot: true });
  const key = t.session;
  await c.env.sql.run("UPDATE tenants SET name='Veldhoven Bikes' WHERE id=?", [t.id]);
  await c.req("POST", "/v1/sandbox/generate", { key, body: { pack: "mixed", n: 14 } });
  const items = async () => (await c.req("GET", "/v1/engine/invoices", { key })).json.items as Item[];
  // The smallest four, so that signing them all never meets the cash floor.
  const waiting: Item[] = [];
  // The last of them is always Bergtex's, whose account the checks know (DE89 ... 3000): the pack is drawn at random.
  const ready = (await items()).filter((x) => x.status === "ready" && /^(Bergtex|Stockline)/.test(x.vendor)).sort((a, b) => Number(a.total) - Number(b.total));
  const last = ready.find((x) => x.vendor.startsWith("Bergtex"));
  if (!last) throw new Error("this practice pack has no ready invoice of Bergtex: run again");
  for (const i of [...ready.filter((x) => x !== last).slice(0, 3), last]) {
    await c.req("POST", `/v1/engine/invoices/${i.id}/pay`, { key, body: {} });
    waiting.push((await items()).find((x) => x.id === i.id)!);
  }
  await c.env.engine!(t.id).sync();

  // The engine keeps the origin it was made with, so the pages are served under it: the browser's requests go to the
  // cloud's own handler, and a request to any other host is refused and kept (`other`).
  const origin = TEST_ORIGIN;
  const asset = c.env.asset;
  c.env.asset = async (path) => (path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : asset ? asset(path) : null);

  let credentials: { credentialId: string; isResidentCredential: boolean; privateKey: string; signCount: number }[] = [];
  let making = false;
  /** A page with this person signed in (unless `out`), their approval key in the browser's authenticator. */
  async function open(browser: Browser, o: BrowserContextOptions & { lang?: "en" | "nl"; out?: boolean } = {}): Promise<{ p: Page; close(): Promise<void>; errors: string[]; other: string[] }> {
    const { lang = "en", out, ...rest } = o;
    // The key is made once, in a context of its own; every page then gets a copy of it in its own authenticator.
    if (!out && !credentials.length && !making) { making = true; const first = await open(browser); making = false; await first.close(); }
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", locale: lang === "nl" ? "nl-NL" : "en-GB", ...rest });
    const errors: string[] = [], other: string[] = [];
    await ctx.route("**/*", async (route) => {
      const r = route.request();
      if (!r.url().startsWith(origin)) { other.push(r.url()); return route.abort(); }
      // The session was made without a browser: named here, it would count as moved to another one, which asks for the passkey again.
      const { "user-agent": _, ...headers } = r.headers();
      const res = await c.fetch(r.url(), { method: r.method(), headers, ...(r.postDataBuffer() ? { body: new Uint8Array(r.postDataBuffer()!) } : {}) });
      await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
    });
    const p = await ctx.newPage();
    p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    p.on("pageerror", (e) => errors.push(String(e)));
    const cdp = await ctx.newCDPSession(p);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await p.addInitScript(([s, l]) => { try { if (s) sessionStorage.setItem("purser.cloud.session", s); localStorage.setItem("purser.cloud.language", l!); } catch { /* none */ } }, [out ? "" : JSON.stringify({ token: key, exp: Date.now() + 9e5, slug: "veldhoven-bikes" }), lang] as const);
    if (credentials.length) for (const credential of credentials) await cdp.send("WebAuthn.addCredential", { authenticatorId, credential });
    else if (!out) {
      await p.goto(`${origin}/approve/none`);
      const status = await p.evaluate(`(async (token) => {
        const call = async (path, body) => { const r = await fetch(path, { method: "POST", headers: { authorization: "Bearer " + token, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json() }; };
        const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
        const from = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (x) => x.charCodeAt(0));
        const s = await call("/v1/engine/passkey/start");
        const cred = await navigator.credentials.create({ publicKey: { rp: s.json.rp, user: { id: new TextEncoder().encode(s.json.user.id), name: s.json.user.name, displayName: s.json.user.displayName }, challenge: from(s.json.challenge), pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { userVerification: "required", residentKey: "discouraged" }, attestation: "none", timeout: 60000 } });
        const r = cred.response;
        const f = (await call("/v1/engine/passkey/finish", { code: s.json.code, credential: { id: cred.id, rawId: b64u(cred.rawId), type: cred.type, response: { clientDataJSON: b64u(r.clientDataJSON), attestationObject: b64u(r.attestationObject), transports: r.getTransports() }, clientExtensionResults: {} } }));
        return f.status === 200 ? 200 : JSON.stringify(f);
      })(${JSON.stringify(key)})`);
      if (status !== 200) throw new Error(`the approval passkey was not made (${String(status)})`);
      credentials = (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials as typeof credentials;
    }
    errors.length = 0;
    // The key's counter goes with it to the next page: an authenticator that starts from an older count is a copy to the engine.
    const close = async () => {
      const now = (await cdp.send("WebAuthn.getCredentials", { authenticatorId }).catch(() => ({ credentials: [] }))).credentials as typeof credentials;
      credentials = credentials.map((k) => ({ ...k, signCount: Math.max(k.signCount, ...now.filter((n) => n.credentialId === k.credentialId).map((n) => n.signCount)) }));
      await ctx.close();
    };
    return { p, errors, other, close };
  }
  return { c, tenant: t, key, origin, waiting, items, open, close: () => c.close() };
}
