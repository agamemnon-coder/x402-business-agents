// Converts one company's ledger (24 Dec 2026): every fingerprint of an account becomes a mark (./accountMark.ts), and every
// full account number and read text is encrypted (./sealedColumns.ts). All of it in one transaction: half converted, two
// rows of one account would look like two accounts, and a check of "paid already" or "denied before" would miss. Any
// failure leaves the ledger as it was, plain and working.
//
// Called only while a company's engine opens (cloud/src/engine/hostWorker.ts openHost), before anything else can hold a
// value of the old form, and only where the deployment switched it on: there is no way back but the older reader, and a
// company whose key is lost for good can no longer be paid from (docs/security/key-management.md).
import { audit } from "../audit/log.js";
import { VOP_TABLES } from "../policy/vop.js";
import { CALLBACK_TABLES } from "../policy/callbackVerify.js";
import { PAYEE_COOLING_TABLES } from "../policy/payeeCooling.js";
import { isMarked, markUnder, plainAccountSha, type MarkOf } from "./accountMark.js";
import { LEDGER_SEALED, ledgerSealOf, sealLedgerText } from "./ledgerSeal.js";
import type { DB } from "./open.js";
import { BILL_CALL_TABLES } from "./billCallTables.js";
import { beforeConversion, openColumn, sealColumn, SEALED_COLUMNS, type SealedColumn } from "./sealedColumns.js";

/** Every column that holds an account's fingerprint. */
export const ACCOUNT_COLUMNS = [
  ["beneficiaries", "iban_sha256"], ["invoices", "iban_sha256"], ["callback_tasks", "account_sha256"], ["callback_restarts", "account_sha256"],
  ["payee_cooling", "account_sha256"], ["vop_checks", "account_sha256"], ["bank_statement_entries", "iban_sha256"],
  ["bill_calls", "account_sha256"], ["ap_paid_elsewhere", "account_sha256"],
] as const;
/** And those that hold a hash over an account and what stands beside it, which gives the account back as easily. */
const HASHED_BESIDE = [["bank_statement_entries", "content_sha256", "statement-line"], ["payee_name_checks", "check_key", "payee-name"]] as const satisfies readonly (readonly [string, string, MarkOf])[];

/** A supplier added on a route keeps the fingerprint of its account key in its details too. */
const DETAIL = "CASE WHEN json_valid(NEW.details_json) THEN json_extract(NEW.details_json, '$.account_key_sha256') END";
const FORM = "(SELECT form FROM account_form WHERE id = 'main')";
const refuse = (name: string, on: string, table: string, bad: string) =>
  `CREATE TRIGGER IF NOT EXISTS ${name} BEFORE ${on} ON ${table} WHEN ${bad} BEGIN SELECT RAISE(ABORT, 'an account is kept in this ledger as its mark only (src/db/accountMark.ts)'); END;`;

/** What makes a converted ledger refuse a fingerprint in any other form than its own. */
function formTriggers(): string[] {
  const other = (v: string) => `${v} IS NOT NULL AND (substr(${v}, 1, 12) <> 'k1.' || ${FORM} || '.' OR length(${v}) <> 76)`;
  const unknown = (v: string) => `${v} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM account_marks WHERE mark = ${v})`;
  const both = (table: string, column: string, v: string, bad: string) =>
    [refuse(`account_form_${table}_${column}_new`, "INSERT", table, bad), refuse(`account_form_${table}_${column}_change`, `UPDATE OF ${column}`, table, bad)].map((x) => x.replaceAll("$V", v));
  return [
    ...ACCOUNT_COLUMNS.flatMap(([t, c]) => both(t, c, `NEW.${c}`, `(${other("$V")}) OR (${unknown("$V")})`)),
    ...HASHED_BESIDE.flatMap(([t, c]) => both(t, c, `NEW.${c}`, other("$V"))),
    ...both("beneficiaries", "details_json", `(${DETAIL})`, `(${other("$V")}) OR (${unknown("$V")})`),
  ];
}

