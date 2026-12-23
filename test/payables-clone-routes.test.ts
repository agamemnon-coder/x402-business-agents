// The payables page's actions for a possible invoice clone and a Verification of Payee "no match" (round 7, third review
// F2 and F5; src/servers/payables.ts). Refusals first: rejecting an invoice that ends a hold on another supplier's
// invoice without a person and the code shown in the terminal is refused and the hold stays; releasing a pair, and
// asking the payee's bank again, without the code are refused and change nothing. Then, with the person and the code:
// the hold ends (the signed payment is closed, the CFO signs again), the pair is released, the bank is asked again.
// Offline: the fake Airwallex, the fake Verification of Payee bank.
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { payApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { decide } from "../src/policy/approvals.js";
import { openCloneHolds } from "../src/policy/cloneHold.js";
import { runVop, VOP_KEY } from "../src/policy/vop.js";
import { payablesApp } from "../src/servers/payables.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";
import { FakeVop } from "./fakes/vop.js";

const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const NOW = new Date();
const CLONE = EN.replace("Bergtex Textil GmbH\nTextilweg 4, 72760 Reutlingen\nVAT ID: DE123456789", "Weber Textilhandel GmbH\nMarktplatz 1, 10115 Berlin").replace("IBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX", "IBAN: DE02 1203 0000 0000 2020 51\nBIC: BYLADEM1001");
const ON_FILE = "DE89370400440532013000";

let dir: string;
let db: DB;
let awx: FakeAirwallex;
let base: string;
let close: () => void;
let notes: string[];
let bank: FakeVop;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ap-clone-routes-"));
  db = permitTypedApprovals(openDb(":memory:"));
  awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  notes = [];
  bank = new FakeVop({ [ON_FILE]: { holder: "Bergtex Textil GmbH" } });
  const server = payablesApp(db, { inbox: { dir, reader: parserOnly, now: () => NOW }, rail: awx, payeeNames: null, vop: bank, notify: (l) => notes.push(l) }).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", () => r()));
  close = () => server.close();
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => { close?.(); rmSync(dir, { recursive: true, force: true }); });

const token = async () => /<meta name="csrf" content="([^"]+)">/.exec(await (await fetch(base + "/")).text())?.[1] ?? "";
function raw(path: string, body: Buffer | string, headers: Record<string, string>): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = request(base + path, { method: "POST", headers: { "content-length": String(Buffer.byteLength(body)), ...headers } }, (r) => {
      let text = "";
      r.setEncoding("utf8").on("data", (c: string) => (text += c)).on("end", () => resolve({ status: r.statusCode ?? 0, json: text ? JSON.parse(text) as Record<string, unknown> : {} }));
    });
    req.on("error", reject);
    req.end(body);
  });
}
const post = async (path: string, body?: unknown) =>
  raw(path, body === undefined ? "" : JSON.stringify(body), { "x-csrf": await token(), origin: base, ...(body === undefined ? {} : { "content-type": "application/json" }) });
const upload = async (text: string, filename: string) => {
  const r = await raw("/api/payables/documents", await pdfOf(text), { "content-type": "application/octet-stream", "x-filename": filename, "x-csrf": await token(), origin: base });
  return String(((r.json.results as { invoice?: { id: string } }[] | undefined)?.[0]?.invoice?.id) ?? (r.json.invoice as { id?: string } | undefined)?.id ?? "");
};
const lastCode = () => /is (\d{6,})\./.exec(notes.at(-1) ?? "")?.[1] ?? "";

/** Bergtex's invoice filed and signed; then a clone arrives: the signed payment is held. */
async function heldSigned(): Promise<{ genuine: string; clone: string; proposal: string }> {
  const genuine = await upload(EN, "bergtex.pdf");
  const out = await payApInvoice(db, awx, genuine, NOW);
  if (out.kind !== "proposed") throw new Error(out.reason);
  const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(out.proposal.proposal_id) as { terms_sha256: string };
  decide(db, { proposalId: out.proposal.proposal_id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, NOW);
  const clone = await upload(CLONE, "weber.pdf");
  return { genuine, clone, proposal: out.proposal.proposal_id };
}

describe("rejecting an invoice that ends a hold", () => {
  it("is refused without the code shown in the terminal, and the hold stays", async () => {
    const { genuine, clone } = await heldSigned();
    expect(clone).toMatch(/^AP-/);
    expect(openCloneHolds(db, genuine)).toHaveLength(1);
    const r = await post(`/api/payables/invoices/${clone}/reject`, { reason: "a copy", by: "max" });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(openCloneHolds(db, genuine)).toHaveLength(1);
    expect(apInvoice(db, clone)!.status).not.toBe("rejected");
  });

  it("with a person and the code: the hold ends and the signed payment is closed for the CFO to sign again", async () => {
    const { genuine, clone, proposal } = await heldSigned();
    expect((await post(`/api/payables/invoices/${clone}/reject-code`)).status).toBe(200);
    const r = await post(`/api/payables/invoices/${clone}/reject`, { reason: "a copy under another name", by: "max", code: lastCode() });
    expect(r.status).toBe(200);
    expect(openCloneHolds(db, genuine)).toEqual([]);
    expect((db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(proposal) as { status: string }).status).toBe("NEEDS_REAPPROVAL");
  });
});

describe("releasing a pair as two genuine suppliers", () => {
  it("is refused without the code; with it, the pair is released", async () => {
    const { genuine, clone } = await heldSigned();
    expect((await post(`/api/payables/invoices/${genuine}/release-copy`, { other: clone, by: "max", note: "called both suppliers on our contract numbers" })).status).toBeGreaterThanOrEqual(400);
    expect(openCloneHolds(db, genuine)).toHaveLength(1);
    await post(`/api/payables/invoices/${genuine}/release-copy-code`);
    const r = await post(`/api/payables/invoices/${genuine}/release-copy`, { other: clone, by: "max", note: "called both suppliers on our contract numbers", code: lastCode() });
    expect(r.status).toBe(200);
    expect(openCloneHolds(db, genuine)).toEqual([]);
  });
});

describe("asking the payee's bank again after a no match", () => {
  it("is refused without the code and asks nothing; with it, a person's question is recorded", async () => {
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'on', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(VOP_KEY, NOW.toISOString());
    const ben = (db.prepare("SELECT beneficiary_id FROM beneficiaries WHERE iban_sha256 = ?").get(ibanSha(ON_FILE)) as { beneficiary_id: string }).beneficiary_id;
    await runVop(db, new FakeVop({ [ON_FILE]: { holder: "Jan Kowalski" } }), { vendor: "Bergtex Textil GmbH", iban: ON_FILE, beneficiaryId: ben }, "treasury", NOW);
    expect((await post(`/api/payables/payees/${ben}/ask-bank`, { iban: ON_FILE, by: "max" })).status).toBeGreaterThanOrEqual(400);
    expect(bank.asked).toEqual([]);
    await post(`/api/payables/payees/${ben}/ask-bank-code`);
    const r = await post(`/api/payables/payees/${ben}/ask-bank`, { iban: ON_FILE, by: "max", code: lastCode() });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ result: "match" });
    expect(bank.asked).toHaveLength(1);
  });
});
