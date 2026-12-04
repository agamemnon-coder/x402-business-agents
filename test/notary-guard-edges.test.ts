// The approval notaries' guard at its edges (money-path review of 4 Dec, findings 2 to 4, and invariant 3):
//   - nothing is asked of a notary for a proposal the execution guard would refuse anyway (tampered, unsigned, not
//     runnable, a canary-tripped account, inside the cancel window: the executor's whole hashFirst runs first) nor for a
//     restart's resume;
//   - a policy document is read strictly: names and key material pinned once, key ids derived from their keys, tiers
//     strictly rising, each tier's notaries pinned and no more than it names;
//   - a kind that is neither exempt nor co-signed is refused above the first tier (or with no amount the guard can read)
//     once a policy is in force, while a pause or the emergency stop (policy changes) stays possible, even when the
//     policy does not stand;
//   - a payout submitted before a notary policy was adopted is, on a restart's resume, looked up and adopted: never
//     refused, never sent again.
// The notaries run in-process through a counting fake transport: no network.
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import type { DB } from "../src/db/open.js";
import { execute } from "../src/executors/index.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { sha256Hex, termsHash, TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { CANARY_PATTERNS, plainAccount } from "../src/policy/canaryCore.js";
import { COOLDOWN_KEY } from "../src/policy/cooldownRule.js";
import { askNotaries, useNotaryTransport, type NotaryTransport } from "../src/notary/client.js";
import { adoptNotaryPolicy, notaryRefusal } from "../src/notary/guard.js";
import { cfoApproval, genesisPins, notaryGenesisFor, readPolicyDoc, useNotaryGenesis, type NotaryPolicyDoc } from "../src/notary/policyChain.js";
import { openDb } from "../src/db/open.js";
import { useDocStore } from "../src/ap/docStore.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { canonical } from "../notary/src/canonical.js";
import { readEnrolment } from "../notary/src/enrolment.js";
import { createHash, generateKeyPairSync } from "node:crypto";
import { chaos, resumeInterrupted } from "../src/policy/saga.js";
import { mcpFirewall, type Upstream } from "../src/mcpFirewall/firewall.js";
import { approveWith, notaryWorld, routed, termsOf, URLS } from "./support/notaryWorld.js";

afterEach(() => { chaos.at = null; });

type World = Awaited<ReturnType<typeof notaryWorld>>;
type Quorum = { notaries: { name: string; key_id: string; [k: string]: string }[]; tiers: { above: string; k: string; from: string[] }[] };
const hub = { fetch: () => { throw new Error("no network in tests"); }, log: () => {}, env: {} } as unknown as Parameters<typeof execute>[3];
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;

/** A transport that counts every call and forwards it to the in-process notaries. */
function counting(w: World): NotaryTransport & { calls: string[] } {
  const calls: string[] = [];
  const t = (async (url: string, body: string) => { calls.push(url); return routed(w.notaries)(url, body); }) as NotaryTransport & { calls: string[] };
  t.calls = calls;
  return t;
}