export interface Converted { accounts: number; marks: number; texts: number }

type Row = Record<string, string | number | null>;

/**
 * Converts this ledger, or gives null when it is converted already. Throws, and changes nothing, where the key is away or
 * any value does not come back as it was.
 */
export function convertAccounts(db: DB, now = new Date()): Converted | null {
  if (isMarked(db)) return null;
  const seal = ledgerSealOf(db);
  if (!seal?.mark || !seal.on()) throw new Error("this company has no key to mark its accounts with; its ledger stays as it is");
  // Made by the checks that use them, when first used: made here so that their triggers stand from the start.
  db.exec(VOP_TABLES); db.exec(CALLBACK_TABLES); db.exec(PAYEE_COOLING_TABLES); db.exec(BILL_CALL_TABLES);
  return db.transaction((): Converted => {
    if (isMarked(db)) return { accounts: 0, marks: 0, texts: 0 };
    const kid = seal.mark!(null, "purser-account-form").kid;
    const all = (sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[];
    const before = groups(db);

    // A statement line and a correction are recorded once and never changed: only the form changes here, and the rule
    // stands again before this transaction ends.
    const fixed = all("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name IN ('bank_statement_entries_no_update', 'ap_corrections_no_update')");
    for (const t of fixed) db.exec(`DROP TRIGGER ${String(t.name)}`);

    // The plain hashes, each with its mark; one mark for one account, wherever it stands.
    const marks = new Map<string, string>();
    const keep = db.prepare("INSERT INTO account_marks (mark, sealed_sha) VALUES (?, ?)");
    const markOf = (plain: string): string => {
      const known = marks.get(plain);
      if (known) return known;
      const mark = markUnder(db, kid, plain);
      keep.run(mark, sealLedgerText(db, plain, `account_marks|${mark}`));
      marks.set(plain, mark);
      return mark;
    };
    let accounts = 0;
    for (const [table, column] of ACCOUNT_COLUMNS) {
      const put = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`);
      for (const r of all(`SELECT rowid AS at, ${column} AS v FROM ${table} WHERE ${column} IS NOT NULL`)) accounts += put.run(markOf(String(r.v)), r.at).changes;
    }
    for (const r of all("SELECT beneficiary_id AS id, details_json AS j FROM beneficiaries WHERE details_json IS NOT NULL")) {
      const details = JSON.parse(String(r.j)) as Record<string, unknown>;
      if (typeof details.account_key_sha256 !== "string") continue;
      db.prepare("UPDATE beneficiaries SET details_json = ? WHERE beneficiary_id = ?").run(JSON.stringify({ ...details, account_key_sha256: markOf(details.account_key_sha256) }), r.id);
      accounts++;
    }
    for (const [table, column, of] of HASHED_BESIDE) {
      const put = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`);
      for (const r of all(`SELECT rowid AS at, ${column} AS v FROM ${table}`)) put.run(markUnder(db, kid, String(r.v), of), r.at);
    }
    markMails(db, kid);
    // Purser's own reference of a name check was made of the name and the IBAN until today; nothing compares it.
    db.prepare("UPDATE vop_checks SET provider_ref = substr(provider_ref, 1, instr(provider_ref, ':')) || 'sealed' WHERE provider_ref LIKE 'airwallex:%' OR provider_ref LIKE 'stand-in:%'").run();

    db.prepare("INSERT INTO account_form (id, form, since) VALUES ('main', ?, ?)").run(kid, now.toISOString());

    // The account numbers in full and the texts they stand in.
    let texts = 0;
    for (const [name, keys] of Object.entries(SEALED_COLUMNS) as [SealedColumn, readonly string[]][]) {
      const [table, column] = name.split(".") as [string, string], where = keys.map((k) => `${k} = ?`).join(" AND ");
      const one = db.prepare(`SELECT ${column} AS v FROM ${table} WHERE ${where}`), put = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${where}`);
      for (const r of all(`SELECT ${keys.join(", ")} FROM ${table} WHERE ${column} IS NOT NULL`)) {
        const row = keys.map((k) => r[k]!), plain = beforeConversion(db, name, row, (one.get(...row) as { v: string }).v);
        put.run(sealColumn(db, name, row, plain), ...row);
        if (openColumn(db, name, row, (one.get(...row) as { v: string }).v) !== plain) throw new Error(`a value of ${name} did not read back`);
        texts++;
      }
    }

    for (const t of fixed) db.exec(String(t.sql));
    for (const sql of formTriggers()) db.exec(sql);

    // The same accounts are one account as before, none is left plain, and each mark gives its hash back.
    if (groups(db) !== before) throw new Error("the accounts are not grouped as they were");
    for (const [plain, mark] of marks) if (plainAccountSha(db, mark) !== plain) throw new Error("a mark did not give its account back");
    if (all("SELECT 1 AS x FROM account_marks WHERE substr(sealed_sha, 1, ?) <> ? LIMIT 1", LEDGER_SEALED.length, LEDGER_SEALED).length) throw new Error("the hash behind a mark was not encrypted");
    audit(db, "system", "ledger.accounts_marked", kid, { accounts, marks: marks.size, texts, what: "every account's fingerprint is now an HMAC under the company's key, and every account number and read text of this ledger is encrypted; nothing else changed" }, now);
    return { accounts, marks: marks.size, texts };
  }).immediate();
}

/**
 * The accounts an e-mail wrote (src/ap/mailWords.ts), kept with the document it brought and with a file that waits apart
 * (src/ap/fileQuarantine.ts): their hashes become marks as well, which is how later checks compare them.
 */
function markMails(db: DB, kid: string): void {
  const json = (v: unknown): Record<string, unknown> | null => { try { const x: unknown = typeof v === "string" ? JSON.parse(v) : v; return x && typeof x === "object" ? x as Record<string, unknown> : null; } catch { return null; } };
  const marked = (warning: Record<string, unknown>) => ({ ...warning, accounts: (warning.accounts as unknown[]).map((a) => {
    const sha = json(a)?.sha256;
    return typeof sha === "string" && /^[0-9a-f]{64}$/.test(sha) ? { ...a as object, sha256: markUnder(db, kid, sha) } : a;
  }) });
  for (const r of db.prepare("SELECT sha256 AS id, meta_json AS j FROM ap_documents WHERE instr(meta_json, 'mail_warning') > 0").all() as Row[]) {
    const meta = json(r.j), warning = json(meta?.mail_warning);
    if (meta && Array.isArray(warning?.accounts)) db.prepare("UPDATE ap_documents SET meta_json = ? WHERE sha256 = ?").run(JSON.stringify({ ...meta, mail_warning: JSON.stringify(marked(warning)) }), r.id);
  }
  if (!(db.prepare("PRAGMA table_info(ap_file_quarantine)").all() as { name: string }[]).some((c) => c.name === "carry_json")) return;
  for (const r of db.prepare("SELECT id, carry_json AS j FROM ap_file_quarantine WHERE carry_json IS NOT NULL").all() as Row[]) {
    const carry = json(r.j), mail = json(carry?.mail), warning = json(mail?.warning);
    if (carry && mail && Array.isArray(warning?.accounts)) db.prepare("UPDATE ap_file_quarantine SET carry_json = ? WHERE id = ?").run(JSON.stringify({ ...carry, mail: { ...mail, warning: marked(warning) } }), r.id);
  }
}

/** How the accounts of each table fall into groups: the same before and after. */
function groups(db: DB): string {
  return ACCOUNT_COLUMNS.map(([t, c]) => `${t}.${c}:${(db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${c} IS NOT NULL GROUP BY ${c} ORDER BY n`).all() as { n: number }[]).map((r) => r.n).join(",")}`).join(" ");
}
