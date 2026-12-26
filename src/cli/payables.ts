// npm run payables                      the local page on http://127.0.0.1:4400 (upload, list, insight, exports)
// npm run payables -- add <file>...     file PDFs or saved e-mails (.eml) and read, check and book them
// npm run payables -- watch <dir> [--once]   file every PDF or .eml that appears in a folder (nothing is moved)
// npm run payables -- list | show <id> | insights
// npm run payables -- pay <id>          file the payment of a ready invoice for the CFO's Face ID (the phone)
// npm run payables -- sync              mark paid what Airwallex paid; check invoices waiting for a supplier again
// npm run payables -- supplier-request <id>                  ask for the new supplier of an invoice waiting for one
// npm run payables -- supplier-verify <N-id> --by <name> --how "<who you called, on which number from your records>"
//                                       --street <street> --city <city> --postcode <postcode>
//                                       (asks you to type the IBAN's last four characters back, in this terminal)
// npm run payables -- supplier-propose <N-id>                the new supplier goes to the CFO (Face ID)
// npm run payables -- not-duplicate <id> --by <name> --note "<why it is a new invoice>"
//                                       an invoice with the same supplier and total as an earlier one (monthly rent) is
//                                       new: asks you to type its total back, in this terminal; recorded in the audit log
// npm run payables -- release-words <id> --by <name> --note "<why the flagged words do not stop it>"
//                                       an invoice held for words the screen flagged (an instruction to its reader,
//                                       pressure): after reading them, a person releases it to the CFO's Face ID (never
//                                       paid alone); asks you to type its total back; recorded in the audit log
// npm run payables -- release-debit <id> --by <name> --note "<why the company pays it itself>"
//                                       a bill its supplier says it collects itself: do not pay it, unless the supplier
//                                       stopped the collection; shows its words and asks you to type its total back
// npm run payables -- reject <id> --by <name> --reason "<why>"
//                                       a person rejects an invoice; when that ends a hold on another supplier's invoice
//                                       (a possible copy of this one), asks you to type its total back, in this terminal
// npm run payables -- release-clone <id> <other-id> --by <name> --note "<how both suppliers were checked>"
//                                       two suppliers' invoices with the same number and total are both genuine: asks
//                                       you to type the total back; the CFO signs again any payment signed before
// npm run payables -- ask-bank <beneficiary-id> <IBAN> --by <name>
//                                       after a "no match", asks the payee's bank again about the account on file (once
//                                       the supplier corrected its name or account): asks you to type its last four back
// npm run payables -- quarantine [delete|keep <Q-id> --by <name> --note "<why>"]
//                                       the files the malware scan refused, kept apart (never filed or read): list them,
//                                       delete one, or keep it as evidence (src/ap/fileQuarantine.ts)
// npm run payables -- quarantine let-in <Q-id> --note "<why>" [--at <time> --signed <file.json>]
//                                       one that only could not be checked in full: first without --signed, which prints
//                                       what a passkey enrolled here signs over its SHA-256 (src/ap/letInSigned.ts), then
//                                       with it. Its invoice is held all the same; a file with a virus is never let in
// npm run payables -- quarantine carry-on <AP-id> --note "<how you checked it>" [--at <time> --signed <file.json>]
//                                       ends the hold of a bill whose file was let in: first without --signed, which prints
//                                       what holds it and what a passkey enrolled here signs, then with it. Its payment
//                                       still needs the CFO's own signature
// npm run payables -- export journal|invoices [--out <file>]
// Test money only: the Airwallex sandbox. Every payment and every new supplier needs the CFO's Face ID.

