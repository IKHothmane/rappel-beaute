import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { Client } from "pg";
import { rolesAdminUrl } from "../db/role-pools";

/**
 * Migrations de sécurité PRÉPARÉES, NON APPLIQUÉES (docs/security-migrations/) : D-11 (journaux en
 * ajout seul) et D-13 (clés étrangères composites entre instituts). Elles s'exécutent ici, déclaration par déclaration
 * (CREATE INDEX CONCURRENTLY refuse une transaction), sur une COPIE jetable de la base de test, jamais ailleurs.
 */
const adminUrl = rolesAdminUrl();
const docs = (...parts: string[]) => path.join(process.cwd(), "docs", ...parts);

/** Découpe un script SQL en déclarations (guillemets, $$, commentaires) ; ignore les méta-commandes psql. */
export function splitSql(text: string): string[] {
  const statements: string[] = [];
  let current = "";
  let i = 0;
  const flush = () => {
    const sql = current.trim();
    if (sql) statements.push(sql);
    current = "";
  };
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "-" && next === "-") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && next === "*") {
      i = text.indexOf("*/", i + 2);
      i = i < 0 ? text.length : i + 2;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === c && text[j + 1] === c) j += 2;
        else if (text[j] === c) break;
        else j++;
      }
      current += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === "$") {
      const tag = /^\$[A-Za-z0-9_]*\$/.exec(text.slice(i))?.[0];
      if (tag) {
        const end = text.indexOf(tag, i + tag.length);
        const stop = end < 0 ? text.length : end + tag.length;
        current += text.slice(i, stop);
        i = stop;
      } else {
        current += c;
        i++;
      }
    } else if (c === "\\" && current.trim() === "") {
      while (i < text.length && text[i] !== "\n") i++; // méta-commande psql (\pset ...)
    } else if (c === ";") {
      flush();
      i++;
    } else {
      current += c;
      i++;
    }
  }
  flush();
  return statements;
}

describe("splitSql (aide de test)", () => {
  it("respecte guillemets, blocs $$ et commentaires", () => {
    const sql = `-- c;\nSELECT 'a;b'; DO $$ BEGIN PERFORM 1; END $$; /* x; */ SELECT "t;" ;\n\\pset format aligned\nSELECT 2`;
    expect(splitSql(sql)).toEqual(["SELECT 'a;b'", "DO $$ BEGIN PERFORM 1; END $$", 'SELECT "t;"', "SELECT 2"]);
  });
});

