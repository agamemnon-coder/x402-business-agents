// The ledger's schema and the columns added since: every step the opener runs after the file is open. Nothing here
// touches Node (no file, no path): src/db/open.ts calls it for a better-sqlite3 file with the two .sql texts it read,
// and a Durable Object calls it over its own SQLite with the same texts (src/db/doSql.ts).
import type { DB } from "./open.js";

/**
 * The schema and the migrations, safe for several processes opening one ledger at once (the runner and the world start
 * together; review of 5e27de0: two openers both added a missing column, "duplicate column name"). Every check-then-
 * change runs inside one IMMEDIATE transaction, so a second opener waits for the first and then finds nothing to do; a
 * crash rolls it back. (Better-sqlite3 transactions are synchronous, so no writer holds the lock for long.) The two
 * table swaps that need foreign keys off, which SQLite ignores inside a transaction, re-check inside their own
 * IMMEDIATE transactions. Every step is idempotent.
 */
export function prepareDb(db: DB, schema: string, ledger: string): void {
  db.transaction(() => {
    // Red team round 2 (finding E): the per-bill trigger is scoped to the supplier now. CREATE TRIGGER IF NOT EXISTS keeps
    // an older one, so a ledger whose trigger is not this one (it names no account) has it dropped and made again below.
    const bill = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'one_live_transfer_per_bill'").get() as { sql?: string } | undefined;
    // P10-032 (26 Dec 2026): and it looks at the payouts of this bill's numbers alone, not at every payout on file.
    if (bill && !(String(bill.sql ?? "").includes("iban_sha256") && String(bill.sql ?? "").includes("t.invoice_no IN (SELECT"))) db.exec("DROP TRIGGER IF EXISTS one_live_transfer_per_bill");
    db.exec(schema);
    db.exec(ledger);
    migrate(db);
  }).immediate();
  allowPasskeyApprovals(db);
  allowPolicyApprovals(db);
  allowPasskeyRejections(db);
  allowBookedBeforeFile(db);
  allowCorrectedClears(db);
}