import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { basename } from "node:path";
import { airwallexFromEnv } from "../airwallex/adapter.js";
import { isolatePdfs } from "../ap/pdfReaderChoice.js";
import { apJournal, invoicesCsv, journalCsv, payablesSink } from "../ap/books.js";
import { clearPossibleDuplicate, debitAsked, ingestDocument, recheck, releaseCloneMatch, releaseDirectDebit, releaseFlaggedWords, type InboxDeps, type IngestResult } from "../ap/inbox.js";
import { insights } from "../ap/insights.js";
import { namingInvoices, payApInvoice, rejectApInvoice, syncPayments } from "../ap/pay.js";
import { holdsNaming } from "../policy/cloneHold.js";
import { loadRunnerSealKey } from "../passkey/sealKeyFile.js";
import { DIRECT_DEBIT_SAYS } from "../policy/directDebit.js";
import { askPayeeBankAgain, vopProviderFromEnv } from "../policy/vop.js";
import { apInvoice, apInvoices } from "../ap/store.js";
import { checkThenProposePayeeAdd, openedAdd, readBackOf, recordPayeeAddVerification, requestPayeeAddForInvoice } from "../ap/vendors.js";
import { scanFolder } from "../ap/watch.js";
import { decideQuarantined, purgeQuarantine, quarantinedFiles } from "../ap/fileQuarantine.js";
import { carryOnSigned, carryOnToSign, letFileInSigned, letInEnds, letInToSign, signLine } from "../ap/letInSigned.js";
import { ClaudeReader } from "../claude/reader.js";
import { openDb } from "../db/open.js";
import { payablesApp } from "../servers/payables.js";
import { fileIntoLocalVault } from "../vault/build.js";

// P11-026: a PDF is read in a disposable virtual machine (Purser OS) or a locked-down process, never in this one.
isolatePdfs();

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const db = openDb();
const dir = process.env.KIT11_AP_DIR ?? "data/ap";
const deps: InboxDeps = { dir, reader: new ClaudeReader(db), sink: payablesSink() };

/** How the hold of a file that was let in ended. */
const ENDED = { no: "still held", carried_on: "a person looked and carried on", paid: "paid", rejected: "rejected", gone: "its bill is gone" } as const;
const line = (r: IngestResult): string => r.kind === "invoice"
  ? `${r.invoice.id}  ${r.invoice.status.replace(/_/g, " ").padEnd(13)} ${r.invoice.vendor} ${r.invoice.invoice_no} ${r.invoice.currency} ${r.invoice.total}`
  : r.kind === "duplicate_document" ? `already filed (${r.invoice_id ?? r.sha256.slice(0, 12)})` : r.results.map(line).join("\n") || "an e-mail with no PDF attached";

/**
 * A person at this terminal types the expected text back (red team round 2: a step that says "a person did this" is
 * not done by a script). Refused without a terminal.
 */
