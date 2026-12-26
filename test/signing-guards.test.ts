// Three refusals before money moves (24 Dec 2026): no signature on a payment whose payee has another account on file now
// (src/policy/accountOnFile.ts); a request nobody signed in time does not keep its bill waiting, while one that is approved,
// sent, filed or unanswered does (src/ap/pay.ts lapseOwnRequest); and one line out of a batch, with the approver's own
// passkey over exactly that batch and line (EngineHost.removeLine).
import { afterEach, describe, expect, it, vi } from "vitest";
import { accountDiffers } from "../src/policy/accountOnFile.js";
import { batchRemovalSha256 } from "../src/policy/batch.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP } from "./support/cloud.js";
import { airwallexBill, closeWorld, files, nextCount, pay, plainBill, ridOf, sign, world, type Proposal, type World } from "./support/restoreWorld.js";

afterEach(() => { vi.useRealTimers(); closeWorld(); });
type Answer = { status: number; json: Record<string, unknown> };
const shown = async (w: World, id: string) => (await w.c.req("GET", `/v1/engine/proposals/${id}`, { key: w.t.session })).json.proposal as Proposal & { account_differs?: true; removals?: { line: string; challenge: string }[]; batch_card?: { lines: { id: string }[] } };
const planned = async (w: World, id: string, own = false): Promise<Proposal> => { const r = await pay(w, id, own); expect(r.status, JSON.stringify(r.json)).toBe(200); return r.json.proposal as Proposal; };
const batchOf = async (w: World, n: number, extra: string[] = []) => {
  const ids = [...extra];
  while (ids.length < n) ids.push(await plainBill(w));
  const r = await w.c.req("POST", "/v1/engine/batch", { key: w.t.session, body: { invoice_ids: ids } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { ids, batch: r.json.proposal as Proposal, lines: (r.json.planned as { id: string; proposal_id: string }[]) };
};
const count = (w: World, q: string, ...a: string[]) => (w.db().prepare(`SELECT COUNT(*) AS n FROM ${q}`).get(...a) as { n: number }).n;
const statusOf = (w: World, id: string) => (w.db().prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const billOf = (w: World, id: string) => w.db().prepare("SELECT status, proposal_id FROM ap_invoices WHERE id = ?").get(id) as { status: string; proposal_id: string | null };
const swap = (w: World, last4: string, sha = "e".repeat(64)) => w.db().prepare("UPDATE beneficiaries SET iban_last4 = ?, iban_sha256 = ?").run(last4, sha);

/** The engine's clock, one second past the time this request could be signed. The Cloud's own (the session) stands still. */
const later = (w: World, id: string) => {
  const e = (w.db().prepare("SELECT expires_at FROM proposals WHERE proposal_id = ?").get(id) as { expires_at: string }).expires_at;
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(e) + 1000 });
};

describe("signing when the account on file differs from the terms", () => {
  const refusedToSign = async (w: World, p: Proposal) => {
    expect(await shown(w, p.id)).toMatchObject({ account_differs: true });
    const r = await sign(w, p);
    expect(r.status, JSON.stringify(r.json)).toBe(409);
    expect(r.json).toMatchObject({ code: "account_differs", status: "refused" });
    expect(r.json.error).toMatch(/is not the account on file now \(ending 6819\)\. Nothing was signed/);
    expect(statusOf(w, p.id)).toBe("PENDING_APPROVAL");
    expect(count(w, "passkey_assertions WHERE proposal_id = ?", p.id)).toBe(0);
    expect(count(w, "approvals WHERE proposal_id = ?", p.id)).toBe(0);
    expect(count(w, "transfers WHERE status <> 'CANCELLED' AND request_id = ?", ridOf(w, p) ?? "")).toBe(0);
    expect(files(w)).toBe(0);
  };
  it.each([["the usual route", false], ["the own bank", true]] as const)("%s: refused with a plain sentence, nothing stored", async (_n, own) => {
    const w = await world(), p = await planned(w, await plainBill(w), own);
    swap(w, "6819");
    await refusedToSign(w, p);
  }, 60_000);
  it("a supplier's local account", async () => {
    const w = await world(), p = await planned(w, await airwallexBill(w));
    expect(p.kind).toBe("supplier_payment");
    swap(w, "6819");
    await refusedToSign(w, p);
  }, 60_000);
  it("one line of a batch stops the batch, and is named", async () => {
    const w = await world(), { batch, lines } = await batchOf(w, 2, [await airwallexBill(w)]);
    const mine = JSON.parse((w.db().prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(lines[0]!.proposal_id) as { terms_json: string }).terms_json) as { beneficiary_id: string };
    w.db().prepare("UPDATE beneficiaries SET iban_last4 = '6819', iban_sha256 = ? WHERE beneficiary_id = ?").run("e".repeat(64), mine.beneficiary_id);
    await refusedToSign(w, batch);
    expect(accountDiffers(w.db(), batch.id)).toContain(lines[0]!.proposal_id);
  }, 60_000);
  it("replaced by another account: refused; by the same account on another route, or by none, not", async () => {
    const w = await world(), p = await planned(w, await plainBill(w)), db = w.db();
    const t = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(p.id) as { terms_json: string }).terms_json) as { beneficiary_id: string };
    db.prepare("UPDATE beneficiaries SET status = 'REPLACED' WHERE beneficiary_id = ?").run(t.beneficiary_id);
    expect(accountDiffers(db, p.id)).toBeNull();
    const add = (id: string, last4: string, sha: string | null) => db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) SELECT ?, name, COALESCE(?, iban_last4), COALESCE(?, iban_sha256), bic, currency, method FROM beneficiaries WHERE beneficiary_id = ?").run(id, sha ? last4 : null, sha, t.beneficiary_id);
    add("ben-same", "", null);
    expect(accountDiffers(db, p.id)).toBeNull();
    db.prepare("DELETE FROM beneficiaries WHERE beneficiary_id = 'ben-same'").run();
    add("ben-new", "6819", "e".repeat(64));
    await refusedToSign(w, p);
  }, 60_000);
  it("not refused when the account is the same, none is on file, or it cannot be compared", async () => {
    const w = await world(), p = await planned(w, await plainBill(w)), db = w.db();
    expect(accountDiffers(db, p.id)).toBeNull();
    db.pragma("foreign_keys = OFF");
    const kept = db.prepare("SELECT iban_last4 AS l, iban_sha256 AS s FROM beneficiaries").all() as { l: string; s: string }[];
    expect(kept.length).toBeGreaterThan(0);
    db.prepare("UPDATE beneficiaries SET iban_last4 = ''").run();
    expect(accountDiffers(db, p.id)).toBeNull();
    db.prepare("DELETE FROM beneficiaries").run();
    expect(accountDiffers(db, p.id)).toBeNull();
    expect((await shown(w, p.id)).account_differs).toBeUndefined();
  }, 60_000);
});

