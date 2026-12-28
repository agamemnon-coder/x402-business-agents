// A made-up company with known records for the end report (cloud/src/endReport.ts): each invoice with its times, its document,
// what Claude used on it and how it ended, as the engine's feed writes the rows. The test counts them by hand.
import { createHash } from "node:crypto";
import type { TestCloud, TestTenant } from "./cloud.js";

export interface EndBill {
  id: string; supplier: string; cents: number; currency?: string; own?: boolean;
  end: "alone" | "signed" | "stopped" | "waiting" | "credit" | "ready";
  /** Seconds from its arrival: checked, asked to pay, decided, begun, paid. `checked` null: no duration on record. */
  checked: number | null; asked?: number; decided?: number; begun?: number; paid?: number;
  /** The duration stands in ap.received itself, and claude_reads says something else. */ inLog?: boolean;
  /** Claude's calls: what for, tokens in and out, millionths of a dollar, milliseconds, and when (seconds from its arrival). */
  calls?: { what: "read" | "classify" | "check" | "code" | "pay"; input: number; output: number; micros: number; ms: number; at: number }[];
  finding?: { code: string; level: string; signals?: { code: string; asked?: string; on_file?: string }[] };
}
export const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const dec = (c: number) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`;

/** Writes the rows of these invoices, five minutes apart from `from` on. */
export async function endFirm(c: TestCloud, t: TestTenant, bills: readonly EndBill[], from = "2026-12-28T09:00:00.000Z"): Promise<void> {
  const { sql } = c.env, T = t.id;
  let seq = ((await sql.first<{ n: number }>("SELECT COALESCE(MAX(seq), 0) AS n FROM audit_rows WHERE tenant_id = ?", [T]))?.n ?? 0) + 1000;
  const audit = (ts: string, event: string, subject: string, payload: unknown, actor = "system") => sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [T, seq++, ts, actor, event, subject, JSON.stringify(payload), sha(`${seq}-`), sha(`${seq}`)]);
  for (const [i, b] of bills.entries()) {
    const came = Date.parse(from) + i * 300_000, at = (s: number) => new Date(came + s * 1000).toISOString(), doc = sha(`${T}/${b.id}`), d16 = doc.slice(0, 16), prop = `P-${1000 + i}`, terms = sha(prop);
    await audit(at(0), "ap.received", b.id, { doc_sha256: doc, status: "x", ...(b.inLog && b.checked !== null ? { ms: b.checked * 1000, doc: d16 } : {}) });
    if (b.checked !== null) await sql.run("INSERT INTO claude_reads (tenant_id, doc, reader, reason, started_at, ms, practice) VALUES (?, ?, 'claude', NULL, ?, ?, ?)", [T, d16, at(0), b.inLog ? 999_000 : b.checked * 1000, b.own ? 0 : 1]);
    for (const x of b.calls ?? []) {
      const usage = { input: x.input, output: x.output, cache_read: 0, cache_write: 0 }, subject = x.what === "code" || x.what === "pay" ? `ap.${x.what}.${b.id}` : x.what === "check" ? `ap.check.${d16}` : `ap.${x.what}:${d16}`;
      if (x.what === "read" || x.what === "classify") await audit(at(x.at), "claude.read", subject, { model: "claude-haiku-5-5", usage, latency_ms: x.ms, cost_usd_micros: x.micros }, "treasury");
      else await audit(at(x.at), "agent.run", subject, { agent: x.what, model: "claude-sonnet-5-5", tokens: usage, latency_ms: x.ms, cost_usd_micros: x.micros, claude_calls: [{}, {}] }, "payer");
    }
    const body: Record<string, unknown> = { id: b.id, issue_date: "2026-12-20", due_date: "2027-01-20", findings: b.finding ? [{ detail: "made up", ...b.finding }] : [], ...(b.end === "credit" ? { doc_kind: "credit_note" } : {}) };
    if (b.end === "alone" || b.end === "signed") {
      const [asked, decided, begun, paid] = [b.asked ?? 0, b.decided ?? 0, b.begun ?? b.decided ?? 0, b.paid ?? 0].map(at) as [string, string, string, string], code = b.end === "alone";
      await audit(asked, "proposal.created", prop, { kind: "invoice_payment", terms_sha256: terms }, "treasury");
      await audit(decided, code ? "proposal.within_limit" : "proposal.approved", prop, code ? { limit: "EUR 500.00", method: "policy" } : { approver: "T. Tester", method: "passkey" }, code ? "system" : "human");
      await audit(begun, "proposal.executing", prop, { terms_sha256: terms });
      await audit(paid, "payment.rationale", prop, { proposal_id: prop, outcome: "executed", approval: { at: decided, by: code ? "Purser's code" : "T. Tester", decision: "APPROVED", method: code ? "policy" : "passkey", terms_sha256: terms } });
      Object.assign(body, { proposal_id: prop, paid_at: paid });
    }
    const status = { alone: "paid", signed: "paid", stopped: "blocked", waiting: "needs_vendor", credit: "needs_review", ready: "ready" }[b.end], json = JSON.stringify({ ...body, status });
    await sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, '2027-01-20', ?, ?, ?, ?, ?, ?, 1, ?, ?)", [T, b.id, b.supplier, `F-${100 + i}`, b.currency ?? "EUR", dec(b.cents), status, doc, at(0), at(0), json, sha(json)]);
    if (!b.own) await sql.run("INSERT INTO sandbox_generated (tenant_id, invoice_id, scenario, fraud, doc, at) VALUES (?, ?, 'clean', 0, ?, ?)", [T, b.id, d16, at(0)]);
  }
}

const CHANGED = { code: "bank_details_changed", level: "block", signals: [{ code: "bank_details_changed", asked: "IBAN ...4931 (DE)", on_file: "IBAN ...2051" }] };
/** Five practice invoices, as after the first steps. */
export const FIVE: readonly EndBill[] = [
  { id: "AP-1", supplier: "Bergtex Textil GmbH", cents: 24_000, end: "alone", checked: 5, asked: 20, decided: 20.2, paid: 20.8, inLog: true, calls: [{ what: "classify", input: 900, output: 40, micros: 110, ms: 1_300, at: 1.3 }, { what: "read", input: 2_000, output: 300, micros: 350, ms: 1_900, at: 2 }, { what: "check", input: 3_000, output: 200, micros: 8_000, ms: 2_400, at: 4.5 }, { what: "pay", input: 1_000, output: 100, micros: 3_000, ms: 3_000, at: 19 }] },
  { id: "AP-2", supplier: "Kantoorhuis Oostbeek", cents: 12_500, end: "alone", checked: 4, asked: 10, decided: 10, paid: 10.5, calls: [{ what: "read", input: 1_800, output: 280, micros: 320, ms: 1_700, at: 1.8 }] },
  { id: "AP-3", supplier: "Velgenwerk Lindau GmbH", cents: 684_000, end: "signed", checked: 7, asked: 30, decided: 90, begun: 91, paid: 92, calls: [{ what: "read", input: 2_200, output: 310, micros: 380, ms: 2_100, at: 2.2 }] },
  { id: "AP-4", supplier: "Norrvik Cykel AB", cents: 431_000, end: "stopped", checked: 6, finding: CHANGED, calls: [{ what: "read", input: 2_100, output: 290, micros: 360, ms: 2_000, at: 2.1 }] },
  { id: "AP-5", supplier: "Schoonmaak Helderglas", cents: 9_900, currency: "GBP", end: "alone", checked: null, asked: 8, decided: 8, paid: 9 },
];
/** As many as somebody made who kept going: the five, over and over, with a few of their own. */
export const many = (n: number): EndBill[] => Array.from({ length: n }, (_, i) => { const b = FIVE[i % 5]!; return { ...b, id: `AP-${i + 1}`, cents: b.cents + i * 137, own: i % 11 === 10, checked: b.checked === null ? null : b.checked + (i % 7) * .4 }; });
