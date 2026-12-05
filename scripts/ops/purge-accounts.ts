// @ts-nocheck
/**
 * Passage en production : supprime tous les comptes sauf deux, avec les instituts et données liées.
 *
 * CONSERVÉ : le User app@beauty.ma (et son institut), le PlatformUser admin@rappelbeaute.ma,
 *            plans, blog, prospects, catalogues par défaut, configuration plateforme.
 * SUPPRIMÉ  : tous les autres User, PlatformUser, instituts et leurs données (clientes, RDV, caisse,
 *            abonnements, journaux...), inscriptions en attente, révocations de session.
 *
 * Usage (l'URL reste dans l'environnement, jamais en argument ni dans un log) :
 *   PURGE_DATABASE_URL=... npx tsx scripts/ops/purge-accounts.ts            → DRY-RUN : tout est exécuté puis annulé (ROLLBACK)
 *   PURGE_DATABASE_URL=... npx tsx scripts/ops/purge-accounts.ts --apply --backup-confirmed   → COMMIT
 *
 * Prérequis : sauvegarde fraîche (npm run ops:backup) et rôle avec BYPASSRLS ou propriétaire des tables
 * (sinon la RLS filtre les lignes et le résultat serait faux : le script refuse de continuer).
 * Aucun e-mail ni identifiant n'est affiché : uniquement des noms de tables et des volumes.
 */
import { Pool } from "pg";

const KEEP_USER_EMAIL = "app@beauty.ma";
const KEEP_PLATFORM_EMAIL = "admin@rappelbeaute.ma";

const apply = process.argv.includes("--apply");
const backupConfirmed = process.argv.includes("--backup-confirmed");
const url = process.env.PURGE_DATABASE_URL;
const log = (...a: unknown[]) => console.log(...a);

