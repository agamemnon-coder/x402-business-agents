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

export interface BuiltOnRow { name: "Airwallex" | "Alta" | "Visa" | "T:0" | "Claude"; href: string; what: string; proof: string; award: string; rec: string; scene: RailFacts | null }
const award = (name: string): string => AWARDS.awards.find((a) => a === name) ?? "";

export function builtOnRows(run: AgentRun = agentRun(), vic: Vic3Record | null = vic3Run(), readback?: ReturnType<typeof transferReadback>, t0?: ReadBackRecord | null): BuiltOnRow[] {
  const rows: BuiltOnRow[] = [];
  const a = airwallexRail(run.record, readback), m = altaRail(run), l = t0Rail(t0);
  if (a) rows.push({ name: "Airwallex", href: "/airwallex", what: "The bank account it pays from.", proof: `You sign ${a.currency} ${a.amount}. The same fingerprint stands in Airwallex's own record of the payment, in its sandbox.`, award: award("Founder's Award"), rec: a.rec, scene: a });
  if (m) rows.push({ name: "Alta", href: "/alta", what: "Limits an agent can't talk its way around.", proof: `This agent may spend ${m.limit} ${m.unit}, a test dollar, per purchase. The one of ${m.refused} ${m.unit} was refused on Alta's own test network.`, award: award("Alta Award"), rec: m.rec, scene: m });
  // F1 and F2 of the newest live run: the same card credential for another amount, and a second time.
  const by = (step: string, code: string) => vic?.purchases.some((p) => p.step === step && p.outcome?.status === "refused" && p.outcome.code === code);
  const v = by("F1", "PURSER_CREDENTIAL_AMOUNT_MISMATCH") && by("F2", "PURSER_CREDENTIAL_ALREADY_USED") ? visaRail(vic) : null;
  if (v) rows.push({ name: "Visa", href: "/visa", what: "A card for one purchase.", proof: `A test card ending in ${v.last4}, for one purchase of ${v.currency} ${v.amount} in the sandbox. Used again, Purser refused it.`, award: award("Visa Award"), rec: v.rec, scene: v });
  if (l) rows.push({ name: "T:0", href: "/books", what: "The ledger it books into.", proof: `A paid bill becomes two equal sides, here ${l.currency} ${l.amount}. ${l.entries} entries went into T:0's sandbox and came back the same, so ${l.month} can close.`, award: "", rec: l.rec, scene: l });
  rows.push({ name: "Claude", href: "/claude", what: "Reads invoices and proposes payments.", proof: "Claude can't approve one. Above your limit, only you can.", award: "", rec: CLAUDE_RECORD, scene: null });
  return rows;
}
