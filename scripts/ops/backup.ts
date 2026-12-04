/**
 * Backup PostgreSQL format custom (.dump) — compatible pg_restore.
 * Usage: DATABASE_URL=... npx tsx scripts/ops/backup.ts
 *
 * Fallback Docker : PG_DOCKER_CONTAINER=rappel_beaute_db
 *
 * Les outils sont lancés par execFileSync (aucune chaîne de shell) ; le mot de passe passe par PGPASSWORD
 * dans l'environnement, jamais dans la ligne de commande. Les dumps ne sont pas chiffrés : à stocker dans
 * un emplacement à accès restreint.
 */
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import {
  connectionArgs,
  dockerEnvArgs,
  hasBin,
  isLoopback,
  parseDb,
  pgEnv,
  safeContainerName,
} from "./pg-common";

const BACKUP_DIR = process.env.BACKUP_DIR ?? path.join(process.cwd(), "backups");
const RETENTION_DAYS = parseInt(process.env.RETENTION_DAYS ?? "14", 10);

function runPgDump(url: string, file: string) {
  const db = parseDb(url);
  const env = pgEnv(db);
  const dumpArgs = ["--format=custom", "--no-owner", "--no-acl", ...connectionArgs(db)];

  if (hasBin("pg_dump")) {
    execFileSync("pg_dump", [...dumpArgs, `--file=${file}`], { stdio: "inherit", env });
    return;
  }

  const container = safeContainerName(process.env.PG_DOCKER_CONTAINER);
  if (!container) {
    console.error(
      "pg_dump introuvable. Installez postgresql-client ou définissez PG_DOCKER_CONTAINER=rappel_beaute_db",
    );
    process.exit(1);
  }

  const remote = `/tmp/${path.basename(file)}`;
  console.log(`pg_dump via docker exec ${container}`);
  const containerArgs = [
    "--format=custom",
    "--no-owner",
    "--no-acl",
    ...connectionArgs(db, { viaSocket: isLoopback(db.host) }),
  ];
  execFileSync(
    "docker",
    ["exec", ...dockerEnvArgs(db), container, "pg_dump", ...containerArgs, `--file=${remote}`],
    { stdio: "inherit", env },
  );
  execFileSync("docker", ["cp", `${container}:${remote}`, file], { stdio: "inherit" });
  execFileSync("docker", ["exec", container, "rm", "-f", remote], { stdio: "ignore" });
}

function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL requis");
    process.exit(1);
  }

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const file = path.join(BACKUP_DIR, `rappel_beaute_${timestamp}.dump`);

  console.log(`Backup → ${file}`);
  runPgDump(url, file);

  const stats = fs.statSync(file);
  console.log(`OK — ${(stats.size / 1024 / 1024).toFixed(2)} Mo`);

  const cutoff = Date.now() - RETENTION_DAYS * 86400000;
  for (const name of fs.readdirSync(BACKUP_DIR)) {
    if (!name.startsWith("rappel_beaute_") || !name.endsWith(".dump")) continue;
    const fp = path.join(BACKUP_DIR, name);
    if (fs.statSync(fp).mtimeMs < cutoff) {
      fs.unlinkSync(fp);
      console.log(`Supprimé (rétention): ${name}`);
    }
  }

  fs.writeFileSync(path.join(BACKUP_DIR, "LATEST"), path.basename(file));
}

main();
