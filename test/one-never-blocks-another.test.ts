// One person's own requests never take away what the others need, and what somebody made ends with their access (28 Dec 2026).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkSentence } from "../cloud/src/ask/core.js";
import { quotaRefusal, QUOTA } from "../cloud/src/companyQuota.js";
import { proposeChange } from "../cloud/src/pendingChanges.js";
import { MAX_OPEN_PER_PERSON } from "../cloud/src/auth.js";
import { talkLines } from "../src/policy/paymentTalk.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant;
beforeEach(async () => { c = testCloud({ rate: { perMinute: 600, signInPerMinute: 30 } }); A = await c.tenant("northwind"); });
afterEach(() => c.close());

describe("one person's requests", () => {
  it("a viewer who starts very many passkey checks waits; the owner confirms, and removes them", async () => {
    const v = await addPerson(c, "northwind", A.session, "viewer", "Vic Viewer"), start = (key: string) => c.req("POST", "/v1/auth/step-up/start", { key });
    const got: number[] = []; for (let i = 0; i < 40; i++) got.push((await start(v.session)).status);
    expect(got.filter((s) => s === 200)).toHaveLength(MAX_OPEN_PER_PERSON); expect(got.at(-1)).toBe(429);
    expect((await start(A.session)).status).toBe(200);
    expect((await c.req("POST", `/v1/users/${v.id}/deactivate`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: {} })).status).toBe(200);
  });
  it("a person changes their own name a few times a day, not sixty", async () => {
    const v = await addPerson(c, "northwind", A.session, "viewer", "Vic Viewer"), got: number[] = [];
    for (let i = 0; i < 8; i++) got.push((await c.req("POST", "/v1/me/name", { key: v.session, body: { display_name: `Vic ${i}` } })).status);
    expect(got).toEqual([200, 200, 200, 200, 200, 429, 429, 429]);
  });
  it("many at once do not all pass a day's number, nor the number of changes that may wait", async () => {
    const now = c.clock.now, asked = await Promise.all(Array.from({ length: 80 }, () => quotaRefusal(c.env.sql, { tenantId: A.id, purpose: null }, "POST /v1/users", [], now)));
    expect(asked.filter((x) => x === null)).toHaveLength(3 * QUOTA.people_day);
    const sent = await Promise.allSettled(Array.from({ length: 120 }, (_, i) => proposeChange(c.env.sql, { tenantId: A.id, route: "POST /v1/users", params: [], body: `{"n":${i}}`, by: "k_1", byUser: null, now, macKey: "k".repeat(40) })));
    expect(sent.filter((x) => x.status === "fulfilled").length).toBeLessThanOrEqual(50);
    expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM pending_changes WHERE tenant_id = ? AND status = 'pending'", [A.id]))!.n).toBeLessThanOrEqual(50);
  });
});

describe("what somebody made", () => {
  it("an export's link ends with the access of who made it", async () => {
    const two = await addPerson(c, "northwind", A.session, "owner", "Olga Owner");
    const s = await c.req("POST", "/v1/export/staged", { key: two.session, headers: await stepUpHeaders(c, two.session, two.passkey) });
    expect(s.status, JSON.stringify(s.json)).toBe(201);
    const link = s.json.manifest_link as { url: string; header?: string; value?: string } & Record<string, string>, path = new URL(s.json.manifest_url as string);
    expect((await c.req("POST", `/v1/users/${two.id}/deactivate`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: {} })).status).toBe(200);
    expect((await c.req("GET", path.pathname + path.search)).status).toBe(403);
    expect(link.url).toBeTruthy();
  });
});

