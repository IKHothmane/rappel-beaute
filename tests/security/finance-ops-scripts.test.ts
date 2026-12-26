import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { Client } from "pg";
import { rolesAdminUrl } from "../db/role-pools";

/**
 * Scripts d'exploitation (audit D-03, D-05, D-12, D-15). Les outils PostgreSQL (pg_dump, pg_restore, psql) ne
 * sont pas installés sur la machine de test : leur lancement est simulé pour contrôler les arguments, l'environnement
 * et les codes de sortie. D-03 et D-12 s'exécutent pour de vrai sur une COPIE jetable de la base de test.
 */
const exec = vi.hoisted(() => ({
  calls: [] as Array<{ command: string; args: string[]; env: Record<string, string | undefined> }>,
  fail: {} as Record<string, number>,
}));
vi.mock("child_process", async () => {
  const actual = await vi.importActual<typeof import("child_process")>("child_process");
  const fakeExec = (command: string, args: string[] = [], options: { env?: Record<string, string | undefined> } = {}) => {
    exec.calls.push({ command, args, env: options.env ?? {} });
    if (exec.fail[command] && !args.includes("--version")) {
      throw Object.assign(new Error(`${command} failed`), { status: exec.fail[command] });
    }
    const file = args.find((arg) => arg.startsWith("--file="));
    if (command === "pg_dump" && file) fs.writeFileSync(file.slice("--file=".length), "dump");
    return Buffer.from("");
  };
  return { ...actual, execFileSync: fakeExec };
});

import { runRestore, RestoreExit } from "../../scripts/ops/restore";
import { connectionArgs, parseDb, pgEnv, safeContainerName } from "../../scripts/ops/pg-common";

const PASSWORD = "S3cret!pass:word@x";
const REMOTE = `postgresql://app:${encodeURIComponent(PASSWORD)}@db.example.invalid:5432/prod?sslmode=require`;
const LOCAL = `postgresql://app:${encodeURIComponent(PASSWORD)}@127.0.0.1:5432/restore_test`;

describe("D-05 : restore.ts (garde-fous et codes de sortie)", () => {
  let dump: string;
  const saved = { ...process.env };

  beforeAll(() => {
    dump = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rb-restore-")), "x.dump");
    fs.writeFileSync(dump, "x");
  });
  beforeEach(() => {
    exec.calls.length = 0;
    exec.fail = {};
    process.env = { ...saved };
    delete process.env.CONFIRM;
    delete process.env.CI;
    delete process.env.ALLOW_REMOTE_RESTORE;
    delete process.env.ALLOW_RESTORE_WARNINGS;
    delete process.env.PG_DOCKER_CONTAINER;
  });
  afterAll(() => {
    process.env = saved;
  });

  const exitOf = async (promise: Promise<void>) => {
    try {
      await promise;
      return 0;
    } catch (error) {
      expect(error).toBeInstanceOf(RestoreExit);
      return (error as RestoreExit).code;
    }
  };

  it("CONFIRM=yes est toujours exigé, même en CI ou sans terminal", async () => {
    expect(await exitOf(runRestore(dump, LOCAL))).toBe(1);
    process.env.CI = "true";
    expect(await exitOf(runRestore(dump, LOCAL))).toBe(1);
    process.env.CONFIRM = "oui";
    expect(await exitOf(runRestore(dump, LOCAL))).toBe(1);
    expect(exec.calls.filter((c) => c.command === "pg_restore" && !c.args.includes("--version"))).toHaveLength(0);
  });

  it("une cible non locale est refusée sans ALLOW_REMOTE_RESTORE=1 ; le mot de passe n'est jamais affiché", async () => {
    process.env.CONFIRM = "yes";
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...a) => void logs.push(a.join(" ")));
    let message = "";
    try {
      await runRestore(dump, REMOTE);
    } catch (error) {
      message = (error as Error).message;
    }
    spy.mockRestore();
    expect(message).toMatch(/non locale/);
    expect([message, ...logs].join("\n")).not.toContain("S3cret");
    expect(exec.calls.filter((c) => c.command === "pg_restore" && !c.args.includes("--version"))).toHaveLength(0);

    process.env.ALLOW_REMOTE_RESTORE = "1";
    expect(await exitOf(runRestore(dump, REMOTE))).toBe(0);
    expect(exec.calls.some((c) => c.command === "pg_restore" && !c.args.includes("--version"))).toBe(true);
  });

  it("D-15 : pg_restore est lancé sans shell, mot de passe par PGPASSWORD seulement (jamais en argument)", async () => {
    process.env.CONFIRM = "yes";
    await runRestore(dump, LOCAL);
    const call = exec.calls.find((c) => c.command === "pg_restore" && !c.args.includes("--version"))!;
    expect(call.env.PGPASSWORD).toBe(PASSWORD);
    expect(call.args.join(" ")).not.toContain("S3cret");
    expect(call.args.join(" ")).not.toContain("postgresql://");
    expect(call.args).toEqual(expect.arrayContaining(["--host", "127.0.0.1", "--dbname", "restore_test", "--clean", dump]));
  });

  it("le code de sortie de pg_restore est propagé ; ALLOW_RESTORE_WARNINGS=1 tolère puis vérifie la base", async () => {
    process.env.CONFIRM = "yes";
    exec.fail = { pg_restore: 7 };
    expect(await exitOf(runRestore(dump, LOCAL))).toBe(7);

    process.env.ALLOW_RESTORE_WARNINGS = "1";
    exec.calls.length = 0;
    expect(await exitOf(runRestore(dump, LOCAL))).toBe(0);
    const verify = exec.calls.find((c) => c.command === "psql" && c.args.includes("-c"))!;
    expect(verify.args.join(" ")).toContain('"Organization"');

    // la vérification échoue elle aussi : l'échec est propagé
    exec.fail = { pg_restore: 7, psql: 2 };
    exec.calls.length = 0;
    expect(await exitOf(runRestore(dump, LOCAL))).toBeGreaterThan(0);
  });

  it("fichier absent ou format inconnu : échec", async () => {
    process.env.CONFIRM = "yes";
    expect(await exitOf(runRestore(path.join(os.tmpdir(), "absent.dump"), LOCAL))).toBe(1);
    const other = path.join(path.dirname(dump), "x.txt");
    fs.writeFileSync(other, "x");
    expect(await exitOf(runRestore(other, LOCAL))).toBe(1);
  });
});