async function typedBack(question: string, expected: string): Promise<void> {
  if (!process.stdin.isTTY) throw new Error("this step is for a person at a terminal: run it in an interactive terminal");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(question)).replace(/\s+/g, "").toUpperCase();
    if (answer !== expected.replace(/\s+/g, "").toUpperCase()) throw new Error("that is not it; nothing was recorded");
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const cmd = args[0] ?? "serve";
  if (cmd === "serve") {
    const port = Number(process.env.KIT11_PAYABLES_PORT ?? 4400);
    const awx = await airwallexFromEnv();
    payablesApp(db, { inbox: deps, rail: awx?.rail ?? null }).listen(port, "127.0.0.1", () => {
      console.log(`payables: http://127.0.0.1:${port}/  (documents in ${dir}/docs; Airwallex ${awx ? "sandbox" : "not set: paying is off"})`);
    });
    return;
  }
  if (cmd === "add") {
    for (const f of args.slice(1)) console.log(line(await ingestDocument(db, deps, { bytes: readFileSync(f), filename: basename(f), source: "upload" })));
    console.log(await fileIntoLocalVault(db));
  } else if (cmd === "watch") {
    const folder = args[1];
    if (!folder) throw new Error("usage: npm run payables -- watch <dir> [--once]");
    const once = args.includes("--once");
    const tick = async () => {
      const r = await scanFolder(db, deps, folder);
      for (const x of r.results.filter((y) => y.kind !== "duplicate_document")) console.log(line(x));
      for (const f of r.failed) console.error(`${f.file}: ${f.error}`);
      if (r.results.some((y) => y.kind !== "duplicate_document")) console.log(await fileIntoLocalVault(db));
    };
    await tick();
    if (!once) { console.log(`watching ${folder} every 10 s (Ctrl-C stops)`); setInterval(() => void tick(), 10_000); return; }
  } else if (cmd === "list") {
    const all = apInvoices(db);
    if (all.length === 0) console.log("no invoices yet");
    for (const i of all) console.log(`${i.id}  ${i.status.replace(/_/g, " ").padEnd(13)} ${i.doc_kind.padEnd(11)} ${i.vendor} ${i.invoice_no}  ${i.currency} ${i.total}  due ${i.due_date || "-"}`);
  } else if (cmd === "show") {
    const i = apInvoice(db, args[1] ?? "");
    if (!i) throw new Error(`no payables invoice ${args[1]}`);
    console.log(JSON.stringify(i, null, 2));
  } else if (cmd === "insights") {
    console.log(JSON.stringify(insights(db), null, 2));
  } else if (cmd === "pay") {
    const awx = await airwallexFromEnv();
    if (!awx) throw new Error("Airwallex sandbox keys are not set; the payment cannot be planned");
    // KIT11_TASK_TOKEN: the agent's task token (src/policy/taskTokens.ts); paid alone, the payment stands on its mandate only.
    const out = await payApInvoice(db, awx.rail, args[1] ?? "", new Date(), deps.reader, process.env.KIT11_TASK_TOKEN ? { taskToken: process.env.KIT11_TASK_TOKEN } : {});
    console.log(out.kind === "proposed" ? `${out.proposal.proposal_id}: waits for the CFO's Face ID on the phone` : `not planned: ${out.reason}`);
  } else if (cmd === "sync") {
    // With Airwallex keys: payouts are followed up there and a paid one's Purser fee taken (src/payouts/follow.ts).
    const awx = await airwallexFromEnv();
    // KIT11_REPLACE_FAILED_PAYOUT=on: a payout Airwallex failed for good is replaced once (src/executors/replaceFailed.ts).
    if (awx) loadRunnerSealKey(); // a replacement goes out only on a passkey this runner enrolled (src/passkey/seal.ts)
    const replaceFailed = awx ? (await import("../executors/replaceFailed.js")).replaceFailedHook(db, awx.rail, process.env, await (await import("../executors/index.js")).batchesFor(undefined)) : null;
    const paid = await syncPayments(db, { ...deps, ...(awx ? { rail: awx.rail } : {}), ...(replaceFailed ? { replaceFailed } : {}) });
    const checked = await recheck(db, deps);
    for (const x of [...paid, ...checked]) console.log(`${x.id}  ${x.status.replace(/_/g, " ")}`);
    console.log(await fileIntoLocalVault(db));
  } else if (cmd === "supplier-request") {
    const r = requestPayeeAddForInvoice(db, args[1] ?? "", "human");
    console.log(`${r.add_id}: ${r.vendor}, account ending ${r.iban.slice(-4)}. Now call the supplier on a number from your own records, then: npm run payables -- supplier-verify ${r.add_id} --by ... --how ... --street ... --city ... --postcode ...`);
  } else if (cmd === "supplier-verify") {
    const add = db.prepare("SELECT add_id, vendor, iban, details_json FROM payee_adds WHERE add_id = ?").get(args[1] ?? "") as { add_id: string; vendor: string; iban: string; details_json: string | null } | undefined;
    if (!add) throw new Error(`no supplier request ${args[1]}`);
    const want = readBackOf(openedAdd(db, add));
    if (want.length !== 4) throw new Error(`${args[1]} holds no account number to read back; a person checks it`);
    await typedBack(`Type the last four characters of the ${add.iban ? "IBAN" : "account number"} you checked with ${add.vendor}: `, want);
    const r = recordPayeeAddVerification(db, args[1] ?? "", {
      by: flag("--by") ?? "", how: flag("--how") ?? "", actor: "human",
      address: { street: flag("--street") ?? "", city: flag("--city") ?? "", postcode: flag("--postcode") ?? "" },
    });
    console.log(`${r.add_id} verified. Next: npm run payables -- supplier-propose ${r.add_id}`);
  } else if (cmd === "supplier-propose") {
    const { payeeVerifierFromEnv } = await import("../airwallex/payeeName.js");
    const p = await checkThenProposePayeeAdd(db, await payeeVerifierFromEnv(), args[1] ?? "", "human");
    console.log(`${p.proposal_id}: the new supplier waits for the CFO's Face ID on the phone`);
  } else if (cmd === "not-duplicate") {
    const i = apInvoice(db, args[1] ?? "");
    if (!i) throw new Error(`no payables invoice ${args[1]}`);
    // Every earlier invoice it waits on, then one answer for the ones just shown and no other.
    const pairs = i.findings.filter((x) => x.code === "possible_duplicate");
    for (const f of pairs) console.log(`${i.id}: ${f.detail}`);
    await typedBack(`Type the total of ${i.id} (${i.vendor} ${i.invoice_no}) to confirm it is a new invoice: `, i.total);
    const next = await clearPossibleDuplicate(db, deps, i.id, { by: flag("--by") ?? "", note: flag("--note") ?? "", actor: "human", twins: pairs.flatMap((f) => (f.twin_of ? [f.twin_of] : [])) });
    console.log(`${next.id}  ${next.status.replace(/_/g, " ")}`);
  } else if (cmd === "release-words") {
    const i = apInvoice(db, args[1] ?? "");
    if (!i) throw new Error(`no payables invoice ${args[1]}`);
    for (const f of i.findings.filter((x) => x.code === "instructions_in_document" || x.code === "pressure_language")) console.log(`${i.id}: ${f.detail}`);
    await typedBack(`Type the total of ${i.id} (${i.vendor} ${i.invoice_no}) to confirm you read the flagged words and the CFO may sign it: `, i.total);
    const next = await releaseFlaggedWords(db, deps, i.id, { by: flag("--by") ?? "", note: flag("--note") ?? "", actor: "human" });
    console.log(`${next.id}  ${next.status.replace(/_/g, " ")}`);
  } else if (cmd === "release-debit") {
    const i = apInvoice(db, args[1] ?? "");
    if (!i) throw new Error(`no payables invoice ${args[1]}`);
    const asked = debitAsked(db, i);
    if (!asked) throw new Error(`${i.id} is not held for a collection by its supplier`);
    console.log(`${DIRECT_DEBIT_SAYS}\n${i.id}: ${asked.says}`);
    await typedBack(`Only if the supplier stopped that collection: type the total of ${i.id} (${i.vendor} ${i.invoice_no}) to say the company pays it itself: `, i.total);
    const next = await releaseDirectDebit(db, deps, i.id, { by: flag("--by") ?? "", note: flag("--note") ?? "", actor: "human", notice: Number(asked.notice.slice(2)) });
    console.log(`${next.id}  ${next.status.replace(/_/g, " ")}`);
  } else if (cmd === "reject") {
    const i = apInvoice(db, args[1] ?? "");
    if (!i) throw new Error(`no payables invoice ${args[1]}`);
    const by = (flag("--by") ?? "").trim();
    const ends = [...new Set([...holdsNaming(db, i.id).map((h) => h.invoice_id), ...namingInvoices(db, i.id)])];
    if (ends.length) {
      console.log(`${i.id}: rejecting it ends the hold on ${ends.join(", ")} (held as a possible copy of it); a payment signed before is signed again by the CFO`);
      // The person at this terminal is the step-up (the page asks for the code shown here instead).
      await typedBack(`Type the total of ${i.id} (${i.vendor} ${i.invoice_no}) to confirm the rejection: `, i.total);
    }
    const next = await rejectApInvoice(db, i.id, flag("--reason") ?? "", deps, new Date(), ends.length ? { person: by, stepUp: () => undefined } : undefined);
    console.log(`${next.id}  ${next.status.replace(/_/g, " ")}`);
  } else if (cmd === "release-clone") {
    const i = apInvoice(db, args[1] ?? "");
    const o = apInvoice(db, args[2] ?? "");
    if (!i || !o) throw new Error(`name two payables invoices: ${args[1] ?? "?"} and ${args[2] ?? "?"}`);
    console.log(`${i.id}: ${i.vendor} ${i.invoice_no} ${i.currency} ${i.total}\n${o.id}: ${o.vendor} ${o.invoice_no} ${o.currency} ${o.total}`);
    await typedBack(`Type the total to confirm you checked both suppliers on contacts already on file and both invoices are genuine: `, i.total);
    const next = await releaseCloneMatch(db, deps, i.id, o.id, { by: flag("--by") ?? "", note: flag("--note") ?? "", actor: "human" });
    console.log(`${next.id}  ${next.status.replace(/_/g, " ")}`);
  } else if (cmd === "ask-bank") {
    const iban = (args[2] ?? "").replace(/\s+/g, "").toUpperCase();
    const provider = await vopProviderFromEnv();
    if (!provider) throw new Error("no Verification of Payee provider is set up (the Airwallex sandbox keys): the bank cannot be asked");
    await typedBack(`Type the last four characters of the account to ask the payee's bank about it again: `, iban.slice(-4));
    const row = await askPayeeBankAgain(db, provider, { beneficiaryId: args[1] ?? "", iban, person: flag("--by") ?? "" }, "human");
    console.log(`${row.check_id}  ${row.result.replace(/_/g, " ")}${row.matched_name ? ` (the bank holds "${row.matched_name}")` : ""}`);
  } else if (cmd === "quarantine") {
    const sub = args[1];
    if (sub === "let-in" || sub === "carry-on") {
      const letIn = sub === "let-in", id = args[2] ?? "", note = flag("--note") ?? "", signed = flag("--signed");
      if (!signed) {
        const on = letIn ? null : carryOnToSign(db, { id, note }, new Date()), s = on ?? letInToSign(db, { id, note }, new Date());
        for (const r of on?.reasons ?? []) console.log(`${id}: ${r.detail}`);
        console.log(`${JSON.stringify(s.statement, null, 2)}\nSHA-256 of it: ${s.statement_sha256}\n`);
        const keys = db.prepare("SELECT DISTINCT rp_id, origin FROM passkeys WHERE status = 'ACTIVE'").all() as { rp_id: string; origin: string }[];
        if (!keys.length) throw new Error("no passkey is enrolled here: nobody can sign this");
        for (const k of keys) console.log(`On ${k.origin}, in the browser's console, sign it with this line (it copies the answer):\n\n${signLine(s.challenge, k.rp_id)}\n`);
        console.log(`Save the answer in a file, then within 15 minutes, with the same --note:\n  npm run payables -- quarantine ${sub} ${id} --note "..." --at ${s.at} --signed <file.json>`);
      } else {
        loadRunnerSealKey(); // only a passkey this runner enrolled signs (src/passkey/seal.ts)
        const given = { id, note, at: flag("--at") ?? "", response: JSON.parse(readFileSync(signed, "utf8")) as unknown };
        if (letIn) {
          console.log(line(await letFileInSigned(db, deps, given, new Date())));
          console.log("held: compare the supplier, the account and the amount, then: npm run payables -- quarantine carry-on <AP-id>, or reject <AP-id>");
        } else { const next = await carryOnSigned(db, deps, given, new Date()); console.log(`${next.id}  ${next.status.replace(/_/g, " ")}; its payment needs the CFO's own signature`); }
      }
    } else if (sub === "delete" || sub === "keep") {
      const q = decideQuarantined(db, dir, args[2] ?? "", { decision: sub, by: flag("--by") ?? "", note: flag("--note") ?? "" }, new Date());
      console.log(`${q.id}  ${q.status.toLowerCase()}${q.status === "KEPT" ? ` until ${q.purge_after.slice(0, 10)}` : ""}`);
    } else {
      const purged = purgeQuarantine(db, dir, new Date());
      if (purged) console.log(`purged   ${purged} file(s) past their time`);
      const rows = quarantinedFiles(db);
      if (!rows.length) console.log("nothing in quarantine");
      // The name and sender are text anyone could write: printed as JSON strings, never as they are.
      for (const q of rows) console.log(`${q.id}  ${q.status.padEnd(7)} ${q.received_at.slice(0, 16)}  ${JSON.stringify(q.filename)} from ${JSON.stringify(q.sender ?? q.source)}: ${q.finding}${q.status === "RELEASED" ? ` (${q.invoice_id ?? "no bill"}: ${ENDED[letInEnds(db, q).by ?? "no"]})` : q.purged_at ? " (bytes purged)" : ""}`);
    }
  } else if (cmd === "export") {
    const what = args[1] ?? "journal";
    const csv = what === "invoices" ? invoicesCsv(apInvoices(db)) : journalCsv(apJournal(db));
    const out = flag("--out");
    if (out) { writeFileSync(out, csv); console.log(`written: ${out}`); } else process.stdout.write(csv);
  } else {
    throw new Error(`unknown command ${cmd}; see the top of src/cli/payables.ts`);
  }
  db.close();
}

main().catch((e: unknown) => { console.error((e as Error).message); process.exit(1); });
