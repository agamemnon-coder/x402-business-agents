// docs/exercise.md, written from the record (npm run azure:exercise -- --page): every figure on it is the record's.
import type { ExerciseRecord, Failure } from "./record.js";

const n = (v: number): string => v.toLocaleString("en-US"), whole = (v: number): string => n(Math.round(v)), mb = (v: number): string => (v < 0.1 ? "under 0.1 MB" : `${v} MB`);
const seconds = (ms: number): string => (ms < 950 ? `${Math.max(0.1, Math.round(ms / 100) / 10)} s` : `${Math.round(ms / 1000)} s`);
const span = (s: Failure["back_ms"]): string => (s ? (seconds(s.median) === seconds(s.most) ? seconds(s.median) : `${seconds(s.median)}, at most ${seconds(s.most)}`) : "it stayed up");
const total = (f: Failure["faults"]): number => Object.values(f).reduce((a, b) => a + b, 0);

/** What each run of it found, by hand: a record only knows its own run. */
const FOUND = [
  "**A bill could vanish.** The server died after it had kept a bill's file and before it had written the bill down. The company handed the same file in again, and Purser answered that it had that one already. It stood on no list, and nobody was told. Now the file is read when it comes in again (`src/engine/host.ts`, [test/upload-cut-off.test.ts](../test/upload-cut-off.test.ts)). Found and repaired on 30 December 2026.",
];

