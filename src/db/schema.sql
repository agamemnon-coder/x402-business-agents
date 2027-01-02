-- Ledger for the Kit 11 build (build plan 2.2). Money is integer cents; amounts on chain are decimal strings.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS config_snapshots (
  id INTEGER PRIMARY KEY,
  taken_at TEXT NOT NULL,
  json TEXT NOT NULL,
  sha256 TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS metal_accounts (
  address TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('business', 'customer', 'supplier', 'sweep', 'owner', 'customer_owner')),
  created_tx TEXT
);

CREATE TABLE IF NOT EXISTS mandates (
  mandate_ref TEXT PRIMARY KEY,
  agent TEXT NOT NULL,
  credential_path TEXT NOT NULL,
  credential_hash TEXT NOT NULL UNIQUE,
  principal TEXT NOT NULL,
  cap_cents INTEGER NOT NULL CHECK (cap_cents > 0),
  budget_cents INTEGER NOT NULL CHECK (budget_cents >= cap_cents),
  payees_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  description TEXT,
  bound_tx TEXT,
  status TEXT NOT NULL CHECK (status IN ('ISSUED', 'BOUND', 'REPLACED', 'REVOKED', 'EXPIRED')),
  replaced_by TEXT REFERENCES mandates(mandate_ref),
  proposal_id TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_bound_mandate_per_agent ON mandates(agent) WHERE status = 'BOUND';

CREATE TABLE IF NOT EXISTS upstream_purchases (
  id INTEGER PRIMARY KEY,
  price_cents INTEGER NOT NULL,
  nonce TEXT,
  tx_hash TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('PAID', 'REFUSED', 'IN_DOUBT')),
  refusal_reason TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sales (
  sale_id INTEGER PRIMARY KEY,
  route TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  payer TEXT NOT NULL,
  customer_mandate_ref TEXT,
  signed_offer TEXT,
  settlement_id TEXT UNIQUE,
  tx_hash TEXT,
  request_url TEXT NOT NULL,
  request_params_json TEXT NOT NULL,
  body_sha256 TEXT,
  body_json TEXT,
  upstream_purchase_id INTEGER REFERENCES upstream_purchases(id),
  -- The exact x402 offer the payment answered, so a dispute can re-check the payment against it.
  requirements_json TEXT,
  status TEXT NOT NULL CHECK (status IN ('DELIVERED', 'ABORTED_NO_CHARGE', 'SETTLE_FAILED')),
  created_at TEXT NOT NULL,
  -- How the buyer paid: 'exact' (a transfer per query under its mandate) or 'bajillion' (Metal clearing, a receipt).
  scheme TEXT NOT NULL DEFAULT 'exact',
  -- For clearing: the service's receipt as the facilitator returned it.
  clearing_json TEXT
);

-- A customer's mandate payment on its way: written before the facilitator settles it on chain, closed when the sale is
-- recorded (DONE) or the settle fails (FAILED), so the dashboard shows it as pending while only the chain counts it.
-- Keyed by payer and ERC-3009 nonce, as the settlement id ends.
-- CHARGED: the reconciliation found it settled with no sale behind it (charged, no delivery recorded): it counts as
-- paid under the customer's mandate, as on chain, and is owed back unless a person finds it was delivered.
CREATE TABLE IF NOT EXISTS sale_settlements (
  key TEXT PRIMARY KEY,
  payer TEXT NOT NULL,
  nonce TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('SETTLING', 'DONE', 'FAILED', 'CHARGED')),
  sale_id INTEGER REFERENCES sales(sale_id),
  tx_hash TEXT,
  detail TEXT,
  -- The authorization's validBefore (unix seconds): after it, an unused nonce can never move.
  valid_before INTEGER,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sale_settlements_open ON sale_settlements (status);

CREATE TABLE IF NOT EXISTS disputes (
  dispute_id TEXT PRIMARY KEY,
  customer TEXT NOT NULL,
  email_sha256 TEXT NOT NULL,
  claims_json TEXT,
  evidence_json TEXT,
  verdicts_json TEXT,
  created_at TEXT NOT NULL
);

-- A dispute is decided once: the decision is written before any refund is paid or any proposal made, and a restart
-- carries out the rest of it. It cannot change or be deleted; only its progress (what is paid, which proposal) is filled in.
CREATE TABLE IF NOT EXISTS dispute_decisions (
  dispute_id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('claude', 'code')),
  plan_json TEXT NOT NULL,
  decided_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DECIDED', 'DONE')),
  paid_json TEXT NOT NULL DEFAULT '[]',
  escalation_proposal TEXT,
  approval_proposal TEXT,
  last_note TEXT,
  audited INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  attempted_at TEXT,
  -- Refunds of the decision code could not pay (no longer within the automatic limits, or refused for good): they go to
  -- the CFO as one recorded proposal, never paid around the limits.
  handover_json TEXT NOT NULL DEFAULT '[]',
  handover_proposal TEXT,
  -- Refunds held at Metal: how often each was looked at again ({"seq": n}); after HANDOVER_AFTER looks it is "sent,
  -- unconfirmed" (sent_json): never counted as refunded; /health and the reconciliation keep following it.
  held_json TEXT NOT NULL DEFAULT '{}',
  sent_json TEXT NOT NULL DEFAULT '[]',
  -- The process carrying it out now ({pid, start}): another process leaves it alone while that one lives.
  carrier TEXT,
  done_at TEXT
);
CREATE TRIGGER IF NOT EXISTS dispute_decision_once BEFORE INSERT ON dispute_decisions
WHEN EXISTS (SELECT 1 FROM dispute_decisions WHERE dispute_id = NEW.dispute_id)
BEGIN SELECT RAISE(ABORT, 'a dispute decision is decided once'); END;
CREATE TRIGGER IF NOT EXISTS dispute_decision_fixed BEFORE UPDATE OF dispute_id, source, plan_json, decided_at ON dispute_decisions
BEGIN SELECT RAISE(ABORT, 'a dispute decision is decided once'); END;
CREATE TRIGGER IF NOT EXISTS dispute_decision_kept BEFORE DELETE ON dispute_decisions
BEGIN SELECT RAISE(ABORT, 'a dispute decision is kept'); END;

CREATE TABLE IF NOT EXISTS proposals (
  proposal_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  terms_json TEXT NOT NULL,
  terms_sha256 TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  evidence_json TEXT,
  explanation TEXT,
  status TEXT NOT NULL CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'EXPIRED', 'SUPERSEDED',
                                         'EXECUTING', 'EXECUTED', 'FAILED', 'NEEDS_REAPPROVAL')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- A payment batch (src/policy/batch.ts): one proposal of kind payment_batch whose signed terms list each line's own
-- payment proposal and terms hash. A line is in at most one waiting batch (checked when filed and when approved).
CREATE TABLE IF NOT EXISTS batch_lines (
  batch_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  terms_sha256 TEXT NOT NULL,
  PRIMARY KEY (batch_id, proposal_id)
);
CREATE INDEX IF NOT EXISTS batch_lines_by_line ON batch_lines (proposal_id);

-- A signed batch sent as ONE Airwallex batch transfer (src/executors/airwallexBatch.ts, AIRWALLEX_BATCH_TRANSFER=on):
-- the batch's request_id at Airwallex (derived from the signed hash, so it is never sent twice), Airwallex's id once
-- known, its status, and the read-back's verdict before submit.
CREATE TABLE IF NOT EXISTS awx_batches (
  batch_id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  awx_batch_id TEXT UNIQUE,
  status TEXT NOT NULL,
  batch_sha256 TEXT NOT NULL,
  detail_json TEXT,
  updated_at TEXT NOT NULL
);

