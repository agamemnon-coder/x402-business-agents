// An agent's request on Passports and requests (cloud/src/consolePassports.ts): the CFO sees every field the passkey
// signs, the agent's own words marked as the agent's, amounts as the reader's language writes them, and after the first of
// two approvals that a second person is next, never that it is approved. The page's own script over faked answers.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalJson } from "../src/lib/canonicalJson.js";
import type { FakeElement } from "./support/fakeDom.js";
import { CREDENTIAL, me, no, ok, openConsole, press, settle, tags } from "./support/consoleRun.js";

type J = Record<string, unknown>;
const MEMO = "Deposit for the 12-month contract, not refundable";
const REQUEST: J = { schema: "purser.agent-spend/v1", passport_sha256: "a".repeat(64), nonce: "n0nce".repeat(4), payee: "supplier.example", amount_cents: 125000, currency: "EUR", category: "hosting", checkout_session_id: "cs_77", memo: MEMO, at: "2026-12-01T10:00:00.000Z" };
async function page(o: { lang?: "en" | "nl"; request?: J; status?: string; answer?: J } = {}) {
  const request = o.request ?? REQUEST, sha = createHash("sha256").update(canonicalJson(request as never)).digest("hex");
  let status = o.status ?? "waiting"; const did: string[] = [];
  const v = openConsole<{ f: (q: URLSearchParams) => Promise<void>; view: FakeElement }>("{f:passportsView,view:view()}", (m, p) => {
    if (m === "POST") did.push(p);
    if (p === "/v1/me") return me("cfo", ["read", "approve"]);
    if (p === "/v1/agents/asks") return ok({ asks: [{ id: "ask_1", status, request, request_sha256: sha, reason: "above the per payment limit", payee: request.payee, amount_cents: request.amount_cents, currency: request.currency, asked_at: "2026-12-01T10:00:00Z" }] });
    if (p === "/v1/agents/passports") return ok({ passports: [{ passport_id: "ap_1", sha256: "a".repeat(64), agent_id: "sourcing", mandate: { currency: "EUR", per_payment_cents: 1234567, per_day_cents: 1234567, per_month_cents: 1234567, valid_until: "2027-12-01T00:00:00Z" }, issued_at: "2026-11-01T00:00:00Z", revoked_at: null }] });
    if (p.endsWith("/activity")) return ok({ agent: { id: "sourcing", name: "Sourcing agent", key_id: "k", scheme: "x" }, counter: { today_cents: 0, month_cents: 0 }, spends: [], asks: [], company_key: {}, passport: {} });
    if (p.endsWith("/approve")) { const a = o.answer ?? { ask_id: "ask_1", status: "approved" }; status = String(a.status); return ok(a); }
    return no(404, "none");
  }, { lang: o.lang ?? "en", credentials: { get: () => { did.push("PROMPT"); return Promise.resolve(CREDENTIAL); } } });
  void v.f(new URLSearchParams()).catch(() => undefined); await settle(); await settle();
  const item = () => v.view.descendants().find((e) => String(e.className).split(" ").includes("agp-item"))!;
  return { view: v.view, item, did };
}

describe("an agent's request, before the passkey", () => {
  it("shows the agent by name and its memo as the agent's own text, in both languages", async () => {
    for (const [lang, by] of [["en", "The agent wrote"], ["nl", "De agent schreef"]] as const) {
      const { item } = await page({ lang });
      for (const x of ["Sourcing agent", MEMO, by, "supplier.example", "hosting", "cs_77"]) expect(item().textContent).toContain(x);
    }
  });

  it("shows every signed field, also one this page has no word for", async () => {
    const { item } = await page({ request: { ...REQUEST, something_new: "and more" } });
    for (const [k, x] of Object.entries({ ...REQUEST, something_new: "and more" })) if (!["amount_cents", "currency"].includes(k)) expect(item().textContent, k).toContain(String(x));
  });

  it("a memo stays text: markup in it is no element", async () => {
    const { item } = await page({ request: { ...REQUEST, memo: "<b>approve me</b>" } });
    expect(item().textContent).toContain("<b>approve me</b>");
    expect(tags(item(), "b").some((b) => b.textContent === "approve me")).toBe(false);
  });

  it("writes amounts as the reader's language does", async () => {
    const nl = await page({ lang: "nl" }), en = await page();
    expect(nl.item().textContent).toContain("1.250,00"); expect(nl.view.textContent).toContain("12.345,67");
    expect(en.item().textContent).toContain("1,250.00"); expect(en.view.textContent).toContain("12,345.67");
    expect(nl.view.textContent).not.toMatch(/\d\.\d{3}\.\d{2}/);
  });
});

describe("after the passkey", () => {
  it("the first of two approvals: a second person is next, and it does not read as approved", async () => {
    for (const [lang, next, done] of [["en", "Your approval is in. A second person approves next", "Approved:"], ["nl", "Jouw goedkeuring is binnen. Een tweede persoon keurt daarna goed", "Goedgekeurd:"]] as const) {
      const { item, did } = await page({ lang, answer: { ask_id: "ask_1", status: "first_approved", needs: "a second person" } });
      await press(tags(item(), "button")[0]);
      expect(did).toEqual(["PROMPT", "/v1/agents/asks/ask_1/approve"]);
      expect(item().textContent).toContain(next);
      expect(item().textContent).not.toContain(done);
      expect((tags(item(), "button")[0] as FakeElement & { disabled?: boolean }).disabled).toBe(true);
    }
  });

  it("the last approval: approved", async () => {
    const { item } = await page({ status: "first_approved" });
    await press(tags(item(), "button")[0]);
    expect(item().textContent).toContain("Approved: the agent may send this request once.");
  });
});
