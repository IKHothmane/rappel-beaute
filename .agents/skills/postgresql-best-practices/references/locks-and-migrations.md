# Locks and safe migrations

Adapted from Supabase agent-skills and PostgreSQL documentation (MIT, rewritten).

## Short transactions
- A transaction holds its row locks until `COMMIT`/`ROLLBACK`. Do the reads and validation first, then open the transaction for the related writes only (subscription period, payment flag, audit record belong together).
- No network calls or user waits inside a transaction (see [pg-pool.md](pg-pool.md)).
- Avoid read-then-write races: use one `UPDATE ... WHERE ... RETURNING`, an `INSERT ... ON CONFLICT`, or `SELECT ... FOR UPDATE` on the rows that decide the outcome (booking conflicts, stock, deposits).
- Lock rows in a consistent order (`ORDER BY id FOR UPDATE`) to avoid deadlocks. `FOR UPDATE SKIP LOCKED` suits job queues. `SET LOCAL lock_timeout` makes a long wait fail fast (`src/lib/loyalty/merge.ts` does this).
- Retry on `40001` (serialization) and `40P01` (deadlock) only for idempotent operations.

## Migrations that do not block traffic
- Migration history stays in `prisma/migrations`. Never edit an applied migration; add a new one.
- Prisma runs a migration file in one transaction, so `CREATE INDEX CONCURRENTLY` is not available there. The project's existing migrations (for example `20261115102000_fk_indexes`) use `SET lock_timeout = '10s'`, `IF NOT EXISTS`, and a rollback note. Follow that pattern and state the table size that justifies a blocking index build.
- Add constraints in two steps when tables are large: `ADD CONSTRAINT ... NOT VALID` (brief lock, new rows checked), then `VALIDATE CONSTRAINT` (weaker lock, scans). See `20261115103000_integrity_checks_not_valid`.
- Adding a column with a constant default is cheap; a volatile default or a type change rewrites the table. Backfill in batches, then add `NOT NULL` or the constraint.
- Rename or drop with expand/contract: add, deploy code that uses both, backfill, switch, then drop in a later release.
- Make migrations replayable (`IF NOT EXISTS`, existence checks) and describe the rollback.

## Before production
- Check for long-running transactions and heavy traffic windows first (`pg_stat_activity`).
- Test on a disposable database via `DATABASE_TEST_URL`; do not run production migrations without the user's explicit approval.
