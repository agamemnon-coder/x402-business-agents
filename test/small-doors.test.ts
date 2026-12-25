// Five small doors: a sign-out without the security headers, a notification that opens another site, a page that repeats
// the Host it was asked with, a mail whose sender hides behind a name in quotes, and an error that may be kept.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { askPageResponse } from "../cloud/src/ask/page.js";
import { withBaseline } from "../cloud/src/baseHeaders.js";
import { handle } from "../cloud/src/app.js";
import { addressOf as fromAddress } from "../src/lib/mailAuth.js";
import { swSource } from "../src/pwa/sw.js";
import { withInboxSession } from "../worker/src/inboxSession.js";
import { COMMON_HEADERS } from "../worker/src/core.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, t: TestTenant;
beforeEach(async () => { c = testCloud(); t = await c.tenant("northwind"); });
afterEach(() => c.close());
const ask = (r: Request) => handle(r, c.env);

it("/inbox?out carries every common header", async () => {
  const r = await withInboxSession(new Request("https://purser.test/inbox?out"), new Response("page"), {}, async () => [], 1);
  expect(r.status).toBe(303);
  for (const [k, v] of Object.entries(COMMON_HEADERS)) expect(r.headers.get(k), k).toBe(v);
});

it("a notification opens a path of this site only, never '/\\host' or '//host'", () => {
  const source = swSource("cloud", "0123abcd");
  const here = runInNewContext(`${/const here = [^\n]+/.exec(source)![0]} here`) as (u: unknown) => string;
  for (const u of ["/\\evil.example/x", "//evil.example", "/\\/evil.example", "https://evil.example", "/a b", 7, undefined]) expect(here(u), String(u)).toBe("/?dashboard");
  for (const u of ["/approve/P-0005", "/", "/?x=1"]) { expect(here(u)).toBe(u); expect(new URL(u, "https://purser.test").host).toBe("purser.test"); }
});

it("/ask names this deployment's own address, whatever Host it was asked with", async () => {
  expect(await askPageResponse(new URL("https://evil.example/ask"), false, null, "https://cloud.test").text()).not.toContain("evil.example");
  expect(await askPageResponse(new URL("https://evil.example/ask")).text()).not.toContain("evil.example");
  const r = await ask(new Request("https://evil.example/ask"));
  expect(r.status).toBe(200);
  expect(await r.text()).not.toContain("evil.example");
});

describe("the From line of an ask by e-mail", () => {
  it("is the address outside the quotes, or none", () => {
    expect(fromAddress('"Ann <ann@firm.example>" <eve@evil.example>')).toBe("eve@evil.example");
    expect(fromAddress('"a \\" <ann@firm.example>" <eve@evil.example>')).toBe("eve@evil.example");
    expect(fromAddress("(<ann@firm.example>) eve@evil.example")).toBe("eve@evil.example");
    expect(fromAddress("Ann Smith <Ann@Firm.example>")).toBe("ann@firm.example");
    expect(fromAddress('"Smith, Ann" <ann@firm.example>')).toBe("ann@firm.example");
    // The name is another address: the mail is eve's, whatever it is called.
    expect(fromAddress("ann@firm.example <eve@evil.example>")).toBe("eve@evil.example");
    expect(fromAddress("ann@firm.example")).toBe("ann@firm.example");
    expect(fromAddress("ann@firm.example <Ann@firm.example>")).toBe("ann@firm.example");
    // A stranger's nested comments cost no seconds: a line this long is not read.
    const start = performance.now();
    expect(fromAddress(`${"(".repeat(60_000)}${")".repeat(60_000)} ann@firm.example`)).toBeNull();
    expect(performance.now() - start).toBeLessThan(500);
    for (const bad of ["ann@firm.example, eve@evil.example", '"Ann <ann@firm.example>', "<ann@firm.example> <eve@evil.example>", "Ann", "", "team: ann@firm.example;"]) expect(fromAddress(bad), bad).toBeNull();
  });

  it("an allow-listed address in the quotes of somebody else's mail asks nothing", async () => {
    const { receiveAskMail } = await import("../cloud/src/headless/channels.js");
    await c.env.sql.run("INSERT INTO headless_email_senders (tenant_id, id, sender_sha256, masked, added_by, added_at) VALUES (?, 'hs_1', ?, 'a***', ?, ?)", [t.id, createHash("sha256").update("ann@firm.example").digest("hex"), t.owner, c.clock.now.toISOString()]);
    const raw = new TextEncoder().encode('ARC-Authentication-Results: i=1; mx.cloudflare.net; dkim=pass header.d=evil.example; dmarc=pass header.from=evil.example; spf=pass\r\nFrom: "Ann <ann@firm.example>" <eve@evil.example>\r\nTo: northwind+asks@asks.test\r\nContent-Type: application/pdf\r\n\r\nx');
    const r = await receiveAskMail({ sql: c.env.sql, origin: "https://cloud.test", mailDomain: "asks.test" }, { to: "northwind+asks@asks.test", from: "ann@firm.example", raw }, c.clock.now);
    expect(r).toMatchObject({ outcome: "quarantined", reason: expect.stringMatching(/From line is not the sender/) });
  });
});

it("an error that does not say how long it may be kept is not kept; one that says so, and a page, are left alone", async () => {
  for (const path of ["/nothing-here", "/assets/none.js"]) { const r = await ask(new Request(`https://cloud.test${path}`)); expect([r.status, r.headers.get("cache-control")], path).toEqual([404, "no-store"]); }
  const post = await ask(new Request("https://cloud.test/", { method: "POST" }));
  expect([post.status, post.headers.get("cache-control")]).toEqual([405, "no-store"]);
  expect(withBaseline(new Response("x", { status: 404, headers: { "cache-control": "no-cache" } })).headers.get("cache-control")).toBe("no-cache");
  expect(withBaseline(new Response("x")).headers.get("cache-control")).toBeNull();
});
