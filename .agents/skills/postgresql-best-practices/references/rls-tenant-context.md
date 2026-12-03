# Row-level security and tenant context

Adapted from Supabase agent-skills (MIT, rewritten). Rappel Beauty uses plain PostgreSQL and application-set context, not a managed auth layer.

## How the project isolates institutes
- Tenant tables have `ENABLE ROW LEVEL SECURITY` and a `tenant_isolation` policy comparing `"organizationId"` with `app_current_org()`, plus an explicit `app_rls_bypass()` path for audited platform or job access.
- `app_current_org()` reads `current_setting('app.current_org', true)`. The value is set per transaction with `set_config(..., true)` in `src/lib/db/tenant-pool.ts`, so a connection returned to the pool cannot keep a previous institute.
- Scopes (`tenant`, public, platform, job) come from `src/lib/db/tenant-context.ts` (`runInScope`, `bindOrganization`, `runAsJob`). Never bypass them to make a query pass.

## Rules for queries and policies
- Run the query through the shared pool in `src/lib/db/pool.ts`, on the same client that received the context. A second connection has no context and returns zero rows or an error.
- Keep the `"organizationId"` filter in application queries as well. The policy is a safety net, not a replacement for authorization.
- A superuser or BYPASSRLS role ignores policies. Test isolation with the non-privileged application roles (`rappel_app`, and `rappel_platform`, `rappel_public`, `rappel_job` for those scopes) and the existing test-database helpers, never with the admin URL.
- Test both sides: institute A cannot read or write institute B rows (USING and WITH CHECK), and a request without context sees nothing.
- A new tenant table needs `ENABLE ROW LEVEL SECURITY`, the policy, grants for `rappel_app`, and an index starting with `"organizationId"`.

## Policy performance
- A policy predicate is added to every query on the table. Index the column it uses.
- Functions called inside a policy can run per row. Test whether wrapping them as `(SELECT app_current_org())` lets the planner evaluate them once; compare plans under the application role before changing a policy.
- Keep helper functions `STABLE`. A `SECURITY DEFINER` helper must set `search_path`, live in a non-public schema, and have `EXECUTE` revoked from roles that should not call it.
- Policy changes go through a Prisma migration with an isolation test, never an ad hoc `ALTER POLICY` on production.