describe("nothing is asked of a notary for a proposal the guard would refuse (finding 2)", () => {
  it("terms changed by one cent after the approval: no call, and the payment is refused", async () => {
    const w = await notaryWorld();
    const t = counting(w);
    useNotaryTransport(w.db, t);
    const row = JSON.parse((w.db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(w.proposalId) as { terms_json: string }).terms_json) as Record<string, unknown>;
    w.db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify({ ...row, amount: "240.01" }), w.proposalId);
    expect(await askNotaries(w.db, w.proposalId)).toMatchObject({ outcome: "not_runnable" });
    await expect(execute(w.db, w.proposalId, undefined, hub, { rail: w.rail, sim: w.rail })).rejects.toThrow("terms do not match the approved hash");
    expect(t.calls).toEqual([]);
    expect(w.rail.transfers).toEqual([]);
  }, 60_000);

  it("an approval row no signature stands behind: no call", async () => {
    const w = await notaryWorld();
    const t = counting(w);
    useNotaryTransport(w.db, t);
    w.db.prepare("DELETE FROM passkey_assertions WHERE proposal_id = ?").run(w.proposalId);
    expect(await askNotaries(w.db, w.proposalId)).toMatchObject({ outcome: "not_runnable", detail: expect.stringContaining("no passkey signature is stored") as unknown as string });
    await expect(execute(w.db, w.proposalId, undefined, hub, { rail: w.rail, sim: w.rail })).rejects.toThrow("execution_refused_unsigned");
    expect(t.calls).toEqual([]);
    expect(w.rail.transfers).toEqual([]);
  }, 60_000);

  it("a proposal that is not runnable (pending, rejected, expired, executed, executing): no call", async () => {
    const w = await notaryWorld({ approve: false });
    const t = counting(w);
    useNotaryTransport(w.db, t);
    for (const s of ["PENDING_APPROVAL", "REJECTED", "EXPIRED", "EXECUTED", "EXECUTING"]) {
      w.db.prepare("UPDATE proposals SET status = ? WHERE proposal_id = ?").run(s, w.proposalId);
      expect(await askNotaries(w.db, w.proposalId)).toMatchObject({ outcome: "not_runnable", detail: `${w.proposalId} is ${s}` });
    }
    expect(t.calls).toEqual([]);
  }, 60_000);

  it("a payment to a canary-tripped account: no notary is asked, and nothing is paid (hashFirst runs first)", async () => {
    const w = await notaryWorld();
    const t = counting(w);
    useNotaryTransport(w.db, t);
    // After the approval, the payee's account on file is found to be a canary: the terms still hash, the canary holds it.
    const iban = CANARY_PATTERNS.find((c) => c.canary.rail === "iban")!;
    w.db.prepare("UPDATE beneficiaries SET iban_sha256 = ? WHERE beneficiary_id = ?").run(sha256Hex(plainAccount(iban.canary.value)), w.terms.beneficiary_id);
    const asked = await askNotaries(w.db, w.proposalId);
    expect(asked).toMatchObject({ outcome: "not_runnable", detail: expect.stringContaining("canary") as unknown as string });
    expect(asked.refused).toBeInstanceOf(Error);
    await expect(execute(w.db, w.proposalId, undefined, hub, { rail: w.rail, sim: w.rail })).rejects.toThrow("canary");
    expect(t.calls).toEqual([]);
    expect(w.rail.transfers).toEqual([]);
    expect(status(w.db, w.proposalId)).toBe("APPROVED");
  }, 60_000);

  it("a payment inside the CFO's cancel window: no notary is asked until the window is over", async () => {
    const w = await notaryWorld({ approve: false });
    w.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, '10', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(COOLDOWN_KEY, new Date().toISOString());
    await approveWith(w.db, w.cfo, w.proposalId);
    const t = counting(w);
    useNotaryTransport(w.db, t);
    expect(await askNotaries(w.db, w.proposalId)).toMatchObject({ outcome: "not_runnable", detail: expect.stringContaining("cancel window") as unknown as string });
    await expect(execute(w.db, w.proposalId, undefined, hub, { rail: w.rail, sim: w.rail })).rejects.toThrow("cancel window");
    expect(t.calls).toEqual([]);
    expect(w.rail.transfers).toEqual([]);
    // Once it is over, the notaries are asked (and the payment runs on their co-signature).
    const later = new Date(Date.now() + 11 * 60_000);
    expect(await askNotaries(w.db, w.proposalId, { now: () => later })).toMatchObject({ outcome: "cosigned" });
    expect(t.calls).toEqual([`${URLS.N1}/v1/notarize`]);
  }, 60_000);

  it("the same approved proposal is asked for, once it is runnable and signed", async () => {
    const w = await notaryWorld();
    const t = counting(w);
    expect(await askNotaries(w.db, w.proposalId, { transport: t })).toMatchObject({ outcome: "cosigned" });
    expect(t.calls).toEqual([`${URLS.N1}/v1/notarize`]);
  }, 60_000);
});

