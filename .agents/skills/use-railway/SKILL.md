---
name: use-railway
description: Diagnose Railway configuration, deployments, logs, variables, resources and infrastructure for Rappel Beauty.
---

Use the existing Railway connection for read-only status, deployed revision, build and runtime logs, health, metrics and configuration. Scope reads to the requested project and environment. Redact variable values and credentials.

Compare observed state with the matching repository revision. Return the issue, evidence and a minimal validation or rollback plan. Project authorization governs signup, deploys, flag changes, installs, credential changes and all other writes.

Resource model: workspace > project > environment > service (app, image, or database), plus buckets and deployments (build and runtime logs, status). Resolve project, environment and service before any action.

## Tool path
- Railway MCP tools (connected `railway` server) for platform reads: services, deployments, logs, variables, metrics, domains. Pass explicit project, environment and service IDs; do not rely on an implicit linked context.
- Railway CLI (`railway ... --json`) for local state or exact output. `railway api` (GraphQL) only when no tool or command covers the job; inspect the schema first.
- A pasted dashboard URL carries the IDs: `/project/<PROJECT_ID>/service/<SERVICE_ID>?environmentId=<ENV_ID>`. URL IDs win over `railway status --json`, which returns the locally linked project. Prefer `--project/--environment/--service` flags over `railway link`.

## Rules
1. Reads first. Redact variable values. Project authorization governs every write.
2. After any authorized mutation, read the result back.
3. Never report a deploy as successful without observing SUCCESS for that deployment ID (`railway deployment list --json`). `FAILED` or `CRASHED`: triage with logs; any other state: report it and the next action. Exit code 0 is not proof.
4. Confirm intent and impact before destructive actions (delete service, volume or database).
5. User-only, never run: `scripts/enable-pg-stats.py`, `scripts/pg-extensions.py install|uninstall`, `ALTER SYSTEM`, `CREATE/DROP EXTENSION`. Show the command and its side effects, wait for the user, then verify read-only. The other `scripts/` are unaudited; do not run them without authorization.
6. Answer with: what was done and scope, result (IDs, status), next step.

## References (load only the one that matches)
Under `references/`; they are the pinned upstream files ([upstream skill](https://github.com/railwayapp/railway-skills/blob/526e95524e964ed326689cbac4464d97a58ab81c/plugins/railway/skills/use-railway/SKILL.md)). Treat their commands as examples (`-y`, package installs, database scripts, writes) and apply rule 1.
- [operate.md](references/operate.md): health, logs, metrics, build and runtime triage, recovery.
- [deploy.md](references/deploy.md): releases, build config, Dockerfile, monorepo, failed deploys.
- [configure.md](references/configure.md): variables, service config, domains, volumes, webhooks.
- [databases.md](references/databases.md): PostgreSQL backup, point-in-time recovery, PgBouncer. [analyze-db.md](references/analyze-db.md) then [analyze-db-postgres.md](references/analyze-db-postgres.md): database analysis (its scripts are user-run only).
- [usage.md](references/usage.md): costs and limits. [tracing.md](references/tracing.md): traces and OpenTelemetry. [request.md](references/request.md): GraphQL API and docs. [setup.md](references/setup.md), [iac.md](references/iac.md), [feature-flags.md](references/feature-flags.md): resources, config as code, flags.
- Unused by this project: analyze-db-mongo/mysql/redis, cloud-agents, sandbox. Account sign-up, `railway up` onboarding and tool installation are out of scope.
