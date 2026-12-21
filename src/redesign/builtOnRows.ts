// "Built on names you know" (Home, 21 Dec 2026): Airwallex, Alta, Visa and Claude, one line each. A line stands only while
// a committed record shows it: each reads the record it rests on, and a name whose record no longer says so drops out.
// "Built on", never "partner": nobody here endorses Purser. Everything ran in a sandbox or on a test network.
import { readFileSync } from "node:fs";
import { AWARDS } from "./awards.js";
import { metalStory } from "./metalStory.js";
import { agentRun, type AgentRun } from "./run.js";
import { VIC3_RUN_FILE, vic3Run, type Vic3Record } from "./vic3Run.js";

/** The main run's EUR 240 transfer, read back from Airwallex's sandbox: its metadata holds the hash the CFO signed. */
export const AIRWALLEX_HASH_RECORD = "docs/runs/airwallex-transfer-approval-2026-11-06.json";
/** What each model role may do: it reads and proposes; no tool approves or pays (CLAUDE.md, invariant 1). */
export const CLAUDE_RECORD = "src/ap/payerCore.ts";

export interface BuiltOnRow { name: "Airwallex" | "Alta" | "Visa" | "Claude"; href: string; what: string; proof: string; award: string; rec: string }
const award = (name: string): string => AWARDS.awards.find((a) => a === name) ?? "";

export function builtOnRows(run: AgentRun = agentRun(), vic: Vic3Record | null = vic3Run()): BuiltOnRow[] {
  const rows: BuiltOnRow[] = [];
  const t = (JSON.parse(readFileSync(new URL(`../../${AIRWALLEX_HASH_RECORD}`, import.meta.url), "utf8")) as { transfer?: { metadata?: { approval_sha256?: string } } }).transfer;
  if (/^[0-9a-f]{64}$/.test(t?.metadata?.approval_sha256 ?? "")) rows.push({ name: "Airwallex", href: "/airwallex", what: "The bank account it pays from.", proof: "The fingerprint you sign is stored in Airwallex's own record of the payment.", award: award("Founder's Award"), rec: AIRWALLEX_HASH_RECORD });
  const refused = metalStory(run.record).refusal;
  if (refused?.code === "mandate_cap_exceeded") rows.push({ name: "Alta", href: "/alta", what: "Limits an agent can't talk its way around.", proof: "Each agent's limit sits on the test network of Alta (formerly Metal). A purchase over it was refused there.", award: award("Alta Award"), rec: run.file });
  // F1 and F2 of the newest live run: the same card credential for another amount, and a second time.
  const by = (step: string, code: string) => vic?.purchases.some((p) => p.step === step && p.outcome?.status === "refused" && p.outcome.code === code);
  if (by("F1", "PURSER_CREDENTIAL_AMOUNT_MISMATCH") && by("F2", "PURSER_CREDENTIAL_ALREADY_USED")) rows.push({ name: "Visa", href: "/visa", what: "A card for one purchase.", proof: "Purser ties the card to one purchase. Used again, or for another amount, Purser refused it.", award: award("Visa Award"), rec: VIC3_RUN_FILE });
  rows.push({ name: "Claude", href: "/claude", what: "Reads invoices and proposes payments.", proof: "Claude can't approve one. Above your limit, only you can.", award: "", rec: CLAUDE_RECORD });
  return rows;
}
