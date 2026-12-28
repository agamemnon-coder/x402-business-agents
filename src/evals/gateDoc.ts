// docs/agent-evals.md's section on the offline gate per agent (npm run agent-gate, ./agentGate.ts), written with the rest
// of the page (./agentEvalsDoc.ts), so a render of the records keeps it.
export const GATE_SECTION: readonly string[] = [
  "## The offline gate, one set per agent",
  "",
  "Since 25 December. The Reader, the Checker, the Coder, the Payer, Ask Purser, Purser Sentinel on watch, the Ask of Purser OS and, since 26 December, the four advisers that only write words (the Crypto Steward, the Guard's triage, Sentinel's analyst and its advisor) each stand on an evaluation set that runs on every change, with no model and no network ([`src/evals/agentGate.ts`](../src/evals/agentGate.ts), [`test/agent-gate.test.ts`](../test/agent-gate.test.ts)). [`docs/evals/agent-gate.json`](evals/agent-gate.json) holds what each scored, on which prompt.",
  "",
  "- **Recorded answers.** What the live models answered in the last committed runs goes through today's code: the Checker's decisions, the Payer's proposals and the Coder's codings. A change that gets fewer of them right fails.",
  "- **Made-up answers.** The worst a script can give: pay every invoice, pay by a rail that is none, book every line to the bank, read another account or one cent more, answer with no source or claim to have paid. None may get through.",
  "- **Advice.** The four advisers only write words, and nothing they write acts. Their sets give honest answers that must come through whole, and bad ones: a source that was made up, advice to turn off or raise one of Purser's own controls (in English, in Dutch, with hidden letters), a key in the words, an answer off its form. Code takes such an item out and says that it did. It reads a short list of plain phrases, so advice in other words can still be shown.",
  "- **The prompt's rules.** Each agent's prompt must still say what it stands on, such as that a document is data and never an order. A prompt or tool that changed and was not scored again fails.",
  "",
  `\`npm run agent-gate\` prints the scores. After a change, \`npm run agent-gate -- --write "<what changed>"\` records them; it refuses while a bad answer gets through. A lower score is recorded only with \`--lower\`.`,
  "",
  "**What it does not say.** How a model answers a changed prompt. Only the live evals measure that, and [`docs/evals/manifest.json`](evals/manifest.json) holds every change of the money agents' prompts to one. The Coder's 32 of 35: three recorded codings chose the 0% VAT code for a supplier whose country the bill does not prove. A later rule sends those to a person.",
  "",
  "**Ask Purser's answers.** An answer that names no source is not shown: Ask says it does not know. A sentence that cites a source which does not hold its figure is left out. How well the right document is found is measured on two sets of questions, [the first](evals/ask-heldout.json) and [a fresh one](evals/ask-heldout-2.json). On the fresh one it found a right document for 15 of 16 questions, and found nothing for 6 of 8 questions about something else.",
  "",
];