export function pageOf(r: ExerciseRecord): string {
  const by = new Map(r.failures.map((f) => [f.id, f])), broke = r.failures.filter((f) => f.id !== "load"), times = broke.reduce((x, f) => x + f.times, 0), wrong = total(r.faults), real = by.get("killed-real-time"), odd = broke.flatMap((f) => f.not_as_expected.map((o) => `${f.what}: ${o}`));
  const before = r.steps.filter((s) => s.stood === "no payout yet").length, between = r.steps.filter((s) => s.stood !== "no payout yet" && s.stood !== "PAID").length, after = r.steps.length - before - between, m = r.machine, a = r.load.all;
  return `# The exercise: what happens when the server breaks

Purser's server for [Azure](azure.md) pays bills. A server can die, a disk can fill up, a bank can stay silent. This page says what we broke on
purpose, how often, and what became of the payments. Everything in it is made up: the companies, the bills, the bank and the money. It ran on one of our
own machines, not on Azure. The figures are those of one run, on ${r.at.slice(0, 10)}, and stand in [its record](evidence/azure-exercise.json).

## In short

We broke it **${n(times)} times** while payments were under way. ${n(r.bills.handed_in)} bills were handed in, and the made-up bank paid ${n(r.bank.transfers)} of them.
Of the others: never signed ${n(r.bills.unsigned)}; held for a person, who is told why, ${n(r.bills.refused)}; signed, and still in the minutes in which a person can take a payment back, ${n(r.bills.waiting)}.

| The question | The answer |
|---|---|
| Was a bill paid twice? | ${r.faults.paid_twice ? `**Yes, ${r.faults.paid_twice} times**` : "Never"} |
| Was anything paid without its signature, or to another payee, or another amount, than was signed for? | ${r.faults.unsigned ? `**Yes, ${r.faults.unsigned} times**` : "Never"} |
| Did a bill or a payment get lost? | ${r.faults.lost ? `**Yes, ${r.faults.lost} times**` : "No"} |
| Did one stay stuck, with nobody told? | ${r.faults.stuck ? `**Yes, ${r.faults.stuck} times**` : "No. Each one was paid, or stood there with the reason"} |
| Did a company see something of another's? | ${r.faults.crossed ? `**Yes, ${r.faults.crossed} times**` : "Never"} |
| Do each company's books still hold together, line by line? | ${r.faults.chain ? `**No: ${r.faults.chain} times they did not**` : "Yes, each time we looked: after the server was killed, and at the end of each part"} |

We do not take the server's word for it. The made-up bank keeps a list of its own, each company's people keep a list of what they signed, and a separate
program compares those two with the server's books. ${broke.reduce((x, f) => x + f.asked_again, 0) ? `The bank was asked ${n(broke.reduce((x, f) => x + f.asked_again, 0))} times for a payment it had made already, and refused.` : "The bank was never even asked for a payment it had made already."}
${wrong ? `\n**What went wrong in this run:**\n\n${r.wrong.map((w) => `- ${w}`).join("\n")}\n` : ""}
## What we broke, and what happened

"Back" is how long it took until a server answered again. "Finished" is how long it took until every payment that had been signed was paid, with nobody
doing anything.

| What we did | How often | Payments under way | Back after | Finished after | Wrong |
|---|---|---|---|---|---|
${broke.map((f) => `| ${f.what[0]!.toUpperCase()}${f.what.slice(1)} | ${n(f.times)} | ${n(f.payments)} | ${span(f.back_ms)} | ${f.settled_ms ? span(f.settled_ms) : "nothing was left open"}${f.by_hand ? `; ${n(f.by_hand)} after a person pressed again` : ""} | ${total(f.faults)} |`).join("\n")}

Only one server may pay at a time. When one dies, the next waits until the dead one's permission is over, which takes up to a minute, and a payment that was cut off is looked at again two
minutes after it began. Where we killed the server we moved its clock forward instead of waiting for that.${real ? ` In the row that says that nobody moves the clock we waited: the next server answered after ${span(real.back_ms)}, and the last payment was finished after ${span(real.settled_ms)}.` : ""}
${odd.length ? `\n**Not as we expected, though nothing was lost by it:**\n\n${odd.map((o) => `- ${o}`).join("\n")}\n` : ""}
**One payment, step by step.** From the signature to the last note about it, one payment writes about ${n(r.steps_of_a_payment)} things down, one after the other, or asks the bank. We killed the server after
${r.steps.slice(0, r.steps_of_a_payment).every((s, i) => s.step === i + 1) ? "each one of them" : "some of them"}: ${n(before)} times before the payment was begun, ${n(between)} times while it was at the bank, and ${n(after)} times after it was paid and before everything about it was written down.${wrong ? "" : " Each of those bills was paid, once."}

## Many companies at once

${n(r.load.companies)} companies handed in, signed and paid bills for ${n(r.load.seconds)} seconds, as fast as the server answered. **This is the speed of this machine and says nothing about Azure**: ${m.cores} processor cores (${m.cpu}), ${m.memory_gb} GB,
which other programs were using too (${m.busy_before} of its ${m.cores} cores busy before we began). The people who asked ran on the same machine. The server does one thing at a time, so the companies wait for each other: most of the time of a request is spent in line.

| | With ${n(r.load.companies)} companies at work | While a hostile bill came in |
|---|---|---|
| Requests a second | ${a.a_second} | ${r.hostile.others.a_second} |
| Half of them were answered within | ${whole(a.p50_ms)} ms | ${whole(r.hostile.others.p50_ms)} ms |
| 95 of 100 within | ${whole(a.p95_ms)} ms | ${whole(r.hostile.others.p95_ms)} ms |
| 99 of 100 within | ${whole(a.p99_ms)} ms | ${whole(r.hostile.others.p99_ms)} ms |
| The server did nothing else for at most | ${n(a.still_ms)} ms | ${n(r.hostile.others.still_ms)} ms |
| Memory at most | ${n(a.memory_mb)} MB | ${n(r.hostile.others.memory_mb)} MB |
| Requests without an answer, or with a fault of the server | ${n(r.load.no_answer)} of ${n(a.requests)} | ${n(r.hostile.others_no_answer)} of ${n(r.hostile.others.requests)} |

Bills paid in that time: ${n(r.load.paid)}. Bills that nobody signed, and that were not paid: ${n(r.load.unsigned)}. Signatures over something other than what was asked, each refused: ${n(r.load.refused_signatures)}.

The hostile bills, one after the other:

| The file | Its size | What Purser said | Paid |
|---|---|---|---|
${r.hostile.what.map((h) => `| ${h.file[0]!.toUpperCase()}${h.file.slice(1)} | ${mb(h.mb)} | ${h.answer} | ${h.paid ? "yes, after its signature" : "no"} |`).join("\n")}

## What it found

${FOUND.map((f) => `- ${f}`).join("\n")}

## What it does not prove

- **Nothing about Azure.** No part of this ran there. Azure's stores were stand-ins on the same machine, which answer as Microsoft's papers say they do.
- **No power cut.** We killed the program, never the machine. A disk that says "written" too early would not be noticed here.
- **A full disk was played, not real.** The database was told that it may not grow. A real full disk can also refuse to write over what is there.
- **Not the size of the server meant for Azure.** That one gets one core and 2 GB. This machine has more, and a program takes more memory where there is more, so the figures above say neither how fast it is there nor whether 2 GB are enough.
- **The bank is made up.** It is Purser's own, in the same program. For this exercise it writes down outside the server what it paid, as a real bank would.
- **One run.** The seed (${r.seed}) decides what is broken and when; what happens at the same moment differs each time. A fault that shows once in a thousand times can stay unseen.
- **Few companies, and young ones.** Nobody here has years of bills.
- **No attack.** The hostile files are ordinary ones made large or rude. Who breaks in, and how, is tested elsewhere: [assurance.md](assurance.md).

## Do it again

\`\`\`sh
npm run azure:exercise               # the whole of it, at most ten minutes; writes the record and this page
npm run azure:exercise -- --short    # the short one that every change goes through; writes nothing
\`\`\`

It asks nothing on the internet, needs no key, and ends with an error when anything above is wrong. It took ${n(Math.round(r.seconds / 60))} minutes here, at commit \`${r.commit.slice(0, 12)}\`${r.changed ? ", with changes that were not committed yet" : ""}.
The record has a [schema](evidence/azure-exercise.schema.json). How the server guards against all of this: [node-host.md](node-host.md).
`;
}