describe("D-15 : aides communes et backup.ts", () => {
  it("le mot de passe ne figure ni dans les arguments ni dans l'URL ; PGSSLMODE transmis", () => {
    const db = parseDb(REMOTE);
    expect(db).toMatchObject({ host: "db.example.invalid", port: "5432", user: "app", password: PASSWORD, database: "prod", sslmode: "require" });
    expect(connectionArgs(db).join(" ")).not.toContain("S3cret");
    expect(connectionArgs(db, { viaSocket: true })).not.toContain("--host");
    const env = pgEnv(db);
    expect(env.PGPASSWORD).toBe(PASSWORD);
    expect(env.PGSSLMODE).toBe("require");
  });

  it("refuse un nom de conteneur Docker suspect (injection d'option ou de commande)", () => {
    expect(safeContainerName("rappel_beaute_db")).toBe("rappel_beaute_db");
    for (const bad of ["a b", "x;rm -rf /", "--privileged", "$(id)", "", undefined]) expect(safeContainerName(bad)).toBeNull();
  });

  it("backup.ts lance pg_dump sans shell, mot de passe par l'environnement", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rb-backup-"));
    const saved = { ...process.env };
    process.env.BACKUP_DIR = dir;
    process.env.DATABASE_URL = LOCAL;
    exec.calls.length = 0;
    vi.resetModules();
    await import("../../scripts/ops/backup");
    process.env = saved;
    const call = exec.calls.find((c) => c.command === "pg_dump" && !c.args.includes("--version"))!;
    expect(call.env.PGPASSWORD).toBe(PASSWORD);
    expect(call.args.join(" ")).not.toContain("S3cret");
    expect(call.args.some((a) => a.startsWith("--file=") && a.includes(dir))).toBe(true);
    expect(fs.readFileSync(path.join(dir, "LATEST"), "utf8")).toMatch(/^rappel_beaute_.*\.dump$/);
  });

  it("les scripts n'utilisent plus execSync (chaîne de shell)", () => {
    for (const name of ["backup.ts", "restore.ts", "pg-common.ts"]) {
      const source = fs.readFileSync(path.join(process.cwd(), "scripts", "ops", name), "utf8");
      expect(source, name).not.toMatch(/\bexecSync\b/);
      expect(source, name).not.toMatch(/shell:/);
    }
  });
});

