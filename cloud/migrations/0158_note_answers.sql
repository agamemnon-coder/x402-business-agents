-- What the platform's owner answered under a pilot's note (28 Dec 2026, 0158_note_answers.sql; cloud/src/noteAnswers.ts): the
-- company, the note (pilot_feedback.id), which answer it is (three at most), the words, which admin, when, and what became
-- of the mail that said so. Restricted: free text to a person. Deleted with that person's notes, and with the company.
CREATE TABLE IF NOT EXISTS note_answers (tenant_id TEXT NOT NULL, note_id TEXT NOT NULL, n INTEGER NOT NULL CHECK (n BETWEEN 1 AND 3), text TEXT NOT NULL, by_admin TEXT NOT NULL, at TEXT NOT NULL, mail TEXT CHECK (mail IN ('sent', 'no_address', 'no_access', 'no_provider', 'not_sent')), PRIMARY KEY (tenant_id, note_id, n));
