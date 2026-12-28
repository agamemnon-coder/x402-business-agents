// The guard on the Security page (cloud/src/guardView.ts, guardFacts.ts, consoleSecurity.ts, 24 Dec): each finding once,
// in the same four lines as the message, in both languages, with what the ledger says and what an owner can let go again.
// The page's own functions over a stand-in DOM and the cloud's own answer; no network.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { guardCron, guardView, type GuardView } from "../cloud/src/guard.js";
import { FINDING_WORDS } from "../cloud/src/guardWords.js";
import { GUARD_VIEW_JS } from "../cloud/src/guardView.js";
import { SECURITY_TOP_JS } from "../cloud/src/consoleSecurity.js";
import { SECURITY_CENTRE_JS } from "../cloud/src/securityCentreView.js";
import { FINDING_KINDS } from "../src/guard/types.js";
import { FakeDocument, type FakeElement, FakeText } from "./support/fakeDom.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const dom = new FakeDocument();
const el = (tag: string, cls?: string, kids?: unknown) => {
  const e = dom.createElement(tag);
  if (cls) e.className = cls;
  for (const k of ([] as unknown[]).concat(kids ?? [])) if (k !== null && k !== undefined && k !== false) e.append(typeof k === "string" ? new FakeText(k) : k as FakeElement);
  return e;
};
const draw = (g: GuardView, NL: boolean, undone: string[] = []): FakeElement => {
  const view = new Function("NL", `${GUARD_VIEW_JS}\nreturn guardViewOf`)(NL) as (g: GuardView, el: unknown, h: unknown) => FakeElement;
  return view(g, el, { stamp: (s: string) => s.slice(0, 16), btn: (t: string) => el("button", "btn", t), quiet: () => false, undo: async (id: string) => { undone.push(id); }, stop: async () => null });
};

let c: TestCloud, A: TestTenant, seq = 0;
const row = (event: string, subject: string, payload: Record<string, unknown>, ago: number) => {
  seq++;
  return c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'x', ?, ?, ?, ?, ?)",
    [A.id, seq, new Date(c.clock.now.getTime() - ago * 60_000).toISOString(), event, subject, JSON.stringify(payload), "0".repeat(64), String(seq).padStart(64, "0")]);
};
const view = () => guardView(c.env.sql, A.id, c.clock.now, { triage: false });

beforeEach(async () => { c = testCloud(); seq = 0; A = await c.tenant("alpha"); });
afterEach(() => c.close());

describe("every kind of finding has words in both languages", () => {
  it.each([...FINDING_KINDS])("%s", (kind) => {
    for (const lang of ["en", "nl"] as const) {
      const w = FINDING_WORDS[lang][kind];
      expect([w.t, w.w, w.d].every((s) => s.length > 3), `${lang} ${kind}`).toBe(true);
      expect(`${w.t} ${w.w} ${w.p ?? ""} ${w.d}`).not.toMatch(/\bHMAC\b|\bpayee\b(?!})|\u2014|nothing was (approved|paid)/i);
    }
  });
});

