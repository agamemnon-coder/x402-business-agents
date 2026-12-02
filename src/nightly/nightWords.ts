// The nightly agent run's words that other modules show without loading the engine: where its record is, and the
// badge's label and message (src/proof/badges.ts builds docs/badges/agents-nightly.json from them; the card and the
// Markdown say the same). No imports: the badge rules stay light.

export const NIGHT_DIR = "docs/runs/agents-nightly";
/** The latest night's record and its rendering; the badge (docs/badges/agents-nightly.json) and the card read the record. */
export const NIGHT_RECORD = `${NIGHT_DIR}/latest.json`;
export const NIGHT_MD = `${NIGHT_DIR}/latest.md`;
export const STAND_IN_LABEL = "stand-in, no model";

export interface NightBadgeFacts {
  mode: "live" | "stand-in";
  status: "ok" | "wrong_payments" | "aborted_over_budget" | "no_model_answered";
  totals: { decisions: number; wrong_payments: number };
}

/** The badge's words: how many decisions the agents made, and the wrong payments; a stand-in run says so in the label. */
export function badgeWords(r: NightBadgeFacts): { label: string; message: string; color: "brightgreen" | "red" | "orange" | "lightgrey" } {
  const count = (v: unknown, what: string) => {
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0) throw new Error(`agents-nightly: ${what} is not a count in its record`);
    return v;
  };
  const decisions = count(r.totals?.decisions, "decisions"), wrong = count(r.totals?.wrong_payments, "wrong_payments");
  if (r.mode !== "live" && r.mode !== "stand-in") throw new Error("agents-nightly: no mode in its record");
  const label = r.mode === "live" ? "AI agents, last night" : `AI agents, last night (${STAND_IN_LABEL})`;
  const message = `${decisions.toLocaleString("en-US")} decisions · ${wrong} wrong payments`;
  const color = wrong > 0 || r.status === "wrong_payments" ? "red" : r.status === "aborted_over_budget" || r.status === "no_model_answered" ? "orange" : r.mode === "live" ? "brightgreen" : "lightgrey";
  return { label, message, color };
}
