// A bill the supplier says it collects by direct debit, in Purser Cloud (22 Dec 2026, the review's point 9): an owner's
// one way to pay it after all (POST /v1/engine/invoices/{id}/release-debit, cloud/src/holdActions.ts release_debit).
// Refusals first: a key, a clerk, another company, a session without its passkey, another text or notice, a used
// confirmation, stopped payments, "carry on" in its place. Then the way through for a held bill and for one that was
// signed when the mail came, to PAID on the stand-in bank. Test money, no network.
import { webcrypto } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HOLD_WORDS, HOLDS_JS } from "../cloud/src/consoleHolds.js";
import { WAYS_JS, WAYS_WORDS } from "../cloud/src/consoleWays.js";
import { BOUND_ACTION_ROUTES, SESSION_ONLY_ROUTES } from "../cloud/src/stepUp.js";
import { ingestEmail } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import type { DB } from "../src/db/open.js";
import { COOLDOWN_KEY } from "../src/policy/cooldownRule.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { setSetting } from "../src/world/settings.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { addPerson, boundProof, ORIGIN, RP, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const day = (add: number) => new Date(Date.now() + add * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const bill = (no: string, euros: number, words = "") => [
  "Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", "VAT ID: DE123456789", `INVOICE ${no}`, `Invoice date: ${day(-3)}`, `Due date: ${day(20)}`,
  `Subtotal EUR ${euros}.00`, `VAT 19% EUR ${(euros * 0.19).toFixed(2)}`, `Total due EUR ${(euros * 1.19).toFixed(2)}`, ...(words ? [words] : []), "IBAN: DE89 3704 0044 0532 0130 00", "BIC: COBADEFFXXX", `Payment reference: ${no}`,
].join("\n");
const COLLECTS = "The amount will be collected by direct debit from your account.";
const NOTE = "they confirmed by phone that they do not collect this one";
interface Inv { id: string; status: string; debit_hold?: { notice: string; says: string; of?: string }; hold?: { clear: boolean; next: string | null }; proposal: { id: string; status: string; terms_sha256: string; challenge: string } | null }

const ledgers = new Map<string, DB>();
let c: TestCloud, A: TestTenant, B: TestTenant, clerk: TestPerson, phone: FakeAuthenticator, counter = 0;
beforeAll(async () => {
  c = testCloud({ engine: true, onLedger: (t, db) => { ledgers.set(t, db); } });
  A = await c.tenant("northwind"); B = await c.tenant("bravo");
  clerk = await addPerson(c, "northwind", A.session, "clerk", "Carl Clerk");
  phone = new FakeAuthenticator("platform");
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
}, 120_000);
afterAll(() => { c.close(); });

const upload = async (text: string): Promise<{ inv: Inv; pdf: Buffer }> => {
  const pdf = await pdfOf(text), r = await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "bill.pdf", base64: Buffer.from(pdf).toString("base64") } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return { inv: r.json.invoice as Inv, pdf: Buffer.from(pdf) };
};
const read = async (id: string) => ((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as Inv[]).find((x) => x.id === id)!;
const parserOnly = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;
/** The mail that says it, reaching this company's engine the way its inbox files one. */
const mailed = (pdf: Buffer, id: string) => ingestEmail(ledgers.get(A.id)!, { dir: mkdtempSync(join(tmpdir(), "debit-")), reader: parserOnly }, Buffer.from(emlWith(pdf, "bill.pdf", COLLECTS).toString("latin1").replace("Subject: Invoice", `Subject: Invoice\r\nMessage-ID: <${id}@supplier.example>`), "latin1"), { sender_auth: "pass" });
const ask = (id: string, other: string | undefined, text = NOTE, key = A.session) => c.req("POST", "/v1/engine/hold-actions/challenge", { key, body: { action: "release_debit", target: id, text, ...(other ? { other } : {}) } });
const prove = (id: string, other: string, text = NOTE) => boundProof(c, A.session, A.ownerPasskey, { action: "release_debit", target: id, text, other });
const release = (id: string, other: string, proof: object, note = NOTE, key = A.session) => c.req("POST", `/v1/engine/invoices/${id}/release-debit`, { key, body: { other, note, ...proof } });
const pay = (id: string) => c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: A.session, body: {} });
const sign = (p: NonNullable<Inv["proposal"]>) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
const released = (id: string) => ledgers.get(A.id)!.prepare("SELECT payload_json FROM audit_log WHERE event = 'ap.words_released' AND subject = ?").all(id).map((r) => JSON.parse((r as { payload_json: string }).payload_json) as { by: string; findings: string[] });