/** Copie jetable de la base de test : les scripts RLS s'y exécutent, jamais sur la base d'origine. */
const adminUrl = rolesAdminUrl();
describe.skipIf(!adminUrl)("D-03 et D-12 : scripts RLS sur une copie jetable de la base", () => {
  const cloneName = `rb_scripts_${Date.now().toString(36)}`;
  let main: Client;
  let cloneUrl = "";
  const tsx = path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");

  const run = (script: string, args: string[] = [], extra: Record<string, string> = {}) => {
    const result = spawnSync(process.execPath, [tsx, path.join("scripts", "ops", script), ...args], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: cloneUrl, ...extra },
      encoding: "utf8",
      timeout: 120_000,
    });
    return { status: result.status, out: `${result.stdout}\n${result.stderr}` };
  };
  const withClone = async <T,>(fn: (db: Client) => Promise<T>) => {
    const db = new Client({ connectionString: cloneUrl });
    await db.connect();
    try {
      return await fn(db);
    } finally {
      await db.end();
    }
  };

  beforeAll(async () => {
    expect(new URL(adminUrl).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/);
    main = new Client({ connectionString: adminUrl });
    await main.connect();
    // CREATE DATABASE ... TEMPLATE exige qu'aucune autre session ne soit connectée au modèle : on réessaie.
    for (let attempt = 0; ; attempt++) {
      try {
        await main.query(`CREATE DATABASE ${cloneName} TEMPLATE ${new URL(adminUrl).pathname.slice(1)}`);
        break;
      } catch (error) {
        if ((error as { code?: string }).code !== "55006" || attempt >= 20) throw error;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    const url = new URL(adminUrl);
    url.pathname = `/${cloneName}`;
    cloneUrl = url.toString();
  }, 60_000);

  afterAll(async () => {
    await main?.query(`DROP DATABASE IF EXISTS ${cloneName} WITH (FORCE)`).catch(() => null);
    await main?.end();
  });

  it("D-03 : verify() accepte l'état issu des migrations, refuse tout privilège excédentaire, et le rétablissement le corrige", async () => {
    const clean = run("rls-restore-grants.ts", ["--verify"]);
    expect(clean.out).toContain("RLS_OK");
    expect(clean.status).toBe(0);

    // Excédents injectés : colonne (SessionRevocation), table (Plan, Payment), fonction (PUBLIC).
    await withClone(async (db) => {
      await db.query(`GRANT UPDATE ON "SessionRevocation" TO rappel_app`);
      await db.query(`GRANT SELECT ON "StaffPushDelivery" TO rappel_app`);
      await db.query(`GRANT DELETE ON "StaffPushSubscription" TO rappel_app`);
      await db.query(`GRANT INSERT ON "Plan" TO rappel_app`);
      await db.query(`GRANT SELECT ON "Payment" TO rappel_public`);
      await db.query(`GRANT EXECUTE ON FUNCTION app_public_customer_by_phone(text[]) TO PUBLIC`);
    });
    const dirty = run("rls-restore-grants.ts", ["--verify"]);
    expect(dirty.status).toBe(1);
    expect(dirty.out).toMatch(/SessionRevocation/);
    expect(dirty.out).toContain("StaffPushDelivery");
    expect(dirty.out).toContain("StaffPushSubscription");
    expect(dirty.out).toMatch(/Plan/);
    expect(dirty.out).toMatch(/Payment/);
    expect(dirty.out).toMatch(/app_public_customer_by_phone/);

    // Le GRANT large du script rétablissement annulerait ces REVOKE : ils sont rejoués ensuite.
    const fixed = run("rls-restore-grants.ts");
    expect(fixed.out).toContain("RLS_OK");
    expect(fixed.status).toBe(0);
    await withClone(async (db) => {
      const { rows } = await db.query(
        `SELECT has_table_privilege('rappel_app', '"Plan"', 'INSERT') AS plan,
                has_table_privilege('rappel_public', '"Payment"', 'SELECT') AS pay,
                has_column_privilege('rappel_app', '"SessionRevocation"', 'jti', 'UPDATE') AS rev`,
      );
      expect(rows[0]).toEqual({ plan: false, pay: false, rev: false });
    });
  }, 180_000);

  it("D-12 : rls-remove exige CONFIRM=yes, supprime TOUTES les politiques et fonctions, conserve les données et le rôle partagé", async () => {
    expect(run("rls-remove.ts").status).toBe(1); // sans CONFIRM

    const before = await withClone(async (db) => ({
      policies: Number((await db.query(`SELECT count(*) n FROM pg_policies WHERE schemaname = 'public'`)).rows[0].n),
      orgs: Number((await db.query(`SELECT count(*) n FROM "Organization"`)).rows[0].n),
    }));
    expect(before.policies).toBeGreaterThan(80);

    const result = run("rls-remove.ts", [], { CONFIRM: "yes" });
    expect(result.status, result.out).toBe(0);
    expect(result.out).toMatch(/politiques supprimées/);

    await withClone(async (db) => {
      expect(Number((await db.query(`SELECT count(*) n FROM pg_policies WHERE schemaname = 'public'`)).rows[0].n)).toBe(0);
      expect(
        Number(
          (
            await db.query(
              `SELECT count(*) n FROM pg_class WHERE relnamespace = 'public'::regnamespace AND (relrowsecurity OR relforcerowsecurity)`,
            )
          ).rows[0].n,
        ),
      ).toBe(0);
      expect(Number((await db.query(`SELECT count(*) n FROM pg_proc WHERE proname IN ('app_current_org','app_rls_bypass')`)).rows[0].n)).toBe(0);
      expect(Number((await db.query(`SELECT count(*) n FROM "Organization"`)).rows[0].n)).toBe(before.orgs);
    });

    // Le rôle est partagé par tout le serveur (la base d'origine l'utilise encore) : il doit exister.
    const role = await main.query(`SELECT 1 FROM pg_roles WHERE rolname = 'rappel_app'`);
    expect(role.rowCount).toBe(1);
  }, 180_000);
});
