// Purser's own agreement with each subprocessor the data processing agreement names (24 Dec 2026;
// docs/pilot/agreement-gate.md): who it is with, which document, its date and who read it. The agreement gate
// (./pilotAgreement.ts) takes in no invoice of any company's own while one that an invoice can reach is missing. It says what a person recorded,
// never that an agreement is sufficient. One row per provider for the whole cloud; no company's data is in it.
import { z } from "zod";
import REGISTER from "../../docs/compliance/third-parties.json" with { type: "json" };
import { DPA_SUBPROCESSORS, GATE_SUBPROCESSORS, SUBPROCESSORS } from "../../src/compliance/dpaSubprocessors.js";
import { PilotRefused } from "./pilot.js";
import type { Sql } from "./store.js";

const oneLine = (max: number) => z.string().trim().min(2).max(max).regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u, "plain text on one line");
export const SubprocessorAgreementBody = z.object({
  /** The company Purser has the agreement with, as the document names it. */
  counterparty: oneLine(160),
  /** Which document: its title and version, or the link where it stands. */
  document: oneLine(400),
  /** The day it was signed or accepted. */
  agreed_on: z.string().date("the day it was agreed, YYYY-MM-DD"),
  /** The person who read it for Purser. */
  read_by: oneLine(120),
  /** The person's checkbox: "This agreement is in place and was read". */
  confirmed: z.literal(true),
}).strict();
export type SubprocessorAgreementBody = z.infer<typeof SubprocessorAgreementBody>;
export interface SubprocessorAgreement { counterparty: string; document: string; agreed_on: string; read_by: string; recorded_by: string; recorded_at: string; withdrawn_at: string | null; withdrawn_by: string | null }

const NAMES = new Map((REGISTER.providers as { id: string; name: string }[]).map((p) => [p.id, p.name]));
/** A provider's name as the annex prints it. */
export const providerName = (id: string): string => NAMES.get(id) ?? id;
/** The annex's providers, and Claude's second route, which a deployment can switch on and the annex does not name. */
const RECORDED: readonly string[] = [...DPA_SUBPROCESSORS, "aws-bedrock"];
const COLUMNS = "provider, counterparty, document, agreed_on, read_by, recorded_by, recorded_at, withdrawn_at, withdrawn_by";

/** Which of these providers, and of the annex's that an invoice can reach, have no agreement on record that stands, in the annex's order. A table that cannot be read is thrown, never read as complete. */
export async function missingAgreements(sql: Sql, touching: readonly string[] = []): Promise<string[]> {
  const have = new Set((await sql.all<{ provider: string }>("SELECT provider FROM subprocessor_agreements WHERE withdrawn_at IS NULL")).map((r) => r.provider));
  return [...new Set<string>([...GATE_SUBPROCESSORS, ...touching])].filter((id) => !have.has(id));
}

/** For the platform admin: every provider with its record, in words what is missing, and whether the gate asks for it and why. `switchedOn`: services outside the annex that this deployment uses. `missing` counts the ones the gate asks for. */
export async function subprocessorAgreements(sql: Sql, switchedOn: readonly string[]): Promise<{ items: { id: string; name: string; in_annex: boolean; needed: boolean; why: string | null; missing: string | null; agreement: SubprocessorAgreement | null }[]; missing: number }> {
  const rows = new Map((await sql.all<SubprocessorAgreement & { provider: string }>(`SELECT ${COLUMNS} FROM subprocessor_agreements`)).map(({ provider, ...r }) => [provider, r]));
  const items = RECORDED.map((id) => {
    const agreement = rows.get(id) ?? null, name = providerName(id);
    const missing = !agreement ? `No agreement with ${name} is on record: with whom, which document, its date and who read it.` : agreement.withdrawn_at ? `The agreement with ${name} was withdrawn on ${agreement.withdrawn_at.slice(0, 10)}: record the one that applies now.` : null;
    return { id, name, in_annex: DPA_SUBPROCESSORS.includes(id), needed: GATE_SUBPROCESSORS.includes(id) || switchedOn.includes(id), why: (SUBPROCESSORS as Record<string, { why: string }>)[id]?.why ?? null, missing, agreement };
  });
  return { items, missing: items.filter((x) => x.needed && x.missing).length };
}

const known = (id: string): boolean => RECORDED.includes(id);

/** Records (or replaces) one provider's agreement; null for a provider the annex does not name. */
export async function recordSubprocessorAgreement(sql: Sql, id: string, b: SubprocessorAgreementBody, by: string, now: Date): Promise<SubprocessorAgreement | null> {
  if (!known(id)) return null;
  // Two hours ahead of UTC, as for the pilot agreement: just after midnight in the Netherlands today is not tomorrow.
  if (b.agreed_on > new Date(now.getTime() + 2 * 3_600_000).toISOString().slice(0, 10)) throw new PilotRefused(400, "agreement_day", "the day it was agreed is still to come; nothing was recorded");
  const r: SubprocessorAgreement = { counterparty: b.counterparty, document: b.document, agreed_on: b.agreed_on, read_by: b.read_by, recorded_by: by, recorded_at: now.toISOString(), withdrawn_at: null, withdrawn_by: null };
  await sql.run("INSERT OR REPLACE INTO subprocessor_agreements (provider, counterparty, document, agreed_on, read_by, recorded_by, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, r.counterparty, r.document, r.agreed_on, r.read_by, r.recorded_by, r.recorded_at]);
  return r;
}

/** One that ended: marked, not deleted; a new record for the same provider takes its place, and the platform log keeps both moments. It closes the gate for every company until a new one is recorded. Null: none on record. */
export async function withdrawSubprocessorAgreement(sql: Sql, id: string, by: string, now: Date): Promise<SubprocessorAgreement | null> {
  if (!known(id)) return null;
  await sql.run("UPDATE subprocessor_agreements SET withdrawn_at = ?, withdrawn_by = ? WHERE provider = ? AND withdrawn_at IS NULL", [now.toISOString(), by, id]);
  return sql.first<SubprocessorAgreement>(`SELECT ${COLUMNS.replace("provider, ", "")} FROM subprocessor_agreements WHERE provider = ?`, [id]);
}
