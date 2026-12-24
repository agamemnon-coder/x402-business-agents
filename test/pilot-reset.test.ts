// The pilot sandbox's reset (money-path review, 10 Dec 2026; src/engine/host.ts sandboxReset): it never wipes. It is
// refused while any payout is submitting, open, inside its window or waiting for reconciliation; otherwise it archives
// the invoices not yet paid (rejected, audited) and nothing else. What makes a bill pay once (company_key, the payouts'
// request ids, the documents' hashes), the approval keys with their endorsement and cooling-off, and the audit chain
// all stay, so the same bill after a reset is the same bill and is never paid twice.
import { describe, expect, it } from "vitest";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { AirwallexAmbiguous } from "../src/airwallex/client.js";
import { FakePayeeNames } from "../src/airwallex/payeeName.js";
import { RoutedRail, type ActGuard, type Rails3 } from "../src/airwallex/routedRail.js";
import { openDb } from "../src/db/open.js";
import { airwallexActions, ActVerifier, memoryActStore } from "../src/engine/awxActions.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { SAMPLES } from "../cloud/src/engine/samples.gen.js";
import { samplePdf, sampleSourcesOn } from "../src/engine/tryWorld.js";
import { isTestIban } from "../src/config/testIbans.js";

const RP = "engine.example.invalid";
const ORIGIN = `https://${RP}`;
function memoryDocs(): DocStore {
  const kept = new Map<string, Buffer>();
  return { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (p) => kept.get(p)! };
}
const openGuard: ActGuard = { blocked: async () => "Airwallex is off in this test: the simulated bank pays", sendable: async () => undefined, spend: async () => {}, release: async () => {} };

/** A sandbox company's engine on the simulated bank, its CFO's approval key set up. */
async function sandbox() {
  const db = openDb(":memory:");
  useDocStore(db, memoryDocs());
  const sim = new FakeAirwallex();
  const store = memoryActStore();
  const rail = new RoutedRail(new FakeAirwallex() as unknown as Rails3, sim as unknown as Rails3, store, openGuard);
  const host = new EngineHost({
    db, reader: parserOnly, rails: { rail, sim: rail, get batches() { return rail.batches; } } as never,
    payeeVerifier: () => new ActVerifier(Object.assign(new FakePayeeNames(), { confirmAll: true }), openGuard, () => undefined), sandbox: { ibanAllowed: isTestIban },
    rp: { rpId: RP, origin: ORIGIN }, company: { name: "Pilot Co", lang: "en" }, vault: null, feed: null, samples: SAMPLES,
  });
  const acts = airwallexActions({ host, db, rail, guard: openGuard, store });
  await host.seed();
  const phone = new FakeAuthenticator();
  const start = await host.passkeyStart();
  const first = await host.passkeyFinish({ code: start.code, credential: phone.register({ challenge: start.challenge, origin: ORIGIN, rpId: RP }), label: "Test CFO", person: "u_cfo" });
  expect(first.ok).toBe(true);
  let counter = 0;
  const sign = (p: { id: string; terms_sha256: string }) => ({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: challengeFor(p.terms_sha256), origin: ORIGIN, rpId: RP, counter: ++counter }) });
  const transfers = () => db.prepare("SELECT request_id, status FROM transfers ORDER BY rowid").all() as { request_id: string; status: string }[];
  const audits = () => db.prepare("SELECT seq, event FROM audit_log ORDER BY seq").all() as { seq: number; event: string }[];
  return { db, sim, host, acts, sign, transfers, audits };
}

/** The clean sample filed, proposed and paid with the CFO's signature. */
async function paidBill(w: Awaited<ReturnType<typeof sandbox>>) {
  const up = await w.host.uploadSample("clean");
  const id = up!.invoice!.id;
  const p = await w.acts.propose(id);
  if (!p.ok) throw new Error(p.reason);
  expect((await w.acts.approve(w.sign(p.proposal))).status).toBe("approved");
  expect((await w.host.invoice(id))!.status).toBe("paid");
  // The file as this company had it: its samples are dated by its own day (src/engine/host.ts tray).
  const day = (w.db.prepare("SELECT MIN(received_at) AS at FROM ap_documents").get() as { at: string }).at.slice(0, 10), sample = sampleSourcesOn(day).find((s) => s.key === "clean")!;
  return { id, sample: { filename: sample.filename, bytes: await samplePdf(sample) } };
}

