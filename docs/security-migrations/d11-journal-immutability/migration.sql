-- D-11 : journaux en ajout seul. PROPOSITION, NON APPLIQUEE : ne PAS copier dans prisma/migrations avant revue
-- (Railway execute `prisma migrate deploy` a chaque deploiement). Voir ../README.md.
--
-- Constat : les quatre roles applicatifs (rappel_app, rappel_platform, rappel_public, rappel_job) ont recu
-- SELECT/INSERT/UPDATE/DELETE sur toutes les tables (migrations 20261110090000 et 20261114180000). Une faille
-- d'injection SQL ou un bug applicatif peut donc reecrire ou effacer le journal d'audit et les registres de
-- mouvements (cartes cadeaux, caisse, stock).
--
-- Principe : retirer UPDATE et DELETE de ces tables aux quatre roles. Le code applicatif n'y fait que des INSERT
-- (verifie par recherche : voir README, section "Prerequis"). La suppression d'un institut ou d'une cliente reste
-- possible : les cascades de cles etrangeres s'executent avec les droits du proprietaire de la table, pas ceux du
-- role qui supprime la ligne parente.
--
-- Hors de ce fichier, volontairement : DELETE sur "AuditLog" (voir migration-auditlog-delete.sql), a cause de
-- src/lib/loyalty/join-qr.ts qui supprime encore une ligne de consentement en cas d'echec de creation de carte.
--
-- Idempotent : REVOKE est repetable. Pose de verrou court (catalogue seulement, aucune lecture de table).

BEGIN;
SET LOCAL lock_timeout = '5s';

REVOKE UPDATE ON TABLE "AuditLog" FROM rappel_app, rappel_platform, rappel_public, rappel_job;
REVOKE UPDATE, DELETE ON TABLE "GiftCardTransaction" FROM rappel_app, rappel_platform, rappel_public, rappel_job;
REVOKE UPDATE, DELETE ON TABLE "CashRegisterTransaction" FROM rappel_app, rappel_platform, rappel_public, rappel_job;
REVOKE UPDATE, DELETE ON TABLE "InventoryMovement" FROM rappel_app, rappel_platform, rappel_public, rappel_job;

COMMIT;
