-- Retour arriere de D-11 : redonne UPDATE/DELETE aux quatre roles, comme apres les migrations
-- 20261110090000, 20261114180000 et 20261114201000. Couvre migration.sql ET migration-auditlog-delete.sql. Idempotent.

BEGIN;
SET LOCAL lock_timeout = '5s';

GRANT UPDATE, DELETE ON TABLE "AuditLog" TO rappel_app, rappel_platform, rappel_public, rappel_job;
GRANT UPDATE, DELETE ON TABLE "GiftCardTransaction" TO rappel_app, rappel_platform, rappel_public, rappel_job;
-- "CashRegisterTransaction" : la migration 20261114201000 avait deja retire tout droit a rappel_public et rappel_job.
GRANT UPDATE, DELETE ON TABLE "CashRegisterTransaction" TO rappel_app, rappel_platform;
GRANT UPDATE, DELETE ON TABLE "InventoryMovement" TO rappel_app, rappel_platform, rappel_public, rappel_job;

COMMIT;