describe("a bill the supplier collects, released by an owner", { timeout: 60_000 }, () => {
  it("is refused for a key, a clerk, another company, no passkey, another text or notice, and while payments are stopped", async () => {
    const { inv } = await upload(bill("BTX-D-01", 401, COLLECTS));
    expect(inv).toMatchObject({ status: "needs_review", debit_hold: { notice: "N-0", says: expect.stringContaining("Do not pay it") as unknown }, hold: { clear: false, next: "debit" } });
    for (const key of [A.key, clerk.session]) { expect((await ask(inv.id, "N-0", NOTE, key)).status).toBe(403); expect((await release(inv.id, "N-0", {}, NOTE, key)).status).toBe(403); }
    expect((await ask(inv.id, "N-0", NOTE, B.session)).status).toBe(404);
    expect((await ask(inv.id, undefined)).status).toBe(400);
    expect((await ask(inv.id, "N-7")).json.code).toBe("changed");
    expect((await release(inv.id, "N-0", {})).status).toBe(400);
    const proof = await prove(inv.id, "N-0");
    expect((await release(inv.id, "N-0", proof, "another reason than the one signed")).status).toBe(403);
    expect((await release(inv.id, "N-7", proof)).json.code).toBe("changed");
    // "I checked it, carry on" is another act, and never this one.
    expect((await c.req("POST", "/v1/engine/hold-actions/challenge", { key: A.session, body: { action: "clear_hold", target: inv.id, text: NOTE } })).json.code).toBe("debit");
    expect((await c.req("POST", "/v1/engine/payment-stop", { key: A.session, body: { on: true } })).status).toBe(200);
    expect((await ask(inv.id, "N-0")).json.code).toBe("stopped");
    expect((await release(inv.id, "N-0", proof)).json.code).toBe("stopped");
    expect(await c.env.engine!(A.id).releaseDebit({ person: "u", invoice_id: inv.id, note: NOTE, notice: "N-0" })).toMatchObject({ ok: false, code: "stopped" });
    const p = (await c.req("POST", "/v1/engine/payment-stop", { key: A.session, body: { on: false } })).json.proposal as NonNullable<Inv["proposal"]>;
    expect((await sign(p)).json.status).toBe("approved");
    // And by the engine itself, were the route wrong.
    expect(await c.env.engine!(A.id).releaseDebit({ person: " ", invoice_id: inv.id, note: NOTE, notice: "N-0" })).toMatchObject({ ok: false });
    expect(await c.env.engine!(A.id).releaseDebit({ person: "u", invoice_id: inv.id, note: NOTE, notice: "N-7" })).toMatchObject({ ok: false, code: "refused" });
    expect((await read(inv.id)).status).toBe("needs_review");
    expect(released(inv.id)).toEqual([]);
    expect((await pay(inv.id)).status).toBe(409);
  });

  it("then it can be signed and paid; the release is the owner's, used once, and every owner is told", async () => {
    const { inv } = await upload(bill("BTX-D-02", 402, COLLECTS));
    const proof = await prove(inv.id, "N-0");
    const ok = await release(inv.id, "N-0", proof);
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json.invoice).toMatchObject({ status: "ready" });
    expect((ok.json.invoice as Inv).debit_hold).toBeUndefined();
    expect(released(inv.id)).toMatchObject([{ by: A.owner, findings: ["direct_debit"] }]);
    expect((await release(inv.id, "N-0", proof)).json.code).toBe("not_held");
    const seen = (await c.req("GET", "/v1/security/events", { key: A.session })).json.items as { kind: string }[];
    expect(seen.some((e) => e.kind === "invoice.debit_released")).toBe(true);
    const filed = await pay(inv.id);
    expect(filed.status, JSON.stringify(filed.json)).toBeLessThan(300);
    const p = (await read(inv.id)).proposal!;
    expect((await sign(p)).status).toBe(200);
    expect((await read(inv.id)).status).toBe("paid");
  });

  it("a mail that comes after the release holds it again, and the confirmation for the earlier one is void", async () => {
    const { inv, pdf } = await upload(bill("BTX-D-03", 403, COLLECTS));
    const early = await prove(inv.id, "N-0");
    await mailed(pdf, "d3");
    const now = await read(inv.id);
    expect(now.debit_hold!.notice).toMatch(/^N-[1-9]\d*$/);
    expect((await release(inv.id, "N-0", early)).json.code).toBe("changed");
    expect((await release(inv.id, now.debit_hold!.notice, early)).status).toBe(403);
    expect((await release(inv.id, now.debit_hold!.notice, await prove(inv.id, now.debit_hold!.notice))).json.invoice).toMatchObject({ status: "ready" });
    await mailed(pdf, "d3b");
    expect(await read(inv.id)).toMatchObject({ status: "needs_review" });
  });

  it("a bill that waits for its signature when the mail comes: held there, released there, then signed and paid", async () => {
    const { inv, pdf } = await upload(bill("BTX-D-04", 404));
    expect(inv.status).toBe("ready");
    expect((await pay(inv.id)).status).toBeLessThan(300);
    await mailed(pdf, "d4");
    const held = await read(inv.id);
    expect(held).toMatchObject({ status: "waiting_cfo", debit_hold: { notice: expect.stringMatching(/^N-[1-9]/) as unknown } });
    // It cannot be signed while it is held.
    const no = await sign(held.proposal!);
    expect([no.status, String(no.json.error)]).toEqual([409, expect.stringContaining("Do not pay it")]);
    expect((await read(inv.id)).status).toBe("waiting_cfo");
    const n = held.debit_hold!.notice, ok = await release(inv.id, n, await prove(inv.id, n));
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    // Nobody had signed it, so the filed payment stands and takes its own signature now.
    const free = await read(inv.id);
    expect([free.status, free.debit_hold]).toEqual(["waiting_cfo", undefined]);
    expect((await sign(free.proposal!)).status).toBe(200);
    expect((await read(inv.id)).status).toBe("paid");
  });

  it("one signed before the mail came is not paid on that signature: after the release it is filed and signed again", async () => {
    const db = ledgers.get(A.id)!, { inv, pdf } = await upload(bill("BTX-D-05", 405));
    expect((await pay(inv.id)).status).toBeLessThan(300);
    const p = (await read(inv.id)).proposal!;
    // Signed, and not yet run: in the CFO's cancel window.
    setSetting(db, "human", COOLDOWN_KEY, "10", c.clock.now);
    expect((await sign(p)).status).toBe(200);
    expect(db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.id)).toEqual({ status: "APPROVED" });
    setSetting(db, "human", COOLDOWN_KEY, "0", c.clock.now);
    await mailed(pdf, "d5");
    const n = (await read(inv.id)).debit_hold!.notice, ok = await release(inv.id, n, await prove(inv.id, n));
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.id)).toEqual({ status: "NEEDS_REAPPROVAL" });
    expect((await read(inv.id)).status).toBe("ready");
    expect((await pay(inv.id)).status).toBeLessThan(300);
    const again = (await read(inv.id)).proposal!;
    expect(again.id).not.toBe(p.id);
    expect((await sign(again)).status).toBe(200);
    expect((await read(inv.id)).status).toBe("paid");
  });

  it.each(["blocked", "rejected"])("the notice stands on another copy (%s): the bill being paid says so and points there, and only the owner's release there frees it", async (state) => {
    const db = ledgers.get(A.id)!, no = state === "blocked" ? "BTX-D-06" : "BTX-D-07", euros = state === "blocked" ? 406 : 407;
    const { inv: one } = await upload(bill(no, euros));
    expect((await pay(one.id)).status).toBeLessThan(300);
    const p = (await read(one.id)).proposal!;
    setSetting(db, "human", COOLDOWN_KEY, "10", c.clock.now);
    expect((await sign(p)).status).toBe(200);
    setSetting(db, "human", COOLDOWN_KEY, "0", c.clock.now);
    const { inv: two } = await upload(bill(no, euros, COLLECTS));
    expect(two).toMatchObject({ status: "blocked", debit_hold: { notice: "N-0" } });
    if (state === "rejected") expect((await c.req("POST", `/v1/engine/invoices/${two.id}/do-not-pay`, { key: clerk.session, body: { reason: "the supplier collects it" } })).status).toBe(200);
    expect(await read(two.id)).toMatchObject({ status: state, debit_hold: { notice: "N-0" } });
    expect((await read(one.id)).debit_hold).toMatchObject({ of: two.id, says: expect.stringContaining("Do not pay it") as unknown });
    // The bill being paid has no notice of its own to release.
    expect((await ask(one.id, "N-0")).json.code).toBe("not_held");
    const ok = await release(two.id, "N-0", await prove(two.id, "N-0"));
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.id)).toEqual({ status: "NEEDS_REAPPROVAL" });
    const free = await read(one.id);
    expect([free.status, free.debit_hold]).toEqual(["ready", undefined]);
    expect((await pay(one.id)).status).toBeLessThan(300);
    expect((await sign((await read(one.id)).proposal!)).status).toBe(200);
    expect((await read(one.id)).status).toBe("paid");
    // Paid: the other copy holds nothing any more.
    expect((await read(two.id)).debit_hold).toBeUndefined();
  });

  it("the other copy writes the supplier's name another way: the one waiting takes no signature, the one not filed yet is not filed", async () => {
    const other = (text: string) => text.replaceAll("Bergtex Textil GmbH", "BergTex Textil G.m.b.H.");
    const { inv: one } = await upload(bill("BTX-D-08", 408));
    expect((await pay(one.id)).status).toBeLessThan(300);
    const { inv: two } = await upload(other(bill("BTX-D-08", 408, COLLECTS)));
    const waiting = await read(one.id);
    expect(waiting).toMatchObject({ status: "waiting_cfo", debit_hold: { of: two.id }, proposal: { supplier_collects: true } });
    const no = await sign(waiting.proposal!);
    expect([no.status, no.json.code, String(no.json.error)]).toEqual([409, "supplier_collects", expect.stringContaining(`Invoice ${two.id} says so`)]);
    expect((await read(one.id)).status).toBe("waiting_cfo");
    const { inv: three } = await upload(bill("BTX-D-09", 409)), { inv: four } = await upload(other(bill("BTX-D-09", 409, COLLECTS)));
    const refused = await pay(three.id);
    expect([refused.status, JSON.stringify(refused.json)]).toEqual([409, expect.stringContaining(`Invoice ${four.id} says so`)]);
    expect((await read(three.id)).proposal).toBeNull();
    const ok = await release(four.id, "N-0", await prove(four.id, "N-0"));
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect((await pay(three.id)).status).toBeLessThan(300);
  });

  it("no key may call it, and it takes no five-minute step-up", () => {
    const route = "POST /v1/engine/invoices/{id}/release-debit";
    expect(SESSION_ONLY_ROUTES.has(route) && BOUND_ACTION_ROUTES.has(route)).toBe(true);
  });
});

