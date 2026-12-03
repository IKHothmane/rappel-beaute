# pg connection pool

Adapted from Supabase agent-skills (MIT, rewritten). Applies to the `pg` pool, not to a hosted pooler.

## Project facts
- One shared pool lives in `src/lib/db/pool.ts`: `max` from `PG_POOL_MAX` (default 10), `idleTimeoutMillis` 30 s, `connectionTimeoutMillis` 8 s. It is wrapped by `withTenantIsolation` (`src/lib/db/tenant-pool.ts`).
- Do not add `new Pool()` in new modules: each one multiplies connections. The deliberate exception is `/api/health/db`, which uses an ephemeral connection so the probe works when the main pool is saturated.

## Rules
- `pool.query()` for a single statement. For a transaction use one client: `connect()`, `BEGIN`, work, `COMMIT`, and `release()` in a `finally`. On error `ROLLBACK` first, then release. A leaked client slowly starves every request.
- Hold a client only for database work. No HTTP, WhatsApp, e-mail or push calls between `BEGIN` and `COMMIT`; they keep a connection and row locks while waiting on the network.
- Total connections = instances x `PG_POOL_MAX`, plus jobs and migrations, and must stay below the server `max_connections` with headroom. Raise `PG_POOL_MAX` only after checking that budget.
- Tenant context is transaction-local. Set it on the client that runs the query, inside the transaction. Do not use session-level `SET`, which would survive on a pooled connection.
- If a transaction-mode pooler (PgBouncer) is placed in front: no session-level `SET`, session advisory locks, `LISTEN/NOTIFY` or named prepared statements across calls.

## Diagnose (read-only)
```sql
SELECT state, count(*) FROM pg_stat_activity WHERE datname = current_database() GROUP BY state;
SELECT pid, now() - xact_start AS age, left(query, 80) FROM pg_stat_activity
WHERE state = 'idle in transaction' ORDER BY age DESC;
```
- Many `idle in transaction` rows point to a missing `COMMIT`/`release()` or a slow call inside a transaction.
- `timeout exceeded when trying to connect` from `pg` means waiting for a free client: look for leaks and long transactions before raising `max`.
- Use Railway logs and metrics for the deployed state; do not run diagnostics against production without authorization.
