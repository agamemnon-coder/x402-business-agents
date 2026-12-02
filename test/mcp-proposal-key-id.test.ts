// Agent identity on MCP-originated proposals (AI-governance review, v1.7.0): a payment an outside agent files through
// Purser's MCP server carries the id of the key (or the connector token's key) it was filed with, on the proposal's
// own audit row in the company's ledger and in the tool's answer, so a proposal is traceable to the agent's key.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import type { Caller } from "../cloud/src/auth.js";
import { mcpAnswer, type McpCtx } from "../cloud/src/claude/mcp.js";
import type { EngineApi, ProposeVia } from "../cloud/src/engine/api.js";
import { sqliteSql } from "../cloud/src/node.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { PROPOSAL_REQUESTED, recordRequestedBy } from "../src/engine/requestedBy.js";

const T = "t_keyid0001";
let sql: ReturnType<typeof sqliteSql>;
let dir: string;
beforeAll(async () => { dir = mkdtempSync(join(tmpdir(), "mcp-keyid-")); sql = sqliteSql(join(dir, "c.db")); await ensureSchema(sql); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const caller: Caller = { tenantId: T, kind: "key", principal: "k_agent42", scopes: new Set(["read", "propose"]) as Caller["scopes"], user: null, purpose: "claude-propose" };

describe("the key id on an MCP proposal", () => {
  it("is handed to the engine with the proposal; the tool's answer keeps its 1.x schema (no new field)", async () => {
    const seen: (ProposeVia | undefined)[] = [];
    const proposal = { id: "P-0042", kind: "supplier_payment", status: "PENDING_APPROVAL", terms_sha256: "d".repeat(64), challenge: "c", facts: [], warnings: [] };
    const engine = {
      invoice: async (id: string) => (id === "AP-0001" ? { id } : null),
      propose: async (_id: string, via?: ProposeVia) => { seen.push(via); return { ok: true, proposal }; },
    } as unknown as EngineApi;
    const c: McpCtx = { origin: "https://cloud.test", company: "Key Co", demo: false, engine, now: new Date("2026-12-02T10:00:00Z"), db: new TenantDb(sql, T), caller };
    const r = await mcpAnswer(c, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "propose_invoice_payment", arguments: { invoice_id: "AP-0001" } } }), new Headers()) as { body: { result: { structuredContent: Record<string, unknown> } } };
    expect(seen).toEqual([{ channel: "mcp", key_id: "k_agent42" }]);
    expect(r.body.result.structuredContent).toMatchObject({ proposal: { id: "P-0042" }, paid: false });
    expect(r.body.result.structuredContent).not.toHaveProperty("requested_by");
  });

  it("is written on the proposal's own row in the company's ledger, and only for a proposal that exists", () => {
    const db = openDb(":memory:");
    recordRequestedBy(db, "P-0042", "AP-0001", { channel: "mcp", key_id: "k_agent42" });
    const row = db.prepare("SELECT actor, subject, payload_json FROM audit_log WHERE event = ?").get(PROPOSAL_REQUESTED) as { actor: string; subject: string; payload_json: string };
    expect(row).toMatchObject({ subject: "P-0042" });
    expect(JSON.parse(row.payload_json)).toEqual({ proposal_id: "P-0042", invoice_id: "AP-0001", channel: "mcp", key_id: "k_agent42" });
    // Nothing without a channel (the CFO's own Pay in the console), and a key id that is not one is refused.
    recordRequestedBy(db, "P-0043", "AP-0002", undefined);
    expect((db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ?").get(PROPOSAL_REQUESTED) as { n: number }).n).toBe(1);
    expect(() => recordRequestedBy(db, "P-0044", "AP-0003", { channel: "mcp", key_id: "k agent; drop" })).toThrow(/key id/);
  });
});

// 2 Dec (money-path review, should-fix 6): the key id was written after the proposal ran, outside its transaction, so a
// principal that is not a key id threw after the proposal was filed (and, within the limit to pay alone, possibly paid).
// Now the engine checks it before anything is planned, and writes proposal.requested in the proposal's own transaction.
describe("the key id is checked before proposing, and written with the proposal", () => {
  function memoryDocs(): DocStore {
    const kept = new Map<string, Buffer>();
    return { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (path) => kept.get(path)! };
  }
  async function engine() {
    const db = openDb(":memory:");
    useDocStore(db, memoryDocs());
    const store = { text: null as string | null, load() { return this.text; }, save(text: string) { this.text = text; } };
    const bank = standInBank(store);
    const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: "engine.test", origin: "https://engine.test" }, company: { name: "Key Co", lang: "en" }, vault: null, feed: null });
    await host.seed();
    const up = await host.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" });
    return { db, host, invoiceId: up.invoice!.id };
  }
  const n = (db: DB, sql: string) => (db.prepare(sql).get() as { n: number }).n;

  it("refused: a requesting key id that is not one files nothing, plans nothing, and says why", async () => {
    const { db, host, invoiceId } = await engine();
    const rows = n(db, "SELECT COUNT(*) AS n FROM audit_log");
    const out = await host.propose(invoiceId, { channel: "mcp", key_id: "k agent; drop" });
    expect(out).toEqual({ ok: false, reason: expect.stringMatching(/key id/) as string });
    expect(n(db, "SELECT COUNT(*) AS n FROM proposals")).toBe(0);
    expect(n(db, `SELECT COUNT(*) AS n FROM audit_log WHERE event = '${PROPOSAL_REQUESTED}'`)).toBe(0);
    expect(n(db, "SELECT COUNT(*) AS n FROM audit_log")).toBe(rows);
  });

  it("a valid one: the proposal.requested row is written in the proposal's own transaction, right after proposal.created", async () => {
    const { db, host, invoiceId } = await engine();
    const out = await host.propose(invoiceId, { channel: "mcp", key_id: "k_agent42" });
    if (!out.ok) throw new Error(out.reason);
    const created = db.prepare("SELECT seq FROM audit_log WHERE event = 'proposal.created' AND subject = ?").get(out.proposal.id) as { seq: number };
    const requested = db.prepare("SELECT seq, payload_json FROM audit_log WHERE event = ? AND subject = ?").get(PROPOSAL_REQUESTED, out.proposal.id) as { seq: number; payload_json: string };
    expect(requested.seq).toBe(created.seq + 1);
    expect(JSON.parse(requested.payload_json)).toEqual({ proposal_id: out.proposal.id, invoice_id: invoiceId, channel: "mcp", key_id: "k_agent42" });
    // Once: the CFO's own Pay in the console (no channel) writes none.
    expect(n(db, `SELECT COUNT(*) AS n FROM audit_log WHERE event = '${PROPOSAL_REQUESTED}'`)).toBe(1);
  });

  it("the console's own Pay (no channel) files the proposal with no proposal.requested row", async () => {
    const { db, host, invoiceId } = await engine();
    expect((await host.propose(invoiceId)).ok).toBe(true);
    expect(n(db, `SELECT COUNT(*) AS n FROM audit_log WHERE event = '${PROPOSAL_REQUESTED}'`)).toBe(0);
  });
});