async function main() {
  if (!url) throw new Error("PURGE_DATABASE_URL absent (volontairement distinct de DATABASE_URL).");
  if (apply && !backupConfirmed) throw new Error("--apply exige --backup-confirmed (sauvegarde fraîche faite).");

  const pool = new Pool({ connectionString: url, max: 1 });
  const c = await pool.connect();
  try {
    await c.query("BEGIN");

    // 0. Fiabilité : sans BYPASSRLS/propriétaire, la RLS cacherait des lignes.
    const ctx = (
      await c.query(`SELECT r.rolsuper AS su, r.rolbypassrls AS bypass,
                            (SELECT tableowner = current_user FROM pg_tables WHERE schemaname='public' AND tablename='User') AS owner
                     FROM pg_roles r WHERE r.rolname = current_user`)
    ).rows[0];
    if (!(ctx.su || ctx.bypass || ctx.owner)) throw new Error("Rôle sans BYPASSRLS/propriétaire : la RLS fausserait la purge. Abandon.");

    // 1. Comptes à garder : exactement un de chaque.
    const users = (await c.query(`SELECT id, "organizationId" FROM "User" WHERE LOWER(BTRIM(email)) = $1`, [KEEP_USER_EMAIL])).rows;
    const admins = (await c.query(`SELECT id FROM "PlatformUser" WHERE LOWER(BTRIM(email)) = $1`, [KEEP_PLATFORM_EMAIL])).rows;
    if (users.length !== 1) throw new Error(`User à conserver : ${users.length} trouvé(s), attendu 1. Abandon.`);
    if (admins.length !== 1) throw new Error(`PlatformUser à conserver : ${admins.length} trouvé(s), attendu 1. Abandon.`);
    const keepUserId = users[0].id;
    const keepOrgId = users[0].organizationId;
    const keepAdminId = admins[0].id;

    const count = async (sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows[0].n as number;
    const before = {
      User: await count(`SELECT count(*)::int n FROM "User"`),
      PlatformUser: await count(`SELECT count(*)::int n FROM "PlatformUser"`),
      Organization: await count(`SELECT count(*)::int n FROM "Organization"`),
      AuthPendingSignup: await count(`SELECT count(*)::int n FROM "AuthPendingSignup"`),
    };
    log("AVANT  :", JSON.stringify(before));

    // 2. Données des autres instituts : toutes les tables portant organizationId (ordre résolu par tentatives).
    const tables = (
      await c.query(`SELECT DISTINCT table_name t FROM information_schema.columns
                     WHERE table_schema='public' AND column_name='organizationId' AND table_name <> 'Organization' ORDER BY 1`)
    ).rows.map((r) => r.t as string);
    const deleted: Record<string, number> = {};
    let pending = tables;
    const lastErr: Record<string, string> = {};
    for (let round = 0; round < 12 && pending.length; round++) {
      const next: string[] = [];
      for (const t of pending) {
        await c.query("SAVEPOINT sp");
        try {
          const r = await c.query(`DELETE FROM "${t}" WHERE "organizationId" IS NOT NULL AND "organizationId" <> $1`, [keepOrgId]);
          await c.query("RELEASE SAVEPOINT sp");
          deleted[t] = (deleted[t] ?? 0) + (r.rowCount ?? 0);
        } catch (e: any) {
          await c.query("ROLLBACK TO SAVEPOINT sp");
          lastErr[t] = e.code ?? "erreur";
          next.push(t);
        }
      }
      pending = next;
    }
    if (pending.length) throw new Error("Suppression bloquée sur : " + pending.map((t) => `${t} (${lastErr[t]})`).join(", "));

    // 3. Autres comptes de l'institut conservé, puis instituts supprimés.
    deleted["User (institut conservé)"] = (await c.query(`DELETE FROM "User" WHERE "organizationId" = $1 AND id <> $2`, [keepOrgId, keepUserId])).rowCount ?? 0;
    deleted["Organization"] = (await c.query(`DELETE FROM "Organization" WHERE id <> $1`, [keepOrgId])).rowCount ?? 0;

    // 4. Comptes plateforme, inscriptions en attente, révocations de session.
    deleted["PlatformUser"] = (await c.query(`DELETE FROM "PlatformUser" WHERE id <> $1`, [keepAdminId])).rowCount ?? 0;
    deleted["AuthPendingSignup"] = (await c.query(`DELETE FROM "AuthPendingSignup"`)).rowCount ?? 0;
    deleted["SessionRevocation"] =
      (await c.query(`DELETE FROM "SessionRevocation" WHERE "userId" <> ALL($1::text[])`, [[keepUserId, keepAdminId]])).rowCount ?? 0;

    // 5. Contrôle de l'état final avant COMMIT.
    const after = {
      User: await count(`SELECT count(*)::int n FROM "User"`),
      PlatformUser: await count(`SELECT count(*)::int n FROM "PlatformUser"`),
      Organization: await count(`SELECT count(*)::int n FROM "Organization"`),
      AuthPendingSignup: await count(`SELECT count(*)::int n FROM "AuthPendingSignup"`),
    };
    log("APRÈS  :", JSON.stringify(after));
    if (after.User !== 1 || after.PlatformUser !== 1 || after.Organization !== 1) throw new Error("État final inattendu. ROLLBACK.");
    const survivors = await count(
      `SELECT count(*)::int n FROM "User" WHERE id = $1 AND LOWER(BTRIM(email)) = $2`, [keepUserId, KEEP_USER_EMAIL],
    );
    if (survivors !== 1) throw new Error("Le compte conservé a disparu. ROLLBACK.");

    log("SUPPRIMÉ :", JSON.stringify(Object.fromEntries(Object.entries(deleted).filter(([, n]) => n > 0))));

    if (apply) {
      await c.query("COMMIT");
      log("COMMIT effectué.");
    } else {
      await c.query("ROLLBACK");
      log("DRY-RUN : rien n'a été modifié (ROLLBACK). Relancer avec --apply --backup-confirmed pour appliquer.");
    }
  } catch (e: any) {
    await c.query("ROLLBACK").catch(() => {});
    console.error("ÉCHEC (rollback) :", e.message);
    process.exitCode = 1;
  } finally {
    c.release();
    await pool.end();
  }
}

main().catch((e) => {
  console.error("ÉCHEC :", e.message);
  process.exit(1);
});
