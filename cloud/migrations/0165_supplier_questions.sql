-- That a person asked a supplier for a better invoice (31 Dec 2026; cloud/src/questions.ts, docs/supplier-questions.md): one row
-- for each time, the first and the second. Purser sends nothing and keeps no text of the mail: it cannot know what was really
-- sent. `codes`: which findings the question was about, a JSON list of codes. `ask_again_on`: a day. A question ends by a person
-- or by itself, when its invoice is no longer held (then closed_by is empty). answer_invoice_id: the invoice a person took for the answer.
-- not_same (on the first row): a JSON list of the later invoices of this supplier a person said are not the corrected one.
-- no_other_at (on the first row): when a person said that no other one is coming, so nothing that comes in later is asked about.
-- no_other_by: who said so (an id), named where somebody signs for one that came after all.
CREATE TABLE IF NOT EXISTS supplier_questions (
  tenant_id TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  n INTEGER NOT NULL CHECK (n IN (1, 2)),
  codes TEXT NOT NULL,
  lang TEXT NOT NULL CHECK (lang IN ('nl', 'en')),
  asked_by TEXT NOT NULL,
  asked_at TEXT NOT NULL,
  ask_again_on TEXT NOT NULL,
  closed_at TEXT,
  closed_by TEXT,
  closed_why TEXT CHECK (closed_why IN ('released', 'not_paid', 'paid', 'by_person')),
  answer_invoice_id TEXT,
  not_same TEXT,
  no_other_at TEXT,
  no_other_by TEXT,
  PRIMARY KEY (tenant_id, invoice_id, n),
  CHECK ((closed_at IS NULL) = (closed_why IS NULL))
);
