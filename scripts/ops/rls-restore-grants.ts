/**
 * Rétablit, après une restauration, le rôle et les permissions de l'isolation par institut, puis les vérifie.
 * `pg_dump --no-acl` n'embarque ni les GRANT ni les rôles : sans ce script, rappel_app n'a plus accès à rien.
 * Idempotent. À lancer avec le rôle propriétaire (postgres).
 *
 *   DATABASE_URL=<url postgres> npx tsx scripts/ops/rls-restore-grants.ts            rétablir + vérifier
 *   DATABASE_URL=<url postgres> npx tsx scripts/ops/rls-restore-grants.ts --verify   vérifier seulement
 *
 * RAPPEL_APP_PASSWORD (facultatif, 24 caractères minimum) autorise la connexion du rôle.
 * Sans lui, un rôle existant garde son état et un nouveau rôle reste sans connexion possible.
 *
 * Le GRANT large (SELECT/INSERT/UPDATE/DELETE sur toutes les tables) est suivi du rejeu des REVOKE de
 * tables et de colonnes des migrations 20261114201000, 20261115101000, 20261117183000, 20261118100000
 * et 20261120100000, plus 20261115120000 (CustomerMerge), 20261114160000 / 20261114190000 (fonctions)
 * 20261126090000 (Prospect), 20261208120000 (conversions Meta) et 20261205100000 (campagnes e-mail) (tables ci-dessous, une seule description sert à rétablir ET à vérifier).
 * verify() échoue sur tout privilège excédentaire par rapport à cette description.
 */
import { Client } from "pg";

const ROLE = "rappel_app";
const TRANSVERSAL = ["rappel_platform", "rappel_public", "rappel_job"] as const;
const ALL_ROLES = [ROLE, ...TRANSVERSAL] as const;
type RoleName = (typeof ALL_ROLES)[number];

const CHILD_TABLES = [
  "ServiceStaff", "ServiceResource", "ServiceProduct", "ServiceCommission", "StaffSchedule", "StaffBreak",
  "StaffLeave", "ResourceMaintenance", "ProductLot", "ProductPriceHistory", "ProductSupplier", "PurchaseItem",
  "PurchaseReceiptLine", "InvoiceItem", "PackageItem", "CampaignRecipient", "ActivationToken", "SupportMessage",
  "AIMessage", "PublicWidgetOrigin", "AssistantMessage", "AppleWalletRegistration", "ReviewStaffRating",
];
// PlatformAuditLog : droits stricts ci-dessous. AuthPendingSignup : politique auth_scope (plateforme/public), pas tenant_isolation.
// MetaConversionEvent : politiques propres par rôle (20261208120000).
const EXCLUDED = new Set(["PlatformAuditLog", "AuthPendingSignup", "MetaConversionEvent"]);

const ALL_TABLE_PRIVILEGES = "SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER";

const TUTORIAL_UPDATE_COLUMNS = ["status", "lastStep", "version", "startedAt", "completedAt", "skippedAt", "updatedAt"];
const TUTORIAL_INSERT_COLUMNS = ["userId", "organizationId", ...TUTORIAL_UPDATE_COLUMNS, "createdAt"];

/** Colonnes autorisées en écriture : une liste, ou "all" (privilège de table entière). */
type Columns = string[] | "all";
type Grant = { select?: boolean; delete?: boolean; insert?: Columns; update?: Columns };

/**
 * Tables à droits stricts : REVOKE ALL pour PUBLIC et les quatre rôles, puis uniquement les GRANT ci-dessous
 * (colonnes comprises). Tout autre privilège, sur une table ou une colonne, est excédentaire.
 */
