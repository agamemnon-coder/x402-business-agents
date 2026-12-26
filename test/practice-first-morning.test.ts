// A practice company's first morning, through the real routes: the practice limit on, one pack of ten invoices, every
// ready one paid. The small ones are paid alone, the rest are signed, and Home says exactly that. No model is there, as in
// a practice company on code alone, so it also breaks if "the model is unavailable" stops counting as unavailable.
import { expect, it, vi } from "vitest";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, testCloud } from "./support/cloud.js";

it("four small bills alone, two signed, and Home's figures", async () => {
  const c = testCloud({ engine: true, secureDefaults: true });
  c.env.retryDelayMs = 0; c.env.outbound = async () => new Response("{}", { status: 200 });
  vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now });
  try {
    const phone = new FakeAuthenticator("platform"), key = (await c.tenant("tour", { pilot: true })).session;
    const s = await c.req("POST", "/v1/engine/passkey/start", { key });
    await c.req("POST", "/v1/engine/passkey/finish", { key, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    await c.req("POST", "/v1/sandbox/practice-limit", { key, body: {} });
    await c.req("POST", "/v1/sandbox/generate", { key, body: { pack: "mixed", n: 10, seed: "tour" } });
    const bills = ((await c.req("GET", "/v1/engine/invoices", { key })).json as { items: { id: string; status: string; total: string }[] }).items.filter((x) => x.status === "ready");
    const alone: string[] = [], signed: string[] = [];
    for (const b of bills) {
      const r = (await c.req("POST", `/v1/engine/invoices/${b.id}/pay`, { key, body: {} })).json as unknown as { alone?: object; proposal: { id: string; terms_sha256: string; challenge: string } };
      if (r.alone) { alone.push(b.total); continue; }
      const a = await c.req("POST", `/v1/engine/proposals/${r.proposal.id}/approve`, { key, body: { terms_sha256: r.proposal.terms_sha256, credential: phone.sign({ challenge: r.proposal.challenge, origin: ORIGIN, rpId: RP }) } });
      expect(a.json).toMatchObject({ status: "approved" });
      signed.push(b.total);
    }
    expect(alone.sort()).toEqual(["131.37", "365.92", "367.20", "408.11"]);
    expect(signed.sort()).toEqual(["633.92", "642.36"]);
    expect((await c.req("GET", "/v1/dashboard", { key })).json).toMatchObject({
      money: { out: "2629.28", cash: "172370.72", movements: 6 }, approvals: { approved_by_cfo: 2, waiting: 0, weeks: [{ alone: 4, alone_amount: "1272.60", cfo: 2, cfo_amount: "1276.28" }] },
    });
  } finally { vi.useRealTimers(); c.close(); }
}, 120_000);

it("a sandbox company starts with test euros enough: every small bill of three packs is paid alone, and no large one needs a currency exchange", async () => {
  const c = testCloud({ engine: true, secureDefaults: true });
  c.env.retryDelayMs = 0; c.env.outbound = async () => new Response("{}", { status: 200 });
  vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now });
  try {
    const phone = new FakeAuthenticator("platform"), key = (await c.tenant("month", { pilot: true })).session;
    const s = await c.req("POST", "/v1/engine/passkey/start", { key });
    await c.req("POST", "/v1/engine/passkey/finish", { key, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    await c.req("POST", "/v1/sandbox/practice-limit", { key, body: {} });
    for (const seed of ["a", "b", "c"]) await c.req("POST", "/v1/sandbox/generate", { key, body: { pack: "mixed", n: 25, seed } });
    type Bill = { id: string; status: string; total: string; currency: string; findings: { code: string; level: string }[] };
    const bills = ((await c.req("GET", "/v1/engine/invoices", { key })).json as { items: Bill[] }).items.filter((x) => x.status === "ready" && x.currency === "EUR").sort((x, y) => Number(x.total) - Number(y.total));
    const not: string[] = []; let small = 0, large = 0;
    for (const b of bills) {
      const r = (await c.req("POST", `/v1/engine/invoices/${b.id}/pay`, { key, body: {} })).json as unknown as { alone?: object; alone_declined?: { by: string; why: string }; proposal: { id: string } };
      // A bill a check always sends to a person (it looks like one bill in parts, say) is not one of the small ones the page counts.
      if (Number(b.total) <= 500) { if (b.findings.length) continue; small++; if (!r.alone) not.push(`${b.id} ${b.total}: ${r.alone_declined?.why}`); continue; }
      large++; expect(r.alone, b.total).toBeUndefined();
      const t = JSON.parse(((await c.req("GET", `/v1/engine/proposals/${r.proposal.id}/terms`, { key })).json as { canonical: string }).canonical) as { conversion: unknown };
      if (t.conversion !== null) not.push(`${b.id} ${b.total}: a currency exchange`);
    }
    expect([small >= 5, large > 5], `${small} small, ${large} large`).toEqual([true, true]);
    expect(not).toEqual([]);
  } finally { vi.useRealTimers(); c.close(); }
}, 240_000);
