// The page /cfo-stop in Chromium with a real passkey ceremony (a virtual authenticator that holds the CFO's sign-in
// passkey), in English and Dutch, on a phone and a laptop: the CFO an owner shut out presses the button and stays; with
// nothing to stop it says so; a passkey that is no CFO's, a cancelled prompt and an engine that is away each say their
// own thing. No page wider than its screen and nothing blocked by its own policy. The refusals: test/cloud-cfo-gone.test.ts.
// Run: npx tsx test/browser/cfo-stop.check.ts [screenshot dir]
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { askLeave, openLeaves } from "../../cloud/src/cfoGone.js";
import { addPerson, testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const c = testCloud({ engine: true });
c.clock.now = new Date();
const t = await c.tenant("cfo-stop-page"), cfo = await addPerson(c, "cfo-stop-page", t.session, "cfo", "Cleo CFO"), sql = c.env.sql;
const viewer = await addPerson(c, "cfo-stop-page", t.session, "viewer", "Vic Viewer");
await sql.run("UPDATE people_access SET deactivated_at = ? WHERE user_id = ?", [new Date().toISOString(), cfo.id]);
const ask = () => askLeave(sql, { tenantId: t.id, person: cfo.id, by: t.owner, byUser: t.owner, caller: { kind: "session", principal: t.owner }, now: new Date(Date.now() + 1_000) });

const PORT = 8900 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost"; c.env.now = () => new Date();
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch();
let signs = 1000;

for (const [w, locale] of [[390, "nl-NL"], [1440, "en-GB"]] as const) {
  const nl = locale === "nl-NL", ctx = await browser.newContext({ viewport: { width: w, height: 844 }, locale }), p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  p.on("pageerror", (e) => errors.push(String(e)));
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  const hold = async (x: typeof cfo) => {
    await cdp.send("WebAuthn.clearCredentials", { authenticatorId });
    await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { credentialId: Buffer.from(x.passkey.credential_id, "base64url").toString("base64"), isResidentCredential: true, rpId: "localhost", privateKey: x.passkey.pk.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"), userHandle: Buffer.from(x.id).toString("base64"), signCount: (signs += 100) } });
  };
  const press = async () => { await p.click("#go"); await p.waitForFunction(() => !(document.getElementById("go") as HTMLButtonElement).disabled); return p.innerText("#out"); };
  await p.goto(`${ORIGIN}/cfo-stop`);
  await hold(cfo);
  await ask();
  const said = await press();
  ok(said.startsWith(nl ? "Gestopt. Jij blijft CFO." : "Stopped. You stay CFO."), `${locale}: a CFO who was shut out stays: ${said.split("\n")[0]}`);
  ok((await openLeaves(sql, t.id)).length === 0, `${locale}: nothing waits any more`);
  if (shots) await p.screenshot({ path: join(shots, `cfo-stop-${locale}.png`) });
  const none = await press();
  ok(/^(Er was niets|Nothing was waiting)/.test(none), `${locale}: nothing to stop: ${none}`);
  await hold(viewer);
  const other = await press();
  ok(/^(Dat lukte niet|That did not work)/.test(other), `${locale}: no CFO's passkey: ${other}`);
  await hold(cfo);
  const engine = c.env.engine;
  c.env.engine = () => { throw new Error("away"); };
  const away = await press();
  c.env.engine = engine;
  ok(/^(Purser kon dit niet|Purser could not finish)/.test(away), `${locale}: the engine is away: ${away}`);
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
  const off = await press();
  ok(/^(De passkeycontrole is gestopt|The passkey check was stopped)/.test(off), `${locale}: not recognised or cancelled: ${off}`);
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${locale}: no wider than its screen`);
  ok(errors.length === 0, `${locale}: no error on the page ${errors.join(" | ")}`);
  await ctx.close();
}
await browser.close();
server.close();
c.close();
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