describe("a request nobody signed in time", () => {
  const again = async (w: World, id: string, own = false): Promise<Answer> => { const r = await pay(w, id, own); return r as Answer; };

  it("is closed when its bill is filed again, alone; one still in time is not", async () => {
    const w = await world(), id = await plainBill(w), p = await planned(w, id);
    expect((await again(w, id)).status).toBe(409);
    expect(statusOf(w, p.id)).toBe("PENDING_APPROVAL");
    later(w, p.id);
    const r = await again(w, id);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(statusOf(w, p.id)).toBe("EXPIRED");
    expect(billOf(w, id)).toEqual({ status: "waiting_cfo", proposal_id: (r.json.proposal as Proposal).id });
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'proposal.expired' AND subject = ?").get(p.id)).toEqual({ n: 1 });
    // The old request can still not be signed.
    await sign(w, p);
    expect(count(w, "approvals WHERE proposal_id = ?", p.id)).toBe(0);
  }, 60_000);
  it("the same in a batch, with the batch it waited in; another bill's old request is left to the sync", async () => {
    const w = await world(), other = await planned(w, await plainBill(w)), { ids, batch, lines } = await batchOf(w, 2);
    later(w, lines[1]!.proposal_id);
    const r = await w.c.req("POST", "/v1/engine/batch", { key: w.t.session, body: { invoice_ids: ids } });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect((r.json.planned as unknown[])).toHaveLength(2);
    for (const x of [batch.id, ...lines.map((l) => l.proposal_id)]) expect(statusOf(w, x)).toBe("EXPIRED");
    expect(statusOf(w, other.id)).toBe("PENDING_APPROVAL");
  }, 60_000);
  it("never one that is approved, sent, in a file or unanswered: 409, and it stays as it is", async () => {
    for (const kind of ["approved", "sent", "filed", "unanswered"] as const) {
      const w = await world(), id = await (kind === "unanswered" ? airwallexBill(w) : plainBill(w)), p = await planned(w, id, kind === "filed");
      if (kind === "approved") w.db().prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('freeze', 'on', '')").run();
      if (kind === "unanswered") w.db().prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) SELECT json_extract(terms_json, '$.transfer_request_id'), json_extract(terms_json, '$.invoice_no'), '1.00', 'EUR', 'SWIFT', '0.00', 'SUBMITTING', terms_sha256, '' FROM proposals WHERE proposal_id = ?").run(p.id);
      else await sign(w, p);
      const was = statusOf(w, p.id), n = count(w, "proposals");
      expect(was).toBe({ approved: "APPROVED", sent: "EXECUTED", filed: "EXECUTED", unanswered: "PENDING_APPROVAL" }[kind]);
      later(w, p.id);
      expect((await again(w, id)).status, kind).toBe(409);
      expect(statusOf(w, p.id), kind).toBe(was);
      expect(count(w, "proposals"), kind).toBe(n);
      expect(billOf(w, id).proposal_id, kind).toBe(p.id);
      vi.useRealTimers();
      closeWorld();
    }
  }, 120_000);
});