/** Columns added after a ledger was first created. Each runs once; CREATE TABLE covers new ledgers. */
function migrate(db: DB): void {
  const has = (table: string, column: string) =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column);
  // Backend review B4: the policy version a proposal, an approval and a hold were made under.
  for (const t of ["proposals", "approvals", "holds"]) if (!has(t, "policy_version")) db.exec(`ALTER TABLE ${t} ADD COLUMN policy_version INTEGER`);
  // Bookkeeping core: a sale's key on its stock move (review of PR #108, finding 4), once per sale.
  if (!has("stock_moves", "ref")) db.exec("ALTER TABLE stock_moves ADD COLUMN ref TEXT");
  // Books (master list 126): the CFO's Face ID hash and the rail's id next to doc_sha256; nullable, never back-filled.
  for (const c of ["approval_sha256", "rail_ref"]) if (!has("ledger_entries", c)) db.exec(`ALTER TABLE ledger_entries ADD COLUMN ${c} TEXT`);
  // During-pilot item 1: the company's own ledger account of a line; nullable, never back-filled.
  if (!has("ledger_lines", "own_account")) db.exec("ALTER TABLE ledger_lines ADD COLUMN own_account TEXT");
  // Period lock review: the last entry at lock time, so a row written later into a closed month is caught by its id.
  if (!has("ledger_locks", "last_entry_id")) db.exec("ALTER TABLE ledger_locks ADD COLUMN last_entry_id INTEGER");
  if (!has("ledger_locks", "last_entry_hash")) db.exec("ALTER TABLE ledger_locks ADD COLUMN last_entry_hash TEXT");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS stock_moves_ref ON stock_moves (sku, ref) WHERE ref IS NOT NULL");
  if (!has("sales", "requirements_json")) db.exec("ALTER TABLE sales ADD COLUMN requirements_json TEXT");
  if (!has("upstream_purchases", "supplier")) db.exec("ALTER TABLE upstream_purchases ADD COLUMN supplier TEXT");
  if (!has("transfers", "fee_actual")) db.exec("ALTER TABLE transfers ADD COLUMN fee_actual TEXT");
  // Red team 6: a scan's transcription, so its text checks run again on a recheck.
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_scan_readings'").get() && !has("ap_scan_readings", "transcription")) db.exec("ALTER TABLE ap_scan_readings ADD COLUMN transcription TEXT");
  if (!has("beneficiaries", "status")) db.exec("ALTER TABLE beneficiaries ADD COLUMN status TEXT NOT NULL DEFAULT 'ACTIVE'");
  // Payables FX payouts: the route a supplier added through payee_add is paid on (masked account, method, clearing).
  if (!has("beneficiaries", "details_json")) db.exec("ALTER TABLE beneficiaries ADD COLUMN details_json TEXT");
  if (!has("payee_adds", "details_json")) db.exec("ALTER TABLE payee_adds ADD COLUMN details_json TEXT");
  // Red team round 4: a credit note counts against the supplier's invoices only once a person accepted it.
  for (const c of ["credit_accepted_at", "credit_accepted_by"]) if (!has("ap_invoices", c)) db.exec(`ALTER TABLE ap_invoices ADD COLUMN ${c} TEXT`);
  // 19 Nov, adversarial eval v3: the months an invoice printed that it bills for (src/ap/period.ts), as JSON; never back-filled.
  if (!has("ap_invoices", "period")) db.exec("ALTER TABLE ap_invoices ADD COLUMN period TEXT");
  // 19 Nov, third round (adversarial eval v4): the lines an invoice printed (src/ap/period.ts itemLines), as JSON; never back-filled.
  if (!has("ap_invoices", "lines")) db.exec("ALTER TABLE ap_invoices ADD COLUMN lines TEXT");
  // 22 Dec 2026: a statement line's counterparty account by its SHA-256 (src/payouts/unmatchedLines.ts); never back-filled.
  if (!has("bank_statement_entries", "iban_sha256")) db.exec("ALTER TABLE bank_statement_entries ADD COLUMN iban_sha256 TEXT");
  // 22 Dec 2026, money-path review: the issue date the parser read itself, beside the model's; never back-filled.
  if (!has("ap_invoices", "own_issue_date")) db.exec("ALTER TABLE ap_invoices ADD COLUMN own_issue_date TEXT");
  // 22 Dec 2026, the pilot walk: the invoice a credit note credits, by the number its own lines name; never back-filled.
  if (!has("ap_invoices", "credits_no")) db.exec("ALTER TABLE ap_invoices ADD COLUMN credits_no TEXT");
  // 1 January 2027: a bill of a supplier nobody accepted yet is no longer booked (src/ap/books.ts bookable). One that stands in the books now may
  // be in a file at the accountant's already, so it keeps its place: marked once, when the column is made.
  if (!has("ap_invoices", "booked_before")) {
    db.exec("ALTER TABLE ap_invoices ADD COLUMN booked_before INTEGER");
    db.exec(`UPDATE ap_invoices SET booked_before = 1 WHERE status = 'needs_vendor' AND (EXISTS (SELECT 1 FROM ap_sink_events s WHERE s.invoice_id = ap_invoices.id AND s.event = 'accrual')
      OR EXISTS (SELECT 1 FROM ledger_entries e WHERE (e.source_key = 'ap-accrual|' || ap_invoices.id OR e.source_key LIKE 'ap-accrual|' || ap_invoices.id || '@v%')
        AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses = e.entry_id)))`);
  }
  // D24: who decided each money action, recorded when it starts (src/provenance/origin.ts); readers look events up by name.
  db.exec("CREATE INDEX IF NOT EXISTS audit_event ON audit_log (event, seq)");
  // P10-032 (26 Dec 2026): what one payment asks of the ledger stays the same however many came before it.
  db.exec("CREATE INDEX IF NOT EXISTS audit_subject ON audit_log (subject, event, seq)");
  db.exec("CREATE INDEX IF NOT EXISTS ledger_entries_reverses ON ledger_entries (reverses) WHERE reverses IS NOT NULL");
  db.exec("CREATE INDEX IF NOT EXISTS transfers_replaces ON transfers (replaces_request_id)");
  for (const t of ["holds", "refunds", "sweeps", "upstream_purchases", "transfers", "money_steps"]) if (!has(t, "origin_json")) db.exec(`ALTER TABLE ${t} ADD COLUMN origin_json TEXT`);
  if (!has("sales", "scheme")) db.exec("ALTER TABLE sales ADD COLUMN scheme TEXT NOT NULL DEFAULT 'exact'");
  if (!has("sales", "clearing_json")) db.exec("ALTER TABLE sales ADD COLUMN clearing_json TEXT");
  // E1: more than one person may hold an active passkey (one each), and an enrolment window may add a named person.
  db.exec("DROP INDEX IF EXISTS one_active_passkey");
  if (!has("passkey_enrolments", "label")) db.exec("ALTER TABLE passkey_enrolments ADD COLUMN label TEXT");
  if (!has("passkey_enrolments", "adds")) db.exec("ALTER TABLE passkey_enrolments ADD COLUMN adds INTEGER NOT NULL DEFAULT 0");
  // Card controls (governance: what, in which currency, until when).
  if (!has("cards", "allowed_mccs")) {
    db.exec("ALTER TABLE cards ADD COLUMN allowed_mccs TEXT NOT NULL DEFAULT ''");
    db.exec("ALTER TABLE cards ADD COLUMN allowed_currencies TEXT NOT NULL DEFAULT ''");
    db.exec("ALTER TABLE cards ADD COLUMN active_to TEXT");
  }
  // Card hours (Purser-enforced, src/policy/cardHours.ts), and the policy version each card transaction was allowed under.
  if (!has("cards", "hours")) db.exec("ALTER TABLE cards ADD COLUMN hours TEXT");
  if (!has("card_transactions", "policy_version")) db.exec("ALTER TABLE card_transactions ADD COLUMN policy_version INTEGER");
  // 25 Dec 2026: what became of an approved charge (src/policy/cardMoney.ts); null: only the authorisation is known.
  if (!has("card_transactions", "money_state")) {
    db.exec("ALTER TABLE card_transactions ADD COLUMN lifecycle_id TEXT");
    db.exec("ALTER TABLE card_transactions ADD COLUMN settled_cents INTEGER CHECK (settled_cents IS NULL OR settled_cents >= 0)");
    db.exec("ALTER TABLE card_transactions ADD COLUMN open_cents INTEGER CHECK (open_cents IS NULL OR open_cents >= 0)");
    db.exec("ALTER TABLE card_transactions ADD COLUMN money_state TEXT CHECK (money_state IS NULL OR money_state IN ('AUTHORISED', 'PART_SETTLED', 'SETTLED', 'RELEASED'))");
  }
  // Task cards are reserved (PENDING) before Airwallex is asked: widen the status check of an older table.
  const tc = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'task_cards'").get() as { sql: string } | undefined;
  if (tc && !tc.sql.includes("'PENDING'")) {
    db.exec(`ALTER TABLE task_cards RENAME TO task_cards_old;
      CREATE TABLE task_cards (task_id TEXT PRIMARY KEY CHECK (task_id LIKE 'task:%'), proposal_id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, purpose TEXT NOT NULL,
        mccs TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), valid_until TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACTIVE', 'USED', 'FAILED')), created_at TEXT NOT NULL);
      INSERT INTO task_cards SELECT * FROM task_cards_old; DROP TABLE task_cards_old;`);
  }
  // Dispute decisions (decided once): columns added while the table was being built, for a ledger made in between.
  for (const [column, ddl] of [["audited", "INTEGER NOT NULL DEFAULT 0"], ["attempts", "INTEGER NOT NULL DEFAULT 0"], ["attempted_at", "TEXT"], ["handover_json", "TEXT NOT NULL DEFAULT '[]'"], ["handover_proposal", "TEXT"], ["carrier", "TEXT"], ["held_json", "TEXT NOT NULL DEFAULT '{}'"], ["sent_json", "TEXT NOT NULL DEFAULT '[]'"]] as const) {
    if (!has("dispute_decisions", column)) db.exec(`ALTER TABLE dispute_decisions ADD COLUMN ${column} ${ddl}`);
  }
  // Velocity limits: a Metal payment's id, so a retry under it is counted once.
  if (!has("velocity_events", "payment_id")) {
    db.exec("ALTER TABLE velocity_events ADD COLUMN payment_id TEXT");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS velocity_payment_id ON velocity_events (payment_id)");
  }
  // Payables: a new-supplier request whose proposal died is CLOSED (review, 8 November), for a ledger made before.
  const pa = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payee_adds'").get() as { sql: string } | undefined;
  if (pa && !pa.sql.includes("'CLOSED'")) {
    // Copied by column name, details_json (FX payouts) included: the old table may or may not have it yet.
    const cols = ["add_id", "vendor", "iban", "bic", "source", "requested_by", "verification_json", "details_json", "proposal_id", "status", "created_at"]
      .filter((c) => has("payee_adds", c)).join(", ");
    db.exec(`ALTER TABLE payee_adds RENAME TO payee_adds_old;
      CREATE TABLE payee_adds (add_id TEXT PRIMARY KEY, vendor TEXT NOT NULL, iban TEXT NOT NULL, bic TEXT NOT NULL, source TEXT, requested_by TEXT NOT NULL,
        verification_json TEXT, details_json TEXT, proposal_id TEXT, status TEXT NOT NULL CHECK (status IN ('REQUESTED', 'VERIFIED', 'PROPOSED', 'APPLIED', 'CLOSED')), created_at TEXT NOT NULL);
      INSERT INTO payee_adds (${cols}) SELECT ${cols} FROM payee_adds_old; DROP TABLE payee_adds_old;`);
  }
  // Finality evidence (enterprise item 3): CERTIFIED became REPORTED (the BLS signature is not verified), and NOT_FOUND.
  const fe = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'finality_evidence'").get() as { sql: string } | undefined;
  if (fe && !fe.sql.includes("'REPORTED'")) {
    db.exec(`ALTER TABLE finality_evidence RENAME TO finality_evidence_old;
      CREATE TABLE finality_evidence (tx TEXT PRIMARY KEY, block_hash TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('REPORTED', 'FAILED', 'NOT_KEPT', 'NOT_FOUND')), recorded_at TEXT NOT NULL);
      INSERT INTO finality_evidence SELECT tx, block_hash, CASE status WHEN 'CERTIFIED' THEN 'REPORTED' ELSE status END, recorded_at FROM finality_evidence_old;
      DROP TABLE finality_evidence_old;`);
  }
  // Money in by card (src/airwallex/acceptance.ts): webhook events about a PaymentIntent get their own object.
  const ae = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'airwallex_events'").get() as { sql: string } | undefined;
  if (ae && !ae.sql.includes("'payment_intent'")) {
    db.exec(`ALTER TABLE airwallex_events RENAME TO airwallex_events_old;
      CREATE TABLE airwallex_events (event_id TEXT PRIMARY KEY, name TEXT NOT NULL,
        object TEXT NOT NULL CHECK (object IN ('card_transaction', 'card', 'transfer', 'conversion', 'deposit', 'payment_intent', 'other')),
        object_id TEXT, status TEXT, amount_cents INTEGER, currency TEXT, agrees INTEGER CHECK (agrees IN (0, 1)), outcome TEXT NOT NULL, received_at TEXT NOT NULL);
      INSERT INTO airwallex_events SELECT event_id, name, object, object_id, status, amount_cents, currency, agrees, outcome, received_at FROM airwallex_events_old;
      DROP TABLE airwallex_events_old;`);
  }
  // A payout that came back after PAID (src/payouts/follow.ts): the sink takes the payment back as a "return" event.
  const se = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ap_sink_events'").get() as { sql: string } | undefined;
  if (se && !se.sql.includes("'return'")) {
    db.exec(`ALTER TABLE ap_sink_events RENAME TO ap_sink_events_old;
      CREATE TABLE ap_sink_events (invoice_id TEXT NOT NULL REFERENCES ap_invoices(id),
        event TEXT NOT NULL CHECK (event IN ('accrual', 'payment', 'reversal', 'return')), sink TEXT NOT NULL, pushed_at TEXT NOT NULL,
        PRIMARY KEY (invoice_id, event, sink));
      INSERT INTO ap_sink_events SELECT invoice_id, event, sink, pushed_at FROM ap_sink_events_old;
      DROP TABLE ap_sink_events_old;`);
  }
  settlementsTable(db);
}

