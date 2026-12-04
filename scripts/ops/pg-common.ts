/**
 * Aides communes backup/restore : aucune commande n'est construite en chaîne de shell, et le mot de passe
 * ne figure jamais dans la ligne de commande (il passe par PGPASSWORD dans l'environnement).
 */
import { execFileSync } from "child_process";
import { URL } from "url";

export type DbTarget = {
  host: string;
  port: string;
  user: string;
  password: string;
  database: string;
  sslmode: string | null;
};

export function parseDb(url: string): DbTarget {
  const u = new URL(url);
  return {
    host: u.hostname.replace(/^\[|\]$/g, ""),
    port: u.port || "5432",
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.replace(/^\//, "")),
    sslmode: u.searchParams.get("sslmode"),
  };
}

export function isLoopback(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

/** Environnement des outils PostgreSQL : mot de passe et mode SSL par variables, jamais en argument. */
export function pgEnv(db: DbTarget): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (db.password) env.PGPASSWORD = db.password;
  else delete env.PGPASSWORD;
  if (db.sslmode) env.PGSSLMODE = db.sslmode;
  return env;
}

/** Arguments de connexion (sans mot de passe) communs à psql, pg_dump et pg_restore. */
export function connectionArgs(db: DbTarget, opts: { viaSocket?: boolean } = {}): string[] {
  // Dans un conteneur Docker, une cible loopback est l'instance du conteneur : connexion par socket local.
  const where = opts.viaSocket ? [] : ["--host", db.host, "--port", db.port];
  return [...where, "--username", db.user, "--dbname", db.database];
}

export function hasBin(bin: string, args: string[] = ["--version"]): boolean {
  try {
    execFileSync(bin, args, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Nom de conteneur Docker accepté : lettres, chiffres, `_`, `.` et `-` seulement. */
export function safeContainerName(name: string | undefined): string | null {
  if (!name) return null;
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(name) ? name : null;
}

/** Arguments `docker exec` qui transmettent le mot de passe par l'environnement du client Docker. */
export function dockerEnvArgs(db: DbTarget): string[] {
  const args = ["-e", "PGPASSWORD"];
  if (db.sslmode) args.push("-e", "PGSSLMODE");
  return args;
}
