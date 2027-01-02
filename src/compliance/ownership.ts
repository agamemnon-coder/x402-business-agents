// Who answers for each control, what risk stays when it works, and how it is proven (25 Dec 2026, P26-001). The controls
// are those of the control map (./controls.ts, PC-…), the money invariants of the assurance case (docs/assurance-trace.json,
// INV-…, by the words they start with) and the security programme (docs/security/compliance-map.json, SP-…). Written by
// hand here: the owner, who works it, and the risk left. Taken from the records, never typed twice: the tests, the
// records and whether the ledger shows it per period. docs/compliance/control-owners.md is made from it (npm run
// compliance:controls); test/control-owners.test.ts fails when a control has no row here, a row no control, a risk no
// words of its own, or a proof no file.
//
// One person builds and runs Purser (GOVERNANCE.md), so one role answers for every control. That is said, not hidden:
// `runs` names who has to do their part for the control to work, and a review by somebody else is only ever a record.
import { readFileSync } from "node:fs";
import { CONTROLS, HONEST_LINE } from "./controls.js";

export const OWNERS = {
  maintainer: "Purser's maintainer",
} as const;
export const RUNS = {
  code: "code, by itself", cfo: "the company's CFO", owners: "the company's owners", clerk: "whoever handles invoices at the company", approver: "the CFO and a second person",
  maintainer: "Purser's maintainer", counsel: "Purser's maintainer, with a lawyer still to be asked",
} as const;
export interface Ownership { owner: keyof typeof OWNERS; runs: keyof typeof RUNS; /** What can still go wrong while the control works as written. */ left: string; /** A review by someone other than the maintainer: who, when, and the file that shows it. */ review?: { by: string; on: string; record: string } }
const o = (runs: keyof typeof RUNS, left: string): Ownership => ({ owner: "maintainer", runs, left });

