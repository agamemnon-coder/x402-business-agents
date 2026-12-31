// The exercise of the Node host (npm run azure:exercise, docs/exercise.md) in its short form: the built server, killed at three steps of a
// payment and once at random, with a bank that is late, repeats itself, loses its answer and does not hear, on a full disk and a broken one,
// and with its lease gone. Then that what looks at the records sees each fault it is there for: one of each is put into them. And that the
// record of the long form, its schema and its page are what the program writes. Local processes, made-up companies, no network.
import Database from "better-sqlite3";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { check, KINDS, type Checked, type Kind } from "./support/exercise/check.js";
import { LONG, runExercise, SHORT, type Ended } from "./support/exercise/exercise.js";
import { pageOf } from "./support/exercise/page.js";
import { ExerciseRecord, schemaText } from "./support/exercise/record.js";

const NONE = Object.fromEntries(KINDS.map((k) => [k, 0]));
const planted: Record<string, { kinds: Kind[]; what: string }> = {};

/** The end of one server with one thing changed in it, looked at again. */
async function changed(e: Ended, name: string, change: (x: { ledger: (sql: string) => void; cloud: (sql: string) => void; e: Ended }) => Partial<Ended> | void): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "purser-exercise-planted-"));
  try {
    cpSync(e.dir, dir, { recursive: true });
    const run = (file: string) => (sql: string) => { const db = new Database(join(dir, file)); try { db.exec(sql); } finally { db.close(); } };
    const over = change({ ledger: run(`companies/${e.firms[0]!.id}.sqlite`), cloud: run("cloud.sqlite"), e }) ?? {};
    const c: Checked = await check(dir, over.firms ?? e.firms, over.taken ?? e.taken, true);
    planted[name] = { kinds: [...new Set(c.faults.map((f) => f.kind))], what: c.faults.map((f) => f.what).join("; ") };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
async function plant(e: Ended): Promise<void> {
  const [first, second] = e.firms, mine = e.taken.find((t) => first!.signed.has(t.transfer.metadata))!, no = first!.bills[0]!.no;
  await changed(e, "nothing", () => undefined);
  await changed(e, "a second transfer for one bill", () => ({ taken: [...e.taken, { ...mine, transfer: { ...mine.transfer, requestId: "another", id: "tr_another" } }] }));
  await changed(e, "a payment nobody signed", () => ({ taken: e.taken.map((t) => (t === mine ? { ...t, transfer: { ...t.transfer, metadata: "0".repeat(64) } } : t)) }));
  await changed(e, "a cent more at the bank", () => ({ taken: e.taken.map((t) => (t === mine ? { ...t, transfer: { ...t.transfer, amountCents: t.transfer.amountCents + 1 } } : t)) }));
  await changed(e, "another payee at the bank", () => ({ taken: e.taken.map((t) => (t === mine ? { ...t, transfer: { ...t.transfer, beneficiaryId: "someone-else" } } : t)) }));
  await changed(e, "another account behind the payee", ({ ledger }) => { ledger(`UPDATE beneficiaries SET iban_sha256 = '${"0".repeat(64)}'`); });
  await changed(e, "another currency at the bank", () => ({ taken: e.taken.map((t) => (t === mine ? { ...t, transfer: { ...t.transfer, currency: "USD" } } : t)) }));
  await changed(e, "paid in the ledger, and not at the bank", () => ({ taken: e.taken.filter((t) => t !== mine) }));
  await changed(e, "a bill that is gone", ({ ledger }) => { ledger(`PRAGMA foreign_keys = OFF; DELETE FROM ap_invoices WHERE invoice_no = '${no}'`); });
  await changed(e, "a payout left half way", ({ ledger }) => { ledger(`UPDATE transfers SET status = 'SUBMITTING' WHERE invoice_no LIKE '${no}%'`); });
  await changed(e, "another company's words", ({ ledger }) => { ledger(`UPDATE ap_invoices SET review_note = 'for ${second!.mark}' WHERE invoice_no = '${no}'`); });
  await changed(e, "a changed line of the log", ({ ledger }) => { ledger("DROP TRIGGER IF EXISTS audit_no_update; DROP TRIGGER IF EXISTS audit_log_no_update; UPDATE audit_log SET subject = 'x' WHERE seq = 5"); });
  await changed(e, "a changed line of the copy", ({ cloud }) => { cloud(`UPDATE audit_rows SET subject = 'x' WHERE tenant_id = '${first!.id}' AND seq = 5`); });
}

describe("the short exercise", () => {
  let r: Awaited<ReturnType<typeof runExercise>>;
  beforeAll(async () => { r = await runExercise({ ...SHORT, seed: 20261230 }, undefined, [], async (e) => { if (e.name === "random") await plant(e); }); }, 300_000);

  it("nothing is paid twice, unsigned, lost, stuck or shown to another, and the books hold together", () => {
    expect(r.wrong).toEqual([]);
    expect(r.faults).toEqual(NONE);
    expect(r.failures.map((f) => f.id).sort()).toEqual(expect.arrayContaining(["bank-late", "bank-lost", "bank-twice", "bank-unheard", "disk-full", "hostile", "killed-at-each-step", "killed-at-random", "lease-taken", "load"]));
    expect(r.failures.flatMap((f) => f.not_as_expected)).toEqual([]);
    expect(r.load.no_answer).toBe(0);
  });

  it("it was killed where it was to be: at the bank before and after the payment's own line, and after it was paid", () => {
    expect(r.steps.map((s) => s.stood)).toEqual(["SUBMITTING", "SUBMITTING", "PAID"]);
    expect(r.steps[0]!.after).toBe("the bank has paid, and has not answered yet");
    expect(r.bank.transfers).toBe(r.bills.paid);
    expect(r.bills.paid).toBeGreaterThan(15);
  });

  it.each<[string, Kind[], RegExp | null]>([
    ["nothing", [], null],
    ["a second transfer for one bill", ["paid_twice", "lost"], /was paid 2 times at the bank/],
    ["a payment nobody signed", ["unsigned"], /no phone of its company signed those terms/],
    ["a cent more at the bank", ["unsigned", "lost"], /a bill of/],
    ["another payee at the bank", ["unsigned"], /to another payee than the one that was signed for/],
    ["another account behind the payee", ["unsigned"], /whose account is not the one on the bill/],
    ["another currency at the bank", ["unsigned"], /in USD, and EUR was signed for/],
    ["paid in the ledger, and not at the bank", ["lost"], /the bank never took it in/],
    ["a bill that is gone", ["lost"], /was taken in, and is nowhere/],
    ["a payout left half way", ["stuck"], /nothing says why/],
    ["another company's words", ["crossed"], /stands in .*'s ap_invoices/],
    ["a changed line of the log", ["chain"], /the audit log of .* breaks at row 5/],
    ["a changed line of the copy", ["chain"], /in the cloud's database: audit chain/],
  ])("%s: seen, and named", (name, kinds, words) => {
    expect(planted[name]!.kinds.sort(), planted[name]!.what).toEqual([...kinds].sort());
    if (words) expect(planted[name]!.what).toMatch(words);
  });
});

describe("the record of the long one", () => {
  let r: ExerciseRecord;
  beforeAll(() => { r = ExerciseRecord.parse(JSON.parse(readFileSync("docs/evidence/azure-exercise.json", "utf8"))); });
  it("holds what it has to, and its page and schema are the ones the program writes from it", () => {
    expect(readFileSync("docs/evidence/azure-exercise.schema.json", "utf8")).toBe(schemaText());
    expect(readFileSync("docs/exercise.md", "utf8")).toBe(pageOf(r));
  });
  it("is of the whole of it: every way to break it, after each step of a payment, and its faults are the ones it names", () => {
    expect(r.form).toBe("long");
    // Each one of them; the last one or two are there in some payments only.
    expect(r.steps_of_a_payment).toBeGreaterThan(50);
    expect(r.steps.map((s) => s.step).slice(0, r.steps_of_a_payment)).toEqual(Array.from({ length: r.steps_of_a_payment }, (_, i) => i + 1));
    const bank = LONG.bank * LONG.each;
    expect(Object.fromEntries(r.failures.map((f) => [f.id, f.times]))).toEqual({
      load: 1, hostile: 4, "killed-at-each-step": r.steps.length, "killed-at-random": LONG.random, "bank-late": bank, "bank-twice": bank, "bank-lost": bank, "bank-unheard": bank, "bank-silent": expect.any(Number) as number,
      "disk-full": LONG.full, "write-refused": expect.any(Number) as number, "lease-taken": LONG.takeovers, frozen: LONG.frozen, "copy-silent": 3, "stores-away": 6, "lease-silent": 1, "vault-silent": 1, "killed-real-time": LONG.realClock,
    });
    expect(Object.values(r.faults).reduce((a, b) => a + b, 0)).toBe(r.wrong.length);
    expect(r.bills.paid + r.bills.waiting + r.bills.unsigned + r.bills.refused).toBe(r.bills.handed_in);
  });
});