describe.skipIf(!adminUrl)("Migrations de sécurité préparées sur une copie jetable", () => {
  const cloneName = `rb_migr_${Date.now().toString(36)}`;
  let main: Client;
  let db: Client;
  const created: string[] = [];

  const runFile = async (file: string) => {
    for (const statement of splitSql(fs.readFileSync(file, "utf8"))) await db.query(statement);
  };
  const can = async (role: string, table: string, privilege: string) =>
    Boolean((await db.query(`SELECT has_table_privilege($1, $2, $3) AS ok`, [role, `"${table}"`, privilege])).rows[0].ok);
  const asRole = async (role: string, sql: string, params: unknown[] = []) => {
    await db.query("BEGIN");
    try {
      await db.query(`SET LOCAL ROLE ${role}`);
      return await db.query(sql, params);
    } finally {
      await db.query("ROLLBACK");
    }
  };
  const failure = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return null;
    } catch (error) {
      return (error as { code?: string }).code ?? "?";
    }
  };

  beforeAll(async () => {
    expect(new URL(adminUrl).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/);
    main = new Client({ connectionString: adminUrl });
    await main.connect();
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
    db = new Client({ connectionString: url.toString() });
    await db.connect();
  }, 60_000);

  afterAll(async () => {
    await db?.end();
    await main?.query(`DROP DATABASE IF EXISTS ${cloneName} WITH (FORCE)`).catch(() => null);
    await main?.end();
    void created;
  });

  // ─── D-11 ────────────────────────────────────────────────────────────────────────────────────────

  it("D-11 : migration, migration AuditLog DELETE, cascade d'institut et retour arrière exact", async () => {
    const dir = docs("security-migrations", "d11-journal-immutability");
    const tables = ["AuditLog", "GiftCardTransaction", "CashRegisterTransaction", "InventoryMovement"];
    const roles = ["rappel_app", "rappel_platform", "rappel_public", "rappel_job"];
    const matrix = async () => {
      const out: Record<string, boolean> = {};
      for (const table of tables)
        for (const role of roles)
          for (const privilege of ["SELECT", "INSERT", "UPDATE", "DELETE"]) out[`${table}.${role}.${privilege}`] = await can(role, table, privilege);
      return out;
    };

    const before = await matrix();
    expect(before["AuditLog.rappel_app.UPDATE"]).toBe(true); // le constat D-11 : les rôles peuvent réécrire le journal
    expect(before["AuditLog.rappel_app.DELETE"]).toBe(true);

    // Un institut fictif avec journal, carte cadeau et mouvement de carte (supprimé plus bas par le rôle plateforme).
    const org = "org_d11_cascade";
    await db.query(`INSERT INTO "Organization"(id,name,slug,"updatedAt") VALUES ($1,'D11',$1,now())`, [org]);
    await db.query(
      `INSERT INTO "AuditLog"(id,"organizationId","entityType","entityId",action) VALUES ('aud_d11',$1,'X','x','TEST')`,
      [org],
    );
    await db.query(
      `INSERT INTO "GiftCard"(id,"organizationId",code,"initialValue",balance,status,"updatedAt")
       VALUES ('gc_d11',$1,'BEAUTY-D11D-D11D',10,10,'ACTIVE'::"GiftCardStatus",now())`,
      [org],
    );
    await db.query(
      `INSERT INTO "GiftCardTransaction"(id,"organizationId","giftCardId",type,amount,"balanceAfter","idempotencyKey")
       VALUES ('gct_d11',$1,'gc_d11','ISSUED'::"GiftCardTxnType",10,10,'d11')`,
      [org],
    );

    await runFile(path.join(dir, "migration.sql"));
    const afterA = await matrix();
    for (const role of roles) {
      expect(afterA[`AuditLog.${role}.UPDATE`], role).toBe(false);
      expect(afterA[`AuditLog.${role}.INSERT`], role).toBe(true); // l'écriture du journal reste possible
      expect(afterA[`AuditLog.${role}.SELECT`], role).toBe(true);
      for (const table of tables.slice(1)) {
        expect(afterA[`${table}.${role}.UPDATE`], `${table} ${role}`).toBe(false);
        expect(afterA[`${table}.${role}.DELETE`], `${table} ${role}`).toBe(false);
      }
    }
    expect(afterA["AuditLog.rappel_app.DELETE"]).toBe(true); // jusqu'à migration-auditlog-delete.sql

    // Preuve par l'écriture réelle : le rôle applicatif ne peut plus réécrire un registre.
    expect(await failure(asRole("rappel_app", `UPDATE "GiftCardTransaction" SET amount = 1 WHERE false`))).toBe("42501");
    expect(await failure(asRole("rappel_app", `UPDATE "AuditLog" SET action = 'X' WHERE false`))).toBe("42501");
    expect(await failure(asRole("rappel_job", `DELETE FROM "CashRegisterTransaction" WHERE false`))).toBe("42501");
    expect(await failure(asRole("rappel_app", `SELECT count(*) FROM "AuditLog"`))).toBeNull();

    await runFile(path.join(dir, "migration-auditlog-delete.sql"));
    expect(await can("rappel_app", "AuditLog", "DELETE")).toBe(false);
    expect(await failure(asRole("rappel_app", `DELETE FROM "AuditLog" WHERE false`))).toBe("42501");

    // La suppression d'un institut (rôle plateforme) traverse les journaux par cascade : elle doit rester possible.
    await db.query("BEGIN");
    await db.query(`SET LOCAL ROLE rappel_platform`);
    const deleted = await db.query(`DELETE FROM "Organization" WHERE id = $1`, [org]);
    await db.query("COMMIT");
    expect(deleted.rowCount).toBe(1);
    expect((await db.query(`SELECT 1 FROM "AuditLog" WHERE "organizationId" = $1`, [org])).rowCount).toBe(0);
    expect((await db.query(`SELECT 1 FROM "GiftCardTransaction" WHERE "organizationId" = $1`, [org])).rowCount).toBe(0);

    // Idempotence puis retour arrière : les droits redeviennent exactement ceux d'avant.
    await runFile(path.join(dir, "migration.sql"));
    await runFile(path.join(dir, "rollback.sql"));
    await runFile(path.join(dir, "rollback.sql"));
    expect(await matrix()).toEqual(before);
  }, 120_000);

  // ─── D-13 ────────────────────────────────────────────────────────────────────────────────────────

  it("D-13 : détection, migration composite (index concurrents compris), refus d'une référence croisée, retour arrière", async () => {
    const dir = docs("security-migrations", "d13-composite-foreign-keys");
    const incompatible = async () => {
      let total = 0;
      const perReference: Record<string, number> = {};
      for (const statement of splitSql(fs.readFileSync(path.join(dir, "detect-cross-org.sql"), "utf8"))) {
        const result = await db.query(statement);
        for (const row of result.rows as Array<{ reference?: string; lignes_incompatibles?: string | number }>) {
          if (row.lignes_incompatibles === undefined) continue;
          perReference[String(row.reference)] = Number(row.lignes_incompatibles);
          total += Number(row.lignes_incompatibles);
        }
      }
      return { total, perReference };
    };
    const fkCount = async () => Number((await db.query(`SELECT count(*) n FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`)).rows[0].n);
    const orgFkCount = async () => Number((await db.query(`SELECT count(*) n FROM pg_constraint WHERE contype = 'f' AND conname LIKE '%\\_org\\_fkey'`)).rows[0].n);

    // Deux instituts fictifs, un rendez-vous de A pointant vers la cliente de B (permis par les clés simples actuelles).
    await db.query(
      `INSERT INTO "Organization"(id,name,slug,"updatedAt") VALUES ('org_r4_a','A','org_r4_a',now()),('org_r4_b','B','org_r4_b',now())`,
    );
    await db.query(
      `INSERT INTO "Customer"(id,"organizationId","firstName","lastName",phone,"updatedAt") VALUES
       ('c_r4_a','org_r4_a','A','A','0600000001',now()),('c_r4_b','org_r4_b','B','B','0600000002',now())`,
    );
    await db.query(
      `INSERT INTO "Service"(id,"organizationId",name,price,"durationMin","updatedAt") VALUES ('s_r4_a','org_r4_a','S',10,30,now())`,
    );
    const insertApt = (id: string, customer: string) =>
      db.query(
        `INSERT INTO "Appointment"(id,"organizationId","customerId","serviceId","startAt","endAt",price,status,"updatedAt")
         VALUES ($1,'org_r4_a',$2,'s_r4_a', now() + interval '40 days', now() + interval '40 days 1 hour', 10, 'CONFIRMED', now())`,
        [id, customer],
      );

    const baselineFks = await fkCount();
    // Clés NOT VALID déjà présentes avant la migration (Expense_supplier_tenant_fkey, GiftCard_*_tenant_fkey...) : hors périmètre.
    const notValid = async () =>
      (await db.query(`SELECT conname FROM pg_constraint WHERE contype = 'f' AND NOT convalidated ORDER BY conname`)).rows.map((r) => r.conname);
    const baselineNotValid = await notValid();
    const clean = await incompatible();
    expect(clean.total).toBe(0);

    await insertApt("apt_r4_cross", "c_r4_b");
    const dirty = await incompatible();
    expect(dirty.perReference["Appointment.customerId -> Customer"]).toBe(1);
    expect(dirty.total).toBe(1);
    await db.query(`DELETE FROM "Appointment" WHERE id = 'apt_r4_cross'`);
    expect((await incompatible()).total).toBe(0);

    await runFile(path.join(dir, "migration.sql"));
    expect(await orgFkCount()).toBeGreaterThanOrEqual(85);
    expect(await notValid()).toEqual(baselineNotValid); // la migration ne laisse aucune clé NOT VALID de plus
    // Même avec le propriétaire (qui ignore RLS) la référence croisée est refusée ; la locale passe.
    expect(await failure(insertApt("apt_r4_cross2", "c_r4_b"))).toBe("23503");
    await insertApt("apt_r4_ok", "c_r4_a");
    await db.query(`DELETE FROM "Appointment" WHERE id = 'apt_r4_ok'`);

    await runFile(path.join(dir, "rollback.sql"));
    expect(await orgFkCount()).toBe(0);
    expect(await fkCount()).toBe(baselineFks);
    // Retour à l'état d'origine : la référence croisée est de nouveau possible (clé simple), donc détectable.
    await insertApt("apt_r4_cross3", "c_r4_b");
    expect((await incompatible()).total).toBe(1);
    await db.query(`DELETE FROM "Appointment" WHERE id = 'apt_r4_cross3'`);
  }, 240_000);
});