export const OWNERSHIP: Readonly<Record<string, Ownership>> = {
  "PC-01": o("cfo", "A CFO who is deceived signs: the passkey proves who agreed to which terms, not that agreeing was wise. A phone taken over while it is unlocked can show other words than it signs."),
  "PC-02": o("code", "It guards what was signed until the bank is asked. What the bank does after it said yes is the bank's, and is only read back."),
  "PC-03": o("cfo", "A limit set too high is kept to exactly. Payments within it need no person."),
  "PC-04": o("cfo", "The CFO can sign a loosening in haste: it shows what gets looser, and cannot judge whether it should."),
  "PC-05": o("approver", "Two people who agree to cheat pass it, and a company with one approver has no second person to ask."),
  "PC-06": o("cfo", "What the bank already accepted is not called back. Somebody has to see that a stop is needed."),
  "PC-07": o("owners", "An agent can still do harm inside what it may do, for as long as nobody takes it away."),
  "PC-08": o("maintainer", "Whoever steals an agent's private key signs as that agent until the key is replaced."),
  "PC-09": o("cfo", "A mandate given too wide is honoured until it is narrowed, revoked or over."),
  "PC-10": o("code", "Whoever holds the server and its signing key could write a new history from the start; only a copy or a signed checkpoint kept elsewhere shows it."),
  "PC-11": o("owners", "A refusal is written down; whether somebody reads it is up to people."),
  "PC-12": o("code", "It says why a payment was allowed, not that the reason was a good one."),
  "PC-13": o("clerk", "A new kind of fraud that looks like the normal pattern, on an account that was already on file, is not seen by it."),
  "PC-14": o("code", "A shared secret that leaks at either end lets false messages in. They can cause a look at the bank, never a payment."),
  "PC-15": o("maintainer", "A difference is found at the next run, not at the moment it starts; mending it is a person's work."),
  "PC-16": o("maintainer", "The log shows what a model answered, not whether that was right: the checks and the evals are for that."),
  "PC-17": o("maintainer", "Keys stand at the hosting service: whoever takes over that account can use them until they are replaced."),
  "PC-18": o("maintainer", "A person decides the level of each table; a level chosen too low is kept to as carefully as a right one."),
  "PC-19": o("maintainer", "Tests show the cases somebody thought of. A pass says nothing about an attack that is in none of them."),
  "PC-20": o("maintainer", "A step that was never practised on the hosted service can fail when it is needed; the runbook says which those are."),
  "PC-21": o("maintainer", "One person writes and merges: the checks are machines', and no second pair of eyes is required."),
  "PC-22": o("maintainer", "A label tells people that a machine wrote something; it cannot make them doubt it."),
  "PC-23": o("maintainer", "A threat nobody wrote down has no control against it. The model is Purser's own view of itself."),
  "PC-24": o("owners", "Written roles do not stop a company from giving one person all of them; the pages say when it did."),
  "PC-25": o("owners", "Whoever controls an owner's account and passkey during enrolment enrols a key of their own; the other owners are told, and must act."),
  "PC-26": o("cfo", "It sees that the details were opened, not that they were read or understood."),
  "PC-27": o("maintainer", "The assessment is Purser's own judgement of Purser, and ages between two reviews."),
  "PC-28": o("owners", "Instructions protect only a company that follows them; nothing checks that it does."),
  "PC-29": o("maintainer", "Reporting in time depends on one person being reachable when it happens."),
  "PC-30": o("maintainer", "A provider's own failure is not prevented by knowing it. An exit plan that was not carried out is a plan."),
  "PC-31": o("maintainer", "The check reports what is too old and deletes nothing: old records stay until a person removes them."),
  "PC-32": o("maintainer", "A harmful package nobody has reported yet passes the scanners; a signature says who built it, not that it is good."),
  "PC-33": o("maintainer", "A self-assessment has the blind spots of the one who made it; an outside test of the live service is still to come."),
  "PC-34": o("counsel", "The export was tried against stand-ins only. Whether a court accepts it is not settled by code."),
  "PC-35": o("maintainer", "Copies at other services go only when those services do as they are asked; what a person typed about somebody can be missed."),
  "PC-36": o("counsel", "The class is Purser's own reading of the Act. A use nobody foresaw could change it."),
  "PC-37": o("maintainer", "A document that describes the system can fall behind it where no test compares the two; no training has been recorded."),
  "PC-38": o("counsel", "A template protects nobody until it is signed, and no lawyer has read these."),
  "INV-01": o("cfo", "The CFO is deceived and signs the wrong payment with the right finger. Above the limit there is no check after a person's yes but the holds on the terms."),
  "INV-02": o("code", "Somebody who controls the running program could change the check itself; the bank's own limits and a second key are what is left then."),
  "INV-03": o("cfo", "Where the layers read the same wrong fact, a false invoice for example, they agree with each other and are all wrong."),
  "INV-04": o("clerk", "Between the bank's reversal and the next reading the books say paid. A person has to pick the invoice up."),
  "INV-05": o("code", "A key somebody pastes into an invoice or a question is masked by its shape; a secret that looks like an ordinary word is not recognised."),
  "INV-06": o("maintainer", "It catches only somebody who uses one of the canary accounts; a thief who never touches one is not seen by it."),
  "INV-07": o("cfo", "Parts spread over more time than the window, or over suppliers nobody links to each other, stay below it."),
  "INV-08": o("clerk", "A person who calls back the number the fraudster gave, or records a call that was not made, confirms the wrong account."),
  "INV-09": o("owners", "A payment the bank already took stays taken. Everybody who may stop has to be able to sign in."),
  "INV-10": o("clerk", "A person can say \"I checked it\" without having checked; the record then names them."),
  "INV-11": o("owners", "Only a supplier that is known and answers through that road can say so. Silence is not agreement."),
  "INV-12": o("clerk", "Until the statement is brought in, Purser does not know what the bank did with a file; the same file can be given to the bank twice by hand."),
  "INV-13": o("owners", "The guard freezes what its rules recognise; a payee that looks normal is not frozen."),
  "INV-14": o("code", "The account is right on file and wrong in the world when the change to it was confirmed by mistake."),
  "INV-15": o("cfo", "After an hour payments go on by themselves unless a person stopped them; an attack that lasts longer needs somebody awake."),
  "INV-16": o("cfo", "While the bank gives no answer, the invoice stays open and can be late: Purser waits rather than sends again, and a person has to ask the bank."),
  "INV-17": o("cfo", "The CFO signs a rule once and then sees each payment only afterwards. A false invoice that passes every check, inside the rule, is paid to the account on file."),
  "SP-1": o("maintainer", "Somebody who finds a hole can still choose to sell it or keep it; the promise of an answer rests on one person."),
  "SP-2": o("maintainer", "The drills are scripted and offline: they show that the refusals fire, not how people act at night with a real loss."),
  "SP-3": o("maintainer", "Two of three parts in the wrong hands rebuild a root key; two of three lost, and it is gone."),
  "SP-4": o("maintainer", "A hijack at the registrar is seen after it happened; the watch reports, it does not prevent."),
};

