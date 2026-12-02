// A call the MCP approval firewall holds (src/mcpFirewall/firewall.ts) asks what the CFO's policy asks of the same money
// filed directly: a payment, by the amount, currency and payee the call shows, meets the four-eyes threshold, the second
// key and two people for an amount far above what that payee is usually paid; a payee change needs two people as a
// payee_change does; and an approved call waits out the CFO's cancel window like any payment. End to end over MCP: an
// AI client, the firewall, a fake bank's MCP server (test/fakes/financeMcp.ts) and the CFO's passkey in the ledger.
// Breaks if one passkey lets the firewall forward what the policy sends to a second person or a second key, or if an
// approved call is forwarded inside the cancel window.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { firewallServer } from "../src/mcpFirewall/firewall.js";
import { cancelApproved } from "../src/policy/approvals.js";
import { COOLDOWN_KINDS, dueAfterWindow } from "../src/policy/cooldown.js";
import { fourEyes } from "../src/policy/fourEyes.js";
import { paidBefore, secondKeyReasons } from "../src/policy/secondKey.js";
import { FakeFinanceMcp } from "./fakes/financeMcp.js";

const RP = "purser.example";
const ORIGIN = `https://${RP}`;
const NOW = new Date("2026-12-02T10:00:00Z");
let tickets = 0, counter = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `t-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: NOW.toISOString() });
type Result = { isError?: boolean; content: { type: string; text?: string }[]; structuredContent?: Record<string, unknown> };
const textOf = (r: Result) => r.content.map((c) => c.text ?? "").join(" ");
const set = (k: string, v: string) => db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(k, v, NOW.toISOString());
const proposal = (id: string) => db.prepare("SELECT * FROM proposals WHERE proposal_id = ?").get(id) as { status: string; kind: string; terms_json: string; terms_sha256: string };
const transfer = (amount: string, reference: string, currency = "EUR") => ({ amount, currency, beneficiary_id: "ben_test_1", reference });

let db: DB, phone: FakeAuthenticator, bank: FakeFinanceMcp, ai: Client, clock: Date;

beforeEach(async () => {
  db = openDb(":memory:");
  clock = NOW;
  phone = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, NOW);
  await processRegistration(db, item("registration", { code, credential: phone.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "cfo" }, NOW);
  confirmPasskey(db, fingerprintOf(phone.spkiSha256), NOW);
  bank = new FakeFinanceMcp();
  const [bankSide, fwToBank] = InMemoryTransport.createLinkedPair();
  await bank.server.connect(bankSide);
  const upstream = new Client({ name: "purser-mcp-firewall", version: "test" });
  await upstream.connect(fwToBank);
  const fw = firewallServer({ db, upstream, upstreamId: "https://bank.test/mcp", now: () => clock });
  const [fwSide, aiSide] = InMemoryTransport.createLinkedPair();
  await fw.connect(fwSide);
  ai = new Client({ name: "ai-client", version: "test" });
  await ai.connect(aiSide);
});

const call = (name: string, args: Record<string, unknown>) => ai.callTool({ name, arguments: args }) as Promise<Result>;
const held = async (name: string, args: Record<string, unknown>) => String((await call(name, args)).structuredContent?.proposal_id);
/** One passkey signature over the exact terms: what the assertion did ("approved", "cosigned", "second_key" …). */
async function signOnce(id: string): Promise<string> {
  const hash = proposal(id).terms_sha256;
  return (await processAssertion(db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: phone.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter }) }, id), NOW)).status;
}
const asRow = (id: string) => { const p = proposal(id); return { kind: p.kind, terms_json: p.terms_json }; };

describe("the approval firewall asks what the CFO's policy asks of the same money", () => {
  it("refuses one passkey on a firewall payment above the four-eyes threshold, and on one in a currency with no euro value", async () => {
    set("approval.four_eyes_eur", "1000.00");
    const eur = await held("create_transfer", transfer("1250.00", "INV-77"));
    expect(fourEyes(db, asRow(eur))).toBe(true);
    expect(await signOnce(eur)).toBe("cosigned");
    expect(proposal(eur).status).toBe("PENDING_APPROVAL");
    const usd = await held("create_transfer", transfer("10.00", "INV-78", "USD"));
    expect(fourEyes(db, asRow(usd))).toBe(true);
    const small = await held("create_transfer", transfer("999.99", "INV-79"));
    expect(fourEyes(db, asRow(small))).toBe(false);
    // Nothing reached the bank: the held call is not forwarded on one signature.
    expect(textOf(await call("create_transfer", transfer("1250.00", "INV-77")))).toMatch(/holds this call/);
    expect(bank.callsTo("create_transfer")).toEqual([]);
  });

  it("refuses one passkey on a firewall payee change: two people, as a payee_change", async () => {
    set("approval.four_eyes_eur", "1000.00");
    const id = await held("add_beneficiary", { name: "Test Supplier GmbH", iban: "DE89370400440532013000" });
    expect(JSON.parse(proposal(id).terms_json)).toMatchObject({ action: "payee_change" });
    expect(fourEyes(db, asRow(id))).toBe(fourEyes(db, { kind: "payee_change", terms_json: "{}" }));
    expect(fourEyes(db, asRow(id))).toBe(true);
    expect(await signOnce(id)).toBe("cosigned");
    expect(proposal(id).status).toBe("PENDING_APPROVAL");
    expect(bank.callsTo("add_beneficiary")).toEqual([]);
  });

  it("refuses one passkey on a firewall payment the second key covers: above its amount, and a payee never paid", async () => {
    set("approval.second_key_eur", "1000.00");
    set("approval.second_key_new_payee", "on");
    const id = await held("create_transfer", transfer("1250.00", "INV-77"));
    expect(secondKeyReasons(db, asRow(id), NOW)).toEqual(["amount at or above EUR 1000.00", "new payee (never paid before)"]);
    expect(await signOnce(id)).toBe("second_key");
    expect(proposal(id).status).toBe("PENDING_APPROVAL");
    expect(bank.callsTo("create_transfer")).toEqual([]);
  });

  it("refuses one passkey on a firewall payment far above what its payee is usually paid through the firewall", async () => {
    set("approval.two_people_multiple", "3");
    for (let i = 1; i <= 4; i++) {
      const id = await held("create_transfer", transfer("100.00", `INV-${i}`));
      expect(await signOnce(id)).toBe("approved");
      expect((await call("create_transfer", transfer("100.00", `INV-${i}`))).isError).toBeFalsy();
      expect(proposal(id).status).toBe("EXECUTED");
    }
    expect(paidBefore(db).filter((x) => x.kind === "mcp_firewall_call")).toHaveLength(4);
    const big = await held("create_transfer", transfer("400.00", "INV-5"));
    expect(JSON.parse(proposal(big).terms_json)).toMatchObject({ two_people: { rule: "unusual_amount", usual: "100.00", currency: "EUR", multiple: "3", median_of: "4" } });
    expect(await signOnce(big)).toBe("cosigned");
    expect(proposal(big).status).toBe("PENDING_APPROVAL");
    expect(bank.callsTo("create_transfer")).toHaveLength(4);
    // Within the multiple: one passkey, as before.
    const usual = await held("create_transfer", transfer("300.00", "INV-6"));
    expect(JSON.parse(proposal(usual).terms_json)).not.toHaveProperty("two_people");
  });

  it("refuses to forward an approved firewall call inside the CFO's cancel window, and lets the CFO cancel it", async () => {
    expect(COOLDOWN_KINDS.has("mcp_firewall_call")).toBe(true);
    expect(COOLDOWN_KINDS.has("bank_file_payment")).toBe(true);
    set("approval.cooldown_minutes", "10");
    const id = await held("create_transfer", transfer("250.00", "INV-90"));
    expect(await signOnce(id)).toBe("approved");
    const early = await call("create_transfer", transfer("250.00", "INV-90"));
    expect(early.isError).toBe(true);
    expect(textOf(early)).toMatch(/cancel window/);
    expect(bank.callsTo("create_transfer")).toEqual([]);
    expect(proposal(id).status).toBe("APPROVED");
    // The runner's tick hands nothing to an executor: only the firewall forwards it, when the AI client calls again.
    expect(dueAfterWindow(db, new Date(NOW.getTime() + 11 * 60_000))).toEqual([]);
    clock = new Date(NOW.getTime() + 11 * 60_000);
    expect((await call("create_transfer", transfer("250.00", "INV-90"))).isError).toBeFalsy();
    expect(bank.callsTo("create_transfer")).toHaveLength(1);
    // A second call, approved, cancelled by the CFO inside its window: never forwarded.
    clock = NOW;
    const other = await held("create_transfer", transfer("260.00", "INV-91"));
    expect(await signOnce(other)).toBe("approved");
    expect(cancelApproved(db, other, { by: "cfo", how: "test" }, NOW)).toMatchObject({ ok: true });
    clock = new Date(NOW.getTime() + 11 * 60_000);
    expect((await call("create_transfer", transfer("260.00", "INV-91"))).structuredContent).toMatchObject({ forwarded: false });
    expect(bank.callsTo("create_transfer")).toHaveLength(1);
  });
});
