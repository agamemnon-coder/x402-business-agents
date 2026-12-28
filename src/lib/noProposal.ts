// The reasons the CFO reads when the Payer agent ran and proposed nothing, or the Checker ran and decided nothing (src/ap/pay.ts payAlone). Fixed words, in one
// place: what the agent itself said is data and never part of it.
export const NO_PROPOSAL = "The agent did not propose this payment. You decide.";
export const NO_DECISION = "The checking agent gave no clear answer. You decide.";
/** Both, with the suffix of their line on the pages (cs.eng.ev.ap.alone_declined_<suffix>). */
export const SILENT_AGENT: Readonly<Record<string, "payer" | "checker">> = { [NO_PROPOSAL]: "payer", [NO_DECISION]: "checker" };
