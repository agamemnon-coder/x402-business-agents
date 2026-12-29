// "Sign once and done, Purser does the rest" (the owner, 29 Dec 2026): in a sandbox company an own test invoice of a new
// supplier is paid with one signature. The supplier gets on file by a person's press (src/engine/host.ts practiceSupplier), and
// the one payment, signed over terms that name it, goes out at once (src/policy/practiceNow.ts TEST_PLANNED). Each condition
// is taken away on its own here, and then the old way holds: two people, a signature for the supplier, a wait.
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { filePracticePayee } from "../src/ap/vendors.js";
import { audit } from "../src/audit/log.js";
import { FakePayeeNames } from "../src/airwallex/payeeName.js";
import { RoutedRail, supplierBank, type ActGuard, type Rails3 } from "../src/airwallex/routedRail.js";
import { isTestIban } from "../src/config/testIbans.js";
import { openDb } from "../src/db/open.js";
import { airwallexActions, ActVerifier, memoryActStore } from "../src/engine/awxActions.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { applyCompanyDefaults, CLOUD_COMPANY_DEFAULTS } from "../src/policy/companyDefaults.js";
import { cancelWindowOf } from "../src/policy/cooldown.js";
import { recordTestPlanned, TEST_PLANNED } from "../src/policy/practiceNow.js";
import { PRACTICE_ON_FILE } from "../src/policy/testSupplier.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { SAMPLES } from "../cloud/src/engine/samples.gen.js";

const RP = "engine.example.invalid", ORIGIN = `https://${RP}`;
const HOW = { by: "Test Owner", how: "Practice supplier, nobody to call", address: { street: "Practice street 1", city: "Practice town", postcode: "0000" } };

async function company(o: { sandbox?: boolean; awx?: boolean; ibanAllowed?: (iban: string) => boolean } = {}) {
  const db = openDb(":memory:"), kept = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (p) => kept.get(p)! });
  const sim = new FakeAirwallex(), awx = new FakeAirwallex(), store = memoryActStore(), off = { why: o.awx ? null : "the switch is off" as string | null };
  const guard: ActGuard = { blocked: async () => off.why, sendable: async () => undefined, spend: async () => true, release: async () => undefined };
  const rail = new RoutedRail(awx as unknown as Rails3, sim as unknown as Rails3, store, guard);
  const host = new EngineHost({
    db, reader: parserOnly, rails: { rail, sim: rail, get batches() { return rail.batches; } } as never, payeeVerifier: () => new ActVerifier(Object.assign(new FakePayeeNames(), { confirmAll: true }), guard, () => undefined),
    rp: { rpId: RP, origin: ORIGIN }, company: { name: "Act Co", lang: "en" }, vault: null, feed: null, samples: SAMPLES,
    ...(o.sandbox === false ? {} : { sandbox: { ibanAllowed: o.ibanAllowed ?? isTestIban }, bankNow: () => rail.current, supplierBank: () => supplierBank(guard),
      planBank: (payee: string) => (rail.current === "simulated" && rail.bankOfId("ben", payee) === "simulated" ? "simulated" as const : "airwallex" as const) }),
  });
  const acts = airwallexActions({ host, db, rail, guard, store });
  await host.seed(); applyCompanyDefaults(db, CLOUD_COMPANY_DEFAULTS, new Date());
  let n = 0;
  const key = async (label: string, person: string) => {
    const phone = new FakeAuthenticator(), s = await host.passkeyStart(undefined, undefined, { person });
    const made = await host.passkeyFinish({ code: s.code, credential: phone.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP }), label, person, coolingOffMs: 0 });
    return { made, sign: (p: { id: string; terms_sha256: string }) => ({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: challengeFor(p.terms_sha256), origin: ORIGIN, rpId: RP, counter: ++n }) }) };
  };
  const me = await key("Test Owner", "u_owner"), up = await host.uploadSample("unknown"), id = up!.invoice!.id;
  const on = () => (db.prepare("SELECT COUNT(*) AS n FROM beneficiaries").get() as { n: number }).n, events = (e: string) => (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ?").get(e) as { n: number }).n;
  return { db, sim, awx, off, rail, host, acts, id, me, key, on, events, inv: () => host.invoice(id)! };
}

