-- "Ask for the key" (1 Jan 2027; cloud/src/askKey.ts, docs/ask-for-the-key.md): somebody in a call asks a colleague whether it is
-- really them, and that colleague answers with their own passkey and the two digits that stand in the call, or says that it is
-- not them. It approves, signs and pays nothing. `answer_id` is the address the person asked gets, `stage_id` the one everybody in
-- the meeting may see; neither answers anything by itself. `signature` holds what the passkey signed, for the record.
-- `why`: how a question ended without an answer; "not me" may still follow for a day, and changes the end. `key_made`: when the
-- passkey that answered was made. `warned`: who was told of "not me", `seen_at`: when the asker said that they saw it.
CREATE TABLE IF NOT EXISTS key_checks (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  answer_id TEXT NOT NULL UNIQUE,
  stage_id TEXT NOT NULL UNIQUE,
  asked_by TEXT NOT NULL,
  asked_of TEXT NOT NULL,
  code TEXT NOT NULL,
  amount TEXT,
  currency TEXT,
  asked_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'here', 'not_me', 'none')),
  ended_at TEXT,
  why TEXT CHECK (why IN ('time', 'digits', 'back')),
  key_made TEXT,
  warned TEXT,
  seen_at TEXT,
  told TEXT NOT NULL DEFAULT '',
  statement TEXT,
  credential_id TEXT,
  signature TEXT,
  PRIMARY KEY (tenant_id, id),
  CHECK ((state = 'open') = (ended_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS key_checks_open ON key_checks (tenant_id, asked_of) WHERE state = 'open';
CREATE INDEX IF NOT EXISTS key_checks_ends ON key_checks (tenant_id, state, ends_at);