/** The money invariants, each by the words its row in the assurance case starts with: a changed or added one is seen. */
export const INVARIANTS: Readonly<Record<string, string>> = {
  "INV-01": "Above its limit, an agent's payment needs the CFO's passkey signature", "INV-02": "One cent changed after the signature is refused", "INV-03": "The limits are enforced in layers",
  "INV-04": "A payout that fails after PAID goes to a person", "INV-05": "No key reaches the model", "INV-06": "A canary account is never paid", "INV-07": "Several payments each within the limit",
  "INV-08": "Duplicates and bank-detail changes are held", "INV-09": "A person stops every payment at once", "INV-10": "A held invoice has two ways out", "INV-11": "An invoice its own supplier says is wrong",
  "INV-12": "A payment file is not handed out again", "INV-13": "A payee Sentinel Guard froze", "INV-14": "The payee is the account on file", "INV-15": "A critical alarm pauses every payment", "INV-16": "A payment the bank has is never called failed",
  "INV-17": "An invoice is paid with nobody pressing anything only inside a rule the CFO signed",
};

export const TRACE_FILE = "docs/assurance-trace.json", MAP_FILE = "docs/security/compliance-map.json", OWNERS_FILE = "docs/compliance/control-owners.md";
export interface OwnedControl extends Ownership { id: string; name: string; scope: string; code: string[]; tests: string[]; records: string[]; /** The ledger shows, per period, that it ran. */ ledger: boolean }

/** Every control of the three records with its owner and its proof; throws at one without a row, and at a row without a control. */
export function ownedControls(): OwnedControl[] {
  const map = JSON.parse(readFileSync(MAP_FILE, "utf8")) as { controls: Record<string, { tests: string[]; evidence: string[] }>; programme: { id: string; name: string; does: string; code: string[]; tests: string[]; evidence: string[] }[] };
  const trace = JSON.parse(readFileSync(TRACE_FILE, "utf8")) as { rows: { invariant: string; enforced: { file: string }[]; tests: string[]; records: string[] }[] };
  const out: OwnedControl[] = [];
  const add = (c: Omit<OwnedControl, keyof Ownership>) => {
    const own = OWNERSHIP[c.id];
    if (!own) throw new Error(`${c.id} (${c.name}) has no owner and no risk written down: add it to src/compliance/ownership.ts`);
    out.push({ ...c, ...own });
  };
  // Every file a record names, also one that is gone: test/control-owners.test.ts then fails on it, instead of it being left out here.
  const plain = (files: readonly string[]) => [...new Set(files.map((f) => f.split("#")[0]!))];
  for (const c of CONTROLS) {
    const m = map.controls[c.id] ?? { tests: [], evidence: [] }, test = (f: string) => /^test\/.*\.test\.ts$/.test(f);
    add({ id: c.id, name: c.name, scope: c.does, code: c.code.filter((f) => !test(f)), tests: plain([...m.tests, ...c.code.filter(test)]), records: plain([...m.evidence, ...(m.evidence.length || c.evidence ? [] : c.docs)]), ledger: c.evidence !== null });
  }
  for (const r of trace.rows) {
    const id = Object.entries(INVARIANTS).find(([, starts]) => r.invariant.startsWith(starts))?.[0];
    if (!id) throw new Error(`a money invariant without an owner: "${r.invariant.slice(0, 80)}": add it to src/compliance/ownership.ts`);
    add({ id, name: r.invariant.replace(/[.:]$/, ""), scope: "Every payment Purser makes or files", code: [...new Set(r.enforced.map((e) => e.file))], tests: plain(r.tests), records: plain(r.records), ledger: false });
  }
  for (const p of map.programme) add({ id: p.id, name: p.name, scope: p.does, code: p.code, tests: plain(p.tests), records: plain(p.evidence), ledger: false });
  const known = new Set(out.map((c) => c.id));
  for (const id of Object.keys(OWNERSHIP)) if (!known.has(id)) throw new Error(`${id} has an owner and no control: take it out of src/compliance/ownership.ts`);
  return out;
}

