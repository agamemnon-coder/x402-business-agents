// The account on file at the button that signs (cloud/src/everyone.ts signSay, 24 Dec 2026), run in the pages' own code:
// the button waits until it is known what is on file, and right before the passkey it is read again. When it is not what
// the page shows, that press signs nothing. The same for one payment, a batch and the approval page. No network.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { approveViewPage } from "../cloud/src/approveView.js";
import { consolePage } from "../cloud/src/console.js";
import type { PayeeOnFile } from "../src/engine/payeeOnFile.js";
import type { FakeElement } from "./support/fakeDom.js";
import { runPage } from "./support/pageScript.js";

type File = PayeeOnFile[] | null | undefined;
type Read = { terms: object; file: File };
type Box = FakeElement & { again(): Promise<string | null> };
type Page = { signSay(terms: object | Promise<Read>, button: FakeElement, more: object): Box; button(): FakeElement; batchAbove(p: object, o: object): FakeElement[]; awxSign(p: object): Promise<unknown> };
const cfg = { origin: "https://app.example.invalid", rpId: "app.example.invalid" } as never;
const HTML = consolePage("n", { ...(cfg as object), mailDomain: "", engine: true } as never);
const page = (o: object = {}) => runPage<Page>(HTML, "({signSay,batchAbove,awxSign,button:()=>document.createElement('button')})", { origin: "https://app.example.invalid", meta: "purser-cloud", stored: { "purser.cloud.language": "en", "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000, slug: "acme" }) }, ...o });

const IBAN = "DE89370400440532013000";
const TERMS = { kind: "invoice_payment", amount: "1850.00", currency: "EUR", beneficiary_name: "Bergtex Textil GmbH", iban_last4: "3000", invoice_no: "BER-1", vendor: "Bergtex Textil GmbH", test_money: true, expires_at: new Date(new Date().setHours(14, 5, 0, 0)).toISOString() };
const SAME: File = [{ state: "match", account: IBAN }], STILL: [string, File][] = [["no whole number on file", [{ state: "none" }]], ["another record of an account that ends the same", [{ state: "match", account: "DE02120300000000203000" }]]];
const ONE = "Another account is on file for Bergtex Textil GmbH. Do not sign this. It stops at 14:05. This invoice asks for a different account: call the supplier on a number you already have and ask for a new invoice.";
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };

describe("the account on file, read again at the press", () => {
  const drawn = (first: File, then: () => Promise<Read>, terms: object = TERMS) => { const p = page(), b = p.button(), acts = p.button(); acts.append(b); return { b, there: () => acts.descendants().includes(b), box: p.signSay(terms, b, { file: first, again: then }) }; };
  it("the same answer: nothing to say, and the press goes on", async () => {
    expect(await drawn(SAME, async () => ({ terms: TERMS, file: SAME })).box.again()).toBeNull();
  });
  it.each(STILL)("%s: that press signs nothing, the new state is shown, and the next press goes on", async (_what, now) => {
    const { box } = drawn(SAME, async () => ({ terms: TERMS, file: now }));
    expect(await box.again()).toMatch(/^This press signed nothing\./);
    expect(box.textContent).not.toContain("D E 8 9");
    expect(await box.again()).toBeNull();
  });
  it("another account on file: no button, the page says what to do, and no press goes on whatever a later read says", async () => {
    for (const terms of [TERMS, { kind: "bank_file_payment", amount: "1850.00", currency: "EUR", expires_at: TERMS.expires_at, creditor: { name: "Bergtex Textil GmbH", iban_last4: "3000" } }]) {
      const { box, there } = drawn([{ state: "differs" }], async () => ({ terms, file: SAME }), terms);
      expect(there()).toBe(false); expect(box.textContent).toContain(ONE);
      for (let n = 0; n < 3; n++) expect(await box.again()).toBe(`This press signed nothing. ${ONE}`);
    }
  });
  it("another account at the press: the button goes and does not come back on this card", async () => {
    const reads: (File | "down")[] = [[{ state: "differs" }], "down", SAME], { box, there } = drawn(SAME, async () => { const file = reads.shift(); if (file === "down") throw new Error("down"); return { terms: TERMS, file }; });
    expect(there()).toBe(true);
    for (let n = 0; n < 3; n++) expect(await box.again()).toBe(`This press signed nothing. ${ONE}`);
    expect(there()).toBe(false);
  });
  it("only another account takes the button away: none on file, none that could be read, or terms that pay no supplier leave it", () => {
    for (const file of [[{ state: "none" }], undefined, []] as File[]) { const { box, there } = drawn(file, async () => ({ terms: TERMS, file })); expect(there()).toBe(true); expect(box.textContent).not.toContain("Do not sign"); }
  });
  it("a read that fails: said once, and it stops nobody who presses again", async () => {
    for (const fail of [async () => { throw new Error("down"); }, async () => ({ terms: TERMS, file: undefined })]) {
      const { box } = drawn(SAME, fail as () => Promise<Read>);
      expect(await box.again()).toMatch(/^This press signed nothing\. The number on file could not be read/);
      expect(box.textContent).toContain("The number on file could not be read.");
      expect(await box.again()).toBeNull();
    }
  });
  it("an answer after none was had is new too", async () => {
    const { box } = drawn(undefined, async () => ({ terms: TERMS, file: SAME }));
    expect(await box.again()).toMatch(/^This press signed nothing\./); expect(box.textContent).toContain("D E 8 9");
  });
});

describe("the button waits for the first answer", () => {
  it("until it is in; a button that was off stays off", async () => {
    for (const off of [false, true]) {
      const p = page(), b = p.button(); let got = (_: Read) => undefined as void; b.disabled = off;
      p.signSay(new Promise<Read>((ok) => { got = ok; }), b, {});
      await settle(); expect(b.disabled).toBe(true);
      got({ terms: TERMS, file: SAME }); await settle(); expect(b.disabled).toBe(off);
    }
  });
  it("not for ever: an error, or no answer in time, gives it back", async () => {
    const p = page(), b = p.button(); p.signSay(Promise.reject(new Error("down")), b, {}); await settle(); expect(b.disabled).toBe(false);
    const timers: (() => unknown)[] = [], q = page({ timers }), c = q.button(); timers.length = 0;
    q.signSay(new Promise<Read>(() => undefined), c, {}); await settle(); expect(c.disabled).toBe(true);
    for (const f of timers) f(); await settle(); expect(c.disabled).toBe(false);
  });
});

describe("a batch (Pay all ready, and the invoices a person ticked)", () => {
  const canonical = JSON.stringify({ kind: "payment_batch", count: "1", totals: { EUR: "1850.00" }, expires_at: TERMS.expires_at, lines: [{ terms: TERMS }] });
  const P = { id: "P-0900", kind: "payment_batch", status: "PENDING_APPROVAL", terms_sha256: createHash("sha256").update(canonical).digest("hex"), challenge: "AAAA", facts: [],
    batch_card: { count: 1, totals: ["EUR 1,850.00"], lines: [{ id: "P-1", payee: "Bergtex Textil GmbH", amount: "EUR 1,850.00", account: "account …3000", warnings: [] }] } };
  const run = async (files: File[], scopes = ["read", "approve"]) => {
    let asked = 0, posted = 0; const timers: (() => unknown)[] = [];
    const p = page({ timers, credentials: { get: async () => { asked++; throw Object.assign(new Error("no"), { name: "NotAllowedError" }); } }, answer: (method: string, path: string) => {
      if (method === "POST") posted++;
      if (path === "/v1/me") return { status: 200, json: { kind: "session", scopes, user: { id: "u1" }, tenant: { slug: "x" } } };
      if (path === "/v1/engine") return { status: 200, json: { my_passkey: { credential_id: "AAAA", label: "key", kind: "classical" }, passkeys: [], cancel_window: { minutes: 0 } } };
      if (path.endsWith("/terms")) return { status: 200, json: { canonical, payee_on_file: files.length > 1 ? files.shift() : files[0] } };
      return { status: 404, json: { error: "none" } };
    } });
    const b = p.button(), kids = p.batchAbove(P, { sign: b }); for (let i = 0; i < 50 && kids.some((k) => k.textContent.includes("Checking the account")); i++) await new Promise((r) => setTimeout(r, 5));
    return { p, b, kids, there: () => kids.some((k) => k.descendants().includes(b)), text: () => kids.map((k) => k.textContent).join(" "), asked: () => asked, posted: () => posted };
  };
  const WARNS = "Another account is on file for Bergtex Textil GmbH. Do not sign this batch. It stops at 14:05.";
  it("each payment is said with the account on file, before the button", async () => {
    const r = await run([SAME]); expect(r.text()).toContain("On file for this supplier: D E 8 9"); expect(r.there()).toBe(true); expect(r.b.disabled).toBe(false);
    await r.p.awxSign(P).catch(() => undefined); expect(r.asked()).toBe(1);
  });
  it("another account on file for a payee: no button, and a press that comes anyway asks for no passkey and sends nothing, however often", async () => {
    const r = await run([[{ state: "differs" }]]);
    expect(r.text()).toContain("Careful: this is not the account on file for this supplier."); expect(r.there()).toBe(false);
    for (let n = 0; n < 3; n++) await expect(r.p.awxSign(P)).rejects.toThrow(WARNS);
    expect([r.asked(), r.posted()]).toEqual([0, 0]);
  });
  it("changed at the press: the same, and it stays so when a later read fails or answers as before", async () => {
    for (const later of [undefined, SAME] as File[]) {
      const r = await run([SAME, [{ state: "differs" }], later]); expect(r.there()).toBe(true);
      for (let n = 0; n < 3; n++) await expect(r.p.awxSign(P)).rejects.toThrow(`This press signed nothing. ${WARNS}`);
      expect(r.there()).toBe(false); expect([r.asked(), r.posted()]).toEqual([0, 0]);
    }
  });
  it("says that the others can be filed again only to somebody whose page may free them", async () => {
    for (const [scopes, says] of [[["read", "approve"], false], [["read", "approve", "admin"], true]] as const) {
      const r = await run([[{ state: "differs" }]], [...scopes]);
      expect(r.text()).toContain(WARNS); expect(r.text().includes("After that you can file the others again.")).toBe(says);
    }
  });
  it("a batch whose card was never drawn is not signed", async () => {
    const r = await run([SAME]); await expect(r.p.awxSign({ ...P })).rejects.toThrow("This batch is not shown on the page, so nothing is signed. Reload the page and look at it first."); expect(r.asked()).toBe(0);
  });
});

it("wherever a page asks for the approval passkey, it has read the account on file again first", () => {
  for (const [html, n] of [[HTML, 2], [approveViewPage("n", cfg), 1]] as const) {
    const asks = [...html.matchAll(/(?<!function )approvalCredential\((?:p|signed),allow/g)];
    expect(asks).toHaveLength(n);
    for (const a of asks) {
      // Asked for after the press, beside the other reads (28 Dec 2026), and waited for before the passkey is: nothing may stand between a change and its words.
      const before = html.slice(Math.max(0, a.index - 1_700), a.index); expect(before).toMatch(/moved=await (?:[^;]*\.again\(\)|seen);if\(moved\)/); if (/moved=await seen/.test(before)) expect(before).toMatch(/const seen=[a-z]+\.again\(\)/);
    }
  }
});
