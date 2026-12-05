-- Campagnes e-mail de prospection (back-office) : "ProspectEmailCampaign", "ProspectEmailRecipient",
-- "ProspectEmailSuppression". Tables PLATEFORME (pas d'"organizationId") : aucun institut ne les voit.
-- Migration ADDITIVE : trois tables neuves, aucune table existante touchée.
-- Ordre de déploiement : migration d'abord, code ensuite (l'ancien code ignore ces tables).
--
-- Modèle :
--  * "ProspectEmailCampaign" : une campagne = un objet, un contenu (JSON borné), un ciblage (villes, catégories)
--    et un état : DRAFT -> SCHEDULED -> SENDING -> COMPLETED, ou CANCELLED. "perRun" borne le nombre d'e-mails
--    envoyés à chaque passage (cadence). "scheduledFor" : début de l'envoi.
--  * "ProspectEmailRecipient" : instantané des destinataires au lancement. Unicité (campaignId, email) : une
--    adresse ne reçoit jamais deux fois la même campagne. "status" : PENDING -> SENDING (verrou de reprise) ->
--    SENT | FAILED | SKIPPED. Suivi fournisseur : delivered / opened / clicked / bounced (webhook Resend).
--    "prospectId" : SET NULL si la fiche est supprimée (l'historique reste).
--  * "ProspectEmailSuppression" : adresses à ne plus jamais contacter (désinscription, adresse invalide,
--    rebond, plainte). Clé = adresse en minuscules.
--
-- Isolation (convention des tables plateforme, comme "Prospect") : RLS activée, politique platform_only FOR ALL
-- limitée à rappel_platform ; REVOKE ALL puis SELECT/INSERT/UPDATE/DELETE pour rappel_platform seul.
-- Les routes cron, de désinscription et de webhook s'exécutent donc en portée "platform" après avoir vérifié leur
-- secret ou leur signature.
--
-- Retour arrière (retirer d'abord le code) :
--   DROP TABLE IF EXISTS "ProspectEmailRecipient"; DROP TABLE IF EXISTS "ProspectEmailCampaign";
--   DROP TABLE IF EXISTS "ProspectEmailSuppression";
--   DELETE FROM "_prisma_migrations" WHERE migration_name = '20261205100000_prospect_email_campaigns';

BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS "ProspectEmailCampaign" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "content" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "cities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "categories" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "scheduledFor" TIMESTAMPTZ,
  "perRun" INTEGER NOT NULL DEFAULT 50,
  "totalRecipients" INTEGER NOT NULL DEFAULT 0,
  "createdByName" TEXT,
  "startedAt" TIMESTAMPTZ,
  "completedAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "ProspectEmailCampaign_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProspectEmailCampaign_status_check"
    CHECK ("status" IN ('DRAFT', 'SCHEDULED', 'SENDING', 'COMPLETED', 'CANCELLED')),
  CONSTRAINT "ProspectEmailCampaign_name_check" CHECK (char_length("name") BETWEEN 1 AND 120),
  CONSTRAINT "ProspectEmailCampaign_subject_check" CHECK (char_length("subject") BETWEEN 1 AND 150),
  CONSTRAINT "ProspectEmailCampaign_perRun_check" CHECK ("perRun" BETWEEN 1 AND 100)
);
CREATE INDEX IF NOT EXISTS "ProspectEmailCampaign_status_scheduledFor_idx" ON "ProspectEmailCampaign" ("status", "scheduledFor");

CREATE TABLE IF NOT EXISTS "ProspectEmailRecipient" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "prospectId" TEXT,
  "email" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "providerMessageId" TEXT,
  "skipReason" TEXT,
  "sentAt" TIMESTAMPTZ,
  "deliveredAt" TIMESTAMPTZ,
  "openedAt" TIMESTAMPTZ,
  "clickedAt" TIMESTAMPTZ,
  "bouncedAt" TIMESTAMPTZ,
  "claimedAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "ProspectEmailRecipient_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProspectEmailRecipient_campaignId_fkey" FOREIGN KEY ("campaignId")
    REFERENCES "ProspectEmailCampaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProspectEmailRecipient_prospectId_fkey" FOREIGN KEY ("prospectId")
    REFERENCES "Prospect" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ProspectEmailRecipient_status_check"
    CHECK ("status" IN ('PENDING', 'SENDING', 'SENT', 'FAILED', 'SKIPPED')),
  CONSTRAINT "ProspectEmailRecipient_email_check" CHECK (char_length("email") <= 254 AND "email" = lower("email"))
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProspectEmailRecipient_campaignId_email_key" ON "ProspectEmailRecipient" ("campaignId", "email");
CREATE INDEX IF NOT EXISTS "ProspectEmailRecipient_campaignId_status_idx" ON "ProspectEmailRecipient" ("campaignId", "status");
CREATE INDEX IF NOT EXISTS "ProspectEmailRecipient_providerMessageId_idx" ON "ProspectEmailRecipient" ("providerMessageId");
CREATE INDEX IF NOT EXISTS "ProspectEmailRecipient_email_idx" ON "ProspectEmailRecipient" ("email");

CREATE TABLE IF NOT EXISTS "ProspectEmailSuppression" (
  "email" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "ProspectEmailSuppression_pkey" PRIMARY KEY ("email"),
  CONSTRAINT "ProspectEmailSuppression_reason_check" CHECK ("reason" IN ('UNSUBSCRIBED', 'INVALID', 'BOUNCED', 'COMPLAINT')),
  CONSTRAINT "ProspectEmailSuppression_email_check" CHECK (char_length("email") <= 254 AND "email" = lower("email"))
);

-- RLS : back-office seul
ALTER TABLE "ProspectEmailCampaign" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProspectEmailRecipient" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProspectEmailSuppression" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_only ON "ProspectEmailCampaign";
CREATE POLICY platform_only ON "ProspectEmailCampaign" FOR ALL
  USING (current_user = 'rappel_platform') WITH CHECK (current_user = 'rappel_platform');
DROP POLICY IF EXISTS platform_only ON "ProspectEmailRecipient";
CREATE POLICY platform_only ON "ProspectEmailRecipient" FOR ALL
  USING (current_user = 'rappel_platform') WITH CHECK (current_user = 'rappel_platform');
DROP POLICY IF EXISTS platform_only ON "ProspectEmailSuppression";
CREATE POLICY platform_only ON "ProspectEmailSuppression" FOR ALL
  USING (current_user = 'rappel_platform') WITH CHECK (current_user = 'rappel_platform');

REVOKE ALL ON TABLE "ProspectEmailCampaign" FROM PUBLIC, rappel_app, rappel_platform, rappel_public, rappel_job;
REVOKE ALL ON TABLE "ProspectEmailRecipient" FROM PUBLIC, rappel_app, rappel_platform, rappel_public, rappel_job;
REVOKE ALL ON TABLE "ProspectEmailSuppression" FROM PUBLIC, rappel_app, rappel_platform, rappel_public, rappel_job;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ProspectEmailCampaign" TO rappel_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ProspectEmailRecipient" TO rappel_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ProspectEmailSuppression" TO rappel_platform;

COMMIT;
