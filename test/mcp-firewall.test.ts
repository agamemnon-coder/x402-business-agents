// The approval firewall for third-party finance MCP servers (src/mcpFirewall/firewall.ts, docs/mcp-firewall.md), end to
// end over MCP: an AI client talks to the firewall, the firewall to a fake bank's MCP server (test/fakes/financeMcp.ts),
// and the CFO approves with a passkey (a software authenticator playing the phone) in the ledger. Breaks if a read does
// not pass; if a transfer or a payee change reaches the upstream before the CFO's passkey signed its exact terms; if an
// approved call is forwarded with other arguments, more than once, or on terms changed by one cent (in the call, the
// stored terms or the stored arguments); if an unknown write-looking tool is forwarded; or if an answer lost on the way is
// resent.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { firewallServer, forwardKey, FIREWALL_KIND } from "../src/mcpFirewall/firewall.js";
import { FakeFinanceMcp } from "./fakes/financeMcp.js";
import { execute } from "../src/executors/index.js";
import { describeTerms, whyYou } from "../src/approve/client.js";

const RP = "purser.example";
const ORIGIN = `https://${RP}`;
const NOW = new Date("2026-12-02T10:00:00Z");
let tickets = 0, counter = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `t-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: NOW.toISOString() });

async function enrol(db: DB): Promise<FakeAuthenticator> {
  const phone = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, NOW);
  await processRegistration(db, item("registration", { code, credential: phone.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "cfo" }, NOW);
  confirmPasskey(db, fingerprintOf(phone.spkiSha256), NOW);
  return phone;
}

const TRANSFER = { amount: "1250.00", currency: "EUR", beneficiary_id: "ben_test_1", reference: "INV-77" };
type Result = { isError?: boolean; content: { type: string; text?: string }[]; structuredContent?: Record<string, unknown> };
const textOf = (r: Result) => r.content.map((c) => c.text ?? "").join(" ");
const proposal = (db: DB, id: string) => db.prepare("SELECT * FROM proposals WHERE proposal_id = ?").get(id) as { status: string; kind: string; terms_json: string; terms_sha256: string };

let db: DB, phone: FakeAuthenticator, bank: FakeFinanceMcp, ai: Client;

async function connect(): Promise<void> {
  bank = new FakeFinanceMcp();
  const [bankSide, fwToBank] = InMemoryTransport.createLinkedPair();
  await bank.server.connect(bankSide);
  const upstream = new Client({ name: "purser-mcp-firewall", version: "test" });
  await upstream.connect(fwToBank);
  const fw = firewallServer({ db, upstream, upstreamId: "https://bank.test/mcp", now: () => NOW });
  const [fwSide, aiSide] = InMemoryTransport.createLinkedPair();
  await fw.connect(fwSide);
  ai = new Client({ name: "ai-client", version: "test" });
  await ai.connect(aiSide);
}

const call = (name: string, args: Record<string, unknown>) => ai.callTool({ name, arguments: args }) as Promise<Result>;
async function approve(id: string): Promise<void> {
  const hash = proposal(db, id).terms_sha256;
  const out = await processAssertion(db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: phone.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter }) }, id), NOW);
  expect(out.status).toBe("approved");
}

beforeEach(async () => {
  db = openDb(":memory:");
  phone = await enrol(db);
  await connect();
});

describe("the approval firewall", () => {
  it("lists reads and held tools, marks the held ones, and leaves blocked tools out", async () => {
    const tools = (await ai.listTools()).tools;
    expect(tools.map((t) => t.name).sort()).toEqual(["add_beneficiary", "balances", "create_transfer", "get_balance", "list_payments"]);
    const transfer = tools.find((t) => t.name === "create_transfer")!;
    expect(transfer.description).toMatch(/^Held by Purser's approval firewall/);
    expect(transfer.outputSchema).toBeUndefined();
    expect(tools.find((t) => t.name === "get_balance")!.description).toBe("The account's balances (test money).");
  });

  it("passes a read through, unchanged", async () => {
    const r = await call("get_balance", { currency: "EUR" });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({ currency: "EUR", available: "10000.00" });
    expect(bank.callsTo("get_balance")).toEqual([{ name: "get_balance", arguments: { currency: "EUR" }, meta: undefined }]);
  });

  it("holds a transfer: files its terms for the CFO, forwards nothing, and files it once however often it is asked", async () => {
    const r = await call("create_transfer", TRANSFER);
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/not forwarded/i);
    const id = String(r.structuredContent?.proposal_id);
    expect(r.structuredContent).toMatchObject({ forwarded: false, status: "PENDING_APPROVAL", proposal_id: "P-0001" });
    const p = proposal(db, id);
    expect(p.kind).toBe(FIREWALL_KIND);
    expect(JSON.parse(p.terms_json)).toMatchObject({ kind: FIREWALL_KIND, action: "money_out", tool: "create_transfer", upstream: "https://bank.test/mcp", amount: "1250.00", currency: "EUR", payee: "beneficiary_id: ben_test_1", reference: "INV-77" });
    expect(r.structuredContent?.terms_sha256).toBe(p.terms_sha256);
    const again = await call("create_transfer", TRANSFER);
    expect(again.structuredContent).toMatchObject({ proposal_id: id, status: "PENDING_APPROVAL" });
    expect((db.prepare("SELECT COUNT(*) AS n FROM proposals").get() as { n: number }).n).toBe(1);
    expect(bank.callsTo("create_transfer")).toEqual([]);
  });

  it("forwards an approved call once, with identical arguments and the idempotency key derived from the terms hash", async () => {
    const id = String((await call("create_transfer", TRANSFER)).structuredContent?.proposal_id);
    await approve(id);
    const r = await call("create_transfer", TRANSFER);
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({ transfer_id: "tr_test_1", status: "SUBMITTED" });
    const hash = proposal(db, id).terms_sha256;
    expect(bank.callsTo("create_transfer")).toEqual([{ name: "create_transfer", arguments: TRANSFER, meta: { "purser/idempotency_key": forwardKey(hash), "purser/terms_sha256": hash } }]);
    expect(forwardKey(hash)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(proposal(db, id).status).toBe("EXECUTED");
  });

  it("refuses a replay: an approved call is forwarded once, never twice", async () => {
    const id = String((await call("create_transfer", TRANSFER)).structuredContent?.proposal_id);
    await approve(id);
    await call("create_transfer", TRANSFER);
    const replay = await call("create_transfer", TRANSFER);
    expect(replay.isError).toBe(true);
    expect(textOf(replay)).toMatch(/already forwarded once/);
    expect(bank.callsTo("create_transfer")).toHaveLength(1);
    expect((db.prepare("SELECT COUNT(*) AS n FROM proposals").get() as { n: number }).n).toBe(1);
  });

  it("one changed cent in the call is not the approved call: held as new terms, the approval unused", async () => {
    const id = String((await call("create_transfer", TRANSFER)).structuredContent?.proposal_id);
    await approve(id);
    const r = await call("create_transfer", { ...TRANSFER, amount: "1250.01" });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ forwarded: false, status: "PENDING_APPROVAL", proposal_id: "P-0002" });
    expect(JSON.parse(proposal(db, "P-0002").terms_json)).toMatchObject({ amount: "1250.01" });
    expect(proposal(db, id).status).toBe("APPROVED");
    expect(bank.callsTo("create_transfer")).toEqual([]);
  });

  it("one changed cent in the stored terms or the stored arguments after the signature is refused before any outside call", async () => {
    const id = String((await call("create_transfer", TRANSFER)).structuredContent?.proposal_id);
    await approve(id);
    const terms = proposal(db, id).terms_json;
    db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(terms.replace("1250.00", "1250.01"), id);
    const r1 = await call("create_transfer", TRANSFER);
    expect(r1.isError).toBe(true);
    expect(textOf(r1)).toMatch(/terms do not match the approved hash/);
    db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(terms, id);
    db.prepare("UPDATE mcp_firewall_calls SET arguments_json = ? WHERE proposal_id = ?").run(JSON.stringify({ ...TRANSFER, amount: "1250.01" }), id);
    const r2 = await call("create_transfer", TRANSFER);
    expect(r2.isError).toBe(true);
    expect(textOf(r2)).toMatch(/stored arguments are not the ones the CFO signed/);
    expect(bank.callsTo("create_transfer")).toEqual([]);
  });

  it("holds a payee change the same way", async () => {
    const r = await call("add_beneficiary", { name: "Test Supplier BV", iban: "NL00TEST0000000000" });
    expect(r.structuredContent).toMatchObject({ forwarded: false, status: "PENDING_APPROVAL" });
    expect(JSON.parse(proposal(db, String(r.structuredContent?.proposal_id)).terms_json)).toMatchObject({ action: "payee_change", amount: null, currency: null, payee: "iban: NL00TEST0000000000; name: Test Supplier BV" });
    expect(bank.callsTo("add_beneficiary")).toEqual([]);
  });

  it("blocks an unknown write-looking tool, and a held call whose terms cannot be read, filing nothing", async () => {
    const r = await call("close_account", { account_id: "acc_1" });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/blocked/i);
    const unread = await call("create_transfer", { amount: "10.00", currency: "EUR" });
    expect(unread.isError).toBe(true);
    expect(textOf(unread)).toMatch(/no payee/);
    expect(bank.calls).toEqual([]);
    expect((db.prepare("SELECT COUNT(*) AS n FROM proposals").get() as { n: number }).n).toBe(0);
  });

  it("a lost answer is never resent: the call stays open for a person, and a second ask is refused", async () => {
    const id = String((await call("create_transfer", TRANSFER)).structuredContent?.proposal_id);
    await approve(id);
    bank.failNext("create_transfer", "throw");
    const r = await call("create_transfer", TRANSFER);
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/outcome is not known/);
    expect(proposal(db, id).status).toBe("EXECUTING");
    const again = await call("create_transfer", TRANSFER);
    expect(again.isError).toBe(true);
    expect(bank.callsTo("create_transfer")).toHaveLength(1);
  });

  it("an upstream refusal closes the approval: it is not forwarded again on it", async () => {
    const id = String((await call("create_transfer", TRANSFER)).structuredContent?.proposal_id);
    await approve(id);
    bank.failNext("create_transfer", "error");
    const r = await call("create_transfer", TRANSFER);
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/insufficient funds/);
    expect(proposal(db, id).status).toBe("NEEDS_REAPPROVAL");
    const again = await call("create_transfer", TRANSFER);
    expect(again.structuredContent).toMatchObject({ forwarded: false, status: "PENDING_APPROVAL", proposal_id: "P-0002" });
    expect(bank.callsTo("create_transfer")).toHaveLength(1);
  });

  it("the runner's executor runs nothing for an approved held call: only the firewall forwards it, when it is asked again", async () => {
    const id = String((await call("create_transfer", TRANSFER)).structuredContent?.proposal_id);
    await approve(id);
    const noHub = { fetch: () => Promise.reject(new Error("no network in tests")), log: () => {}, env: {} };
    await expect(execute(db, id, undefined, noHub)).rejects.toThrow(/forwarded by the MCP approval firewall/);
    expect(proposal(db, id).status).toBe("APPROVED");
    expect(bank.callsTo("create_transfer")).toEqual([]);
    expect((await call("create_transfer", TRANSFER)).isError).toBeFalsy();
    expect(bank.callsTo("create_transfer")).toHaveLength(1);
  });

  it("the CFO's phone shows a held call's exact terms, and lets it be approved", async () => {
    const id = String((await call("create_transfer", TRANSFER)).structuredContent?.proposal_id);
    const t = JSON.parse(proposal(db, id).terms_json) as Record<string, unknown>;
    const f = describeTerms(t, {});
    expect(f.approvable).toBe(true);
    expect(f.amount).toBe("EUR 1,250.00");
    expect(f.recipient).toBe("beneficiary_id: ben_test_1");
    expect(f.rows).toEqual(expect.arrayContaining([["Tool", "create_transfer"], ["Upstream", "https://bank.test/mcp"], ["Reference", "INV-77"], ["Arguments (SHA-256)", t.arguments_sha256]]));
    expect(f.sentence).toMatch(/forwarded once/);
    expect(whyYou(t)).toMatch(/MCP approval firewall/);
    const payee = describeTerms(JSON.parse(proposal(db, String((await call("add_beneficiary", { name: "Test Supplier BV", iban: "NL00TEST0000000000" })).structuredContent?.proposal_id)).terms_json) as Record<string, unknown>, {});
    expect(payee).toMatchObject({ approvable: true, amount: "0.00 (nothing moves now)" });
    expect(payee.warnings.join(" ")).toMatch(/payee/);
  });
});