const STRICT_TABLES: Array<{ table: string; grants: Partial<Record<RoleName, Grant>> }> = [
  // 20261225204500 : seul le traitement en arrière-plan accède aux livraisons.
  {
    table: "StaffPushDelivery",
    grants: { rappel_job: { select: true, insert: "all", update: "all", delete: true } },
  },
  {
    table: "StaffPushSubscription",
    grants: {
      rappel_app: { select: true, insert: "all", update: "all" },
      rappel_job: { select: true, update: "all", delete: true },
    },
  },
  {
    table: "PlatformAuditLog",
    grants: { rappel_platform: { select: true, insert: "all" }, rappel_public: { insert: "all" } },
  },
  {
    table: "Prospect", // 20261126090000 : table plateforme, aucun droit pour l'institut
    grants: { rappel_platform: { select: true, delete: true, insert: "all", update: "all" } },
  },
  // 20261205100000 : campagnes e-mail de prospection, tables plateforme (aucun droit pour l'institut).
  ...["ProspectEmailCampaign", "ProspectEmailRecipient", "ProspectEmailSuppression"].map((table) => ({
    table,
    grants: { rappel_platform: { select: true, delete: true, insert: "all", update: "all" } } as Partial<Record<RoleName, Grant>>,
  })),
  {
    table: "MetaConversionEvent", // 20261208120000 : file Conversions API
    grants: {
      rappel_public: { insert: ["eventId", "eventName", "organizationId", "userData"] },
      rappel_job: {
        select: true,
        delete: true,
        update: "all",
      },
      rappel_platform: { select: true },
    },
  },
  {
    table: "UserTutorialState",
    grants: {
      rappel_app: { select: true, insert: TUTORIAL_INSERT_COLUMNS, update: TUTORIAL_UPDATE_COLUMNS },
      rappel_platform: { select: true },
    },
  },
  {
    table: "UserIdentity", // 20261118100000
    grants: {
      rappel_app: {
        select: true,
        delete: true,
        insert: ["id", "userId", "provider", "providerSubject", "email", "emailVerified", "lastLoginAt"],
        update: ["email", "emailVerified", "lastLoginAt"],
      },
      rappel_platform: { select: true, delete: true },
    },
  },
  {
    table: "AuthOAuthState", // 20261118100000
    grants: {
      rappel_public: {
        select: true,
        insert: ["id", "stateHash", "nonceHash", "intent", "userId", "codeVerifierEnc", "redirectAfter", "expiresAt"],
        update: ["consumedAt"],
      },
      rappel_platform: { select: true },
    },
  },
  {
    table: "AuthPendingSignup", // 20261118100000
    grants: {
      rappel_public: {
        select: true,
        insert: ["id", "tokenHash", "provider", "providerSubject", "email", "emailVerified", "name", "passwordHash", "expiresAt"],
        update: ["tokenHash", "emailVerified", "name", "expiresAt", "consumedAt", "organizationId"],
      },
      rappel_platform: { select: true },
    },
  },
  {
    table: "EmailVerificationToken", // 20261118100000
    grants: {
      rappel_app: {
        select: true,
        insert: ["id", "userId", "pendingSignupId", "newEmail", "tokenHash", "expiresAt"],
        update: ["usedAt"],
      },
      rappel_public: {
        select: true,
        insert: ["id", "userId", "pendingSignupId", "newEmail", "tokenHash", "expiresAt"],
        update: ["usedAt"],
      },
      rappel_platform: { select: true },
    },
  },
  {
    table: "SessionRevocation", // 20261120100000
    grants: {
      rappel_app: { select: true, insert: ["jti", "kind", "scope", "userId", "organizationId", "expiresAt"] },
      rappel_public: { select: true, insert: ["jti", "kind", "scope", "userId", "organizationId", "expiresAt"] },
      rappel_platform: { select: true, insert: ["jti", "kind", "scope", "userId", "organizationId", "expiresAt"] },
      rappel_job: { select: true },
    },
  },
  {
    table: "LoyaltyVerificationRequest", // 20261117183000
    grants: {
      rappel_app: { select: true, update: ["customerId", "approvedBy", "approvedAt", "consumedAt"] },
      rappel_public: {
        select: true,
        insert: ["id", "organizationId", "code", "tokenHash", "mode", "firstName", "lastName", "phone", "marketingWhatsappConsent", "expiresAt"],
        update: ["consumedAt"],
      },
    },
  },
  {
    table: "LoyaltyCustomerSession", // 20261117183000
    grants: {
      rappel_app: { select: true, update: ["revokedAt"] },
      rappel_public: {
        select: true,
        insert: ["id", "organizationId", "customerId", "tokenHash", "phoneSnapshot", "expiresAt", "absoluteExpiresAt"],
        update: ["expiresAt", "revokedAt"],
      },
    },
  },
];

