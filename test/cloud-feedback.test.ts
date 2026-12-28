// A pilot user's feedback button (X-591-074): POST /v1/feedback stores the text for the company, signed in or by key,
// and only the platform operator reads it (GET /v1/admin/feedback). Breaks if feedback is accepted without a caller, if
// one company can read another's, if the text is not bounded, or if a person can flood it.
import { afterAll, describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { ADMIN_TOKEN, testCloud } from "./support/cloud.js";

const c = testCloud();
afterAll(() => c.close());

describe("pilot feedback", () => {
  it("a signed-in person sends it; the operator reads it with the company; another company cannot", async () => {
    const A = await c.tenant("fb-acme"), B = await c.tenant("fb-beta");
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "The approval screen is clear." } })).status).toBe(201);
    expect((await c.req("POST", "/v1/feedback", { key: null, body: { text: "anon" } })).status).toBe(401);
    expect([401, 403]).toContain((await c.req("GET", "/v1/admin/feedback", { key: B.key })).status);
    const r = await c.req("GET", "/v1/admin/feedback", { key: ADMIN_TOKEN });
    expect(r.status).toBe(200);
    const items = (r.json as { items: { tenant_id: string; text: string }[] }).items;
    expect(items).toEqual([expect.objectContaining({ tenant_id: A.id, company: "fb-acme test company", text: "The approval screen is clear." })]);
    // The pilot desk's My reports: a company sees its own notes, never another's.
    expect(((await c.req("GET", "/v1/feedback", { key: A.session })).json as { items: { text: string }[] }).items.map((x) => x.text)).toEqual(["The approval screen is clear."]);
    expect(((await c.req("GET", "/v1/feedback", { key: B.session })).json as { items: unknown[] }).items).toEqual([]);
    expect((await c.req("GET", "/v1/feedback", { key: null })).status).toBe(401);
  });

  it("is bounded: 2,000 characters, no other field, 20 a day a person", async () => {
    const A = await c.tenant("fb-gamma");
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "x".repeat(2001) } })).status).toBe(400);
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "ok", tenant_id: "t_other" } })).status).toBe(400);
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "  " } })).status).toBe(400);
    for (let i = 0; i < 20; i++) expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: `note ${i}` } })).status).toBe(201);
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "one more" } })).status).toBe(429);
  });

  // 18 Dec 2026, the tester portal: a feedback button on every page sends what kind of note it is and the page it was
  // on; the operator gets a ping (its ntfy topic) that names the company and the kind, never the text.
  it("takes the kind and the page, files them with the text, and refuses any other kind or a page that is not a console page", async () => {
    const A = await c.tenant("fb-delta");
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "The total looks wrong", kind: "bug", page: "#/invoices/AP-0003" } })).status).toBe(201);
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "Nice", kind: "idea" } })).status).toBe(201);
    for (const bad of [{ kind: "urgent" }, { page: "javascript:alert(1)" }, { page: "#/x<script>" }, { page: `#/${"a".repeat(80)}` }]) {
      expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "x", ...bad } })).status, JSON.stringify(bad)).toBe(400);
    }
    const items = (await c.req("GET", "/v1/admin/feedback", { key: ADMIN_TOKEN })).json as { items: { tenant_id: string; text: string }[] };
    const mine = items.items.filter((x) => x.tenant_id === A.id).map((x) => x.text);
    expect(mine).toEqual(expect.arrayContaining(["[bug · #/invoices/AP-0003] The total looks wrong", "[idea] Nice"]));
  });

  it("pings the operator's ntfy topic with the company and the kind, never the text; no topic set: no ping", async () => {
    const A = await c.tenant("fb-epsilon");
    const sent: { url: string; body: string; headers: Record<string, string> }[] = [];
    const out = async (url: string, init?: RequestInit) => { sent.push({ url, body: String(init?.body ?? ""), headers: (init?.headers ?? {}) as Record<string, string> }); return new Response("{}"); };
    c.env.outbound = out;
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "secret detail 4242", kind: "bug" } })).status).toBe(201);
    expect(sent).toEqual([]);
    c.env.operatorNtfy = { url: "https://ntfy.sh/purser-ops-test" };
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "secret detail 4242", kind: "bug", page: "#/pilot" } })).status).toBe(201);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://ntfy.sh/purser-ops-test");
    expect(sent[0]!.body).toContain("fb-epsilon");
    expect(sent[0]!.body).toMatch(/bug/);
    expect(JSON.stringify(sent[0])).not.toContain("4242");
    // A topic that is not a public https address is never called.
    sent.length = 0;
    c.env.operatorNtfy = { url: "http://169.254.169.254/latest" };
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "again", kind: "idea" } })).status).toBe(201);
    expect(sent).toEqual([]);
    delete c.env.operatorNtfy;
  });

  it("the console has the Feedback button on every page for a pilot company, in English and Dutch, and the testers' list for the operator", () => {
    const page = consolePage("n", { origin: "https://x.test", rpId: "x.test", mailDomain: "", engine: true });
    expect(page).toContain("feedbackFab();");
    expect(page).toContain("api('/v1/feedback',{method:'POST',body:{text,kind,page}})");
    // Ask Purser: the company's own agent (read-only), its answer shown as text.
    expect(page).toContain("fetch('/v1/ask/company'");
    expect(page).toContain("a.textContent=said");
    expect(page).toContain("adminCall('/v1/admin/feedback')");
    expect(page).toMatch(/fbx_k_bug: "Fout"|"fbx_k_bug":"Fout"/);
    // Only a company that tries Purser, never the demo: the button checks both before it shows.
    expect(page).toContain("const on=!!(S&&ME&&!ME.demo&&inSandbox(ME))");
    // A tester's words are text on the operator's page, never HTML.
    expect(page).toContain("el('p','',x.kind==='answer'?pkw('kp_a_'+x.text):x.kind==='count'?pkw('kp_c_'+x.text):x.kind==='enough'?pkw('d_enough'):x.text)");
  });
});
