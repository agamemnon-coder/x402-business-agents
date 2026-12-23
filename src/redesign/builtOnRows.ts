// "Built on names you know" (Home, 21 Dec 2026): Airwallex, Alta, Visa, T:0 and Claude, one line each, and since 22 Dec
// a small scene for the four that keep a record of their own (railFacts.ts, src/ui/railScenes.ts). A line stands only while
// a committed record shows it: each reads the record it rests on, and a name whose record no longer says so drops out,
// its scene with it. "Built on", never "partner": nobody here endorses Purser. Everything ran in a sandbox or on a test
// network.
import type { ReadBackRecord } from "../accounting/t0Readback.js";
import type { transferReadback } from "./airwallexProof.js";
import { AWARDS } from "./awards.js";
import { airwallexRail, altaRail, t0Rail, visaRail, type RailFacts } from "./railFacts.js";
import { agentRun, type AgentRun } from "./run.js";
import { vic3Run, type Vic3Record } from "./vic3Run.js";

/** What each model role may do: it reads and proposes; no tool approves or pays (CLAUDE.md, invariant 1). */
export const CLAUDE_RECORD = "src/ap/payerCore.ts";

export interface BuiltOnRow { name: "Airwallex" | "Alta" | "Visa" | "T:0" | "Claude"; href: string; proof: string; award: string; rec: string; scene: RailFacts | null }
const award = (name: string): string => AWARDS.awards.find((a) => a === name) ?? "";

export function builtOnRows(run: AgentRun = agentRun(), vic: Vic3Record | null = vic3Run(), readback?: ReturnType<typeof transferReadback>, t0?: ReadBackRecord | null): BuiltOnRow[] {
  const rows: BuiltOnRow[] = [];
  const a = airwallexRail(run.record, readback), m = altaRail(run), l = t0Rail(t0);
  if (a) rows.push({ name: "Airwallex", href: "/airwallex", proof: `You sign ${a.currency} ${a.amount}. Airwallex's own record shows the same fingerprint, in its sandbox.`, award: award("Founder's Award"), rec: a.rec, scene: a });
  if (m) rows.push({ name: "Alta", href: "/alta", proof: `This agent may spend ${m.limit} ${m.unit} per purchase. Alta's test network refused ${m.refused} ${m.unit}.`, award: award("Alta Award"), rec: m.rec, scene: m });
  // F1 and F2 of the newest live run: the same card credential for another amount, and a second time.
  const by = (step: string, code: string) => vic?.purchases.some((p) => p.step === step && p.outcome?.status === "refused" && p.outcome.code === code);
  const v = by("F1", "PURSER_CREDENTIAL_AMOUNT_MISMATCH") && by("F2", "PURSER_CREDENTIAL_ALREADY_USED") ? visaRail(vic) : null;
  if (v) rows.push({ name: "Visa", href: "/visa", proof: `A test card for one purchase of ${v.currency} ${v.amount}. Used again, Purser refused it.`, award: award("Visa Award"), rec: v.rec, scene: v });
  if (l) rows.push({ name: "T:0", href: "/books", proof: `${l.entries} entries went into T:0's sandbox and came back the same.`, award: "", rec: l.rec, scene: l });
  rows.push({ name: "Claude", href: "/claude", proof: "Reads invoices and proposes payments. It can't approve one.", award: "", rec: CLAUDE_RECORD, scene: null });
  return rows;
}