/** REVOKE de tables (20261114201000 et 20261115101000) : ces privilèges ne doivent pas exister après le rétablissement. */
const REVOKE_RULES: Array<{ tables: string[]; revoke: string; from: RoleName[] }> = [
  {
    tables: [
      "Payment", "PaymentTicketSequence", "CashRegisterSession", "CashRegisterTransaction", "PosSale", "Expense",
      "CommissionSettings", "CommissionRecord", "CommissionAdjustment", "CommissionPeriod", "Invoice",
      "InvoiceSequence", "CustomerNote", "Purchase", "PurchaseReceipt", "InvoiceItem", "PurchaseItem",
      "PurchaseReceiptLine", "CustomerMerge",
    ],
    revoke: ALL_TABLE_PRIVILEGES,
    from: ["rappel_public", "rappel_job"],
  },
  { tables: ["Organization"], revoke: "INSERT, DELETE", from: ["rappel_app", "rappel_job"] },
  { tables: ["Organization"], revoke: "UPDATE, DELETE", from: ["rappel_public"] },
  { tables: ["Organization"], revoke: "UPDATE", from: ["rappel_app"] },
  {
    tables: ["Plan", "ServiceCatalogDefault", "ResourceCatalogDefault"],
    revoke: "INSERT, UPDATE, DELETE",
    from: ["rappel_app", "rappel_public", "rappel_job"],
  },
  {
    tables: ["AdsAgentConfig", "AdsAgentDecision", "AdsCampaignSnapshot", "BlogQuestion"],
    revoke: ALL_TABLE_PRIVILEGES,
    from: ["rappel_app", "rappel_public", "rappel_job"],
  },
  { tables: ["AppleWalletDevice"], revoke: ALL_TABLE_PRIVILEGES, from: ["rappel_app"] },
];

/** UPDATE par colonnes sur "Organization" pour rappel_app (20261115101000) : seuls ses réglages sont modifiables. */
const ORGANIZATION_APP_UPDATE_COLUMNS = ["logoUrl", "website", "address", "whatsappFrom", "updatedAt"];

/** Fonctions SECURITY DEFINER : EXECUTE retiré de PUBLIC et accordé aux seuls rôles listés. */
const FUNCTION_RULES: Array<{ signature: string; execute: RoleName[] }> = [
  { signature: "app_public_customer_by_phone(text[])", execute: ["rappel_public"] },
  { signature: "app_public_card_by_token(text)", execute: ["rappel_public"] },
  { signature: "app_public_identity_login(text, text)", execute: ["rappel_public"] },
  { signature: "app_public_identity_touch(text, text)", execute: ["rappel_public"] },
  { signature: "app_public_identity_create_for_signup(text, text, text, text)", execute: ["rappel_public"] },
  { signature: "app_purge_expired_auth_state(interval)", execute: ["rappel_job", "rappel_platform"] },
  { signature: "app_purge_expired_auth_data(interval)", execute: ["rappel_job", "rappel_platform"] },
  { signature: "app_public_loyalty_join_institute(text)", execute: ["rappel_public"] },
  { signature: "app_scope_granted(text)", execute: ["rappel_app"] },
  { signature: "app_public_price()", execute: ["rappel_app", "rappel_public", "rappel_platform"] },
];

