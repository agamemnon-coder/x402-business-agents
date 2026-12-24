-- Which text a company accepted (24 Dec 2026; cloud/src/pilotAgreement.ts, docs/pilot/agreement-gate.md): the language, and
-- the SHA-256 of each text accepted with that version of the pilot agreement, from docs/compliance/binding-texts.json.
-- For a database made before it (0001_init.sql has the same for a new one). A row from before has neither: null, nothing
-- made up. SQLite has no "add it if it is not there", and a new database has the columns already: the table is copied
-- into the wider one, as 0042 does. The version live before this still writes and reads it.
DROP TABLE IF EXISTS pilot_agreement_next;
CREATE TABLE pilot_agreement_next (tenant_id TEXT NOT NULL PRIMARY KEY, version TEXT NOT NULL, signed_on TEXT NOT NULL, signatory_name TEXT NOT NULL, signatory_role TEXT NOT NULL, recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL, keep_until TEXT NOT NULL, language TEXT, texts_json TEXT);
INSERT INTO pilot_agreement_next (tenant_id, version, signed_on, signatory_name, signatory_role, recorded_by, recorded_at, keep_until)
  SELECT tenant_id, version, signed_on, signatory_name, signatory_role, recorded_by, recorded_at, keep_until FROM pilot_agreement;
DROP TABLE pilot_agreement;
ALTER TABLE pilot_agreement_next RENAME TO pilot_agreement;
