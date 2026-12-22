// What the four small scenes show (22 Dec 2026, the owner: "show Airwallex, Alta and Visa cards with agents properly"):
// the facts, each read from the committed record the page's own rows already rest on, never typed. A scene is drawn only
// from facts that are all there; where a record no longer shows them this answers null, and the scene and its row on Home
// drop out together (builtOnRows.ts, test/rail-scenes.test.ts). src/ui/railScenes.ts draws them.
import { readFileSync } from "node:fs";
import { entriesOfRecord, recordedCloseCheck, T0_READBACK_FILE, type ReadBackRecord } from "../accounting/t0Readback.js";
import { agentRun, type AgentRun, type RunRecord } from "./run.js";
import { altaScene } from "./altaScene.js";
import { hashTravel, transferReadback } from "./airwallexProof.js";
import { cardScene } from "./visaCardScene.js";
import { VIC3_RUN_FILE, vic3Run } from "./vic3Run.js";

/** You signed; the same fingerprint stands in Airwallex's own record of the payment. */
export interface AirwallexRail { k: "airwallex"; amount: string; currency: string; /** The SHA-256 the CFO signed, and the one Airwallex returns: one value, since they are equal. */ sha: string; status: string; transfer: string; rec: string }
/** An agent's purchases against its limit on Alta's test network; the last one is over it and was refused there. */
export interface AltaRail { k: "alta"; agent: string; /** The most one purchase may cost (the mandate's per-payment cap). */ limit: string; /** What is counted: the test network's dollar. */ unit: string; paid: string[]; refused: string; tx: string; rec: string }
/** A card made for one purchase: paid once, and the second use refused by Purser before any call. */
export interface VisaRail { k: "visa"; amount: string; currency: string; last4: string; rec: string }
/** A paid bill as one journal entry in T:0, and the month's entries read back equal to Purser's books. */
export interface T0Rail { k: "t0"; bill: string; amount: string; currency: "USD"; debit: string; credit: string; entries: number; month: string; rec: string }
export type RailFacts = AirwallexRail | AltaRail | VisaRail | T0Rail;

export function airwallexRail(record: RunRecord = agentRun().record, readback = transferReadback()): AirwallexRail | null {
  const h = hashTravel(record, readback);
  if (!h || !h.match || h.method !== "passkey" || h.transferStatus !== "PAID") return null;
  return { k: "airwallex", amount: h.amount, currency: h.currency, sha: h.signed, status: "Paid", transfer: h.transferId, rec: h.file };
}

export function altaRail(run: AgentRun = agentRun()): AltaRail | null {
  const s = altaScene(run.record);
  // The unit as the record writes it beside the refused purchase; without one the scene would show bare numbers.
  const flow = (run.record as { snapshot?: { flows?: { unit?: string; proof?: { full?: string }; refused?: unknown }[] } }).snapshot?.flows?.find((f) => f.refused && f.proof?.full === s?.refused.tx), unit = flow?.unit?.replace(/^\*/, "");
  return s && unit ? { k: "alta", agent: s.agent, limit: s.cap, unit, paid: s.paid.map((p) => p.amount), refused: s.refused.amount, tx: s.refused.tx, rec: run.file } : null;
}

export function visaRail(raw: unknown = vic3Run()): VisaRail | null {
  const s = cardScene(raw), r = raw as { preflight?: { card?: string }; purchases?: { step: string; request?: { amount?: string; currency?: string } }[] } | null;
  const last4 = /•\s(\d{4})$/.exec(r?.preflight?.card ?? "")?.[1], again = r?.purchases?.find((p) => p.step === "F2")?.request;
  // The second use asked the very same amount: it was refused for being the second, not for being another sum.
  if (!s || !last4 || again?.amount !== s.paid.amount || again.currency !== s.paid.currency) return null;
  return { k: "visa", amount: s.paid.amount, currency: s.paid.currency, last4, rec: VIC3_RUN_FILE };
}

const t0Record = (): ReadBackRecord => JSON.parse(readFileSync(new URL(`../../${T0_READBACK_FILE}`, import.meta.url), "utf8")) as ReadBackRecord;
/** T:0's sandbox keeps its books in US dollars (docs/t0.md). The check runs again here, on the entries as they were read back. */
export function t0Rail(r: ReadBackRecord | null = t0Record()): T0Rail | null {
  if (!r) return null;
  const e = r.entries.find((x) => /^Invoice \S+$/.test(x.memo ?? "")), side = (s: "debit" | "credit") => e?.lines.filter((l) => l.side === s) ?? [], check = recordedCloseCheck(entriesOfRecord(r), r.close_check.month);
  const [d] = side("debit"), [c] = side("credit");
  if (!e || !d || !c || e.lines.length !== 2 || d.cents !== c.cents || d.cents !== e.debit_cents || !check.agrees || !r.close_check.agrees || r.close_check.matched !== r.entries.length || r.close_check.expected !== r.entries.length) return null;
  return { k: "t0", bill: e.memo!.slice("Invoice ".length), amount: (d.cents / 100).toFixed(2), currency: "USD", debit: d.account_name, credit: c.account_name, entries: r.entries.length, month: new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(new Date(`${r.close_check.month}-01T12:00:00Z`)), rec: T0_READBACK_FILE };
}
