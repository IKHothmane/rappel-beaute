# Indexes and query plans

Adapted from Supabase agent-skills (MIT, rewritten for Rappel Beauty; see `.agents/licenses/supabase-agent-skills.txt`).

## Read the plan first
- `EXPLAIN (BUFFERS) <query>` shows estimates only and executes nothing.
- `EXPLAIN (ANALYZE, BUFFERS)` EXECUTES the statement, including INSERT/UPDATE/DELETE. Run it only on isolated test data (`DATABASE_TEST_URL`), and wrap writes in `BEGIN; ... ROLLBACK;`. A localhost URL is not proof of an isolated database.
- Run it with the same role and tenant context as the application. A superuser or BYPASSRLS role skips policies and gives a different plan (see [rls-tenant-context.md](rls-tenant-context.md)).

## What to look for
- `Seq Scan` on a large table with `Rows Removed by Filter` much larger than the rows returned: missing or unusable index.
- Estimated rows far from actual rows: stale statistics (`ANALYZE`) or correlated filters.
- `Buffers: read` much larger than `hit`: cold cache or a scan reading too much.
- `Sort Method: external merge`: sort spilling to disk; check the `ORDER BY` against an index first, `work_mem` last.
- Nested Loop with a high `loops` count on the inner side: the inner side needs an index on the join key.

## Choosing an index
- Base it on real predicates: equality columns first, then range or sort column. `("organizationId", status, "startAt")` serves `WHERE "organizationId" = $1 AND status = $2 ORDER BY "startAt"`; the same index does not serve a filter on `status` alone.
- Every tenant table filtered by `"organizationId"` usually needs that column as the leading key.
- Index foreign keys: deleting or merging a parent otherwise scans the child table.
- Partial index (`WHERE status = 'pending'`) when queries always target a small subset. `INCLUDE (col)` for index-only reads of a hot query.
- Each index slows writes and uses space. Check for an existing index that already covers the new one (`\d "Table"` or `pg_indexes`).

## Verify
- Re-run the plan on representative data volume, not an empty test database. A tiny table legitimately prefers a Seq Scan.
- Ship the index through a Prisma migration (see [locks-and-migrations.md](locks-and-migrations.md)). Prisma-managed indexes declared in `schema.prisma` must stay in sync with the SQL.
