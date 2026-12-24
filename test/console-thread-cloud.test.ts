// The invoice's thread and the suppliers' list over the real Purser Cloud and its engine (cloud/src/consoleTrace.ts threadOne
// and threadData): asked, signed and in its waiting time, and signed while the engine does not answer.
import { expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { ORIGIN, RP, testCloud } from "./support/cloud.js";
import { runPage } from "./support/pageScript.js";

const html = consolePage("n", { origin: ORIGIN, rpId: RP, mailDomain: "", engine: true, trial: false, idps: [], mailLogin: false } as Parameters<typeof consolePage>[1]);
interface Seen { steps: string[]; says: string; list: string[]; word: string }

it("asks for a signature only while the engine says that one is waited for, on the page and in the list", async () => {
  const c = testCloud({ engine: true, secureDefaults: true }), A = await c.tenant("northwind"), key = A.session, phone = new FakeAuthenticator("platform");
  try {
    const start = await c.req("POST", "/v1/engine/passkey/start", { key });
    await c.req("POST", "/v1/engine/passkey/finish", { key, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    await c.req("POST", "/v1/engine/documents", { key, body: { filename: "b.pdf", mime: "application/pdf", base64: Buffer.from(await pdfOf(EN)).toString("base64") } });
    const p = (await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key })).json.proposal as { id: string; terms_sha256: string; challenge: string };
    await c.req("POST", "/v1/engine/sync", { key });
    const look = (down: RegExp | null) => runPage<() => Promise<Seen>>(html, "async()=>{await engineStatus();const d=await threadOne('AP-0001',null),l=await threadData(),i=l.items[0],q=l.of(i);return {steps:d.p.steps,says:PurserThread.KEYS.map((k)=>stepSays(k,d.i,d.x,d.p,d.pr).s).join(' '),list:q.steps,word:threadWord(q,i)}}",
      { origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": "en", "purser.cloud.session": JSON.stringify({ token: key, exp: Date.now() + 3_600_000, slug: "northwind" }) },
        answer: async (m, path) => { if (down?.test(path)) return { status: 503, json: { error: "down" } }; const r = await c.req(m as "GET", path, { key }); return { status: r.status, json: r.json }; } })();
    const NOT = /before you sign|nobody is asked|not paid yet/i, engine = /^\/v1\/engine/, all = /^\/v1\/(engine|home)/;
    const asked = await look(null); expect([asked.steps[2], asked.list[2], asked.word]).toEqual(["wait", "wait", "You sign"]);
    // The engine is the one that knows: without it, what the read model last heard is no proof that nobody signed since.
    const quiet = await look(engine); expect([quiet.steps[2], quiet.list[2], quiet.word]).toEqual(["unknown", "unknown", "Unknown"]); expect(quiet.says).not.toMatch(NOT);
    const r = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } }); expect(r.status).toBe(200);
    await c.req("POST", "/v1/engine/sync", { key });
    const signed = await look(null); expect([signed.steps[2], signed.list[2]]).toEqual(["done", "done"]); expect(signed.word).toBe("Signed");
    const down = await look(engine); expect([down.steps[2], down.list[2]], "the audit log's own signature").toEqual(["done", "done"]); expect(down.says).not.toMatch(NOT);
    const none = await look(all); expect([none.steps.slice(2, 4), none.list.slice(2, 4), none.word]).toEqual([["unknown", "unknown"], ["unknown", "unknown"], "Unknown"]); expect(none.says).not.toMatch(NOT);
  } finally { c.close(); }
}, 60_000);

it("draws nothing of an invoice the reader has left, whichever of its answers comes late", async () => {
  const c = testCloud({ engine: true, secureDefaults: true }), A = await c.tenant("northwind"), key = A.session;
  try {
    for (const no of ["BTX-2026-21", "BTX-2026-77"]) await c.req("POST", "/v1/engine/documents", { key, body: { filename: "b.pdf", mime: "application/pdf", base64: Buffer.from(await pdfOf(EN.replace(/BTX-2026-21/g, no))).toString("base64") } });
    const p = (await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key })).json.proposal as { id: string };
    await c.req("POST", "/v1/engine/sync", { key });
    const rest = () => new Promise((r) => setTimeout(r, 400));
    for (const held of ["/v1/invoices/AP-0001", `/v1/engine/proposals/${p.id}`, "/v1/transactions", "/v1/engine/invoices"]) {
      let hold = true, late = 0; const waiting: (() => void)[] = [];
      const page = runPage<{ open(id: string): void; text(): string }>(html, "({open:(id)=>{location.hash='#/invoices/'+id;route().catch(()=>{})},text:()=>view().textContent})",
        { origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": "en", "purser.cloud.session": JSON.stringify({ token: key, exp: Date.now() + 3_600_000, slug: "northwind" }) },
          answer: async (m, path) => { const r = await c.req(m as "GET", path, { key }); if (hold && path === held) { late++; await new Promise<void>((go) => waiting.push(go)); } return { status: r.status, json: r.json }; } });
      page.open("AP-0001"); await rest(); hold = false; page.open("AP-0002"); await rest();
      const before = page.text(); expect(before, held).toContain("BTX-2026-77"); expect(late, held).toBeGreaterThan(0);
      for (const go of waiting) go(); await rest();
      expect(page.text(), `${held} came late`).toBe(before);
    }
  } finally { c.close(); }
}, 60_000);
