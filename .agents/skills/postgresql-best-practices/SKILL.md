---
name: postgresql-best-practices
description: Review PostgreSQL queries, query plans, indexes, transactions, pools and row-level security in Rappel Beauty.
---

Use the installed PostgreSQL version, Prisma migrations and the shared pg pool. Read the affected query and tenant context first.

- Inspect estimates and existing indexes with plain EXPLAIN. Use EXPLAIN ANALYZE only on authorized isolated test data because it executes the statement.
- Choose a composite index from actual filters, sort order and representative data. Consider write cost and locking before changing a migration.
- Keep transactions short and release pool clients on all paths. Apply tenant context on the same client as the query.
- Preserve RLS and business authorization. Verify tenant isolation with the existing test database helpers.
- Keep schema changes in Prisma migration history. Inspect migration locking and recovery before proposing production execution.

Read only the reference that matches the problem (local, rewritten from Supabase agent-skills, MIT):
- [indexes and query plans](references/indexes-and-plans.md): EXPLAIN, composite and partial indexes.
- [RLS and tenant context](references/rls-tenant-context.md): `app.current_org`, policies, isolation tests.
- [pg pool](references/pg-pool.md): shared pool, client release, idle-in-transaction diagnosis.
- [locks and migrations](references/locks-and-migrations.md): short transactions, deadlocks, migrations without outage.
- [pagination and N+1](references/pagination-n-plus-one.md): keyset cursors, batch loading.

These cover PostgreSQL only. Schema design, partitioning, JSONB or full-text search are not summarized here; use the PostgreSQL documentation for them.