const quote = (identifier: string) => `"${identifier}"`;
const quotedColumns = (columns: string[]) => columns.map(quote).join(", ");

async function tableExists(db: Client, table: string): Promise<boolean> {
  return Boolean((await db.query(`SELECT to_regclass($1) AS table`, [`public.${quote(table)}`])).rows[0].table);
}

async function functionOid(db: Client, signature: string): Promise<string | null> {
  const { rows } = await db.query<{ oid: string | null }>(`SELECT to_regprocedure($1)::oid::text AS oid`, [signature]);
  return rows[0].oid;
}

function grantStatements(table: string, role: RoleName, grant: Grant): string[] {
  const statements: string[] = [];
  const target = quote(table);
  const tablePrivileges = [
    grant.select ? "SELECT" : "",
    grant.delete ? "DELETE" : "",
    grant.insert === "all" ? "INSERT" : "",
    grant.update === "all" ? "UPDATE" : "",
  ].filter(Boolean);
  if (tablePrivileges.length) statements.push(`GRANT ${tablePrivileges.join(", ")} ON TABLE ${target} TO ${role}`);
  if (Array.isArray(grant.insert) && grant.insert.length) {
    statements.push(`GRANT INSERT (${quotedColumns(grant.insert)}) ON TABLE ${target} TO ${role}`);
  }
  if (Array.isArray(grant.update) && grant.update.length) {
    statements.push(`GRANT UPDATE (${quotedColumns(grant.update)}) ON TABLE ${target} TO ${role}`);
  }
  return statements;
}