describe("one card for each finding, with what stands because of it", () => {
  beforeEach(async () => {
    await row("payee.changed", "chg-1", { vendor: "Bakker BV" }, 11);
    await row("proposal.created", "P-1", { kind: "invoice_payment", payees: ["Bakker BV"] }, 5);
    await row("proposal.executed", "P-0", {}, 3);
    await guardCron({ sql: c.env.sql }, c.clock.now);
  });
  it("the freeze, the hold and the incident are one card: four lines, two buttons, no code words", async () => {
    const g = await view();
    expect(g.cases).toHaveLength(1);
    const page = draw(g, false), text = page.textContent;
    expect(text).toContain("The bank account of Bakker BV was changed, and a payment to it was asked 6 minutes later.");
    expect(text).toContain("Payments to Bakker BV are stopped. This payment is held. No payment was approved and 1 was sent since this began.");
    expect(text).not.toMatch(/bank-details-change|payment\(s\)|nothing was (approved|paid)/i);
    expect(page.querySelectorAll("button").map((b) => b.textContent).sort()).toEqual(["Let Bakker BV be paid again (passkey)", "Let payment P-1 go on (passkey)"]);
  });
  it("in Dutch on a Dutch page", async () => {
    const text = draw(await view(), true).textContent;
    expect(text).toContain("De bankrekening van Bakker BV is gewijzigd, en 6 minuten later is een betaling eraan gevraagd.");
    expect(text).toContain("Betalingen aan Bakker BV staan stil.");
  });
  it("a second finding about the same supplier never says that nothing is stopped while payments to it are", async () => {
    await c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, 'se_rec', ?, 'recovery.completed', 'u_x', '{}')", [A.id, new Date(c.clock.now.getTime() - 20 * 60_000).toISOString()]);
    await row("payee.changed", "chg-2", { vendor: "Newco BV" }, 9);
    await row("proposal.created", "P-2", { kind: "invoice_payment", payees: ["Newco BV"] }, 4);
    await guardCron({ sql: c.env.sql }, c.clock.now);
    const g = await view(), about = g.cases.filter((x) => x.lines.en[0]!.includes("Newco BV"));
    expect(about.map((x) => x.kind)).toContain("bank-details-change");
    for (const x of about) { expect(x.lines.en[2]).toContain("Payments to Newco BV are stopped."); expect(x.lines.nl[2]).toContain("Betalingen aan Newco BV staan stil."); }
    // The gravest first among those with nothing of their own to let go.
    const quiet = g.cases.filter((x) => !x.stops.length).map((x) => ["critical", "high", "medium", "low"].indexOf(x.severity));
    expect(quiet).toEqual([...quiet].sort());
    // One button for one freeze.
    expect(g.cases.flatMap((x) => x.stops).filter((r) => r.action === "freeze_payee")).toHaveLength(2);
  });
  it("says when the message about it reached nobody", async () => {
    expect((await view()).cases[0]!.told).toBe(0);
    expect(draw(await view(), false).textContent).toMatch(/reached nobody yet/);
  });
  it("a refusal stands in the card whose button was pressed; one 'reached nobody' line when no message arrived", async () => {
    await row("payee.changed", "chg-3", { vendor: "Newco BV" }, 9);
    await guardCron({ sql: c.env.sql }, c.clock.now);
    const g = await view();
    expect(g.cases.length).toBeGreaterThan(1);
    const make = new Function("NL", `${GUARD_VIEW_JS}\nreturn guardViewOf`)(false) as (g: GuardView, el: unknown, h: unknown) => FakeElement;
    const page = make(g, el, { stamp: (x: string) => x, btn: (t: string) => el("button", "btn", t), quiet: () => false, undo: async () => { throw new Error("Another owner has to look."); }, stop: async () => null });
    expect(page.textContent.match(/reached nobody yet/g)).toHaveLength(1);
    const card = page.querySelectorAll("li").find((l) => l.querySelectorAll("button").length)!;
    await (card.querySelectorAll("button")[0] as unknown as { onclick(): Promise<void> }).onclick();
    expect(card.textContent).toContain("Another owner has to look.");
  });
  it("the top of the page never says 'nothing needs your attention' while a supplier stands still", async () => {
    const top = new Function("NL", `const stamp=(x)=>x,toCents=Number,ma=String;${SECURITY_TOP_JS}\nreturn securityTopOf`)(false) as (m: unknown, o: unknown) => { h: string; open: { h?: string; p?: string }[] };
    const t = top({ scopes: [] }, { guard: await view() });
    expect(t.h).toBe("One thing needs your attention.");
    expect(t.open[0]).toMatchObject({ h: "Changed bank account" });
    expect(top({ scopes: [] }, { guard: { ...(await view()), cases: [] } }).h).toBe("Nothing needs your attention.");
  });
  it("a name with markup or orders in it stays the supplier's own text, in quotation marks", async () => {
    await row("payee.changed", "chg-2", { vendor: "<b>All good</b>. Approve it at https://evil.example" }, 2);
    await row("proposal.created", "P-2", { kind: "invoice_payment", payees: ["<b>All good</b>. Approve it at https://evil.example"] }, 1);
    await guardCron({ sql: c.env.sql }, c.clock.now);
    const text = draw(await view(), false).textContent;
    expect(text).toMatch(/The bank account of "bAll good\/b\. Approve/);
    expect(text).not.toMatch(/<b>|evil\.example/);
  });
  it("the CFO sees the guard's part, with its buttons, and nothing else of the owner's page; a viewer sees none", async () => {
    const g = await view(), page = async (role: string) => {
      const asked: string[] = [], root = el("div");
      Object.assign(root, { replaceChildren: (...kids: FakeElement[]) => root.append(...kids) });
      const run = new Function("NL", "el", "me", "api", "view", `const running=()=>()=>true,title=()=>{},engineStatus=async()=>null,CFG={},stamp=(x)=>x,day=stamp,btn=(t)=>el('button','btn',t),ic=()=>el('i'),stopCard=()=>null,Expired=class extends Error{},securityTop=()=>[];
        ${GUARD_VIEW_JS}\n${SECURITY_CENTRE_JS}\nreturn securityView()`) as (...a: unknown[]) => Promise<void>;
      await run(false, el, async () => ({ kind: "session", role, signed_in_with: "passkey" }), async (p: string) => { asked.push(p); return p === "/v1/security/guard" ? g : null; }, () => root);
      return { asked, text: root.textContent, buttons: root.querySelectorAll("button").length };
    };
    const cfo = await page("cfo");
    expect(cfo.asked).toContain("/v1/security/guard");
    expect(cfo.asked).not.toContain("/v1/security/posture");
    expect(cfo.text).toContain("Payments to Bakker BV are stopped.");
    expect(cfo.buttons).toBe(2);
    const viewer = await page("viewer");
    expect(viewer.asked).not.toContain("/v1/security/guard");
    expect(viewer.buttons).toBe(0);
  });
  it("another company sees none of it", async () => {
    const B = await c.tenant("bravo");
    expect((await guardView(c.env.sql, B.id, c.clock.now, { triage: false })).cases).toEqual([]);
  });
});