describe("the sandbox reset", () => {
  it("is refused while a payout is submitting (an ambiguous answer); nothing is archived", async () => {
    const w = await sandbox();
    await w.host.uploadSample("unknown");
    w.db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status) VALUES ('AMB-1', 'Bergtex Textil GmbH', '100.00', 'EUR', '2027-01-01', 'x', 'COBADEFFXXX', 'y', 'APPROVED')").run();
    w.db.prepare("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (NULL, 'req-amb-1', 'AMB-1', '100.00', 'EUR', 'SWIFT', '0.00', 'SUBMITTING', ?, '2026-12-10T10:00:00Z')").run("a".repeat(64));
    const before = w.audits().length;
    const out = await w.host.sandboxReset("u_owner");
    expect(out.ok).toBe(false);
    expect((out as { reason: string }).reason).toMatch(/payout/i);
    expect((await w.host.invoices()).map((i) => i.status)).not.toContain("rejected");
    expect(w.audits().length).toBe(before);
  }, 60_000);

  it("is refused after a file for the company's own bank, also once its bank booked it: the file has left Purser (22 Dec 2026)", async () => {
    const w = await sandbox();
    w.db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status) VALUES ('FILE-1', 'Bergtex Textil GmbH', '100.00', 'EUR', '2027-01-01', 'x', 'COBADEFFXXX', 'y', 'APPROVED')").run();
    w.db.prepare("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (NULL, 'req-file-1', 'FILE-1', '100.00', 'EUR', 'SEPA_FILE', '0.00', 'FILED', ?, '2026-12-10T10:00:00Z')").run("a".repeat(64));
    // A booked statement line changes no payout row (src/payouts/statementRecon.ts): it stays FILED, and so does the refusal.
    const out = await w.host.sandboxReset("u_owner");
    expect(out).toMatchObject({ ok: false, reason: expect.stringMatching(/payout\(s\) not settled \(FILED\)/) as string });
    expect(w.transfers()).toEqual([{ request_id: "req-file-1", status: "FILED" }]);
  }, 60_000);

  it("is refused while a payment waits for the CFO or is approved and not yet paid", async () => {
    const w = await sandbox();
    const up = await w.host.uploadSample("clean");
    const p = await w.acts.propose(up!.invoice!.id);
    if (!p.ok) throw new Error(p.reason);
    const out = await w.host.sandboxReset("u_owner");
    expect(out.ok).toBe(false);
    expect((out as { reason: string }).reason).toMatch(/waiting|approved/i);
  }, 60_000);

  it("a payment that failed before anything was sent is closed, and the reset works; one whose answer was lost still refuses it", async () => {
    // Joined review of 22 Dec 2026 (finding 18): the closed payment counted as money still moving, for good.
    for (const lost of [false, true]) {
      const w = await sandbox();
      const up = await w.host.uploadSample("clean"), id = up!.invoice!.id;
      const p = await w.acts.propose(id);
      if (!p.ok) throw new Error(p.reason);
      const down = (): never => { throw new AirwallexAmbiguous("/transfers", new Error("socket hang up")); };
      let asked = !lost;
      const loose = w.sim.findTransferByRequestId.bind(w.sim), strict = w.sim.findTransferByRequestIdStrict.bind(w.sim);
      w.sim.createTransfer = async () => { asked = true; return down(); };
      w.sim.findTransferByRequestId = async (r) => (asked ? down() : loose(r));
      w.sim.findTransferByRequestIdStrict = async (r) => (asked ? down() : strict(r));
      await w.acts.approve(w.sign(p.proposal));
      expect(w.sim.transfers).toHaveLength(0);
      const status = (w.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.proposal.id) as { status: string }).status;
      const out = await w.host.sandboxReset("u_owner");
      if (lost) {
        expect(w.transfers().map((t) => t.status)).toEqual(["SUBMITTING"]);
        expect(out).toMatchObject({ ok: false, reason: expect.stringMatching(/not settled/) as string });
      } else {
        expect(status).toBe("NEEDS_REAPPROVAL");
        expect(w.transfers()).toEqual([]);
        expect(out).toEqual({ ok: true, archived: [id] });
      }
    }
  }, 60_000);

  it("archives the invoices not yet paid and keeps the paid bill: the same PDF again is the same bill, never a second transfer", async () => {
    const w = await sandbox();
    const { id, sample } = await paidBill(w);
    await w.host.uploadSample("unknown");
    const key = w.db.prepare("SELECT * FROM company_key").all();
    const paidTransfers = w.transfers();
    expect(paidTransfers).toHaveLength(1);
    const auditBefore = w.audits();
    const out = await w.host.sandboxReset("u_owner");
    expect(out.ok).toBe(true);
    const all = await w.host.invoices();
    expect(all.find((i) => i.id === id)!.status).toBe("paid");
    expect(all.filter((i) => i.id !== id).every((i) => i.status === "rejected")).toBe(true);
    // The audit chain is kept, every row, with the reset written after them.
    const auditAfter = w.audits();
    expect(auditAfter.slice(0, auditBefore.length)).toEqual(auditBefore);
    expect(auditAfter.some((a) => a.event === "sandbox.reset")).toBe(true);
    // What makes a bill pay once is untouched.
    expect(w.db.prepare("SELECT * FROM company_key").all()).toEqual(key);
    const again = await w.host.upload({ bytes: sample.bytes, filename: sample.filename, mime: "application/pdf" });
    expect(again.kind).toBe("duplicate_document");
    expect(again.invoice!.id).toBe(id);
    const re = await w.acts.propose(id);
    expect(re.ok).toBe(false);
    expect(w.transfers()).toEqual(paidTransfers);
    expect(w.sim.transfers).toHaveLength(1);
  }, 60_000);

  it("keeps the approval keys: after a reset a new key still needs an endorsement, and cools off", async () => {
    const w = await sandbox();
    await paidBill(w);
    expect((await w.host.sandboxReset("u_owner")).ok).toBe(true);
    const second = new FakeAuthenticator();
    const s = await w.host.passkeyStart();
    const credential = second.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP });
    const bare = await w.host.passkeyFinish({ code: s.code, credential, label: "Someone new", person: "u_new", coolingOffMs: 72 * 3_600_000 });
    expect(bare.ok).toBe(false);
    expect((bare as { code?: string }).code).toBe("endorsement_required");
    // The same enrolment, now with a second owner's word: it counts, and cools off.
    const cosigned = await w.host.passkeyFinish({ code: s.code, credential, label: "Someone new", person: "u_new", cosigned: { by: "u_owner2" }, coolingOffMs: 72 * 3_600_000 });
    expect(cosigned, JSON.stringify(cosigned)).toMatchObject({ ok: true });
    expect((cosigned as { cooling_until: string | null }).cooling_until).not.toBeNull();
  }, 60_000);
});
