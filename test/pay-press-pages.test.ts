// Which request to pay an invoice says that a person pressed Pay (POST /v1/engine/invoices/{id}/pay, `pressed`): the button that says it
// pays, in the console and in the demo, and nothing else. A page that files by itself, and a button that asks for a signature or only
// prepares one, send no such word, so what only a model reads of a bill waits for a signature then (src/ap/pay.ts). The pages' own scripts are run.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { negotiatePage } from "../cloud/src/try/negotiatePage.js";
import { pilotPage } from "../cloud/src/try/pilotFivePage.js";
import { WORK } from "../cloud/src/tryCopy.js";
import { tryPage } from "../cloud/src/tryPage.js";
import type { FakeElement } from "./support/fakeDom.js";
import { runPage, type PageAnswer } from "./support/pageScript.js";
import { openSlip } from "./support/slipPage.js";

const ORIGIN = "https://app.example", CFG = { origin: ORIGIN, rpId: "app.example" };
const settle = async () => { for (let n = 0; n < 40; n++) await new Promise((r) => setTimeout(r, 0)); };
const ok = (json: unknown): PageAnswer => ({ status: 200, json });
const LIMIT = { currency: "EUR", amount: "500.00", within: true };
const invoice = (over: object = {}) => ({ id: "AP-1", status: "ready", status_words: "Ready to pay", payable: true, vendor: "Bergtex Textil GmbH", invoice_no: "B-1", currency: "EUR", total: "120.00", due_date: "2027-01-20", findings: [], checks_passed: [], ...over });
const proposal = { id: "P-1", kind: "invoice_payment", status: "PENDING_APPROVAL", terms_sha256: "a3".repeat(32), challenge: "AAAA", facts: [["Amount", "EUR 120.00"], ["Payee", "Bergtex Textil GmbH, IBAN …3000"]], warnings: [] };
/** Every request to pay, by what it says: undefined, no body at all. */
const listen = (also: (path: string) => PageAnswer | undefined = () => undefined) => {
  const said: unknown[] = [];
  return { said, answer: (method: string, path: string, body?: string): PageAnswer | undefined => {
    if (method === "POST" && /\/invoices\/[^/]+\/pay$/.test(path)) { said.push(body === undefined ? undefined : JSON.parse(body)); return also(path) ?? ok({ proposal }); }
    return also(path) ?? { status: 404, json: { error: "none" } };
  } };
};
const buttons = (n: FakeElement) => n.descendants().filter((e) => e.tagName === "BUTTON" || e.tagName === "button");

describe("the console", () => {
  const card = (inv: object) => {
    const l = listen((p) => (p === "/v1/engine" ? ok({ my_passkeys: [] }) : undefined));
    const box = runPage<FakeElement>(consolePage("n", { ...CFG, mailDomain: "", engine: true, trial: false, idps: [], guest: false } as never), `(()=>{ME={kind:'session',scopes:['read','propose','approve'],user:{},tenant:{}};return payCard({inv:${JSON.stringify(inv).replace(/</g, "\\u003c")},eng:{my_passkeys:[]},write:true,approve:true,moved:async()=>{}})})()`, {
      origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": "en", "purser.cloud.session": JSON.stringify({ token: "t", exp: Date.now() + 3_600_000, slug: "acme" }) }, answer: l.answer });
    return { said: l.said, box };
  };
  it("drawing the card asks nothing; its Pay says it was pressed; the button that asks for a signature does not say so", async () => {
    for (const [inv, says] of [[invoice({ alone_limit: LIMIT }), { pressed: true }], [invoice(), undefined]] as const) {
      const c = card(inv); await settle();
      expect(c.said).toEqual([]);
      await (buttons(c.box).find((b) => b.classList.contains("primary"))!.onclick as () => unknown)(); await settle();
      expect(c.said).toEqual([says]);
    }
  });
});

describe("the demo", () => {
  const work = (inv: object) => {
    const l = listen((p) => (p === "/v1/engine/invoices" ? ok({ items: [] }) : undefined));
    const box = runPage<FakeElement>(tryPage("n", CFG), `(()=>{S.session='s';S.expires_at='2099-01-01T00:00:00Z';S.screen='work';const b=el('div','');document.body.append(b);drawResult(b,{status:200,json:{invoice:${JSON.stringify(inv).replace(/</g, "\\u003c")}}},5);return b})()`, { origin: ORIGIN, meta: "purser-try", timers: [], answer: l.answer });
    return { said: l.said, box };
  };
  it("the ready screen files as soon as it is drawn, and does not say that anybody pressed", async () => {
    for (const inv of [invoice({ alone_limit: LIMIT }), invoice()]) { const w = work(inv); await settle(); expect(w.said).toEqual([undefined]); }
  });
  it("its button that says the agent pays does", async () => {
    // Filed before, so nothing was filed while this was drawn: the press itself asks.
    const w = work(invoice({ alone_limit: LIMIT, proposal })); await settle();
    expect(w.said).toEqual([]);
    buttons(w.box).find((b) => b.textContent === WORK.payAlone)!.click(); await settle();
    expect(w.said).toEqual([{ pressed: true }]);
  });
  it("the slip files by itself once the invoice is read, and says nothing of a press, also when it tries again", async () => {
    let lost = true;
    const s = await openSlip({ passkey: true, answer: (m, path) => (m === "POST" && path.endsWith("/AP-2/pay") && lost ? (lost = false, null) : undefined) });
    await s.press(/./); await s.press("Try again");
    expect(s.calls.filter((c) => /invoices\/AP-2\/pay$/.test(c.path)).map((c) => c.body)).toEqual([null, null]);
  });
  it("the negotiation's and the pilot's buttons ask for a signature, or make a copy to sign: neither says it", async () => {
    const l = listen((p) => (p === "/v1/try/negotiate/agreed" ? ok({ invoice: invoice() }) : undefined));
    const go = runPage<{ sign(b: object): Promise<void> }>(negotiatePage("n", CFG as never), "({sign:(b)=>{N={compose:{invoice_no:'B-1'},turns:[]};return sign(b)}})", { origin: ORIGIN, timers: [], answer: l.answer });
    void go.sign({ disabled: false, textContent: "" }); await settle();
    expect(l.said).toEqual([undefined]);
    const src = pilotPage("n", CFG as never);
    expect([...src.matchAll(/\/v1\/engine\/invoices\/'\+encodeURIComponent\([^)]*\)\+'\/pay'([^)]*)\)/g)].map((m) => m[1])).toEqual([""]);
  });
});

it("nobody else sends the word: two buttons, each in its own handler", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.name === "node_modules" || f.name === "dist" ? [] : f.isDirectory() ? files(`${dir}/${f.name}`) : /\.(?:ts|mjs|js|py)$/.test(f.name) ? [`${dir}/${f.name}`] : []));
  const lines = ["src", "cloud/src", "cloud/node-host", "cloud/scripts", "worker/src", "sdk", "scripts"].flatMap(files).filter((p) => !/\.gen\.ts$/.test(p)).flatMap((p) => readFileSync(p, "utf8").split("\n").filter((l) => /\/pay['"`]/.test(l) && /pressed/.test(l) && !/summary: /.test(l)).map((l) => [p, l] as const));
  expect(lines.map(([p]) => p)).toEqual(["cloud/src/consoleInvoice.ts", "cloud/src/tryPage.ts"]);
});
