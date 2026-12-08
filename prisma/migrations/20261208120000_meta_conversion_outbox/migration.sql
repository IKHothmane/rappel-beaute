-- File d'envoi (outbox) de la Conversions API Meta : "MetaConversionEvent".
-- Migration ADDITIVE : une table neuve, aucune table existante ni donnée touchée.
-- Ordre de déploiement : migration d'abord, code ensuite (l'ancien code ignore la table).
--
-- Une ligne = un événement (CompleteRegistration "cr-<institut>" ou StartTrial "st-<institut>"), écrite DANS la
-- transaction de création de l'institut, uniquement avec l'accord publicitaire. La clé primaire garantit un seul
-- événement de chaque type par institut. "userData" (e-mail et téléphone hachés SHA-256, IP, navigateur, fbp/fbc)
-- est VIDÉE dès que la ligne passe à SENT ou DEAD.
--
-- Droits : rappel_public INSERT seulement (inscription, institut annoncé) ; rappel_job lit, met à jour et purge ;
-- rappel_platform lit (suivi des échecs) ; rappel_app n'a aucun accès.
--
-- Retour arrière (retirer d'abord le code) :
--   DROP TABLE IF EXISTS "MetaConversionEvent";
--   DELETE FROM "_prisma_migrations" WHERE migration_name = '20261208120000_meta_conversion_outbox';

BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS "MetaConversionEvent" (
  "eventId" TEXT NOT NULL,
  "eventName" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "userData" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "lockedUntil" TIMESTAMPTZ,
  "lastHttpStatus" INTEGER,
  "lastError" TEXT,
  "fbtraceId" TEXT,
  "sentAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "MetaConversionEvent_pkey" PRIMARY KEY ("eventId"),
  CONSTRAINT "MetaConversionEvent_organizationId_fkey" FOREIGN KEY ("organizationId")
    REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MetaConversionEvent_eventName_check" CHECK ("eventName" IN ('CompleteRegistration', 'StartTrial')),
  CONSTRAINT "MetaConversionEvent_status_check" CHECK ("status" IN ('PENDING', 'SENT', 'DEAD'))
);
CREATE INDEX IF NOT EXISTS "MetaConversionEvent_status_nextAttemptAt_idx" ON "MetaConversionEvent" ("status", "nextAttemptAt");
CREATE INDEX IF NOT EXISTS "MetaConversionEvent_organizationId_idx" ON "MetaConversionEvent" ("organizationId");

ALTER TABLE "MetaConversionEvent" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS signup_insert ON "MetaConversionEvent";
CREATE POLICY signup_insert ON "MetaConversionEvent" FOR INSERT TO rappel_public
  WITH CHECK ("organizationId" = app_current_org());

DROP POLICY IF EXISTS job_scope ON "MetaConversionEvent";
CREATE POLICY job_scope ON "MetaConversionEvent" FOR ALL TO rappel_job USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS platform_read ON "MetaConversionEvent";
CREATE POLICY platform_read ON "MetaConversionEvent" FOR SELECT TO rappel_platform USING (true);

REVOKE ALL ON TABLE "MetaConversionEvent" FROM PUBLIC, rappel_app, rappel_platform, rappel_public, rappel_job;
GRANT INSERT ("eventId", "eventName", "organizationId", "userData") ON "MetaConversionEvent" TO rappel_public;
GRANT SELECT, UPDATE, DELETE ON "MetaConversionEvent" TO rappel_job;
GRANT SELECT ON "MetaConversionEvent" TO rappel_platform;

COMMIT;
