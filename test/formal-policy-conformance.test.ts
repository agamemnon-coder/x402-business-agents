// The CFO's policy gives one answer wherever it is asked (P19-016, docs/evidence/formal-model.md): may this payment go
// out without the CFO's signature? formal/vectors/policy.json is what formal/PolicyGuard.tla decides, as TLC printed it for
// formal/PolicyVectors.tla: limits below, at and above the bank gateway's own ceiling, amounts at each edge and a cent
// beside it, and a day already partly used. Here the same inputs go to:
//   the engine        aloneDecision and approveWithinLimit on a ledger (src/policy/approvals.ts), its bank reached
//                     through the gateway;
//   the OPA policy    policy/purser.rego, pay_alone, by the official opa binary (as test/policy-rego.test.ts: skipped with
//                     the reason where it is not installed, a failure in CI), and what src/policy/rego.ts says it must be;
//   the API           POST /v1/engine/invoices/{id}/pay on a company of its own, over HTTP;
//   the bank gateway  proofRefusal (worker/src/awxProof.ts), the code beside the bank key, with and without a signature.
// Breaks if one of them lets out alone what another stops, or if the engine approves alone what the gateway then refuses.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import type { PaymentProof } from "../src/airwallex/gatewayProof.js";
import { openDb, type DB } from "../src/db/open.js";
import { fromCents } from "../src/lib/money.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { useGatewayAloneCap } from "../src/policy/aloneCap.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { approveWithinLimit, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { exportRegoInput, purserDecision, REGO_BATCH_QUERY, REGO_PATH, type RegoDecision, type RegoPolicy } from "../src/policy/rego.js";
import { ALONE_DAY, ALONE_MAX } from "../src/policy/withinLimit.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ProofLedger, proofRefusal } from "../worker/src/awxProof.js";
import { EN_HOME as EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud } from "./support/cloud.js";
import { cosePublicKeyOf, TEST_ORIGIN, TEST_RP } from "./support/signedApproval.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
interface View { cents: number; currency: "EUR" | "USD"; limit: number; used: number }
interface V { view: { view: View; rule: boolean; gateway: boolean }; pass: boolean; refusal: "none" | "limit" | "gateway" }
const file = JSON.parse(readFileSync(join(ROOT, "formal/vectors/policy.json"), "utf8")) as { guard_sha256: string; groups: Record<string, { vectors: number; pass: number }>; vectors: V[] };
const NOW = new Date("2026-11-10T09:00:00Z");
const policyOf = (v: View): RegoPolicy => ({ aloneLimit: v.limit ? { currency: "EUR", amount: fromCents(v.limit) } : null, cashFloors: {}, payLate: null });

/** Settings that leave only the limit and the gateway's ceiling to speak: the other holds have tests of their own. */
function alone(db: DB, limit: number, at: Date): void {
  if (limit) setSystemDefaultAloneLimit(db, fromCents(limit), at);
  const set = db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  for (const [key, value] of [["approval.anomaly_first_eur", ""], ["approval.anomaly_new_payee_eur", ""], ["ap.alone_hour_eur", "90000.00"], ["ap.alone_day_eur", "90000.00"], ["ap.alone_hour_count", "50"], ["eur_floor", "0.00"]]) set.run(key, value, at.toISOString());
  useGatewayAloneCap(db, () => true);
}

describe("one policy, asked four ways (formal/vectors/policy.json)", () => {
  it("the vectors are the model's operators', with every verdict, and the ceiling is the gateway's own", () => {
    expect(file.guard_sha256).toBe(createHash("sha256").update(readFileSync(join(ROOT, "formal/PolicyGuard.tla"))).digest("hex"));
    expect(file.vectors).toHaveLength(file.groups.alone!.vectors);
    expect(new Set(file.vectors.map((v) => v.refusal))).toEqual(new Set(["none", "limit", "gateway"]));
    const tla = readFileSync(join(ROOT, "formal/PolicyVectors.tla"), "utf8");
    expect([/^Most == (\d+)$/m.exec(tla)?.[1], /^Day == (\d+)$/m.exec(tla)?.[1]]).toEqual([String(ALONE_MAX), String(ALONE_DAY)]);
  });

  it(`the engine approves alone exactly the ${file.groups.alone!.pass} of ${file.vectors.length} payments the model lets go, and says who stops the others`, () => {
    for (const { view: { view: v }, pass, refusal } of file.vectors) {
      const db = openDb(":memory:");
      alone(db, v.limit, NOW);
      const limit = { currency: "EUR", amount: fromCents(v.limit || 50_000) };
      const pay = (cents: number, currency: string, payee: string) => {
        const id = nextProposalId(db);
        createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: "2026-12-30T11:00:00Z", amount: fromCents(cents), currency, vendor: payee, beneficiary_name: payee, beneficiary_id: `ben_${payee.replace(/\W/g, "")}` } as Terms, createdBy: "treasury" }, NOW);
        return approveWithinLimit(db, { proposalId: id, limit, rule: "within the limit", agent: "treasury" }, NOW);
      };
      // What went out alone earlier today, in payments the gateway let through.
      for (let left = v.used, n = 0; left > 0; n++) { const c = Math.min(left, ALONE_MAX); expect(pay(c, "EUR", `Earlier supplier ${n}`)).toEqual({ ok: true }); left -= c; }
      const got = pay(v.cents, v.currency, "Bergtex Textil GmbH");
      const by = got.ok ? "none" : /bank gateway lets no more than/.test(got.reason) ? "gateway" : /not within|no limit to pay alone/.test(got.reason) ? "limit" : got.reason;
      expect({ view: v, by }).toEqual({ view: v, by: refusal });
      expect(got.ok).toBe(pass);
      db.close();
    }
  }, 60_000);

  it("both of Purser Cloud's engines tell the ledger when the payment being planned goes through the gateway", () => {
    for (const f of ["cloud/src/engine/hostWorker.ts", "cloud/src/engine/node.ts"]) {
      expect(readFileSync(join(ROOT, f), "utf8")).toMatch(/\n {2}useGatewayAloneCap\(db, \(\) => awx\.routed\.current === "airwallex"\);\n/);
    }
    // Asked only then: on the simulated bank the company's own limit decides alone.
    const db = openDb(":memory:"), id = nextProposalId(db);
    alone(db, 500_000, NOW);
    useGatewayAloneCap(db, () => false);
    createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: "2026-12-30T11:00:00Z", amount: "3000.00", currency: "EUR", vendor: "Bergtex", beneficiary_name: "Bergtex", beneficiary_id: "ben_b" } as Terms, createdBy: "treasury" }, NOW);
    expect(approveWithinLimit(db, { proposalId: id, limit: { currency: "EUR", amount: "5000.00" }, rule: "within the limit", agent: "treasury" }, NOW)).toEqual({ ok: true });
  });

  const OPA = process.env.OPA_BIN || "opa";
  const hasOpa = spawnSync(OPA, ["version"]).status === 0;
  const dir = mkdtempSync(join(tmpdir(), "purser-policy-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const facts = file.vectors.map(({ view }) => ({ policy: policyOf(view.view), payment: { kind: "pay_alone" as const, amount: fromCents(view.view.cents), currency: view.view.currency } }));

  it("Purser's own statement of the rule for OPA gives the model's answer to the CFO's rule", () => {
    file.vectors.forEach((v, i) => expect({ view: v.view, pays: purserDecision(facts[i]!.policy, facts[i]!.payment).outcome === "pay" }).toEqual({ view: v.view, pays: v.view.rule }));
  });
  it.skipIf(!hasOpa && !process.env.CI)(`the OPA policy gives it too${hasOpa ? "" : " (skipped: no opa binary on this machine)"}`, () => {
    const input = join(dir, "input.json");
    writeFileSync(input, JSON.stringify({ cases: facts.map((f) => exportRegoInput(f.policy, f.payment)) }));
    const r = spawnSync(OPA, ["eval", "--format", "json", "-d", fileURLToPath(REGO_PATH), "-i", input, REGO_BATCH_QUERY], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    expect(r.status, r.stderr).toBe(0);
    const said = (JSON.parse(r.stdout) as { result: { expressions: { value: RegoDecision[] }[] }[] }).result[0]!.expressions[0]!.value;
    expect(said).toHaveLength(file.vectors.length);
    file.vectors.forEach((v, i) => expect({ view: v.view, pays: said[i]!.outcome === "pay" }).toEqual({ view: v.view, pays: v.view.rule }));
  });

  it("the bank gateway lets the call out without a signature exactly within its ceiling, and with the CFO's always", async () => {
    const cfo = new FakeAuthenticator();
    for (const { view: { view: v, gateway } } of file.vectors) {
      const db = new DatabaseSync(":memory:");
      const l = new ProofLedger({ exec: (q, ...a) => { const s = db.prepare(q); return { toArray: () => s.all(...(a as string[])) as Record<string, unknown>[], ...(/^SELECT/.test(q) ? {} : { done: s.run(...(a as string[])) }) }; } });
      const day = NOW.toISOString().slice(0, 10);
      if (v.used) expect(l.seen({ company: "t_north", request_id: "earlier", approval: "e".repeat(64), day, alone_cents: v.used, what: "transfer", at: NOW.getTime(), moves: [], key: null })).toBeNull();
      const t = { schema: TERMS_SCHEMA, proposal_id: "P-0001", kind: "supplier_payment", expires_at: "2026-11-10T12:00:00Z", amount: fromCents(v.cents), currency: v.currency, method: "LOCAL", beneficiary_id: "ben_bergtex", reference: "BTX-1", reason: "goods_purchased", transfer_request_id: "11111111-1111-5111-8111-111111111111", conversion: null } as unknown as Terms;
      const call = { path: "/transfers/create", body: { request_id: t.transfer_request_id, beneficiary_id: "ben_bergtex", transfer_amount: t.amount, transfer_currency: v.currency, source_currency: v.currency, transfer_method: "LOCAL", reference: "BTX-1", reason: "goods_purchased", metadata: { approval_sha256: termsHash(t) } } };
      const judge = (proof: PaymentProof) => proofRefusal(call, proof, { memory: { seen: async (a) => l.seen(a) }, now: NOW, hosts: [TEST_RP], batchAtBank: async () => ({ items: [] }) });
      const no = await judge({ company: "t_north", terms: t });
      expect({ view: v, lets: no === null, why: no }).toEqual({ view: v, lets: gateway, why: gateway ? null : expect.stringMatching(/needs the passkey signature|own day limit/) });
      const r = cfo.sign({ challenge: challengeFor(termsHash(t)), origin: TEST_ORIGIN, rpId: TEST_RP, counter: 1 }).response;
      expect(await judge({ company: "t_north", terms: t, signature: { terms_sha256: termsHash(t), assertion: { authenticatorData: r.authenticatorData, clientDataJSON: r.clientDataJSON, signature: r.signature }, key: { credential_id: cfo.credentialId, public_key: cosePublicKeyOf(cfo), rp_id: TEST_RP, origin: TEST_ORIGIN } } })).toBeNull();
      db.close();
    }
  }, 60_000);

  // The invoice's own arithmetic (19% VAT) needs an amount of some size, and its payee is paid in euros.
  const overHttp = file.vectors.filter((v) => v.view.view.currency === "EUR" && v.view.view.used === 0 && v.view.view.cents > 1_000);
  it(`the API pays alone, or leaves for the CFO, the ${overHttp.length} of them that are a first euro bill, as the engine does`, async () => {
    const ledgers = new Map<string, DB>();
    const c = testCloud({ engine: true, onLedger: (id, db) => { ledgers.set(id, db); } });
    try {
      const euros = (n: number) => fromCents(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      for (const [i, v] of overHttp.entries()) {
        const { cents, limit } = v.view.view, t = await c.tenant(`policy-${i}`), net = Math.round(cents / 1.19);
        await c.req("GET", "/v1/engine", { key: t.session });
        alone(ledgers.get(t.id)!, limit, c.clock.now);
        const text = EN.replace("1,554.62", euros(net)).replace("295.38", euros(cents - net)).replace("1,850.00", euros(cents));
        const up = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "bill.pdf", mime: "application/pdf", base64: (await pdfOf(text)).toString("base64") } });
        const id = (up.json.invoice as { id: string }).id;
        const r = await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: t.session, body: {} });
        const p = r.json.proposal as { status: string } | undefined;
        expect({ view: v.view.view, http: r.status, alone: r.json.alone !== undefined, waits: p?.status === "PENDING_APPROVAL", why: r.json.alone_declined }).toEqual({ view: v.view.view, http: 200, alone: v.pass, waits: !v.pass, why: r.json.alone_declined });
      }
    } finally { c.close(); }
  }, 300_000);
});
