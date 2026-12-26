-- Additive employee Web Push, independent of customer loyalty subscriptions.
BEGIN;
SET LOCAL lock_timeout = '10s';
CREATE TABLE "StaffPushSubscription" (
  "id" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "endpoint" TEXT NOT NULL UNIQUE,
  "p256dh" TEXT NOT NULL,
  "auth" TEXT NOT NULL,
  "sessionJti" TEXT NOT NULL,
  "sessionVersion" INTEGER NOT NULL,
  "sessionExpiresAt" TIMESTAMPTZ NOT NULL,
  "enabledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expirationTime" TIMESTAMPTZ,
  "revokedAt" TIMESTAMPTZ
);
CREATE INDEX "StaffPushSubscription_organizationId_userId_idx" ON "StaffPushSubscription"("organizationId","userId");
CREATE INDEX "StaffPushSubscription_userId_idx" ON "StaffPushSubscription"("userId");
CREATE TABLE "StaffPushDelivery" (
  "subscriptionId" TEXT NOT NULL REFERENCES "StaffPushSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "notificationId" TEXT NOT NULL REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "organizationId" TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','SENT','FAILED','SKIPPED')),
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "lockedUntil" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY ("subscriptionId","notificationId")
);
CREATE INDEX "StaffPushDelivery_status_nextAttemptAt_idx" ON "StaffPushDelivery"("status","nextAttemptAt");
CREATE INDEX "StaffPushDelivery_notificationId_idx" ON "StaffPushDelivery"("notificationId");
CREATE INDEX "StaffPushDelivery_organizationId_idx" ON "StaffPushDelivery"("organizationId");
ALTER TABLE "StaffPushSubscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StaffPushDelivery" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "StaffPushSubscription" FOR ALL TO rappel_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());
CREATE POLICY job_scope ON "StaffPushSubscription" FOR ALL TO rappel_job USING (true) WITH CHECK (true);
CREATE POLICY job_scope ON "StaffPushDelivery" FOR ALL TO rappel_job USING (true) WITH CHECK (true);
REVOKE ALL ON TABLE "StaffPushSubscription","StaffPushDelivery" FROM PUBLIC, rappel_app, rappel_public, rappel_platform, rappel_job;
GRANT SELECT,INSERT,UPDATE ON "StaffPushSubscription" TO rappel_app;
GRANT SELECT,UPDATE,DELETE ON "StaffPushSubscription" TO rappel_job;
GRANT SELECT,INSERT,UPDATE,DELETE ON "StaffPushDelivery" TO rappel_job;
COMMIT;