describe("a policy document is read strictly (finding 3)", () => {
  /** The world's version 1 with `change` applied to its quorum, as text. */
  async function variant(change: (q: Quorum) => void) {
    const w = await notaryWorld({ adopt: false });
    const doc = JSON.parse(w.bundle.terms) as { quorum: Quorum };
    change(doc.quorum);
    return { w, text: JSON.stringify(doc) };
  }
  const cases: [string, (q: Quorum) => void, string][] = [
    ["a notary named twice", (q) => { q.notaries[1]!.name = q.notaries[0]!.name; }, "a notary is named twice"],
    ["the same key material pinned twice under two names", (q) => { q.notaries[1] = { ...q.notaries[0]!, name: "N2" }; }, "the same notary key material is pinned twice"],
    ["a key id that is not the one its keys give (a relabelled notary)", (q) => { q.notaries[0]!.key_id = q.notaries[1]!.key_id; q.notaries[1]!.key_id = "0123456789abcdef"; }, "key id is not the one its keys give"],
    ["tiers that do not rise strictly", (q) => { q.tiers[1]!.above = q.tiers[0]!.above; }, "the tiers must rise strictly"],
    ["a tier naming a notary that is not pinned", (q) => { q.tiers[0]!.from = ["N1", "N9"]; }, "a tier names a notary that is not pinned"],
    ["a tier naming a notary twice", (q) => { q.tiers[0]!.from = ["N1", "N1"]; }, "a tier names a notary twice"],
    ["k above the notaries a tier names", (q) => { q.tiers[0]!.k = "3"; }, "a tier asks for more notaries than it names"],
  ];
  // The CFO's pinned passkeys (finding 3, the remaining gap): an assertion's id is not signed, so one key pinned twice
  // would let one signature, relabelled, count as two people.
  type Passkey = { credential_id: string; person: string; spki: string; alg: string; [k: string]: string };
  const otherSpki = () => generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "der", type: "spki" }).toString("base64url");
  const keyCases: [string, (k: Passkey[]) => void, string][] = [
    ["the same credential id pinned for two people", (k) => { k.push({ ...k[0]!, person: "Second Person", spki: otherSpki() }); }, "a passkey credential id is pinned twice"],
    ["the same public key pinned for two people under two credential ids", (k) => { k.push({ ...k[0]!, person: "Second Person", credential_id: "c2Vjb25kLWlk" }); }, "the same passkey public key is pinned twice"],
  ];
  for (const [what, change, words] of keyCases) {
    it(`refuses ${what}, here and at the notary`, async () => {
      const w = await notaryWorld({ adopt: false });
      const doc = JSON.parse(w.bundle.terms) as { passkeys: Passkey[]; policy: Record<string, string> };
      change(doc.passkeys);
      doc.policy.min_people = "2";
      const text = canonical(doc);
      expect(() => readPolicyDoc(text)).toThrow(words);
      useNotaryGenesis(w.db, [termsHash(JSON.parse(text) as Terms)]);
      expect(() => adoptNotaryPolicy(w.db, { terms: text, assertions: w.bundle.assertions, receipts: w.receipts, urls: {} }, "cli")).toThrow(words);
      expect(() => readEnrolment(text)).toThrow(/names a passkey twice|same passkey public key twice/);
    }, 60_000);
  }

  it("one CFO signature relabelled as a second person's never counts as two people", async () => {
    const w = await notaryWorld({ adopt: false });
    const doc = JSON.parse(w.bundle.terms) as { passkeys: Passkey[]; policy: Record<string, string> };
    const cfo = doc.passkeys[0]!;
    // The CFO's own key pinned a second time, as "another person" under another credential id, with two people needed.
    const twice = { ...doc, passkeys: [cfo, { ...cfo, person: "Second Person", credential_id: "c2Vjb25kLWlk" }], policy: { ...doc.policy, min_people: "2" } };
    const one = (w.bundle.assertions as { id: string }[])[0]!;
    const relabelled = [one, { ...one, id: "c2Vjb25kLWlk", rawId: "c2Vjb25kLWlk" }];
    // What the pinned keys would have said: the one signature verifies under both labels, so two "people" signed.
    expect(cfoApproval(twice as unknown as NotaryPolicyDoc, createHash("sha256").update(w.bundle.terms).digest("hex"), relabelled)).toBeNull();
    // So such a document is never read, at any version.
    expect(() => readPolicyDoc(canonical(twice))).toThrow("the same passkey public key is pinned twice");
  }, 60_000);

  for (const [what, change, words] of cases) {
    it(`refuses ${what}`, async () => {
      const { w, text } = await variant(change);
      expect(() => readPolicyDoc(text)).toThrow(words);
      // And no such version is ever adopted, whatever is pinned.
      useNotaryGenesis(w.db, [termsHash(JSON.parse(text) as Terms)]);
      expect(() => adoptNotaryPolicy(w.db, { terms: text, assertions: w.bundle.assertions, receipts: w.receipts, urls: {} }, "cli")).toThrow(words);
    }, 60_000);
  }
});