-- The payee's bank's answer to Airwallex's account verification (src/airwallex/payeeName.ts, AIRWALLEX_PAYEE_CHECK=on),
-- keyed by the exact name and account: a payee proposal needs one that proceeds, from the last day.
CREATE TABLE IF NOT EXISTS payee_name_checks (
  check_key TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,
  code TEXT NOT NULL,
  match TEXT,
  resolved_name TEXT,
  proceed INTEGER NOT NULL,
  label TEXT NOT NULL,
  checked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS approvals (
  approval_id INTEGER PRIMARY KEY,
  proposal_id TEXT NOT NULL UNIQUE REFERENCES proposals(proposal_id),
  decision TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
  approved_sha256 TEXT NOT NULL,
  approver TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('web', 'cli', 'telegram', 'passkey', 'policy')),
  typed_prefix TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);

-- The approver's passkey (WebAuthn). The runner verifies every signature against this public key itself.
CREATE TABLE IF NOT EXISTS passkeys (
  credential_id TEXT PRIMARY KEY,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL CHECK (counter >= 0),
  transports TEXT,
  rp_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  label TEXT NOT NULL,
  aaguid TEXT,
  registration_json TEXT NOT NULL,
  enrolled_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'REVOKED'))
);
-- One active passkey per person (label); more than one person may approve (E1, four eyes).
CREATE UNIQUE INDEX IF NOT EXISTS one_active_passkey_per_person ON passkeys(label) WHERE status = 'ACTIVE';
-- The enrolment seal of each passkey the ceremony pinned (src/passkey/seal.ts): an HMAC with a key outside this file.
CREATE TABLE IF NOT EXISTS passkey_seals (credential_id TEXT PRIMARY KEY, seal TEXT NOT NULL, sealed_at TEXT NOT NULL);

-- A short window in which one passkey may be enrolled with a one-time code. Only the code's hash is kept.
CREATE TABLE IF NOT EXISTS passkey_enrolments (
  window_id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  user_id TEXT NOT NULL,
  code_sha256 TEXT NOT NULL,
  rp_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'USED', 'EXPIRED', 'CLOSED')),
  -- E1: a window opened to add another person, by name, beside the passkeys already enrolled (none: the runner's own).
  label TEXT,
  adds INTEGER NOT NULL DEFAULT 0
);

-- Every verified passkey signature over a proposal's terms, kept so `npm run verify` can check it again offline.
-- Refused passkey submissions, counted per hour and reason code (src/passkey/failures.ts), never the sender's text:
-- anyone can post to the relay, so they stay out of the audit log.
CREATE TABLE IF NOT EXISTS passkey_failures (
  hour TEXT NOT NULL,
  code TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (hour, code)
);

CREATE TABLE IF NOT EXISTS passkey_assertions (
  assertion_sha256 TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL REFERENCES proposals(proposal_id),
  credential_id TEXT NOT NULL REFERENCES passkeys(credential_id),
  terms_sha256 TEXT NOT NULL,
  assertion_json TEXT NOT NULL,
  counter INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('APPROVED', 'TOO_LATE', 'REJECTED')),
  verified_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS refunds (
  refund_id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL UNIQUE REFERENCES sales(sale_id),
  payment_id TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  to_address TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('PROPOSED', 'PENDING', 'PAID', 'HELD', 'REFUSED')),
  refusal_reason TEXT,
  tx_hash TEXT,
  proposal_id TEXT REFERENCES proposals(proposal_id),
  dispute_id TEXT REFERENCES disputes(dispute_id)
);