const SETTLEMENT_COLUMNS = "key, payer, nonce, price_cents, status, sale_id, tx_hash, detail, started_at, updated_at";

/**
 * Ledgers from the first sale_settlements (2 November): the CHARGED state came with the reconciliation of rows left
 * SETTLING, and valid_before with its check on chain. Nothing references this table, so it is rebuilt with its rows, in
 * one IMMEDIATE transaction (SQLite rolls DDL back): a crash leaves the old table whole, and a second process opening
 * the ledger at the same moment waits, then finds it done. Rows stranded by a rebuild without that transaction (in
 * sale_settlements_old, beside an empty new table) are brought back.
 */
export function settlementsTable(db: DB): void {
  const sqlOf = (name: string) => (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) as { sql: string } | undefined)?.sql;
  const due = () => {
    const sql = sqlOf("sale_settlements");
    return !!sqlOf("sale_settlements_old") || (!!sql && (!sql.includes("'CHARGED'") || !sql.includes("valid_before")));
  };
  if (!due()) return;
  db.transaction(() => {
    if (!due()) return; // another process did it while this one waited for the lock
    const cols = (name: string) => (db.prepare(`PRAGMA table_info(${name})`).all() as { name: string }[]).map((c) => c.name);
    const copy = (from: string) => {
      const have = new Set(cols(from));
      const list = [...SETTLEMENT_COLUMNS.split(", "), "valid_before"].filter((c) => have.has(c)).join(", ");
      // The newest copy of a row wins: the current table is copied first, the stranded one only fills in. Plain INSERT
      // (not OR IGNORE, which would also drop a row the new table refuses): any refusal rolls the whole rebuild back.
      db.exec(`INSERT INTO sale_settlements_v2 (${list}) SELECT ${list} FROM ${from} WHERE key NOT IN (SELECT key FROM sale_settlements_v2)`);
    };
    db.exec(`DROP TABLE IF EXISTS sale_settlements_v2;
      CREATE TABLE sale_settlements_v2 (key TEXT PRIMARY KEY, payer TEXT NOT NULL, nonce TEXT NOT NULL, price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
        status TEXT NOT NULL CHECK (status IN ('SETTLING', 'DONE', 'FAILED', 'CHARGED')), sale_id INTEGER REFERENCES sales(sale_id), tx_hash TEXT, detail TEXT,
        valid_before INTEGER, started_at TEXT NOT NULL, updated_at TEXT NOT NULL);`);
    for (const t of ["sale_settlements", "sale_settlements_old"]) {
      if (!sqlOf(t)) continue;
      copy(t);
      db.exec(`DROP TABLE ${t}`);
    }
    db.exec(`ALTER TABLE sale_settlements_v2 RENAME TO sale_settlements;
      DROP INDEX IF EXISTS sale_settlements_open;
      CREATE INDEX sale_settlements_open ON sale_settlements (status);`);
  }).immediate();
}

