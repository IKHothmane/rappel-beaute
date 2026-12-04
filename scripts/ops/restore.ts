/**
 * Restore PostgreSQL depuis .dump (pg_restore) ou .sql.gz (psql).
 * Usage: DATABASE_URL=... CONFIRM=yes npx tsx scripts/ops/restore.ts backups/xxx.dump
 *
 * Garde-fous :
 *  - CONFIRM=yes est toujours exigé (terminal ou non, CI comprise) ;
 *  - une cible qui n'est pas locale (localhost / 127.0.0.1 / ::1) est refusée sans ALLOW_REMOTE_RESTORE=1 ;
 *  - le code de sortie de pg_restore / psql est propagé : une restauration en erreur échoue. Seul
 *    ALLOW_RESTORE_WARNINGS=1 tolère les avertissements de pg_restore (vérification de la table
 *    Organization ensuite).
 *
 * Fallback Docker : PG_DOCKER_CONTAINER=rappel_beaute_db
 * Les outils sont lancés par execFileSync (aucune chaîne de shell) ; le mot de passe passe par PGPASSWORD.
 */
import { execFileSync, spawn } from "child_process";
import fs from "fs";
import path from "path";
import { createGunzip } from "zlib";
import {
  connectionArgs,
  dockerEnvArgs,
  hasBin,
  isLoopback,
  parseDb,
  pgEnv,
  safeContainerName,
  type DbTarget,
} from "./pg-common";

const USAGE = "Usage: DATABASE_URL=... CONFIRM=yes npx tsx scripts/ops/restore.ts <fichier>";

/** Sortie contrôlée : `code` est le code de sortie du processus. */
export class RestoreExit extends Error {
  constructor(
    message: string,
    readonly code: number = 1,
  ) {
    super(message);
  }
}

function exitCodeOf(error: unknown): number {
  const status = (error as { status?: number | null } | null)?.status;
  return typeof status === "number" && status > 0 ? status : 1;
}

export async function runRestore(file: string | undefined, targetUrl: string | undefined): Promise<void> {
  if (!file || !fs.existsSync(file)) throw new RestoreExit(USAGE);
  if (!targetUrl) throw new RestoreExit("DATABASE_URL requis");

  let db: DbTarget;
  try {
    db = parseDb(targetUrl);
  } catch {
    throw new RestoreExit("DATABASE_URL invalide");
  }

  console.log(`Restore vers ${db.user}@${db.host}:${db.port}/${db.database}`);
  console.log(`Fichier: ${file}`);

  if (process.env.CONFIRM !== "yes") {
    throw new RestoreExit("Définissez CONFIRM=yes pour confirmer la restauration (base cible écrasée : --clean).");
  }
  if (!isLoopback(db.host) && process.env.ALLOW_REMOTE_RESTORE !== "1") {
    throw new RestoreExit(
      `Cible non locale (${db.host}) refusée : une restauration écrase les données. ` +
        "Définissez ALLOW_REMOTE_RESTORE=1 pour une base distante de test ou de staging.",
    );
  }

  const env = pgEnv(db);
  const allowWarnings = process.env.ALLOW_RESTORE_WARNINGS === "1";
  const container = safeContainerName(process.env.PG_DOCKER_CONTAINER);

  const verifyOrganizationTable = () => {
    const query = 'SELECT 1 FROM "Organization" LIMIT 1;';
    if (hasBin("psql")) {
      execFileSync("psql", [...connectionArgs(db), "-v", "ON_ERROR_STOP=1", "-c", query], { stdio: "inherit", env });
      return;
    }
    if (!container) throw new Error("psql introuvable pour vérification post-restore");
    execFileSync(
      "docker",
      [
        "exec",
        ...dockerEnvArgs(db),
        container,
        "psql",
        ...connectionArgs(db, { viaSocket: isLoopback(db.host) }),
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        query,
      ],
      { stdio: "inherit", env },
    );
  };

  /** Lance pg_restore ; un code de sortie non nul est propagé sauf ALLOW_RESTORE_WARNINGS=1. */
  const runRestoreCommand = (command: string, args: string[]) => {
    try {
      execFileSync(command, args, { stdio: "inherit", env });
    } catch (error) {
      const code = exitCodeOf(error);
      if (!allowWarnings) {
        throw new RestoreExit(`pg_restore a échoué (code ${code}). Restauration non validée.`, code);
      }
      console.warn(`pg_restore a signalé des avertissements (code ${code}) — vérification post-restore…`);
      try {
        verifyOrganizationTable();
      } catch (verifyError) {
        throw new RestoreExit("Vérification post-restore échouée.", exitCodeOf(verifyError));
      }
    }
  };

  const runPgRestore = (dumpFile: string) => {
    const restoreFlags = ["--no-owner", "--no-acl", "--clean", "--if-exists"];

    if (hasBin("pg_restore")) {
      runRestoreCommand("pg_restore", [...connectionArgs(db), ...restoreFlags, dumpFile]);
      return;
    }
    if (!container) {
      throw new RestoreExit(
        "pg_restore introuvable. Installez postgresql-client ou définissez PG_DOCKER_CONTAINER=rappel_beaute_db",
      );
    }

    const remote = `/tmp/restore_${Date.now()}.dump`;
    console.log(`pg_restore via docker exec ${container}`);
    execFileSync("docker", ["cp", dumpFile, `${container}:${remote}`], { stdio: "inherit" });
    try {
      runRestoreCommand("docker", [
        "exec",
        ...dockerEnvArgs(db),
        container,
        "pg_restore",
        ...connectionArgs(db, { viaSocket: isLoopback(db.host) }),
        ...restoreFlags,
        remote,
      ]);
    } finally {
      execFileSync("docker", ["exec", container, "rm", "-f", remote], { stdio: "ignore" });
    }
  };

  /** .sql.gz : décompression en flux vers psql (ON_ERROR_STOP) ; le code de sortie de psql est propagé. */
  const runPsqlRestore = (sqlGzFile: string) =>
    new Promise<number>((resolve, reject) => {
      const psql = spawn("psql", [...connectionArgs(db), "-v", "ON_ERROR_STOP=1", "--quiet"], {
        stdio: ["pipe", "inherit", "inherit"],
        env,
      });
      psql.on("error", reject);
      psql.on("close", (code) => resolve(code ?? 1));
      const gunzip = createGunzip();
      gunzip.on("error", reject);
      fs.createReadStream(sqlGzFile).on("error", reject).pipe(gunzip).pipe(psql.stdin);
    });

  const ext = path.extname(file).toLowerCase();
  if (ext === ".dump") {
    runPgRestore(file);
  } else if (file.endsWith(".sql.gz")) {
    if (!hasBin("psql")) throw new RestoreExit(".sql.gz nécessite psql sur PATH");
    const code = await runPsqlRestore(file);
    if (code !== 0) throw new RestoreExit(`psql a échoué (code ${code}). Restauration non validée.`, code);
  } else {
    throw new RestoreExit("Format supporté: .dump ou .sql.gz");
  }

  console.log("Restore terminé — exécutez: npm run db:migrate:deploy && npm run ops:verify-restore");
}

// Exécution directe (npx tsx scripts/ops/restore.ts) ; importé par un test, rien ne s'exécute.
if (process.argv[1] && path.basename(process.argv[1]) === "restore.ts") {
  runRestore(process.argv[2], process.env.DATABASE_URL).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Restauration en échec.");
    process.exit(error instanceof RestoreExit ? error.code : exitCodeOf(error));
  });
}
