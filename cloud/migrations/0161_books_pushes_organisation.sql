-- What was sent to a connected accounting system, per organisation there (30 Dec 2026, 0161_books_pushes_organisation.sql;
-- cloud/src/books/xero.ts): organisation is that system's own id of the organisation the bill went to, '' for a bill sent
-- before this was kept and whose organisation is not known; remote_id is null while no answer to the sending is known, and
-- '' when it was refused. For a database made before it (0001_init.sql has the same for a new one). SQLite cannot change a
-- primary key in place, so the table is copied into the new one, as in 0145_mail_without_invoice.sql.
DROP TABLE IF EXISTS books_pushes_next;
CREATE TABLE books_pushes_next (
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  organisation TEXT NOT NULL DEFAULT '',
  invoice_id TEXT NOT NULL,
  remote_id TEXT,
  pushed_at TEXT NOT NULL,
  pushed_by TEXT NOT NULL,
  PRIMARY KEY (tenant_id, provider, organisation, invoice_id)
);
INSERT INTO books_pushes_next (tenant_id, provider, invoice_id, remote_id, pushed_at, pushed_by)
  SELECT tenant_id, provider, invoice_id, remote_id, pushed_at, pushed_by FROM books_pushes;
DROP TABLE books_pushes;
ALTER TABLE books_pushes_next RENAME TO books_pushes;