describe("the card on the invoice's page", () => {
  const { waysOf } = runInNewContext(`${HOLDS_JS};${WAYS_JS};({waysOf})`, { NL: false, TextEncoder, Uint8Array, AbortController, crypto: webcrypto, CFG: { rpId: RP }, t: (k: string) => k, hasPasskeys: () => true }) as { waysOf(h: object, o: object): Record<string, unknown> };
  const at = (o: object, h: object = {}) => JSON.parse(JSON.stringify(waysOf({ clear: false, next: "debit", because: "direct_debit", reasons: [], ...h }, o))) as unknown;
  it("says do not pay it; the release is an owner's, never while payments are stopped", () => {
    expect(at({ may: true, owner: true })).toEqual({ say: "debit", go: null, carry: false, debit: true, stop: true });
    expect(at({ may: true, owner: true, stopped: true })).toEqual({ say: "debit", go: null, carry: false, debit: false, stop: true });
    expect(at({ may: true, owner: false })).toEqual({ say: "debit_who", go: null, carry: false, debit: false, stop: true });
    // Filed for signing already: the CFO rejects it there.
    expect(at({ may: true, owner: true }, { filed: true })).toEqual({ say: "debit", go: null, carry: false, debit: true, stop: false });
  });
  it("offers the release on a blocked copy too, and on the bill it holds the way there", () => {
    expect(at({ may: true, owner: true, debit: {} }, { next: "reject", because: "duplicate" })).toEqual({ say: "debit", go: null, carry: false, debit: true, stop: true });
    expect(at({ may: true, owner: true, debit: { of: "AP-0002" } }, { filed: true })).toEqual({ say: "debit_of", go: "debit_of", carry: false, debit: false, stop: false });
    expect(at({ may: true, owner: false, debit: { of: "AP-0002" } }, { next: "reject", because: "duplicate" })).toEqual({ say: "debit_of", go: "debit_of", carry: false, debit: false, stop: true });
  });
  it("in both languages", () => {
    for (const k of ["debit_of", "debit_of_go", "debit", "debit_who", "debit_go", "debit_s", "debit_f", "debit_done"] as const) { expect(WAYS_WORDS.en[k]).toBeTruthy(); expect(WAYS_WORDS.nl[k]).not.toBe(WAYS_WORDS.en[k]); }
    expect(HOLD_WORDS.nl.go_release_debit).toBeTruthy();
  });
});