/** Ledgers from before passkey approvals: SQLite cannot change a CHECK, so the approvals table is rebuilt once. */
function allowPasskeyApprovals(db: DB): void {
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'approvals'").get() as { sql: string };
  if (sql.includes("'passkey'")) return;
  const ddl = sql
    .replace(/^CREATE TABLE "?approvals"?/, "CREATE TABLE approvals_v2")
    .replace("CHECK (method IN ('web', 'cli', 'telegram'))", "CHECK (method IN ('web', 'cli', 'telegram', 'passkey'))");
  if (!ddl.startsWith("CREATE TABLE approvals_v2") || !ddl.includes("'passkey'")) throw new Error("the approvals table has an unexpected shape; not migrating it");
  // Foreign keys must be off while the table is swapped; the check below proves nothing dangles.
  db.pragma("foreign_keys = OFF");
  try {
    db.transaction(() => {
      // Another process may have done it while this one waited for the lock.
      if (((db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'approvals'").get() as { sql: string }).sql).includes("'passkey'")) return;
      db.exec(ddl);
      db.exec("INSERT INTO approvals_v2 SELECT * FROM approvals");
      db.exec("DROP TABLE approvals");
      db.exec("ALTER TABLE approvals_v2 RENAME TO approvals");
      const dangling = db.pragma("foreign_key_check(approvals)") as unknown[];
      if (dangling.length > 0) throw new Error(`foreign key check failed after migrating approvals: ${JSON.stringify(dangling)}`);
    }).immediate();
  } finally {
    db.pragma("foreign_keys = ON");
  }
}

/**
 * Ledgers from before payments approved within the CFO's limit (16 Nov, src/policy/approvals.ts approveWithinLimit):
 * the approvals table's method CHECK gains 'policy' (rebuilt once, as for passkey approvals above).
 */
function allowPolicyApprovals(db: DB): void {
  const before = "CHECK (method IN ('web', 'cli', 'telegram', 'passkey'))";
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'approvals'").get() as { sql: string };
  if (sql.includes("'policy'")) return;
  const ddl = sql
    .replace(/^CREATE TABLE "?approvals"?/, "CREATE TABLE approvals_v3")
    .replace(before, "CHECK (method IN ('web', 'cli', 'telegram', 'passkey', 'policy'))");
  if (!ddl.startsWith("CREATE TABLE approvals_v3") || !ddl.includes("'policy'")) throw new Error("the approvals table has an unexpected shape; not migrating it");
  db.pragma("foreign_keys = OFF");
  try {
    db.transaction(() => {
      if (((db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'approvals'").get() as { sql: string }).sql).includes("'policy'")) return;
      db.exec(ddl);
      db.exec("INSERT INTO approvals_v3 SELECT * FROM approvals");
      db.exec("DROP TABLE approvals");
      db.exec("ALTER TABLE approvals_v3 RENAME TO approvals");
      const dangling = db.pragma("foreign_key_check(approvals)") as unknown[];
      if (dangling.length > 0) throw new Error(`foreign key check failed after migrating approvals: ${JSON.stringify(dangling)}`);
    }).immediate();
  } finally {
    db.pragma("foreign_keys = ON");
  }
}

/** Ledgers from before passkey rejections: the stored-signature table's outcome CHECK gains 'REJECTED' (rebuilt once). */
function allowPasskeyRejections(db: DB): void {
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'passkey_assertions'").get() as { sql: string };
  if (sql.includes("'REJECTED'")) return;
  const ddl = sql
    .replace(/^CREATE TABLE "?passkey_assertions"?/, "CREATE TABLE passkey_assertions_v2")
    .replace("CHECK (outcome IN ('APPROVED', 'TOO_LATE'))", "CHECK (outcome IN ('APPROVED', 'TOO_LATE', 'REJECTED'))");
  if (!ddl.startsWith("CREATE TABLE passkey_assertions_v2") || !ddl.includes("'REJECTED'")) throw new Error("the passkey_assertions table has an unexpected shape; not migrating it");
  db.pragma("foreign_keys = OFF");
  try {
    db.transaction(() => {
      if (((db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'passkey_assertions'").get() as { sql: string }).sql).includes("'REJECTED'")) return;
      db.exec(ddl);
      db.exec("INSERT INTO passkey_assertions_v2 SELECT * FROM passkey_assertions");
      db.exec("DROP TABLE passkey_assertions");
      db.exec("ALTER TABLE passkey_assertions_v2 RENAME TO passkey_assertions");
      const dangling = db.pragma("foreign_key_check(passkey_assertions)") as unknown[];
      if (dangling.length > 0) throw new Error(`foreign key check failed after migrating passkey_assertions: ${JSON.stringify(dangling)}`);
    }).immediate();
  } finally {
    db.pragma("foreign_keys = ON");
  }
}

/**
 * Ledgers from before a statement line dated before its file (22 Dec 2026, src/payouts/statementRecon.ts): the outcome
 * CHECK gains 'booked_before_file' (rebuilt once). The recorded lines are copied as they are, and the table's index and
 * its "recorded once" trigger, which go with the old table, are made again from their own text.
 */
function allowBookedBeforeFile(db: DB): void {
  const table = "bank_statement_entries", last = "'conflicting_restatement'))";
  const sqlOf = () => (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) as { sql: string }).sql;
  if (sqlOf().includes("'booked_before_file'")) return;
  const ddl = sqlOf().replace(/^CREATE TABLE "?bank_statement_entries"?/, `CREATE TABLE ${table}_v2`).replace(last, "'conflicting_restatement', 'booked_before_file'))");
  if (!ddl.startsWith(`CREATE TABLE ${table}_v2`) || !ddl.includes("'booked_before_file'")) throw new Error("the bank_statement_entries table has an unexpected shape; not migrating it");
  db.pragma("foreign_keys = OFF");
  try {
    db.transaction(() => {
      if (sqlOf().includes("'booked_before_file'")) return;
      const beside = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name = ? AND type IN ('index', 'trigger') AND sql IS NOT NULL").all(table) as { sql: string }[];
      db.exec(ddl);
      db.exec(`INSERT INTO ${table}_v2 SELECT * FROM ${table} ORDER BY rowid`);
      db.exec(`DROP TABLE ${table}`);
      db.exec(`ALTER TABLE ${table}_v2 RENAME TO ${table}`);
      for (const b of beside) db.exec(b.sql);
      for (const t of [table, "bank_statement_clears"]) {
        const dangling = db.pragma(`foreign_key_check(${t})`) as unknown[];
        if (dangling.length > 0) throw new Error(`foreign key check failed after migrating ${t}: ${JSON.stringify(dangling)}`);
      }
    }).immediate();
  } finally {
    db.pragma("foreign_keys = ON");
  }
}

/**
 * 22 Dec 2026: a statement line keeps one row per answer (a wrong "did not pay" put right with "paid"), where it kept one
 * row. SQLite cannot change a primary key, so a ledger made that day before this is rebuilt once: its answers, their
 * order and the table's own rules are kept. Nothing points at this table.
 */
function allowCorrectedClears(db: DB): void {
  const table = "bank_statement_clears";
  const single = () => !(db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; pk: number }[]).some((c) => c.name === "answer" && c.pk > 0);
  if (!single()) return;
  db.transaction(() => {
    if (!single()) return;
    const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) as { sql: string };
    const ddl = sql.replace(/^CREATE TABLE "?bank_statement_clears"?/, `CREATE TABLE ${table}_v2`).replace("entry_key TEXT PRIMARY KEY REFERENCES", "entry_key TEXT NOT NULL REFERENCES").replace(/\s*\)\s*$/, ",\n  PRIMARY KEY (entry_key, answer)\n)");
    if (!ddl.startsWith(`CREATE TABLE ${table}_v2`) || /TEXT PRIMARY KEY/.test(ddl)) throw new Error(`the ${table} table has an unexpected shape; not migrating it`);
    const beside = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name = ? AND type IN ('index', 'trigger') AND sql IS NOT NULL").all(table) as { sql: string }[];
    db.exec(ddl);
    db.exec(`INSERT INTO ${table}_v2 SELECT * FROM ${table} ORDER BY rowid`);
    db.exec(`DROP TABLE ${table}`);
    db.exec(`ALTER TABLE ${table}_v2 RENAME TO ${table}`);
    for (const b of beside) db.exec(b.sql);
  }).immediate();
}
