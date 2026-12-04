/**
 * Retire complètement l'isolation par institut (dernier niveau de retour arrière). Aucune donnée métier n'est supprimée.
 * L'application doit d'abord être revenue sur le rôle postgres : voir docs/rls-activation.md.
 *
 *   CONFIRM=yes DATABASE_URL=<url postgres> npx tsx scripts/ops/rls-remove.ts
 *
 * Prisma considère ensuite la migration comme non appliquée : le prochain déploiement la rejouera,
 * sauf si le fichier de migration est retiré du dépôt.
 */
import { Client } from "pg";

const ROLE = "rappel_app";
const MIGRATION = "20261110090000_tenant_row_level_security";

const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function main() {
  if (process.env.CONFIRM !== "yes") throw new Error("Définir CONFIRM=yes pour exécuter.");
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL requis (rôle propriétaire).");
  const db = new Client({ connectionString });
  await db.connect();
  try {
    await db.query("BEGIN");
    // Toutes les politiques du schéma public, quel que soit leur nom (tenant_isolation, plan_read,
    // catalog_*, platform_only, organization_*, apple_device_access, ...) : celles qui restaient
    // empêchaient DROP FUNCTION (dépendance de fonction) et laissaient l'isolation partielle.
    const policies = await db.query<{ t: string; p: string }>(
      `SELECT tablename t, policyname p FROM pg_policies WHERE schemaname = 'public'`,
    );
    for (const { t, p } of policies.rows) {
      await db.query(`DROP POLICY ${quoteIdent(p)} ON ${quoteIdent(t)}`);
    }
    // Tables dont la RLS est active (avec ou sans politique), FORCE compris.
    const secured = await db.query<{ t: string }>(
      `SELECT c.relname t FROM pg_class c
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
         AND (c.relrowsecurity OR c.relforcerowsecurity)`,
    );
    for (const { t } of secured.rows) {
      await db.query(`ALTER TABLE ${quoteIdent(t)} NO FORCE ROW LEVEL SECURITY`);
      await db.query(`ALTER TABLE ${quoteIdent(t)} DISABLE ROW LEVEL SECURITY`);
    }
    // Plus aucune politique ne les référence : CASCADE ne retire que les objets qui en dépendent encore.
    await db.query(`DROP FUNCTION IF EXISTS app_current_org() CASCADE`);
    await db.query(`DROP FUNCTION IF EXISTS app_rls_bypass() CASCADE`);
    const rows = secured.rows;
    const role = await db.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [ROLE]);
    if (role.rowCount) await db.query(`DROP OWNED BY ${ROLE}`);
    if ((await db.query(`SELECT to_regclass('public._prisma_migrations') r`)).rows[0].r) {
      await db.query(`DELETE FROM "_prisma_migrations" WHERE migration_name = $1`, [MIGRATION]);
    }
    await db.query("COMMIT");
    console.log(`Isolation retirée : ${policies.rows.length} politiques supprimées, RLS désactivée sur ${rows.length} tables.`);

    if (role.rowCount) {
      // Le rôle appartient au serveur : il reste si une autre base du même serveur l'utilise encore.
      await db.query(`DROP ROLE ${ROLE}`).then(
        () => console.log(`Rôle ${ROLE} supprimé.`),
        (error: Error) => console.log(`Rôle ${ROLE} conservé : ${error.message}`),
      );
    }
  } catch (error) {
    await db.query("ROLLBACK").catch(() => null);
    throw error;
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error("ÉCHEC :", error instanceof Error ? error.message : error);
  process.exit(1);
});