describe("kinds that are neither exempt nor co-signed, once a policy is in force (finding 4)", () => {
  // Each kind with the terms it always carries: a firewall call that moves money out (4 Dec review, B2) is tiered like any
  // payment, though a firewall call that changes a payee is exempt.
  const KINDS: [string, Record<string, string>][] = [
    ...["task_card", "owners_execute", "quarantine_release", "airi_purchase", "icc_purchase", "bank_file_payment", "dev_test", "token_financing", "payment_batch", "refund_batch"].map((k): [string, Record<string, string>] => [k, {}]),
    ["mcp_firewall_call", { action: "money_out" }],
  ];
  /** Files a proposal of `kind` with `extra` terms straight into the ledger (the guard reads only the stored terms). */
  function file(db: DB, kind: string, extra: Record<string, string | null>): string {
    const id = `P-${kind}`;
    const terms = { schema: TERMS_SCHEMA, kind, proposal_id: id, expires_at: new Date(Date.now() + 600_000).toISOString(), ...extra } as Terms;
    db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES (?, ?, ?, ?, 'cli', 'APPROVED', ?, ?)")
      .run(id, kind, JSON.stringify(terms), termsHash(terms), terms.expires_at, new Date().toISOString());
    return id;
  }
  it("each is refused above the first tier and with no amount the guard can read; at or below the first tier it runs as before", async () => {
    const w = await notaryWorld();
    for (const [kind, always] of KINDS) {
      expect(notaryRefusal(w.db, file(w.db, kind, { ...always })), kind).toContain(`no notary co-signs a ${kind}`);
      w.db.prepare("DELETE FROM proposals WHERE proposal_id = ?").run(`P-${kind}`);
      expect(notaryRefusal(w.db, file(w.db, kind, { ...always, amount: "100.01", currency: "EUR" })), kind).toContain(`no notary co-signs a ${kind}`);
      w.db.prepare("DELETE FROM proposals WHERE proposal_id = ?").run(`P-${kind}`);
      expect(notaryRefusal(w.db, file(w.db, kind, { ...always, amount: "5.00", currency: "USD" })), kind).toContain("another currency");
      w.db.prepare("DELETE FROM proposals WHERE proposal_id = ?").run(`P-${kind}`);
      expect(notaryRefusal(w.db, file(w.db, kind, { ...always, amount: "100.00", currency: "EUR" })), kind).toBeNull();
      w.db.prepare("DELETE FROM proposals WHERE proposal_id = ?").run(`P-${kind}`);
    }
  }, 60_000);

  it("a firewall call that moves money with an amount the guard cannot read is refused; one that changes a payee is exempt", async () => {
    const w = await notaryWorld();
    const unreadable: Record<string, string | null>[] = [{ amount: null, currency: "EUR" }, { amount: "1,000.00", currency: "EUR" }, { amount: "50.000", currency: "EUR" }, { amount: "50.00", currency: null }];
    for (const extra of unreadable) {
      expect(notaryRefusal(w.db, file(w.db, "mcp_firewall_call", { action: "money_out", ...extra })), JSON.stringify(extra)).toContain("no notary co-signs a mcp_firewall_call");
      w.db.prepare("DELETE FROM proposals WHERE proposal_id = ?").run("P-mcp_firewall_call");
    }
    // An action the guard cannot read is not a payee change: tiered, not exempt.
    expect(notaryRefusal(w.db, file(w.db, "mcp_firewall_call", { action: "MONEY_OUT", amount: "500.00", currency: "EUR" }))).toContain("no notary co-signs a mcp_firewall_call");
    w.db.prepare("DELETE FROM proposals WHERE proposal_id = ?").run("P-mcp_firewall_call");
    expect(notaryRefusal(w.db, file(w.db, "mcp_firewall_call", { action: "payee_change", amount: null, currency: null }))).toBeNull();
  }, 60_000);

  it("a EUR 500,000.00 transfer through the MCP firewall, under a tier C policy, is never forwarded on the CFO's passkey alone", async () => {
    const w = await notaryWorld();
    const forwarded: unknown[] = [];
    const upstream: Upstream = {
      listTools: async () => ({ tools: [{ name: "create_transfer", inputSchema: { type: "object" } }] }),
      callTool: async (c) => { forwarded.push(c); return { content: [{ type: "text", text: "transfer created" }] }; },
    };
    const fw = mcpFirewall({ db: w.db, upstream, upstreamId: "https://bank.test/mcp" });
    const args = { amount: "500000.00", currency: "EUR", beneficiary_id: w.terms.beneficiary_id, reference: "INV-500K" };
    const first = await fw.callTool("create_transfer", args);
    const id = String(first.structuredContent?.proposal_id);
    expect(termsOf(w.db, id)).toMatchObject({ kind: "mcp_firewall_call", action: "money_out", amount: "500000.00", currency: "EUR" });
    await approveWith(w.db, w.cfo, id);
    expect(status(w.db, id)).toBe("APPROVED");
    const again = await fw.callTool("create_transfer", args);
    expect(again.isError).toBe(true);
    expect(again.content.map((c) => c.text).join(" ")).toContain("above EUR 1000.00");
    expect(again.content.map((c) => c.text).join(" ")).toContain("no notary co-signs a mcp_firewall_call");
    expect(forwarded).toEqual([]);
    expect(status(w.db, id)).toBe("APPROVED");
    // Below the first tier, the same firewall forwards on the passkey alone, as before.
    const small = { ...args, amount: "100.00", reference: "INV-100" };
    const p = String((await fw.callTool("create_transfer", small)).structuredContent?.proposal_id);
    await approveWith(w.db, w.cfo, p);
    expect((await fw.callTool("create_transfer", small)).isError).toBeFalsy();
    expect(forwarded).toHaveLength(1);
  }, 60_000);

  it("a pause or the emergency stop (a policy change) stays possible, even when the notary policy does not stand", async () => {
    const w = await notaryWorld();
    const id = file(w.db, "policy_change", {});
    expect(notaryRefusal(w.db, id)).toBeNull();
    w.db.exec("DELETE FROM notary_policy_links"); // the policy gone: every payment out is refused...
    expect(notaryRefusal(w.db, w.proposalId)).toContain("no payment out runs");
    expect(notaryRefusal(w.db, id)).toBeNull(); // ...the stop is not
  }, 60_000);
});

