// One more supplier on file, as if the CFO approved it before: a copy of a seeded one's row with its own name and account.
import { ibanSha } from "../../src/agents/invoice.js";
import type { DB } from "../../src/db/open.js";

export function onFile(db: DB, s: { name: string; iban: string; bic: string }): void {
  const like = db.prepare("SELECT * FROM beneficiaries WHERE status = 'ACTIVE' ORDER BY beneficiary_id LIMIT 1").get() as Record<string, unknown>;
  const row: Record<string, unknown> = { ...like, beneficiary_id: `ben_${s.iban.slice(-8)}`, name: s.name, iban_last4: s.iban.slice(-4), iban_sha256: ibanSha(s.iban), bic: s.bic };
  const cols = Object.keys(row);
  db.prepare(`INSERT INTO beneficiaries (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((c) => row[c]));
}
