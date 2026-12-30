// The sign-in of Purser's agent in Microsoft 365 Copilot in Chromium (cloud/node-host/azure/copilot.ts): a page opens Purser's consent page
// in a window of its own, the token is pasted, and the page that opened it hears that it is done. With the agent switched off it never
// does: that is the header this part changes on that one page. "Microsoft" is a page on this machine; no network, no real token.
//   npx tsx test/browser/copilot-signin.check.ts [a file for the picture of the page]
import { createServer, type RequestListener } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { startCopilot } from "../../cloud/node-host/azure/copilot.js";
import { testCloud } from "../support/cloud.js";
import { ask, connector, form, register } from "../support/copilotDesk.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const c = testCloud(), token = (await connector(c, await c.tenant("company-a"))).token, client = await register(c);
const serve = async (on: RequestListener): Promise<number> => { const s = createServer(on); await new Promise<void>((ok) => { s.listen(0, ok); }); return (s.address() as AddressInfo).port; };
// Two names for this machine, so the two pages are two sites to the browser.
let purser = "";
const microsoft = `http://127.0.0.1:${await serve((q, r) => { r.setHeader("content-type", "text/html"); r.end(q.url!.startsWith("/api/")
  ? "<p id=o></p><script>o.textContent=window.opener?'opener':'none';window.opener?.postMessage('code '+new URL(location).searchParams.has('code'),'*')</script>"
  : `<button onclick="window.open('${purser}/oauth/authorize?${form(ask(client))}','x','width=500,height=760')">in</button><p id=got>nothing</p><script>onmessage=(e)=>{got.textContent=e.data}</script>`); })}`;
purser = `http://localhost:${await serve((q, r) => { void (async () => {
  const parts: Buffer[] = []; for await (const x of q) parts.push(x as Buffer);
  const res = await c.fetch(purser + q.url!, { method: q.method!, headers: q.headers as Record<string, string>, redirect: "manual", ...(parts.length ? { body: Buffer.concat(parts).toString() } : {}) });
  // Microsoft's address is another one here, and this is no https. Every other header goes out as Purser sent it.
  for (const [k, v] of res.headers) if (k !== "strict-transport-security") r.setHeader(k, v.replaceAll("https://teams.microsoft.com", microsoft));
  r.statusCode = res.status; r.end(Buffer.from(await res.arrayBuffer()));
})(); })}`;
c.env.origin = purser;

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let failed = 0;
for (const agent of [false, true]) {
  const on = agent ? startCopilot() : null, ctx = await browser.newContext(), page = await ctx.newPage();
  await page.goto(microsoft);
  const [w] = await Promise.all([ctx.waitForEvent("page"), page.click("button")]);
  await w.waitForSelector("#token");
  if (agent && process.argv[2]) await w.screenshot({ path: process.argv[2], fullPage: true });
  await w.fill("#token", token); await w.click("button[value=connect]");
  await w.waitForSelector("#o", { state: "attached" }); await page.waitForTimeout(500);
  const got = `${await w.textContent("#o")}, ${await page.textContent("#got")}`, want = agent ? "opener, code true" : "none, nothing";
  if (got !== want) failed++;
  console.log(`${got === want ? "ok   " : "FAIL "} the agent ${agent ? "on" : "off"}: ${got}`);
  await ctx.close(); on?.off();
}
await browser.close(); c.close();
console.log(failed ? `${failed} failed` : "all well");
process.exit(failed ? 1 : 0);