describe("a payout submitted before a notary policy was adopted, on a restart's resume (invariant 3)", () => {
  it("is looked up by its request id and adopted: never refused, never sent again, no notary asked", async () => {
    const w = await notaryWorld({ adopt: false });
    // The process dies right after the bank made the transfer, before its answer was recorded.
    let image: DB | null = null;
    chaos.at = (at) => { if (at === "transfer:after-create") { image = new Database(w.db.serialize()) as unknown as DB; throw new Error("killed"); } };
    await expect(executeInvoicePayment(w.db, w.rail, w.rail, w.proposalId)).rejects.toThrow("killed");
    chaos.at = null;
    expect(w.rail.transfers).toHaveLength(1);
    const ledger = image! as DB;
    ledger.pragma("foreign_keys = ON");
    expect(status(ledger, w.proposalId)).toBe("EXECUTING");
    // The notary policy is adopted after the payout went out (and before the restart).
    useNotaryGenesis(ledger, [w.bundle.terms_sha256]);
    adoptNotaryPolicy(ledger, { terms: w.bundle.terms, assertions: w.bundle.assertions, receipts: w.receipts, urls: { N1: URLS.N1, N2: URLS.N2 } }, "cli");
    expect(notaryRefusal(ledger, w.proposalId)).toContain("none did"); // a fresh run would be refused...
    const t = counting(w);
    useNotaryTransport(ledger, t);
    const resumed = await resumeInterrupted(ledger, (d, id) => execute(d, id, undefined, hub, { rail: w.rail, sim: w.rail }));
    // ...the resume is not: it adopts exactly the payout it sent.
    // (The approved enrolment runs too: it moves no money.)
    expect(resumed).toEqual([{ id: w.proposalId, outcome: "EXECUTED" }, { id: w.enrolProposalId, outcome: "EXECUTED" }]);
    expect(w.rail.transfers).toHaveLength(1);
    expect((ledger.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.adopted'").get() as { n: number }).n).toBe(1);
    expect(t.calls).toEqual([]);
  }, 60_000);
});


describe("Purser Cloud's genesis pins are per company, never the process's environment (note on finding 1)", () => {
  function engineLedger(pins: string[] | null): DB {
    const db = openDb(":memory:");
    const kept = new Map<string, Buffer>();
    useDocStore(db, { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (path) => kept.get(path)! });
    const bank = standInBank({ load: () => null, save: () => {} });
    new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Cloud Co", lang: "en" }, vault: null, feed: null, notaryGenesis: pins });
    return db;
  }
  const A = "a".repeat(64), B = "b".repeat(64), ENV = "e".repeat(64);

  it("each company's engine gets its own entry of the per-company secret; one without an entry has none, whatever the environment says", () => {
    const secret = JSON.stringify({ t_alpha: [A], t_beta: [B] });
    expect(notaryGenesisFor(secret, "t_alpha")).toEqual([A]);
    expect(notaryGenesisFor(secret, "t_beta")).toEqual([B]);
    expect(notaryGenesisFor(secret, "t_gamma")).toBeNull();
    expect(notaryGenesisFor(secret, "__proto__")).toBeNull();
    expect(notaryGenesisFor("not json", "t_alpha")).toBeNull();
    expect(notaryGenesisFor(JSON.stringify({ t_alpha: ["not a hash"] }), "t_alpha")).toBeNull();
    const before = process.env.PURSER_NOTARY_GENESIS;
    process.env.PURSER_NOTARY_GENESIS = ENV;
    try {
      const alpha = engineLedger(notaryGenesisFor(secret, "t_alpha"));
      const beta = engineLedger(notaryGenesisFor(secret, "t_beta"));
      const gamma = engineLedger(notaryGenesisFor(secret, "t_gamma"));
      expect(genesisPins(alpha)).toEqual([A]);
      expect(genesisPins(beta)).toEqual([B]);
      // The process's environment is shared by every company in the isolate: an engine ledger never reads it.
      expect(genesisPins(gamma)).toEqual([]);
      // A runner's ledger (one company, its own environment) still does.
      expect(genesisPins(openDb(":memory:"))).toEqual([ENV]);
    } finally {
      if (before === undefined) delete process.env.PURSER_NOTARY_GENESIS; else process.env.PURSER_NOTARY_GENESIS = before;
    }
  });
});
