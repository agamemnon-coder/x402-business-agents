// The tables of the notes of calls about a held bill (src/policy/billCall.ts makes them when first used). Here, apart from
// it, because a ledger's conversion (./accountConvert.ts) makes them too, so that a note's account is kept as its mark; and
// nothing that decides a payment imports the notes.
export const BILL_CALL_TABLES = `
CREATE TABLE IF NOT EXISTS bill_calls (
  note_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  doc_sha256 TEXT NOT NULL,
  vendor TEXT NOT NULL,
  account_sha256 TEXT NOT NULL,
  account_last4 TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('THEIRS', 'NOT_THEIRS', 'NO_ANSWER')),
  recorded_at TEXT NOT NULL,
  credential_id TEXT NOT NULL,
  statement_sha256 TEXT NOT NULL,
  assertion_sha256 TEXT NOT NULL UNIQUE,
  signed_sha256 TEXT NOT NULL UNIQUE,
  assertion_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS bill_calls_account ON bill_calls (account_sha256);
CREATE TABLE IF NOT EXISTS bill_call_withdrawals (
  withdrawal_id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  credential_id TEXT NOT NULL,
  statement_sha256 TEXT NOT NULL,
  assertion_sha256 TEXT NOT NULL UNIQUE,
  signed_sha256 TEXT NOT NULL UNIQUE,
  assertion_json TEXT NOT NULL
);`;
