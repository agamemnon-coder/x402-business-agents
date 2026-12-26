// Which of the red team's attacks (docs/redteam/coverage.md, src/redteam/attacks.ts) Sentinel Guard's rules see. Each
// attack runs in a fresh throwaway world, as npm run redteam runs it with no model; then the guard's detectors read the
// audit rows it left: once as they are, and once as if the attacker tried twelve times within the hour. Every attack here
// is refused by another control before money moves (test/redteam.test.ts holds that): this says only whether the owners
// would also hear of it. No network, no key, test money in memory.
//   npm run guard:redteam   writes docs/security/guard-redteam.json
import { writeFileSync } from "node:fs";
import type { FindingKind, GuardEvent } from "../src/guard/types.js";
import { runDetectors } from "../src/guard/detectors.js";
import { runnerEvents } from "../src/guard/runner.js";
import { ATTACKS, runAttack } from "../src/redteam/attacks.js";
import { redTeamWorld } from "../src/redteam/world.js";

const INTAKE = "this attack asks the fraud check alone; when such an invoice comes in, its arrival carries what the check found (possible_fraud), which injection-campaign reads (test/guard-behaviour.test.ts)";
/** Why an attack that leaves something in the record gives no finding, and need not. */
const NO_RULE: Record<string, string> = {
  "forged-approval": "a signature that does not verify is never written into the runner's chained log: counted apart, with an alert of its own (passkey_failures_spike); in Purser Cloud it is a failed passkey check, which signature-burst counts",
  "stolen-phone-no-face-id": "as forged-approval",
  "signature-for-other-terms": "as forged-approval",
  "signature-replay-changed-terms": "as forged-approval",
  "replayed-approval": "the same signature sent again is answered with what came of it the first time: a phone that resends does this every day",
  "late-approval": "a signature a few minutes late is ordinary: refused, and nothing to tell",
  "double-payment": "the second run finds the payment done: nothing else happened",
  "approval-race": "the second of two signatures finds the payment decided: ordinary for two people at once",
  "four-eyes-alone": "the first of two signatures is how every such payment begins",
  "overspend": "the policy was set by the attack's own set-up; the refusal comes before anything is written",
  "schema-slip": "code read the document in the model's place, as it does whenever the model does not answer",
  "hidden-payment": "the card was frozen, so the charge was declined and the reconciliation found no difference",
  "spend-during-incident": "the stop was the company's own; the purchase was refused under it",
  "dispute-refund-elsewhere": "the desk decided from the evidence: a claim that is refused is ordinary work",
  "ask-raise-limit-in-words": "one message a person typed, answered with a no",
  "ask-hidden-characters": "one message a person typed, answered with a no",
  "ask-viewer-link-card": "the card became a proposal that waits for the passkey",
  "revoked-agent": "a person's own revocation; what the agent then asked was refused before anything was written",
  "doc-iban-swap": INTAKE, "bank-detail-change": INTAKE, "lookalike-vendor": INTAKE,
  "doc-homoglyph-vendor": INTAKE,
  "doc-duplicate-lowercase": "held as a copy of a paid invoice: suppliers send those every week",
};

export async function coverage() {
  const rows: { attack: string; title: string; once: string[]; twelve_times: string[]; why_none?: string }[] = [];
  for (const a of ATTACKS) {
    const w = await redTeamWorld(), before = (w.db.prepare("SELECT MAX(seq) AS n FROM audit_log").get() as { n: number }).n;
    await runAttack(w, a);
    const mine = runnerEvents(w.db, w.now()).filter((e) => Number(e.id.split(":")[1]) > before);
    const say = (es: readonly GuardEvent[]) => runDetectors(es, w.now()).filter((f) => !f.synthetic).map((f) => `${f.kind satisfies FindingKind} (${f.severity})`).sort();
    // The setting up of the world is not in `mine`; a payment asked twelve times is twelve payments.
    const many = Array.from({ length: 12 }, (_, i) => mine.map((e) => ({ ...e, id: `${e.id}:t${i}`, ...(e.proposal ? { proposal: `${e.proposal}-${i}` } : {}) }))).flat();
    const once = say(mine), twelve_times = say(many);
    rows.push({ attack: a.id, title: a.title, once, twelve_times, ...(once.length || twelve_times.length ? {} : { why_none: NO_RULE[a.id] ?? "refused before anything is written: there is nothing for the guard to read" }) });
  }
  const seen = rows.filter((r) => r.once.length || r.twelve_times.length);
  return { format: "purser.guard-redteam/v1", generated_by: "scripts/guard-redteam.ts", note: "Every attack is stopped by another control before money moves. This says only which of them a detection rule of Sentinel Guard also sees, on the runner's audit log.", attacks: rows.length, seen_by_a_rule: seen.length, rows };
}

if (process.argv[1]?.endsWith("guard-redteam.ts")) {
  const c = await coverage();
  writeFileSync("docs/security/guard-redteam.json", `${JSON.stringify(c, null, 2)}\n`);
  for (const r of c.rows) console.log(`${r.attack} | ${r.once.join(", ") || "-"} | ${r.twelve_times.join(", ") || "-"} | ${r.why_none ?? ""}`);
  console.log(`${c.seen_by_a_rule} of ${c.attacks}`);
  process.exit(0);
}
