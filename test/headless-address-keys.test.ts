// The headless routes' own limits per address (cloud/src/headless/routes.ts): an IPv6 address counts by its /64, so
// turning its low bits does not get round the limit, and the counter's name is a keyed hash, never the address itself.
import { expect, it } from "vitest";
import { testCloud } from "./support/cloud.js";

it("the auditor's view and the chat routes count an IPv6 /64 as one, and keep no address", async () => {
  const c = testCloud();
  try {
    const from = (n: number) => ({ "cf-connecting-ip": `2001:db8:5:6::${n.toString(16)}` });
    const audit = [], chat = [];
    for (let i = 1; i <= 31; i++) audit.push((await c.req("GET", "/v1/headless/audit/not-a-token", { headers: from(i) })).status);
    expect(audit.slice(0, 30).includes(429)).toBe(false);
    expect(audit[30]).toBe(429);
    expect((await c.req("GET", "/v1/headless/audit/not-a-token", { headers: { "cf-connecting-ip": "2001:db8:5:7::1" } })).status).not.toBe(429);
    for (let i = 1; i <= 121; i++) chat.push((await c.req("POST", "/v1/headless/slack", { headers: from(i), body: {} })).status);
    expect(chat[120]).toBe(429);
    const names = (await c.env.sql.all<{ bucket: string }>("SELECT DISTINCT bucket FROM rate_hits WHERE bucket LIKE 'audit-ip:%' OR bucket LIKE 'chat-ip:%'")).map((r) => r.bucket);
    expect(names).toHaveLength(3);
    for (const n of names) expect(n).toMatch(/^(audit|chat)-ip:[0-9a-f]{64}$/);
  } finally { c.close(); }
});