CREATE TABLE IF NOT EXISTS executions (
  id INTEGER PRIMARY KEY,
  proposal_id TEXT NOT NULL REFERENCES proposals(proposal_id),
  step_no INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  external_ref TEXT,
  status TEXT NOT NULL CHECK (status IN ('STARTED', 'DONE', 'FAILED')),
  request_redacted TEXT,
  response_json TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS locks (
  lock_key TEXT PRIMARY KEY,
  holder TEXT NOT NULL,
  acquired_at TEXT NOT NULL,
  released_at TEXT
);

CREATE TABLE IF NOT EXISTS chain_credits (
  event_key TEXT PRIMARY KEY,
  tx_hash TEXT NOT NULL,
  from_address TEXT NOT NULL,
  to_address TEXT NOT NULL,
  amount_base_units TEXT NOT NULL,
  block INTEGER NOT NULL,
  finalized_block INTEGER NOT NULL,
  awx_deposit_id TEXT,
  awx_reference TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fx_quotes (
  quote_id TEXT PRIMARY KEY,
  pair TEXT NOT NULL,
  buy_amount TEXT NOT NULL,
  sell_amount TEXT,
  client_rate TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL,
  used_by_conversion TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS fx_conversions (
  conversion_id TEXT PRIMARY KEY,
  quote_id TEXT NOT NULL UNIQUE REFERENCES fx_quotes(quote_id),
  request_id TEXT NOT NULL UNIQUE,
  buy_amount TEXT NOT NULL,
  sell_amount TEXT,
  status TEXT NOT NULL,
  approval_sha256 TEXT NOT NULL
);

-- 24 Dec 2026: the form in which this ledger keeps the fingerprint of every account (src/db/accountMark.ts): no row, the
-- plain SHA-256 as before; else the id of the company's key all of them are marked with. And the plain hash behind each
-- mark, encrypted, for a statement a person signed over it. Made and filled by src/db/accountConvert.ts only.
CREATE TABLE IF NOT EXISTS account_form (
  id TEXT PRIMARY KEY CHECK (id = 'main'),
  form TEXT NOT NULL CHECK (length(form) = 8),
  since TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS account_marks (
  mark TEXT PRIMARY KEY,
  sealed_sha TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS account_form_fixed BEFORE UPDATE ON account_form
BEGIN SELECT RAISE(ABORT, 'the form of this ledger''s accounts is set once'); END;
CREATE TRIGGER IF NOT EXISTS account_form_stays BEFORE DELETE ON account_form
BEGIN SELECT RAISE(ABORT, 'the form of this ledger''s accounts is set once'); END;

CREATE TABLE IF NOT EXISTS beneficiaries (
  beneficiary_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  iban_last4 TEXT NOT NULL,
  iban_sha256 TEXT NOT NULL,
  bic TEXT NOT NULL,
  currency TEXT NOT NULL,
  method TEXT NOT NULL,
  -- ACTIVE: invoices may be paid here. REPLACED: the supplier's old account, kept for the history (E3).
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REPLACED'))
);

-- A supplier's new bank details (E3): requested, verified by a person out of band, proposed, then applied once the
-- CFO approves. Until then invoices to the new account stay blocked.
CREATE TABLE IF NOT EXISTS payee_changes (
  change_id TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,
  old_beneficiary_id TEXT NOT NULL REFERENCES beneficiaries(beneficiary_id),
  new_iban TEXT NOT NULL,
  new_bic TEXT NOT NULL,
  source TEXT,
  requested_by TEXT NOT NULL,
  verification_json TEXT,
  proposal_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('REQUESTED', 'VERIFIED', 'PROPOSED', 'APPLIED')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invoices (
  invoice_no TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,
  amount TEXT NOT NULL,
  currency TEXT NOT NULL,
  due_date TEXT NOT NULL,
  iban_sha256 TEXT NOT NULL,
  bic TEXT NOT NULL,
  beneficiary_id TEXT REFERENCES beneficiaries(beneficiary_id),
  doc_sha256 TEXT NOT NULL,
  extracted_json TEXT,
  status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS obligations (
  id INTEGER PRIMARY KEY,
  currency TEXT NOT NULL,
  amount TEXT NOT NULL,
  due_date TEXT NOT NULL,
  label TEXT NOT NULL
);

-- Purser as an Airwallex platform (docs/airwallex-platform.md): Purser's fee per paid payout, taken from the company's
-- connected account once, under its own request id from the signed terms.
CREATE TABLE IF NOT EXISTS platform_fees (
  request_id TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL,
  payout_request_id TEXT NOT NULL,
  amount TEXT NOT NULL,
  currency TEXT NOT NULL,
  destination TEXT NOT NULL,
  fee_transfer_id TEXT,
  status TEXT NOT NULL,
  approval_sha256 TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transfers (
  transfer_id TEXT,
  request_id TEXT PRIMARY KEY,
  invoice_no TEXT NOT NULL REFERENCES invoices(invoice_no),
  amount TEXT NOT NULL,
  currency TEXT NOT NULL,
  method TEXT NOT NULL,
  fee_estimate TEXT NOT NULL,
  fee_actual TEXT,
  status TEXT NOT NULL,
  failure_type TEXT,
  failure_reason TEXT,
  replaces_request_id TEXT REFERENCES transfers(request_id),
  approval_sha256 TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- Only one live payout per invoice can exist at any moment.
CREATE UNIQUE INDEX IF NOT EXISTS one_live_transfer_per_invoice ON transfers(invoice_no) WHERE status NOT IN ('CANCELLED');
-- And only one per bill (27 Nov, red team, runner finding 2): a negotiation's agreed invoice ("<original>-<sha8>", whose
-- signed terms name the original as negotiation.original_invoice_no) and the bill as issued are one bill, paid once.
-- Of the same supplier (red team round 2, finding E: another supplier's bill with the same number was refused): as the
-- JS guards read it (src/lib/invoiceKey.ts sameLedgerInvoice), two bills are another supplier's only when both invoices
-- rows are known and differ in name and in the account paid; otherwise they count as one supplier's. A ledger made with
-- the earlier trigger gets this one when it is opened (src/db/migrate.ts prepareDb).
CREATE TRIGGER IF NOT EXISTS one_live_transfer_per_bill BEFORE INSERT ON transfers
WHEN NEW.status <> 'CANCELLED' AND EXISTS (SELECT 1 FROM transfers t WHERE t.status <> 'CANCELLED' AND t.request_id <> NEW.request_id
  AND t.invoice_no IN (SELECT COALESCE((SELECT json_extract(p.terms_json, '$.negotiation.original_invoice_no') FROM proposals p WHERE json_extract(p.terms_json, '$.invoice_no') = NEW.invoice_no AND json_extract(p.terms_json, '$.negotiation.original_invoice_no') IS NOT NULL LIMIT 1), NEW.invoice_no)
    UNION SELECT json_extract(q.terms_json, '$.invoice_no') FROM proposals q WHERE json_extract(q.terms_json, '$.negotiation.original_invoice_no') = COALESCE((SELECT json_extract(p.terms_json, '$.negotiation.original_invoice_no') FROM proposals p WHERE json_extract(p.terms_json, '$.invoice_no') = NEW.invoice_no AND json_extract(p.terms_json, '$.negotiation.original_invoice_no') IS NOT NULL LIMIT 1), NEW.invoice_no))
  AND COALESCE((SELECT json_extract(p.terms_json, '$.negotiation.original_invoice_no') FROM proposals p WHERE json_extract(p.terms_json, '$.invoice_no') = t.invoice_no AND json_extract(p.terms_json, '$.negotiation.original_invoice_no') IS NOT NULL LIMIT 1), t.invoice_no)
    = COALESCE((SELECT json_extract(p.terms_json, '$.negotiation.original_invoice_no') FROM proposals p WHERE json_extract(p.terms_json, '$.invoice_no') = NEW.invoice_no AND json_extract(p.terms_json, '$.negotiation.original_invoice_no') IS NOT NULL LIMIT 1), NEW.invoice_no)
  AND NOT EXISTS (SELECT 1 FROM invoices a, invoices b WHERE a.invoice_no = t.invoice_no AND b.invoice_no = NEW.invoice_no
    AND lower(trim(a.vendor)) <> lower(trim(b.vendor)) AND a.iban_sha256 <> b.iban_sha256))
BEGIN SELECT RAISE(ABORT, 'one live payout per bill: this bill already has a payout, as issued or as negotiated'); END;

-- The bank file rail (v1.7.0, src/payouts/bankFile.ts): the SEPA credit transfer file (pain.001.001.09) an approved
-- bank_file_payment was executed as, one per proposal and per payout row (FILED in transfers). A second request
-- returns these bytes; nothing is ever filed twice.
CREATE TABLE IF NOT EXISTS bank_files (
  proposal_id TEXT PRIMARY KEY REFERENCES proposals(proposal_id),
  request_id TEXT NOT NULL UNIQUE REFERENCES transfers(request_id),
  terms_sha256 TEXT NOT NULL,
  msg_id TEXT NOT NULL UNIQUE,
  xml TEXT NOT NULL,
  xml_sha256 TEXT NOT NULL,
  filed_at TEXT NOT NULL
);

-- camt.053 reconciliation (src/payouts/statementRecon.ts): what the company's bank says it booked for the bank files
-- above. It only records and flags: no money, file, payout row or terms change. One row per statement file (its SHA-256)
-- and one per entry line with its outcome (booked, pending, returned, or a flag); an entry seen before (content_sha256)
-- is not recorded twice, one restated with other content is a flag beside it. The counterparty's last four only.
CREATE TABLE IF NOT EXISTS bank_statements (
  statement_sha256 TEXT PRIMARY KEY,
  msg_id TEXT NOT NULL,
  version TEXT NOT NULL,
  iban_last4 TEXT NOT NULL,
  lines INTEGER NOT NULL,
  imported_by TEXT NOT NULL,
  imported_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bank_statement_entries (
  entry_key TEXT PRIMARY KEY,
  statement_sha256 TEXT NOT NULL REFERENCES bank_statements(statement_sha256),
  stmt_id TEXT NOT NULL,
  entry_ref TEXT,
  end_to_end_id TEXT,
  request_id TEXT REFERENCES transfers(request_id),
  proposal_id TEXT REFERENCES proposals(proposal_id),
  outcome TEXT NOT NULL CHECK (outcome IN ('booked', 'pending', 'returned', 'amount_mismatch', 'currency_mismatch', 'unknown_end_to_end_id', 'duplicate_booking', 'iban_mismatch', 'return_reversed', 'conflicting_restatement', 'booked_before_file')),
  entry_status TEXT NOT NULL CHECK (entry_status IN ('BOOK', 'PDNG', 'INFO')),
  credit_debit TEXT NOT NULL CHECK (credit_debit IN ('CRDT', 'DBIT')),
  reversal INTEGER NOT NULL CHECK (reversal IN (0, 1)),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  currency TEXT NOT NULL,
  expected_amount_cents INTEGER,
  booking_date TEXT,
  return_reason TEXT,
  iban_last4 TEXT,
  remittance TEXT NOT NULL,
  detail TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  -- 22 Dec 2026: the counterparty's account as its SHA-256, never the number (src/payouts/unmatchedLines.ts).
  iban_sha256 TEXT
);
CREATE INDEX IF NOT EXISTS bank_statement_entries_e2e ON bank_statement_entries (end_to_end_id, credit_debit, entry_status);
CREATE TRIGGER IF NOT EXISTS bank_statement_entries_no_update BEFORE UPDATE ON bank_statement_entries
BEGIN SELECT RAISE(ABORT, 'a statement line is recorded once and never changed'); END;
-- 22 Dec 2026: a flagged line an owner checked with the bank (src/payouts/ownBank.ts clearOwnBankCheck): the line stays
-- as recorded; only the bill stops asking a person to look at it. It changes no payout: the bill still takes no second
-- payment. What the bank said (it paid the bill, or it did not), who, why and when, with a fresh passkey over exactly
-- that answer and these lines. Only 'not_paid' may let the same file be handed out again. A line holds one row per
-- answer: "not paid" can be put right with "paid", which then counts for good; the other way round the ledger refuses.
CREATE TABLE IF NOT EXISTS bank_statement_clears (
  entry_key TEXT NOT NULL REFERENCES bank_statement_entries(entry_key),
  proposal_id TEXT NOT NULL REFERENCES proposals(proposal_id),
  answer TEXT NOT NULL CHECK (answer IN ('paid', 'not_paid')),
  reason TEXT NOT NULL,
  cleared_by TEXT NOT NULL,
  cleared_at TEXT NOT NULL,
  PRIMARY KEY (entry_key, answer)
);
CREATE TRIGGER IF NOT EXISTS bank_statement_clears_no_update BEFORE UPDATE ON bank_statement_clears
BEGIN SELECT RAISE(ABORT, 'an answer about a statement line is recorded once and never changed'); END;
CREATE TRIGGER IF NOT EXISTS bank_statement_clears_paid_stands BEFORE INSERT ON bank_statement_clears
WHEN NEW.answer = 'not_paid' AND EXISTS (SELECT 1 FROM bank_statement_clears WHERE entry_key = NEW.entry_key AND answer = 'paid')
BEGIN SELECT RAISE(ABORT, 'the bank paid it, an owner recorded: that is never taken back'); END;

-- 30 Nov: the company's own key, one per ledger, made with it and never changed. A supplier payout's request id is
-- derived from it, the bill and the attempt (src/payouts/requestId.ts), so a ledger restored from a backup plans a
-- payment again under the same request id and Airwallex refuses or adopts the repeat. A backup carries it; another
-- company's ledger has its own. A ledger made before 30 Nov gets one when it is next opened.
CREATE TABLE IF NOT EXISTS company_key (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  key TEXT NOT NULL CHECK (length(key) = 64),
  created_at TEXT NOT NULL
);
INSERT OR IGNORE INTO company_key (id, key, created_at) VALUES (1, lower(hex(randomblob(32))), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
CREATE TRIGGER IF NOT EXISTS company_key_fixed BEFORE UPDATE ON company_key
BEGIN SELECT RAISE(ABORT, 'company_key is fixed: the request ids of earlier payouts depend on it'); END;

-- Supplier payouts (src/executors/supplierPayment.ts): money an approved payment has spoken for that Airwallex's
-- balances do not show yet (a conversion on its way, a payout not yet written). Counted by freeCents
-- (src/payouts/plan.ts), so two payments executed at once cannot both take a currency under its floor.
CREATE TABLE IF NOT EXISTS payout_reservations (
  key TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  cents INTEGER NOT NULL CHECK (cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('HELD', 'RELEASED')),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS balance_snapshots (
  id INTEGER PRIMARY KEY,
  taken_at TEXT NOT NULL,
  label TEXT NOT NULL,
  json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  seq INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  actor TEXT NOT NULL,
  event TEXT NOT NULL,
  subject TEXT,
  payload_json TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  row_hash TEXT NOT NULL UNIQUE
);
CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
-- 19 Nov (red team rewrite-history, fourth round): INSERT OR REPLACE deletes the row it replaces without firing the
-- delete guard (SQLite fires delete triggers on REPLACE only with recursive_triggers on), so a row could be rewritten
-- with both guards in place. An insert that would replace a row, by its seq or its hash, is refused before it runs.
CREATE TRIGGER IF NOT EXISTS audit_log_no_replace BEFORE INSERT ON audit_log
WHEN EXISTS (SELECT 1 FROM audit_log WHERE seq = NEW.seq OR row_hash = NEW.row_hash)
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

-- 2 Dec (GDPR Art. 17 against the seven-year chain): free text an audit row would carry (a model's words, a person's
-- own message) is sealed here instead, AES-256-GCM under a key per record ('rec:<random>') or per subject
-- ('person:<id>'); the row carries only the SHA-256 of the sealed bytes (src/audit/seal.ts). Erasure deletes the key
-- and the blob, never a chain row (src/audit/erasable.ts, docs/privacy/crypto-shredding.md). Neither table is updated
-- in place: a blob is written once and deleted once.
CREATE TABLE IF NOT EXISTS audit_blob_keys (
  key_id TEXT PRIMARY KEY,
  key TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_blobs (
  sha256 TEXT PRIMARY KEY,
  key_id TEXT NOT NULL,
  sealed TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_blobs_key ON audit_blobs (key_id);
CREATE TRIGGER IF NOT EXISTS audit_blobs_no_update BEFORE UPDATE ON audit_blobs
BEGIN SELECT RAISE(ABORT, 'audit_blobs are written once and erased, never changed'); END;
CREATE TRIGGER IF NOT EXISTS audit_blob_keys_no_update BEFORE UPDATE ON audit_blob_keys
BEGIN SELECT RAISE(ABORT, 'audit_blob_keys are written once and erased, never changed'); END;

-- Runtime settings the demo changes on purpose (prices), each change audited.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Earnings swept from the business account to the sweep wallet (treasury mandate pulls).
CREATE TABLE IF NOT EXISTS sweeps (
  payment_id TEXT PRIMARY KEY,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  tx_hash TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('PLANNED', 'PAID', 'REFUSED', 'PENDING', 'HELD')),
  event_key TEXT REFERENCES chain_credits(event_key),
  created_at TEXT NOT NULL
);

-- A verified new passkey waiting for confirmation on the runner (security review M3): it counts only once the
-- person on the runner confirms the fingerprint the phone shows. A relay that slips in its own passkey shows another.
CREATE TABLE IF NOT EXISTS passkey_pending (
  credential_id TEXT PRIMARY KEY,
  window_id TEXT NOT NULL REFERENCES passkey_enrolments(window_id),
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT,
  aaguid TEXT,
  registration_json TEXT NOT NULL,
  label TEXT NOT NULL,
  spki_sha256 TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Each agent's company card at Airwallex Issuing (K2). The card number stays at Airwallex; only the last four are
-- kept. The limits are the ones Airwallex last confirmed; the CFO policy says what they should be.
CREATE TABLE IF NOT EXISTS cards (
  agent TEXT PRIMARY KEY,
  cardholder_id TEXT NOT NULL,
  card_id TEXT NOT NULL UNIQUE,
  last4 TEXT NOT NULL,
  nickname TEXT NOT NULL,
  currency TEXT NOT NULL,
  per_tx_cents INTEGER NOT NULL CHECK (per_tx_cents > 0),
  monthly_cents INTEGER NOT NULL CHECK (monthly_cents > 0),
  status TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  -- What the card may pay at all, as Airwallex has it: merchant category codes and currencies (comma-separated, empty
  -- for any) and its end date.
  allowed_mccs TEXT NOT NULL DEFAULT '',
  allowed_currencies TEXT NOT NULL DEFAULT '',
  active_to TEXT,
  hours TEXT -- Purser-enforced hours (src/policy/cardHours.ts); NULL: any time
);

-- Every authorisation on an agent's card, approved or declined by Airwallex. One row per Airwallex transaction,
-- whichever way it arrived first (our own simulated charge, the poll, or the webhook).
CREATE TABLE IF NOT EXISTS card_transactions (
  transaction_id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES cards(card_id),
  agent TEXT NOT NULL,
  merchant TEXT NOT NULL,
  mcc TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  currency TEXT NOT NULL,
  status TEXT NOT NULL,
  approved INTEGER NOT NULL CHECK (approved IN (0, 1)),
  failure_reason TEXT,
  purpose TEXT,
  source TEXT NOT NULL CHECK (source IN ('simulation', 'poll', 'webhook')),
  occurred_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  policy_version INTEGER, -- the policy version it was allowed under
  -- What became of an approved charge (src/policy/cardMoney.ts); null while only the authorisation is known.
  lifecycle_id TEXT,
  settled_cents INTEGER CHECK (settled_cents IS NULL OR settled_cents >= 0),
  open_cents INTEGER CHECK (open_cents IS NULL OR open_cents >= 0),
  money_state TEXT CHECK (money_state IS NULL OR money_state IN ('AUTHORISED', 'PART_SETTLED', 'SETTLED', 'RELEASED'))
);
-- Airwallex's transaction events that move or free a card's money, each once; money back is a row here, never a charge.
CREATE TABLE IF NOT EXISTS card_money_events (
  event_id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL,
  lifecycle_id TEXT,
  card_id TEXT NOT NULL REFERENCES cards(card_id),
  agent TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('authorised', 'raised', 'part_settled', 'settled', 'released', 'refund', 'chargeback', 'payment_reversed', 'credit_taken_back', 'unknown')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  currency TEXT NOT NULL,
  merchant TEXT NOT NULL,
  mcc TEXT,
  occurred_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS card_money_events_tx ON card_money_events (transaction_id);
CREATE TRIGGER IF NOT EXISTS card_money_events_no_update BEFORE UPDATE ON card_money_events
BEGIN SELECT RAISE(ABORT, 'a card money event is recorded once and never changed'); END;
-- A dispute with a merchant about a card charge, as Airwallex has it. It books nothing.
CREATE TABLE IF NOT EXISTS card_disputes (
  dispute_id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'EXPIRED', 'SUBMITTED', 'REJECTED', 'CANCELED', 'IN_PROGRESS', 'WON', 'LOST')),
  detailed_status TEXT,
  reason TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  updated_at TEXT NOT NULL
);

-- Money moved into or out of Metal clearing, and balances read from the clearing service (prepaid budget).
CREATE TABLE IF NOT EXISTS clearing_ops (
  id INTEGER PRIMARY KEY,
  party TEXT NOT NULL CHECK (party IN ('customer', 'seller')),
  kind TEXT NOT NULL CHECK (kind IN ('deposit', 'withdraw', 'balance')),
  units TEXT NOT NULL,
  tx TEXT,
  detail TEXT,
  created_at TEXT NOT NULL
);

-- An outside AI agent that connected through the agent API (P1, src/platform/externalAgents.ts). It gets a company
-- card only after the CFO approves its request with Face ID; from then on the CFO policy holds its card's limits.
CREATE TABLE IF NOT EXISTS external_agents (
  agent_id TEXT PRIMARY KEY CHECK (agent_id LIKE 'ext:%'),
  display_name TEXT NOT NULL,
  purpose TEXT NOT NULL,
  per_tx_cents INTEGER NOT NULL CHECK (per_tx_cents > 0),
  monthly_cents INTEGER NOT NULL CHECK (monthly_cents >= per_tx_cents),
  status TEXT NOT NULL CHECK (status IN ('REQUESTED', 'ACTIVE')),
  proposal_id TEXT,
  created_at TEXT NOT NULL
);

-- E1, four eyes: each person's verified passkey approval of a proposal that needs two people. The proposal is approved
-- (one row in approvals) only once two different people have signed its exact terms.
CREATE TABLE IF NOT EXISTS cosignatures (
  proposal_id TEXT NOT NULL REFERENCES proposals(proposal_id),
  credential_id TEXT NOT NULL,
  person TEXT NOT NULL,
  approver TEXT NOT NULL,
  terms_sha256 TEXT NOT NULL,
  assertion_sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (proposal_id, credential_id),
  UNIQUE (proposal_id, person)
);

-- Velocity limits (security item 2): each payment an agent makes, as counted against its limits per minute and hour.
-- Metal payments are counted before they are signed; card charges as Airwallex reports them (declines included).
CREATE TABLE IF NOT EXISTS velocity_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent TEXT NOT NULL,
  rail TEXT NOT NULL CHECK (rail IN ('metal', 'card')),
  cents INTEGER NOT NULL CHECK (cents >= 0),
  approved INTEGER NOT NULL CHECK (approved IN (0, 1)),
  at TEXT NOT NULL,
  -- A Metal payment's own id (a sweep or refund retried under it is counted once); null for card charges.
  payment_id TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS velocity_by_agent ON velocity_events (agent, at);

-- Ask Purser (G): a single-use card for one task (a flight, a hotel, a train), approved by the CFO with Face ID. The
-- card itself is in cards under task_id; its limits and controls come from here.
CREATE TABLE IF NOT EXISTS task_cards (
  task_id TEXT PRIMARY KEY CHECK (task_id LIKE 'task:%'),
  proposal_id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  purpose TEXT NOT NULL,
  mccs TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  valid_until TEXT NOT NULL,
  -- PENDING: reserved before Airwallex is asked; FAILED: Airwallex did not issue it as asked (any card it made is frozen).
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACTIVE', 'USED', 'FAILED')),
  created_at TEXT NOT NULL
);

-- B1: payments to the sweep wallet from anyone but the business account, held by Metal's ReceivePolicy in quarantine.
-- Kept with Metal's evidence reference (chain id, transaction, log index) and the full receipt needed to release it.
CREATE TABLE IF NOT EXISTS quarantines (
  receipt_id TEXT PRIMARY KEY,
  chain_id INTEGER NOT NULL,
  tx_hash TEXT NOT NULL,
  log_index INTEGER NOT NULL,
  block INTEGER NOT NULL,
  token TEXT NOT NULL,
  originator TEXT NOT NULL,
  receiver TEXT NOT NULL,
  amount_units TEXT NOT NULL,
  reason INTEGER NOT NULL,
  receipt_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'RETURNED', 'ACCEPTED')),
  resolved_tx TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

-- Spend holds (backend review B1): every agent payment reserves its amount here, in one exclusive transaction, before
-- anything is signed or charged; the reservation counts against the agent's mandate budget, the shared total and the
-- card's month at once, so concurrent payments can never together pass a limit. SETTLED: the payment is in its ledger
-- (and counted there); RELEASED: it did not happen. A hold left HELD by a crash keeps counting until it is resolved.
CREATE TABLE IF NOT EXISTS holds (
  ref TEXT PRIMARY KEY,
  agent TEXT NOT NULL,
  rail TEXT NOT NULL CHECK (rail IN ('metal', 'card')),
  cents INTEGER NOT NULL CHECK (cents > 0),
  status TEXT NOT NULL CHECK (status IN ('HELD', 'SETTLED', 'RELEASED')),
  reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS holds_open ON holds (status, agent);

-- The step log of every money action (backend review B2), an outbox: a step is written STARTED with its idempotency
-- key before the outside call, and DONE with what came back after it. After a crash the action resumes from here:
-- a DONE step is never repeated, a STARTED one is looked up at the outside service by its key, never resent blind.
CREATE TABLE IF NOT EXISTS money_steps (
  action_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  step TEXT NOT NULL,
  key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('STARTED', 'DONE')),
  detail_json TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (action_id, step)
);

-- Every version of the CFO policy (backend review B4): all rules and their values, and their hash. A decision, an
-- approval and a hold record the version that applied, so the audit and verify can show which rule held then.
CREATE TABLE IF NOT EXISTS policy_versions (
  version INTEGER PRIMARY KEY,
  sha256 TEXT NOT NULL,
  values_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Agent identities (backend review B5): each agent acts as a principal with its own capabilities (which tools, rails,
-- currencies and kinds of payee), which can be revoked, can expire, and (for an outside agent) has a key that can be
-- rotated. Only the key's hash is kept; the key itself goes to a key file, never to the ledger or a log.
CREATE TABLE IF NOT EXISTS principals (
  principal_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('internal', 'outside')),
  capabilities_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'REVOKED')),
  expires_at TEXT,
  key_sha256 TEXT,
  key_version INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Receivables (awards item 5): what retailers owe Northwind, and the payments they send to its Airwallex Global
-- Accounts (EUR, GBP). The receivables agent matches each payment to an invoice by its reference; a short, an
-- overpayment, a payment in another currency or one with no invoice is escalated to the CFO. Nothing here moves money.
CREATE TABLE IF NOT EXISTS receivables (
  invoice_no TEXT PRIMARY KEY,
  customer TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('EUR', 'GBP', 'USD')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  paid_cents INTEGER NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'PAID', 'PARTIAL', 'OVERPAID')),
  issued_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS receipts (
  deposit_id TEXT PRIMARY KEY,
  global_account_id TEXT,
  currency TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  reference TEXT,
  payer TEXT,
  invoice_no TEXT REFERENCES receivables(invoice_no),
  -- The part applied to the invoice; the rest (an overpayment, or all of an unknown payment) waits in suspense.
  applied_cents INTEGER NOT NULL DEFAULT 0,
  outcome TEXT NOT NULL CHECK (outcome IN ('MATCHED', 'SHORT', 'OVER', 'WRONG_CURRENCY', 'UNMATCHED')),
  detail TEXT NOT NULL,
  received_at TEXT NOT NULL
);

-- Every Airwallex webhook the runner accepted (HMAC checked at the relay and again on the runner), once per event id,
-- with what the ledger made of it: agrees 1 (it matches), 0 (the ledger cannot explain it), NULL (nothing to compare).
CREATE TABLE IF NOT EXISTS airwallex_events (
  event_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  object TEXT NOT NULL CHECK (object IN ('card_transaction', 'card', 'transfer', 'conversion', 'deposit', 'payment_intent', 'other')),
  object_id TEXT,
  status TEXT,
  amount_cents INTEGER,
  currency TEXT,
  agrees INTEGER CHECK (agrees IN (0, 1)),
  outcome TEXT NOT NULL,
  received_at TEXT NOT NULL
);

-- Metal finality certificates (src/metal/finality.ts): one per block, as Metal's RPC returned it, with Purser's check
-- of it (header hash and number, signer bitmap, quorum of the pinned validator count). The BLS signature is not
-- checked, so a certificate is what the RPC reported, not a proof. ok 0 means it failed a check: never evidence.
CREATE TABLE IF NOT EXISTS finality_certificates (
  block_hash TEXT PRIMARY KEY,
  block_number INTEGER NOT NULL,
  certificate_json TEXT NOT NULL,
  ok INTEGER NOT NULL CHECK (ok IN (0, 1)),
  check_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
-- Each ledger chain transaction's block and what is known of its certificate: REPORTED (stored, its checks hold),
-- FAILED (it failed a check), NOT_KEPT (the node no longer had it: past its retention, about 2 hours on testnet) or
-- NOT_FOUND (the transaction never showed as final in about two hours of tries).
CREATE TABLE IF NOT EXISTS finality_evidence (
  tx TEXT PRIMARY KEY,
  block_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('REPORTED', 'FAILED', 'NOT_KEPT', 'NOT_FOUND')),
  recorded_at TEXT NOT NULL
);
-- Transactions looked up but not settled yet (not final, or the RPC failed): tried again, at most MAX_TRIES times.
CREATE TABLE IF NOT EXISTS finality_pending (
  tx TEXT PRIMARY KEY,
  tries INTEGER NOT NULL,
  last_at TEXT NOT NULL
);
-- Agent recognition (the agent-recognition profile of Visa's Trusted Agent Protocol spec): our self-hosted registry of
-- each agent's Ed25519 public key, the merchant domains it may sign for, an end date and a revocation; and every nonce
-- a merchant accepted, so none is accepted twice. Not Visa's directory.
CREATE TABLE IF NOT EXISTS tap_agents (
  keyid TEXT PRIMARY KEY,
  agent TEXT NOT NULL,
  public_jwk TEXT NOT NULL,
  domains_json TEXT NOT NULL,
  not_after INTEGER NOT NULL,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS tap_nonces (
  nonce TEXT PRIMARY KEY,
  keyid TEXT NOT NULL,
  seen_at INTEGER NOT NULL
);
-- D25: nonces our merchant layer accepted on the TAP card rail (src/visa/tapMerchant.ts), per key, stored only after
-- every check passed, and kept for the window plus the skew either way (after that no signature carrying one can be valid).
CREATE TABLE IF NOT EXISTS tap_rail_nonces (
  keyid TEXT NOT NULL,
  nonce TEXT NOT NULL,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (keyid, nonce)
);

-- Block 5.2: one claim per piece of work two processes could both pick up (a card decline seen by the CLI that caused
-- it and by the runner's webhook or poll): whoever inserts the row does the work; the other skips it.
CREATE TABLE IF NOT EXISTS agent_claims (
  claim TEXT PRIMARY KEY,
  claimed_by TEXT NOT NULL,
  claimed_at TEXT NOT NULL
);

-- D19, the autonomous agents: what changed in the world, the agents' messages to each other, and how far each agent
-- has read. The world (the demo, a webhook, a refusal) publishes events; an agent's loop wakes on its own.
CREATE TABLE IF NOT EXISTS world_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  for_agent TEXT,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_agent TEXT NOT NULL,
  to_agent TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_cursors (
  agent TEXT PRIMARY KEY,
  last_event_id INTEGER NOT NULL DEFAULT 0,
  last_message_id INTEGER NOT NULL DEFAULT 0,
  last_tick_at TEXT
);

-- The Airi rail (src/airi/purchase.ts): one row per purchase, from its reservation (HELD, which is its hold: the day's
-- count of purchases without Face ID is taken under the write lock) to SETTLED, RELEASED or UNCONFIRMED (the
-- checkout's outcome is not known; it keeps counting until a look-up or a person settles it). Safe references only:
-- never the credential, its file or the passkey link.
CREATE TABLE IF NOT EXISTS airi_purchases (
  action_id TEXT PRIMARY KEY,
  agent TEXT NOT NULL,
  route TEXT NOT NULL CHECK (route IN ('alone', 'cfo')),
  proposal_id TEXT,
  order_sha256 TEXT NOT NULL,
  terms_json TEXT NOT NULL,
  cents INTEGER NOT NULL CHECK (cents > 0),
  day TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('HELD', 'WAITING_FOR_TAP', 'PAYING', 'SETTLED', 'RELEASED', 'UNCONFIRMED')),
  mandate_id TEXT,
  checkout_ref TEXT,
  outcome TEXT,
  code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS airi_purchases_day ON airi_purchases (day, route, status);

-- Payables (src/ap): every supplier document as it came in, kept unchanged at `path` (data/ap/docs/<sha256>.<ext>);
-- the invoice read from it, its checks and where it stands; and new suppliers, added only after a person verified
-- the account and the CFO approved (src/ap/vendors.ts, like payee_changes).
CREATE TABLE IF NOT EXISTS ap_documents (
  sha256 TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  path TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('upload', 'folder', 'email', 'api')),
  meta_json TEXT NOT NULL DEFAULT '{}',
  text_chars INTEGER NOT NULL,
  received_at TEXT NOT NULL
);

-- The key of the account tokens this ledger sends to the cloud in the place of an account's hash (25 Dec 2026;
-- src/ap/accountToken.ts): one random key, made on first use, never sent anywhere. Without it the tokens say nothing.
CREATE TABLE IF NOT EXISTS account_token_key (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  key TEXT NOT NULL,
  made_at TEXT NOT NULL
);

-- What the Finder read from a document to compare it with others (24 Dec 2026; src/finder/ledger.ts): its lines, the months
-- it bills for, a discount, a renewal. Made from the document by code and made again when `basis` changes (the reader's
-- version, or a person corrected the invoice): nothing else reads it. Encrypted where the ledger has a key (ledgerSeal.ts).
CREATE TABLE IF NOT EXISTS ap_finder_facts (
  doc_sha256 TEXT PRIMARY KEY,
  basis TEXT NOT NULL,
  facts TEXT NOT NULL,
  read_at TEXT NOT NULL
);

-- A scanned invoice's two model readings (src/ap/scan.ts): whether they agree, on what they differ, and where on the
-- page each field was read (boxes, 0..1 of the page) so a person checks each field against the image.
CREATE TABLE IF NOT EXISTS ap_scan_readings (
  invoice_id TEXT PRIMARY KEY,
  doc_sha256 TEXT NOT NULL,
  agreed INTEGER NOT NULL CHECK (agreed IN (0, 1)),
  differ_json TEXT NOT NULL,
  boxes_json TEXT NOT NULL,
  readings INTEGER NOT NULL,
  model TEXT NOT NULL,
  read_at TEXT NOT NULL,
  -- The model's transcription of the pages (red team 6): the text checks run on it again when the scan is rechecked.
  transcription TEXT
);

CREATE TABLE IF NOT EXISTS ap_invoices (
  id TEXT PRIMARY KEY,
  doc_sha256 TEXT NOT NULL UNIQUE REFERENCES ap_documents(sha256),
  -- What the document is (Claude Haiku's label, checked by code, or keyword rules): only an invoice, a credit note or a
  -- reminder is read in full; a reminder goes through the duplicate check like any copy.
  doc_kind TEXT NOT NULL CHECK (doc_kind IN ('invoice', 'credit_note', 'receipt', 'reminder', 'other', 'unread')),
  classified_by TEXT NOT NULL,
  vendor TEXT NOT NULL,
  invoice_no TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  currency TEXT NOT NULL,
  subtotal TEXT NOT NULL,
  tax TEXT NOT NULL,
  total TEXT NOT NULL,
  iban_last4 TEXT NOT NULL,
  bic TEXT NOT NULL,
  reading_json TEXT NOT NULL,
  read_by TEXT NOT NULL,
  gl_account TEXT NOT NULL,
  gl_rule TEXT NOT NULL,
  cost_centre TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('blocked', 'needs_review', 'needs_vendor', 'ready', 'waiting_cfo', 'paid', 'rejected')),
  findings_json TEXT NOT NULL,
  proposal_id TEXT,
  -- Claude Opus's advisory note on an irregular invoice (blocked, warned, or waiting for Face ID), or the code's own
  -- reasons without a key. Advisory only: it never changes a status.
  review_note TEXT,
  review_by TEXT,
  -- A credit note a person accepted (red team round 4: an unverified credit note from anyone who can mail the inbox
  -- zeroed a supplier's open payables): only an accepted one is set against the supplier's invoices.
  credit_accepted_at TEXT,
  credit_accepted_by TEXT,
  -- The months the invoice printed that it bills for (src/ap/period.ts servicePeriods), as a JSON array; NULL: none or not read.
  period TEXT,
  -- The lines the invoice printed that it bills (src/ap/period.ts itemLines), as a JSON array; NULL: not read (before 19 Nov).
  lines TEXT,
  -- The issue date Purser's own parser read, beside the reading's (issue_date), so a model's wrong date moves no duplicate
  -- window (src/ap/checkerCore.ts); '': it read none; NULL: not kept (before 22 Dec 2026).
  own_issue_date TEXT,
  -- The number of the invoice a credit note credits, as its own lines (or a person) name it; NULL: none, or no credit note.
  credits_no TEXT,
  -- 1: it stood in the books while its supplier was not accepted yet, from before that rule (1 January 2027), and may have been handed to
  -- a bookkeeping package, so it stays there; NULL: in the books once the supplier is accepted (src/ap/books.ts bookable).
  booked_before INTEGER,
  received_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  paid_at TEXT
);
CREATE INDEX IF NOT EXISTS ap_invoices_vendor ON ap_invoices (vendor, received_at);

-- What a person made of a reading (src/ap/correct.ts, the pilot walk of 22 Dec 2026): each correction, with who and when,
-- the whole reading before it and after it, and which fields it changed. The document itself is never changed; the first
-- row's before_json is what was read. Added to, never rewritten: the database refuses UPDATE and DELETE.
CREATE TABLE IF NOT EXISTS ap_corrections (
  invoice_id TEXT NOT NULL REFERENCES ap_invoices(id),
  n INTEGER NOT NULL,
  by_person TEXT NOT NULL,
  note TEXT NOT NULL,
  at TEXT NOT NULL,
  -- The document kind, the reading and the credited invoice's number, before and after.
  before_json TEXT NOT NULL,
  after_json TEXT NOT NULL,
  -- The changed fields' names, as a JSON array.
  changed_json TEXT NOT NULL,
  PRIMARY KEY (invoice_id, n)
);
CREATE TRIGGER IF NOT EXISTS ap_corrections_no_update BEFORE UPDATE ON ap_corrections BEGIN SELECT RAISE(ABORT, 'a correction is recorded once and never changed'); END;
CREATE TRIGGER IF NOT EXISTS ap_corrections_no_delete BEFORE DELETE ON ap_corrections BEGIN SELECT RAISE(ABORT, 'a correction is recorded once and never changed'); END;

-- A person's word that an invoice is not a copy of an earlier one with the same supplier and total (monthly rent, a
-- subscription): once per pair, with who and why; the audit log has it too (red team round 2). A match on the invoice
-- number itself is never cleared this way.
CREATE TABLE IF NOT EXISTS ap_duplicate_clearances (
  invoice_id TEXT NOT NULL REFERENCES ap_invoices(id),
  twin_id TEXT NOT NULL REFERENCES ap_invoices(id),
  cleared_by TEXT NOT NULL,
  note TEXT NOT NULL,
  cleared_at TEXT NOT NULL,
  PRIMARY KEY (invoice_id, twin_id)
);

-- A bill a person said was already paid another way (by card, by direct debit, from the company's own bank;
-- src/ap/paidElsewhere.ts, 24 Dec 2026): it stays in the books and in the way of a copy, and Purser never pays it. While
-- its record is open (reopened_at NULL) the invoice reads as paid_elsewhere; its row says blocked, so a build or a query
-- that does not know this table reads a bill nothing pays. Records are kept: opening the bill again adds who, when and why.
CREATE TABLE IF NOT EXISTS ap_paid_elsewhere (
  record_id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id TEXT NOT NULL REFERENCES ap_invoices(id),
  how TEXT NOT NULL CHECK (how IN ('card', 'direct_debit', 'own_bank')),
  -- The day the person says it was paid; NULL: not known.
  paid_on TEXT,
  -- The bill as the payment guard compares it: another payment of the same bill never runs.
  invoice_no TEXT NOT NULL,
  original_no TEXT,
  vendor TEXT NOT NULL,
  account_sha256 TEXT,
  was TEXT NOT NULL,
  closed_by TEXT NOT NULL,
  closed_at TEXT NOT NULL,
  reopened_by TEXT,
  reopen_note TEXT,
  reopened_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ap_paid_elsewhere_open ON ap_paid_elsewhere (invoice_id) WHERE reopened_at IS NULL;

-- "I checked it, carry on": a person's passkey ended the hold on one invoice, for exactly these reasons and the invoice as
-- it was then (src/ap/holdClearance.ts). One stands at a time; another reason or a changed invoice ends it.
CREATE TABLE IF NOT EXISTS ap_hold_clearances (
  clearance_id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES ap_invoices(id),
  content_sha256 TEXT NOT NULL,
  hold_sha256 TEXT NOT NULL,
  reasons_json TEXT NOT NULL,
  cleared_by TEXT NOT NULL,
  note TEXT NOT NULL,
  cleared_at TEXT NOT NULL,
  ended_at TEXT,
  ended_why TEXT
);
CREATE INDEX IF NOT EXISTS ap_hold_clearances_invoice ON ap_hold_clearances (invoice_id);

-- The Coder agent's coding of an invoice as code let it into the books (src/ap/coderAgent.ts): the ledger account, VAT
-- code and cost centre of each line. Stored once, before the accrual is first booked, and never changed: the database
-- refuses UPDATE and DELETE. `source` says who decided: the agent (claude) or code's own labelled fallback.
CREATE TABLE IF NOT EXISTS ap_codings (
  invoice_id TEXT PRIMARY KEY REFERENCES ap_invoices(id),
  coding_json TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('claude', 'fallback')),
  status TEXT NOT NULL CHECK (status IN ('coded', 'needs_review')),
  -- The model that answered; NULL for a fallback.
  model TEXT,
  coded_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS ap_codings_no_update BEFORE UPDATE ON ap_codings BEGIN SELECT RAISE(ABORT, 'a coding is stored once and never changed'); END;
CREATE TRIGGER IF NOT EXISTS ap_codings_no_delete BEFORE DELETE ON ap_codings BEGIN SELECT RAISE(ABORT, 'a coding is stored once and never changed'); END;

-- A person's change of how a bill is booked (src/ap/changeBooking.ts): the account, the cost centre and the VAT code of its
-- lines, never an amount or a payee. The newest row is how the bill is booked; every earlier booking stays readable here.
CREATE TABLE IF NOT EXISTS ap_booking_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id TEXT NOT NULL REFERENCES ap_invoices(id),
  before_json TEXT NOT NULL,
  coding_json TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  changed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ap_booking_changes_invoice ON ap_booking_changes (invoice_id, id);
CREATE TRIGGER IF NOT EXISTS ap_booking_changes_no_update BEFORE UPDATE ON ap_booking_changes BEGIN SELECT RAISE(ABORT, 'a booking change is kept as it was made and never changed'); END;
CREATE TRIGGER IF NOT EXISTS ap_booking_changes_no_delete BEFORE DELETE ON ap_booking_changes BEGIN SELECT RAISE(ABORT, 'a booking change is kept as it was made and never changed'); END;

CREATE TABLE IF NOT EXISTS payee_adds (
  add_id TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,
  iban TEXT NOT NULL,
  bic TEXT NOT NULL,
  source TEXT,
  requested_by TEXT NOT NULL,
  verification_json TEXT,
  -- The full bank details for the route (src/payouts/routes.ts): country, currency, method, IBAN or account and routing.
  details_json TEXT,
  proposal_id TEXT,
  -- CLOSED: its proposal expired, was rejected or can no longer run; a new request for the supplier may follow.
  status TEXT NOT NULL CHECK (status IN ('REQUESTED', 'VERIFIED', 'PROPOSED', 'APPLIED', 'CLOSED')),
  created_at TEXT NOT NULL
);

-- What each payables invoice has handed to the bookkeeping sink, once per event: an accrual a sink missed is pushed
-- before the payment, and a rejected invoice's accrual is reversed there (review, 8 November).
CREATE TABLE IF NOT EXISTS ap_sink_events (
  invoice_id TEXT NOT NULL REFERENCES ap_invoices(id),
  event TEXT NOT NULL CHECK (event IN ('accrual', 'payment', 'reversal', 'return')),
  sink TEXT NOT NULL,
  pushed_at TEXT NOT NULL,
  PRIMARY KEY (invoice_id, event, sink)
);

-- The autopilot (src/ap/autopilot.ts): its own bookkeeping, never a business fact. One lease per ledger (one autopilot
-- runs at a time); the files it took in from its folders, by their hash; the items that failed (tried again after a
-- wait, then parked for a person) and the proposals it began executing (so a restart finishes exactly those); and the
-- fingerprint of what it last sent to the outside books.
CREATE TABLE IF NOT EXISTS autopilot_lease (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  owner TEXT NOT NULL,
  pid INTEGER NOT NULL,
  host TEXT NOT NULL,
  heartbeat TEXT NOT NULL,
  taken_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS autopilot_files (
  sha256 TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  outcome TEXT NOT NULL,
  taken_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS autopilot_items (
  item TEXT PRIMARY KEY,
  step TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('retrying', 'needs_attention', 'executing')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_try TEXT,
  reason TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS autopilot_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Receivables (src/receivables/ar.ts, docs/receivables.md): invoices to customers, the payments matched to them, the
-- review queue and the dunning drafts (never sent by Purser). contact_email is for the drafts only, never logged.
CREATE TABLE IF NOT EXISTS ar_invoices (
  invoice_no TEXT PRIMARY KEY,
  customer TEXT NOT NULL,
  contact_email TEXT,
  currency TEXT NOT NULL CHECK (length(currency) = 3),
  net_cents INTEGER NOT NULL CHECK (net_cents > 0),
  vat_code TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  paid_cents INTEGER NOT NULL DEFAULT 0,
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'PARTIAL', 'PAID', 'OVERPAID')),
  link_id TEXT,
  link_url TEXT,
  link_active INTEGER NOT NULL DEFAULT 0,
  issued_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ar_payments (
  payment_id TEXT PRIMARY KEY,
  currency TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  reference TEXT,
  payer TEXT,
  invoice_no TEXT REFERENCES ar_invoices(invoice_no),
  applied_cents INTEGER NOT NULL,
  written_off_cents INTEGER NOT NULL,
  suspense_cents INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('MATCHED', 'MATCHED_TOLERANCE', 'PARTIAL', 'OVERPAID', 'REVIEW')),
  rule TEXT NOT NULL,
  received_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ar_review (
  payment_id TEXT PRIMARY KEY REFERENCES ar_payments(payment_id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'RESOLVED')),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ar_dunning (
  invoice_no TEXT NOT NULL REFERENCES ar_invoices(invoice_no),
  stage INTEGER NOT NULL CHECK (stage IN (1, 2, 3)),
  due_on TEXT NOT NULL,
  draft TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status = 'DRAFT'),
  created_at TEXT NOT NULL,
  PRIMARY KEY (invoice_no, stage)
);

-- Purchase orders and their goods receipts (P13-011, three-way match; src/ap/purchaseOrders.ts): an invoice that names an
-- open order of the same supplier is checked against what was received. Amounts in cents; who and when for each.
CREATE TABLE IF NOT EXISTS purchase_orders (
  po_no TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,
  currency TEXT NOT NULL,
  ordered_cents INTEGER NOT NULL CHECK (ordered_cents > 0),
  received_cents INTEGER NOT NULL DEFAULT 0 CHECK (received_cents >= 0 AND received_cents <= ordered_cents),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- Which invoice drew on which purchase order, and how much (P13-011): written when an invoice that names exactly one
-- open order of its supplier is stored, so what was received is drawn down once, never by each invoice again.
CREATE TABLE IF NOT EXISTS purchase_order_invoices (
  invoice_id TEXT PRIMARY KEY,
  po_no TEXT NOT NULL REFERENCES purchase_orders(po_no),
  cents INTEGER NOT NULL CHECK (cents >= 0),
  at TEXT NOT NULL
);
