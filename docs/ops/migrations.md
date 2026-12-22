# Database migrations: forward only, expand then contract (P15-029)

- Every change is a new numbered file in `cloud/migrations/`; a migration is never edited after it ran in production.
- **Expand, then contract.** A release first adds (a column with a default, a table, an index); code that reads the new
  shape ships next; only a later release, once no code reads the old shape, drops it. Never a rename in one step.
- **Rollback is a new forward migration**, not a down script: D1 has no transactional DDL across files. Before any
  migration that removes or rewrites data, take a D1 Time Travel bookmark (`wrangler d1 time-travel info`), so the
  database can be restored to that minute ([backup-and-restore.md](backup-and-restore.md)).
- **The deploy applies them** (`npm run deploy`, purser-try and purser-cloud): before the code, and one that fails stops that
  Worker's deploy. So the version that is live must keep working after each file, also when the next one fails
  (`test/deploy-migrations.test.ts`; what to do then: [runbook.md](../runbook.md#deploy-added-20-november)).
- Forward migrations are tested against old ledgers (`test/db-migrations*.test.ts`); the engine's own schema is
  `CREATE ... IF NOT EXISTS` and additive.