describe("one line out of a waiting batch", () => {
  const cred = (challenge: string, phone: FakeAuthenticator) => phone.sign({ challenge, origin: ORIGIN, rpId: RP, counter: nextCount() });
  const take = (w: World, batch: string, line: string, credential: unknown, key = w.t.session) => w.c.req("POST", `/v1/engine/proposals/${batch}/lines/${line}/remove`, { key, body: { credential } }) as Promise<Answer>;
  const challenge = async (w: World, batch: string, line: string) => (await shown(w, batch)).removals!.find((x) => x.line === line)!.challenge;
  const unchanged = (w: World, batch: Proposal, lines: { proposal_id: string }[]) => {
    for (const id of [batch.id, ...lines.map((l) => l.proposal_id)]) expect(statusOf(w, id)).toBe("PENDING_APPROVAL");
    expect(count(w, "audit_log WHERE event = 'batch.line_removed'")).toBe(0);
  };

  it("with the approver's passkey over that batch and line: the rest is a new batch to sign, the bill is free, nothing is paid", async () => {
    const w = await world(), { batch, lines, ids } = await batchOf(w, 3), [a, b, c] = lines.map((l) => l.proposal_id) as [string, string, string];
    const ch = await challenge(w, batch.id, b);
    expect(ch).toBe(challengeFor(batchRemovalSha256(batch.terms_sha256, b)));
    const credential = cred(ch, w.phone), r = await take(w, batch.id, b, credential);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const next = r.json.proposal as Proposal;
    expect(r.json.removed).toBe(b);
    expect(next).toMatchObject({ kind: "payment_batch", status: "PENDING_APPROVAL" });
    expect(next.terms_sha256).not.toBe(batch.terms_sha256);
    expect((await shown(w, next.id)).removals!.map((x) => x.line).sort()).toEqual([a, c].sort());
    expect([statusOf(w, batch.id), statusOf(w, b)]).toEqual(["SUPERSEDED", "SUPERSEDED"]);
    expect(billOf(w, ids[1]!)).toEqual({ status: "ready", proposal_id: null });
    expect(count(w, "transfers")).toBe(0);
    expect(count(w, "approvals WHERE proposal_id IN (?, ?)", batch.id, next.id)).toBe(0);
    const row = w.db().prepare("SELECT payload_json FROM audit_log WHERE event = 'batch.line_removed' AND subject = ?").get(batch.id) as { payload_json: string };
    expect(JSON.parse(row.payload_json)).toMatchObject({ line: b, next_batch: next.id });
    // Used once; and the old batch can no longer be signed.
    expect(await take(w, batch.id, b, credential)).toMatchObject({ status: 409, json: { code: "not_waiting" } });
    await sign(w, batch);
    expect(count(w, "transfers")).toBe(0);
    // The new one is signed as any batch, and pays the two that are left.
    expect((await sign(w, next)).status).toBe(200);
    expect(count(w, "transfers WHERE status = 'PAID'")).toBe(2);
    expect(await take(w, next.id, a, cred(challengeFor(batchRemovalSha256(next.terms_sha256, a)), w.phone))).toMatchObject({ status: 409, json: { code: "not_waiting" } });
  }, 60_000);

  it("the last line: no batch is left", async () => {
    const w = await world(), { batch, lines } = await batchOf(w, 1), line = lines[0]!.proposal_id;
    expect(await take(w, batch.id, line, cred(await challenge(w, batch.id, line), w.phone))).toMatchObject({ status: 200, json: { removed: line, proposal: null } });
  }, 60_000);

  it("signed and not yet run: refused", async () => {
    const w = await world(), { batch, lines } = await batchOf(w, 2), line = lines[0]!.proposal_id, ch = await challenge(w, batch.id, line);
    w.db().prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('freeze', 'on', '')").run();
    await sign(w, batch);
    const was = statusOf(w, batch.id);
    expect(["APPROVED", "EXECUTING", "FAILED"]).toContain(was);
    expect(await take(w, batch.id, line, cred(ch, w.phone))).toMatchObject({ status: 409, json: { code: "not_waiting" } });
    expect(statusOf(w, batch.id)).toBe(was);
  }, 60_000);

  it("a line that is not in it, one payment that is no batch, one past its time, one that may be paid: refused", async () => {
    const w = await world(), single = await planned(w, await plainBill(w)), { batch, lines } = await batchOf(w, 2), line = lines[0]!.proposal_id;
    const over = (b: Proposal, l: string) => cred(challengeFor(batchRemovalSha256(b.terms_sha256, l)), w.phone);
    expect(await take(w, batch.id, single.id, over(batch, single.id))).toMatchObject({ status: 409, json: { code: "not_in_batch" } });
    expect(await take(w, single.id, line, over(single, line))).toMatchObject({ status: 409, json: { code: "not_a_batch" } });
    expect((await take(w, "P-9999", line, over(batch, line))).status).toBe(404);
    unchanged(w, batch, lines);
    w.db().prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) SELECT json_extract(terms_json, '$.transfer_request_id'), json_extract(terms_json, '$.invoice_no'), '1.00', 'EUR', 'SWIFT', '0.00', 'SUBMITTING', terms_sha256, '' FROM proposals WHERE proposal_id = ?").run(line);
    expect(await take(w, batch.id, line, over(batch, line))).toMatchObject({ status: 409, json: { code: "may_be_paid" } });
    unchanged(w, batch, lines);
    later(w, batch.id);
    const last = lines[1]!.proposal_id;
    expect(await take(w, batch.id, last, over(batch, last))).toMatchObject({ status: 409, json: { code: "not_waiting" } });
    unchanged(w, batch, lines);
  }, 60_000);

  it("another signature: over another line, an approval, a strange key, another person's key: 403, nothing changes", async () => {
    const w = await world(), { batch, lines } = await batchOf(w, 2), [a, b] = lines.map((l) => l.proposal_id) as [string, string];
    const wrong = [cred(await challenge(w, batch.id, b), w.phone), cred(batch.challenge, w.phone), cred(await challenge(w, batch.id, a), new FakeAuthenticator("platform")), {}];
    for (const x of wrong) expect((await take(w, batch.id, a, x)).status).toBeGreaterThanOrEqual(400);
    expect(await take(w, batch.id, a, wrong[0])).toMatchObject({ status: 403, json: { code: "bad_signature" } });
    expect(await take(w, batch.id, a, wrong[1])).toMatchObject({ status: 403, json: { code: "bad_signature" } });
    // And the other way round: a removal's signature approves nothing.
    await w.c.req("POST", `/v1/engine/proposals/${batch.id}/approve`, { key: w.t.session, body: { terms_sha256: batch.terms_sha256, credential: cred(await challenge(w, batch.id, a), w.phone) } });
    w.db().prepare("UPDATE engine_passkey_people SET person = 'u_somebody_else'").run();
    expect(await take(w, batch.id, a, cred(await challenge(w, batch.id, a), w.phone))).toMatchObject({ status: 403, json: { code: "not_your_key" } });
    unchanged(w, batch, lines);
  }, 60_000);

  it("an API key or an agent, and another company: refused", async () => {
    const w = await world(), { batch, lines } = await batchOf(w, 2), line = lines[0]!.proposal_id, ch = await challenge(w, batch.id, line);
    expect((await take(w, batch.id, line, cred(ch, w.phone), w.t.key)).status).toBe(403);
    const other = await w.c.tenant("harbour");
    expect((await take(w, batch.id, line, cred(ch, w.phone), other.session)).status).toBe(404);
    unchanged(w, batch, lines);
  }, 60_000);
});