/** Rejoue les REVOKE / GRANT par table, par colonne et par fonction des migrations. */
async function replayMigrationPrivileges(db: Client): Promise<void> {
  for (const rule of REVOKE_RULES) {
    for (const table of rule.tables) {
      if (!(await tableExists(db, table))) continue;
      await db.query(`REVOKE ${rule.revoke} ON TABLE ${quote(table)} FROM ${rule.from.join(", ")}`);
    }
  }
  if (await tableExists(db, "Organization")) {
    await db.query(`GRANT UPDATE (${quotedColumns(ORGANIZATION_APP_UPDATE_COLUMNS)}) ON TABLE "Organization" TO ${ROLE}`);
  }

  for (const { table, grants } of STRICT_TABLES) {
    if (!(await tableExists(db, table))) continue;
    await db.query(`REVOKE ALL ON TABLE ${quote(table)} FROM PUBLIC, ${ALL_ROLES.join(", ")}`);
    for (const role of ALL_ROLES) {
      const grant = grants[role];
      if (grant) for (const statement of grantStatements(table, role, grant)) await db.query(statement);
    }
  }

  for (const { signature, execute } of FUNCTION_RULES) {
    if (!(await functionOid(db, signature))) continue;
    await db.query(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, ${ALL_ROLES.join(", ")}`);
    await db.query(`GRANT EXECUTE ON FUNCTION ${signature} TO ${execute.join(", ")}`);
  }
}

async function restore(db: Client): Promise<void> {
  await db.query(`DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${ROLE}') THEN
        CREATE ROLE ${ROLE} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
      END IF;
    END $$`);
  // Un rôle préexistant est ramené aux seuls attributs attendus.
  await db.query(`ALTER ROLE ${ROLE} NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION`);
  for (const role of TRANSVERSAL) {
    await db.query(`DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
          CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
        END IF;
      END $$`);
    await db.query(`ALTER ROLE ${role} NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION`);
    await db.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await db.query(`REVOKE CREATE ON SCHEMA public FROM ${role}`);
    await db.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`);
    await db.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role}`);
  }

  const passwords: Array<[string, string | undefined]> = [
    [ROLE, process.env.RAPPEL_APP_PASSWORD],
    ["rappel_platform", process.env.RAPPEL_PLATFORM_PASSWORD],
    ["rappel_public", process.env.RAPPEL_PUBLIC_PASSWORD],
    ["rappel_job", process.env.RAPPEL_JOB_PASSWORD],
  ];
  for (const [role, password] of passwords) {
    if (!password) continue;
    if (password.length < 24) throw new Error(`${role} : mot de passe de 24 caractères minimum.`);
    const { rows } = await db.query<{ sql: string }>(`SELECT format('ALTER ROLE %I LOGIN PASSWORD %L', $1::text, $2::text) AS sql`, [role, password]);
    await db.query(rows[0].sql);
  }

  await db.query(`GRANT USAGE ON SCHEMA public TO ${ROLE}`);
  await db.query(`REVOKE CREATE ON SCHEMA public FROM ${ROLE}`);
  await db.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${ROLE}`);
  await db.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${ROLE}`);
  await db.query(`DO $$
    BEGIN
      IF to_regprocedure('app_private.org_proof_ok()') IS NOT NULL THEN
        GRANT USAGE ON SCHEMA app_private TO rappel_app, rappel_platform, rappel_public, rappel_job;
        GRANT EXECUTE ON FUNCTION app_private.org_proof_ok() TO rappel_app, rappel_platform, rappel_public, rappel_job;
        GRANT EXECUTE ON FUNCTION app_current_org() TO rappel_app, rappel_platform, rappel_public, rappel_job;
      END IF;
    END $$`);
  for (const role of [ROLE, ...TRANSVERSAL]) {
    await db.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM ${role}`);
    await db.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE USAGE, SELECT ON SEQUENCES FROM ${role}`);
  }
  await db.query(`DO $$
    BEGIN
      IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
        REVOKE ALL ON "_prisma_migrations" FROM ${ROLE};
      END IF;
    END $$`);

  // Après le GRANT large : rejeu des REVOKE de tables et de colonnes des migrations.
  await replayMigrationPrivileges(db);
}

/** Privilèges excédentaires ou manquants d'une table à droits stricts, pour un rôle. */
async function strictTableProblems(
  db: Client,
  table: string,
  role: RoleName,
  grant: Grant | undefined,
): Promise<string[]> {
  const problems: string[] = [];
  const target = quote(table);
  const has = async (privilege: string) =>
    Boolean((await db.query(`SELECT has_table_privilege($1, $2, $3) AS ok`, [role, target, privilege])).rows[0].ok);

  if ((await has("SELECT")) !== Boolean(grant?.select)) {
    problems.push(`table ${table} : SELECT ${grant?.select ? "manquant" : "excédentaire"} pour ${role}`);
  }
  if ((await has("DELETE")) !== Boolean(grant?.delete)) {
    problems.push(`table ${table} : DELETE ${grant?.delete ? "manquant" : "excédentaire"} pour ${role}`);
  }
  if (await has("TRUNCATE")) problems.push(`table ${table} : TRUNCATE excédentaire pour ${role}`);
  if (await has("REFERENCES")) problems.push(`table ${table} : REFERENCES excédentaire pour ${role}`);
  if (await has("TRIGGER")) problems.push(`table ${table} : TRIGGER excédentaire pour ${role}`);

  for (const privilege of ["INSERT", "UPDATE"] as const) {
    const allowed = privilege === "INSERT" ? grant?.insert : grant?.update;
    const { rows } = await db.query<{ column: string; ok: boolean }>(
      `SELECT column_name AS "column", has_column_privilege($1, $2, column_name, $3) AS ok
       FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $4`,
      [role, target, privilege, table],
    );
    for (const { column, ok } of rows) {
      const expected = allowed === "all" || (Array.isArray(allowed) && allowed.includes(column));
      if (ok && !expected) problems.push(`table ${table} : ${privilege} excédentaire sur ${column} pour ${role}`);
      if (!ok && expected) problems.push(`table ${table} : ${privilege} manquant sur ${column} pour ${role}`);
    }
  }
  return problems;
}

/** Contrôle de toutes les règles de privilèges : le moindre excédent est un échec. */
async function verifyPrivileges(db: Client): Promise<string[]> {
  const problems: string[] = [];

  for (const { table, grants } of STRICT_TABLES) {
    if (!(await tableExists(db, table))) continue;
    for (const role of ALL_ROLES) problems.push(...(await strictTableProblems(db, table, role, grants[role])));
    const { rows } = await db.query<{ ok: boolean }>(`SELECT has_table_privilege('public', $1, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS ok`, [quote(table)]);
    if (rows[0].ok) problems.push(`table ${table} : privilège accordé à PUBLIC`);
  }

  for (const rule of REVOKE_RULES) {
    for (const table of rule.tables) {
      if (!(await tableExists(db, table))) continue;
      for (const role of rule.from) {
        const { rows } = await db.query<{ ok: boolean }>(`SELECT has_table_privilege($1, $2, $3) AS ok`, [role, quote(table), rule.revoke]);
        if (rows[0].ok) problems.push(`table ${table} : privilège excédentaire (${rule.revoke}) pour ${role}`);
      }
    }
  }
  if (await tableExists(db, "Organization")) {
    const { rows } = await db.query<{ column: string; ok: boolean }>(
      `SELECT column_name AS "column", has_column_privilege($1, '"Organization"', column_name, 'UPDATE') AS ok
       FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'Organization'`,
      [ROLE],
    );
    for (const { column, ok } of rows) {
      const expected = ORGANIZATION_APP_UPDATE_COLUMNS.includes(column);
      if (ok !== expected) problems.push(`table Organization : UPDATE ${ok ? "excédentaire" : "manquant"} sur ${column} pour ${ROLE}`);
    }
  }

  for (const { signature, execute } of FUNCTION_RULES) {
    const oid = await functionOid(db, signature);
    if (!oid) continue;
    for (const role of ["public", ...ALL_ROLES]) {
      const { rows } = await db.query<{ ok: boolean }>(`SELECT has_function_privilege($1, $2::oid, 'EXECUTE') AS ok`, [role, oid]);
      const expected = execute.includes(role as RoleName);
      if (rows[0].ok && !expected) problems.push(`fonction ${signature} : EXECUTE excédentaire pour ${role}`);
      if (!rows[0].ok && expected) problems.push(`fonction ${signature} : EXECUTE manquant pour ${role}`);
    }
  }
  return problems;
}

async function verify(db: Client): Promise<string[]> {
  const problems: string[] = [];
  const role = (await db.query(
    `SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = $1`, [ROLE],
  )).rows[0];
  if (!role) return [`rôle ${ROLE} absent`];
  if (role.rolsuper || role.rolbypassrls || role.rolcreaterole || role.rolcreatedb) problems.push(`${ROLE} a des privilèges excessifs`);

  const members = await db.query(
    `SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member WHERE r.rolname = $1`, [ROLE],
  );
  if (members.rowCount) problems.push(`${ROLE} hérite d'un autre rôle`);

  for (const fn of ["app_current_org", "app_rls_bypass"]) {
    if (!(await db.query(`SELECT 1 FROM pg_proc WHERE proname = $1`, [fn])).rowCount) problems.push(`fonction ${fn} absente`);
  }

  const direct = (await db.query<{ t: string }>(
    `SELECT table_name t FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'organizationId'`,
  )).rows.map((r) => r.t).filter((t) => !EXCLUDED.has(t));
  const expected = [...direct, ...CHILD_TABLES];
  const rows = (await db.query<{ t: string; rls: boolean; pol: number; owner: string }>(
    `SELECT c.relname t, c.relrowsecurity rls, pg_get_userbyid(c.relowner) owner,
            (SELECT count(*)::int FROM pg_policies p
             WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.cmd = 'ALL'
               AND CASE WHEN c.relname = 'StaffPushDelivery'
                        THEN p.policyname = 'job_scope' AND p.roles = ARRAY['rappel_job']::name[]
                        ELSE p.policyname = 'tenant_isolation' END) pol
     FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'`,
  )).rows;
  const byName = new Map(rows.map((r) => [r.t, r]));
  for (const t of expected) {
    const row = byName.get(t);
    if (!row) problems.push(`table ${t} absente`);
    else if (!row.rls || row.pol !== 1) problems.push(`table ${t} sans isolation`);
  }
  if (rows.some((r) => r.owner === ROLE)) problems.push(`${ROLE} possède des tables`);

  // Tables dont les droits sont décrits plus haut (strictes ou à REVOKE ciblé) : contrôlées par verifyPrivileges.
  const described = new Set<string>(STRICT_TABLES.map((entry) => entry.table));
  for (const rule of REVOKE_RULES) if (rule.from.includes(ROLE)) for (const table of rule.tables) described.add(table);
  for (const { t } of rows) {
    if (described.has(t)) continue;
    if (t === "_prisma_migrations") {
      const { rows: p } = await db.query(`SELECT has_table_privilege($1, '"_prisma_migrations"', 'SELECT') ok`, [ROLE]);
      if (p[0].ok) problems.push(`${ROLE} peut lire _prisma_migrations`);
      continue;
    }
    const { rows: p } = await db.query(
      `SELECT has_table_privilege($1, $2, 'SELECT,INSERT,UPDATE,DELETE') AS ok, has_table_privilege($1, $2, 'TRUNCATE') AS tr`,
      [ROLE, `"${t}"`],
    );
    if (!p[0].ok) problems.push(`table ${t} : permissions manquantes`);
    if (p[0].tr) problems.push(`table ${t} : TRUNCATE accordé`);
  }
  if ((await db.query(`SELECT has_schema_privilege($1, 'public', 'CREATE') ok`, [ROLE])).rows[0].ok) problems.push(`${ROLE} peut créer dans le schéma public`);

  problems.push(...(await verifyPrivileges(db)));

  // Essai réel avec le rôle, annulé à la fin : aucune donnée n'est modifiée.
  const total = Number((await db.query(`SELECT count(*) n FROM "Customer"`)).rows[0].n);
  await db.query("BEGIN");
  try {
    await db.query(`SET LOCAL ROLE ${ROLE}`);
    const count = async () => Number((await db.query(`SELECT count(*) n FROM "Customer"`)).rows[0].n);
    if ((await count()) !== 0) problems.push("sans contexte, des lignes restent visibles");
    await db.query(`SELECT set_config('app.current_org', '__verification__', true), set_config('app.rls_bypass', 'on', true)`);
    if ((await count()) !== 0) problems.push("rappel_app s'ouvre les autres instituts avec la variable de session");
    await db.query("RESET ROLE");
    await db.query("SET LOCAL ROLE rappel_platform");
    if ((await count()) !== total) problems.push("le rôle plateforme ne voit pas les lignes");
  } finally {
    await db.query("ROLLBACK");
  }
  console.log(`Isolation : ${expected.length} tables contrôlées, ${total} clientes en base.`);
  return problems;
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL requis (rôle propriétaire).");
  const db = new Client({ connectionString });
  await db.connect();
  try {
    if (!process.argv.includes("--verify")) {
      await db.query("BEGIN");
      try {
        await restore(db);
        await db.query("COMMIT");
      } catch (error) {
        await db.query("ROLLBACK");
        throw error;
      }
      console.log("Rôle et permissions rétablis.");
    }
    const problems = await verify(db);
    if (problems.length) {
      console.error(`ÉCHEC (${problems.length}) :\n- ${problems.slice(0, 40).join("\n- ")}`);
      process.exitCode = 1;
    } else {
      console.log("RLS_OK");
    }
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error("ÉCHEC :", error instanceof Error ? error.message : error);
  process.exit(1);
});