describe("one signature for a new practice supplier's invoice", () => {
  it("the press puts it on file without a proposal; one passkey over the payment's terms, and it is paid at once", async () => {
    const w = await company(), before = w.on(), proposals = () => (w.db.prepare("SELECT COUNT(*) AS n FROM proposals").get() as { n: number }).n, had = proposals();
    expect(w.inv().status).toBe("needs_vendor");
    expect(await w.acts.practiceSupplier(w.id, HOW)).toMatchObject({ ok: true, filed: true, name_check: { match: "FULL_MATCH" } });
    // On file and checked again; nothing was approved, and nothing paid.
    expect([w.on() - before, proposals() - had, w.inv().status, w.events(PRACTICE_ON_FILE)]).toEqual([1, 0, "ready", 1]);
    const p = await w.acts.propose(w.id); if (!p.ok) throw new Error(p.reason);
    expect([p.proposal.needs_two, p.proposal.practice_now, w.inv().status]).toEqual([undefined, true, "waiting_cfo"]);
    // Other terms than the ones on record: refused, and it still waits.
    expect((await w.acts.approve({ ...w.me.sign(p.proposal), terms_sha256: "0".repeat(64) })).status).toBe("refused"); expect(w.inv().status).toBe("waiting_cfo");
    expect((await w.acts.approve(w.me.sign(p.proposal))).status).toBe("approved");
    expect([cancelWindowOf(w.db, p.proposal.id), w.host.proposal(p.proposal.id)!.status]).toEqual([null, "EXECUTED"]);
    // At the made-up bank alone.
    expect((w.awx.payoutBeneficiaries ?? []).length).toBe(0); expect(w.db.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 1 });
  }, 60_000);

  it("not in a real company, not with a real account, not while new suppliers go to Airwallex, not once a second person can sign: nothing is written", async () => {
    for (const [name, make] of [["a real company", () => company({ sandbox: false })], ["a real account", () => company({ ibanAllowed: () => false })], ["Airwallex on", () => company({ awx: true })],
      ["a second person", async () => { const w = await company(); const c = await w.key("Robin", "u_2"); if (!c.made.ok && "endorse" in c.made) audit(w.db, "system", "test.second_key", "x", {}, new Date()); w.db.prepare("UPDATE passkeys SET status = 'ACTIVE'").run(); return w; }]] as const) {
      const w = await make();
      if (name === "a second person") { const cols = (w.db.prepare("PRAGMA table_info(passkeys)").all() as { name: string }[]).map((c) => c.name).filter((c) => c !== "credential_id" && c !== "label"); w.db.prepare(`INSERT INTO passkeys (credential_id, label, ${cols.join(", ")}) SELECT 'cred-2', 'Robin', ${cols.join(", ")} FROM passkeys LIMIT 1`).run(); }
      const before = [w.on(), w.events("payee.added")], was = w.inv().status;
      expect((await w.acts.practiceSupplier(w.id, HOW)).ok, name).toBe(false); expect([w.on(), w.events("payee.added")], name).toEqual(before); expect(w.events(PRACTICE_ON_FILE), name).toBe(0); expect(w.inv().status, name).toBe(was);
    }
  }, 60_000);

  it("a request that a signature is asked for already, or that no person checked, is not put on file beside it", async () => {
    const w = await company(), asked = await w.acts.addSupplier(w.id, HOW); expect(asked.ok).toBe(true);
    expect(await w.acts.practiceSupplier(w.id, HOW)).toMatchObject({ ok: false, reason: expect.stringMatching(/signature already/) as string });
    const add = (w.db.prepare("SELECT add_id FROM payee_adds").get() as { add_id: string }).add_id; await expect(filePracticePayee(w.db, w.rail, add)).rejects.toThrow(/waits for a signature/);
    w.db.prepare("UPDATE payee_adds SET proposal_id = NULL, status = 'REQUESTED'").run(); await expect(filePracticePayee(w.db, w.rail, add)).rejects.toThrow(/not verified by a person/); expect(w.events(PRACTICE_ON_FILE)).toBe(0);
    // Pressed twice: on file once.
    const v = await company(), n = v.on(), both = await Promise.all([v.acts.practiceSupplier(v.id, HOW), v.acts.practiceSupplier(v.id, HOW)]); expect([both.filter((x) => x.ok).length, v.on() - n]).toEqual([1, 1]);
  }, 60_000);

  it("the payment waits as before for a window the CFO chose, at another bank, and for a record nobody but the engine could have made", async () => {
    const w = await company(); await w.acts.practiceSupplier(w.id, HOW); const p = await w.acts.propose(w.id); if (!p.ok) throw new Error(p.reason);
    const again = (k: Partial<Parameters<typeof recordTestPlanned>[2]>) => recordTestPlanned(w.db, p.proposal.id, { sandbox: true, bank: "simulated", account: true, ...k }, new Date());
    expect([again({}), again({ sandbox: false }), again({ bank: "airwallex" }), again({ bank: null }), again({ account: false })]).toEqual([true, false, false, false, false]);
    // Two records: nobody knows which is true, so it waits.
    audit(w.db, "system", TEST_PLANNED, p.proposal.id, { terms_sha256: p.proposal.terms_sha256 }, new Date()); expect(w.host.proposal(p.proposal.id)!.practice_now).toBeUndefined();
    const x = await company(); await x.acts.practiceSupplier(x.id, HOW); const q = await x.acts.propose(x.id); if (!q.ok) throw new Error(q.reason);
    x.db.prepare("UPDATE settings SET value = '15' WHERE key = 'approval.cooldown_minutes'").run(); expect(x.host.proposal(q.proposal.id)!.practice_now).toBeUndefined();
    expect((await x.acts.approve(x.me.sign(q.proposal))).status).toBe("approved"); expect([x.host.proposal(q.proposal.id)!.status, cancelWindowOf(x.db, q.proposal.id)?.minutes]).toEqual(["APPROVED", 15]);
  }, 60_000);
});
