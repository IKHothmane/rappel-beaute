# Pagination and N+1 queries

Adapted from Supabase agent-skills (MIT, rewritten).

## Pagination
- `OFFSET n` reads and discards n rows, so deep pages get slower and drift when rows are inserted. Prefer keyset pagination for lists that can grow: customers, appointments, payments, audit logs.
- Keyset needs a deterministic unique sort: include the primary key as a tie-breaker.
```sql
SELECT id, "startAt" FROM "Appointment"
WHERE "organizationId" = $1 AND ("startAt", id) > ($2, $3)
ORDER BY "startAt", id LIMIT 50;
```
- Support that order with an index such as `("organizationId", "startAt", id)` and confirm it in `EXPLAIN`.
- Return the last row's `("startAt", id)` as the opaque cursor. Validate and cap `limit`; never trust a client-provided page size or offset without a maximum.
- `OFFSET` stays acceptable for small, bounded lists (a dropdown, an admin table under a few hundred rows). `count(*)` over a large table is itself a scan: avoid exact totals when "has more" is enough.
- Keep the `"organizationId"` filter in every paginated query (see [rls-tenant-context.md](rls-tenant-context.md)).

## N+1
- Symptom: one query for a list, then one query per item in a loop, often hidden inside `Promise.all(items.map(...))`. Round trips multiply and each uses a pool connection (see [pg-pool.md](pg-pool.md)).
- Fix with one query: a `JOIN`, or an array parameter.
```sql
SELECT * FROM "Appointment" WHERE "customerId" = ANY($1::text[]);
```
  Then group the rows in memory with a `Map`. In `pg` pass the JS array as `$1`; match the array type to the column type.
- Prisma: use `include`/`select` or a single `findMany({ where: { id: { in: ids } } })` instead of querying inside a loop.
- Bulk writes: one multi-row `INSERT` or `INSERT ... SELECT unnest($1::...[])`, and `ON CONFLICT` for upserts, inside one transaction when the rows belong together.
- Detect: log the query count per request in a test, or compare repeated statements in `pg_stat_statements` when the extension is already enabled. Do not enable extensions in production without authorization.
