-- Which text a company accepted (24 Dec 2026; cloud/src/pilotAgreement.ts, docs/pilot/agreement-gate.md): the language, and
-- the SHA-256 of each text accepted with that version of the pilot agreement, from docs/compliance/binding-texts.json.
-- For a database made before it (0001_init.sql has the same for a new one). A table of its own beside pilot_agreement,
-- which stays as it is: a record from before has no row here, nothing is made up, and the version live before this goes on.
CREATE TABLE IF NOT EXISTS pilot_agreement_texts (tenant_id TEXT NOT NULL PRIMARY KEY, version TEXT NOT NULL, recorded_at TEXT NOT NULL, language TEXT NOT NULL, texts_json TEXT NOT NULL);
-- A recorded agreement that was withdrawn (24 Dec 2026): it stops new invoices of the company's own and deletes nothing.
CREATE TABLE IF NOT EXISTS pilot_agreement_withdrawals (tenant_id TEXT NOT NULL, recorded_at TEXT NOT NULL, version TEXT NOT NULL, withdrawn_at TEXT NOT NULL, withdrawn_by TEXT NOT NULL, PRIMARY KEY (tenant_id, recorded_at));
-- Whom Purser calls at the company when its data may have leaked (24 Dec 2026), recorded with the agreement.
CREATE TABLE IF NOT EXISTS pilot_leak_contacts (tenant_id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL);
-- Purser's own agreement with each subprocessor (24 Dec 2026): who, which document, its date, who read it. No company's data.
CREATE TABLE IF NOT EXISTS subprocessor_agreements (provider TEXT NOT NULL PRIMARY KEY, counterparty TEXT NOT NULL, document TEXT NOT NULL, agreed_on TEXT NOT NULL, read_by TEXT NOT NULL, recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL, withdrawn_at TEXT, withdrawn_by TEXT);