const cell = (s: string) => s.split("|").join("\\|").split("\n").join(" ");
const first = (s: string) => (s.length <= 220 ? s : `${s.slice(0, s.lastIndexOf(" ", 215))} …`);
const link = (f: string) => `[${f.split("/").at(-1)}](../../${f})`;
const some = (files: readonly string[], n: number) => (files.length ? `${files.slice(0, n).map(link).join(", ")}${files.length > n ? ` and ${files.length - n} more` : ""}` : "");
const provenBy = (c: OwnedControl) => [c.tests.length ? `tests: ${some(c.tests, 3)}` : "", c.records.length ? `records: ${some(c.records, 2)}` : "", c.ledger ? "the ledger, per period" : ""].filter(Boolean).join("; ");

/** docs/compliance/control-owners.md. */
export function ownersMarkdown(all = ownedControls()): string {
  const reviewed = all.filter((c) => c.review).length;
  const L = ["# Who answers for each control, and what risk is left", "", "<!-- Generated by npm run compliance:controls from src/compliance/ownership.ts and the control records. Do not edit by hand. -->", "", `> ${HONEST_LINE}`, "",
    `${all.length} controls: the ${CONTROLS.length} of the [control map](controls.md), the ${Object.keys(INVARIANTS).length} money invariants of the [assurance case](../assurance.md) and the ${all.filter((c) => c.id.startsWith("SP-")).length} of the [security programme](../security/compliance-map.md). For each: who has to do their part, how it is proven, and what can still go wrong while it works.`, "",
    `**One person answers for all of them.** ${OWNERS.maintainer} builds and runs Purser ([GOVERNANCE.md](../../GOVERNANCE.md)). ${reviewed ? `${reviewed} were reviewed by somebody else: the row says who and when.` : "None has been reviewed by somebody outside Purser yet: the proof is Purser's own tests and records."}`, "",
    "A control without a row, a row without a risk of its own, or a proof that is no longer there fails `test/control-owners.test.ts`.", ""];
  for (const [title, starts] of [["The money invariants", "INV-"], ["The control map", "PC-"], ["The security programme", "SP-"]] as const) {
    L.push(`## ${title}`, "", "| Id | Control | What it covers | Who does their part | How it is proven | What is left over as risk |", "|---|---|---|---|---|---|");
    for (const c of all.filter((x) => x.id.startsWith(starts)).sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true })))
      L.push(`| ${c.id} | ${cell(c.name)} | ${cell(first(c.scope))} | ${RUNS[c.runs]}${c.review ? `; reviewed by ${cell(c.review.by)} on ${c.review.on} (${link(c.review.record)})` : ""} | ${provenBy(c)} | ${cell(c.left)} |`);
    L.push("");
  }
  return L.join("\n");
}