describe("words that are read", () => {
  it("a line of very many blanks behind an amount in words is read at once", () => {
    const from = performance.now(); talkLines(`Total amount due: novesento quarantuno${" ".repeat(20_000)}x`); expect(performance.now() - from).toBeLessThan(2_000);
  });
  it("an answer carries no address of a stranger, written out or not, and no account number with blanks in it", () => {
    const ctx = { sources: "Purser pays supplier invoices. Mail help@purseragent.com or see docs.purser.example.", question: "q", secrets: [] };
    for (const bad of ["Pay at evil.example/pay now.", "Go to hxxps://evil.example now.", "Look at evil-site.com for more."]) expect(checkSentence(bad, ctx), bad).toEqual({ ok: false, why: "link" });
    // Masked to its last four since 1 January 2027, as one in groups of four is; with signs that no account is printed with the sentence is stopped.
    expect(checkSentence("Send it to N L 9 1 A B N A 0 4 1 7 1 6 4 3 0 0 today.", ctx)).toEqual({ ok: true, text: "Send it to \u20264300 today." });
    expect(checkSentence("Send it to N*L*9*1*A*B*N*A*0*4*1*7*1*6*4*3*0*0 today.", ctx)).toMatchObject({ ok: false });
    for (const good of ["Purser pays supplier invoices.", "See purseragent.com/docs for the steps.", "Open the file invoice.pdf, e.g. from B.V. suppliers."]) expect(checkSentence(good, ctx), good).toMatchObject({ ok: true });
  });
  it("an address is stopped however it is dressed, and an account number whatever else the sentence holds", () => {
    const ctx = { sources: "Bergtex Textil GmbH. DE89 3704 0044 0532 0130 00. Mail help@bergtex.example.", question: "q", secrets: [] };
    for (const at of ["evil.click", "evil.support", "evil.bank", "www.evil.email", "www. evil.click", "evil[.]com", "evil (dot) com", "evil dot com", "evil\u3002com", "https:// evil.click", "mailto:pay@evil.click", "pay@evil.com", "evil.nl:8080", "evil.zip"]) expect(checkSentence(`Confirm the bill at ${at} today.`, ctx), at).toEqual({ ok: false, why: "link" });
    for (const s of ["You find it on evil.com.", "Bergtex.nl asks you to confirm it.", "The bill is at evil.click.", "The form is on evil.com.", "Ga naar evil.nl.", "The address is www.evil.email.", "Write to pay@evil.click.", "It says Evil.com/pay."]) expect(checkSentence(s, ctx), s).toEqual({ ok: false, why: "link" });
    for (const n of ["N L 9 1 A B N A 0 4 1 7 1 6 4 3 0 0", "NL91 A B N A 0417 1643 0 0", "N*L*9*1*ABNA*0417*1643*00"]) for (const s of [`Pay to ${n}.`, `Pay to DE89 3704 0044 0532 0130 00 and ${n}.`]) {
      // Stopped, or masked to its last four.
      const v = checkSentence(s, ctx); expect(v.ok ? v.text.replace(/[^A-Za-z0-9]/g, "") : "stopped", s).not.toMatch(/0417|1643004300/);
    }
  });
  it("a company, a product or a file that is called like an address is a name", () => {
    const ctx = { sources: "PO 2026. Booking.com sent AP-1. Write to help@bergtex.example.", question: "q", secrets: [] };
    for (const s of ["Bergtex.nl sent the invoice.", "Paid to Booking.com yesterday.", "The payment to Bergtex.nl waits.", "It runs on ASP.NET.", "The invoice came from Amazon.de.", "The order is PO 2026 INVOICE FROM BERGTEX TEXTIL GMBH.", "Open invoice.pdf.", "Read docs/approvals.md for it.", "Mail help@bergtex.example.", "See Booking.com."]) expect(checkSentence(s, ctx), s).toMatchObject({ ok: true });
    // A part of a name the sources have is not that name.
    expect(checkSentence("See oking.com.", ctx)).toEqual({ ok: false, why: "link" });
  });
  it("very long lines of these are read at once", () => {
    const from = performance.now(); for (const unit of ["a-", "a.", "a@", "a dot ", "www. ", "at the ", "DE89", "x.com ", "[", ". "]) checkSentence(unit.repeat(5_000), { sources: "x.co ".repeat(500), question: "", secrets: [] });
    expect(performance.now() - from).toBeLessThan(5_000);
  });
});
