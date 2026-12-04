-- D-11 (suite) : DELETE sur "AuditLog". A appliquer SEULEMENT apres avoir retire du code applicatif la suppression
-- de "AuditLog" dans src/lib/loyalty/join-qr.ts (rattrapage d'une carte non creee), sinon ce rattrapage echoue
-- avec "permission denied" (il est silencieux : le consentement de la cliente resterait journalise sans fiche).
-- Voir ../README.md. PROPOSITION, NON APPLIQUEE.

BEGIN;
SET LOCAL lock_timeout = '5s';

REVOKE DELETE ON TABLE "AuditLog" FROM rappel_app, rappel_platform, rappel_public, rappel_job;

COMMIT;
