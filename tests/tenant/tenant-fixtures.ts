import { NextRequest } from "next/server";
import { getSessionSecret, signJwt } from "@/lib/auth/crypto";
import { SESSION_COOKIE, SESSION_MAX_AGE_SEC, type AppSessionUser } from "@/lib/auth/types";
import { getSeedOrgId, testPool } from "../helpers/db";

/**
 * Deux instituts fictifs (A et B) pour les régressions d'isolation « tenant ».
 * Identifiants fixes : une exécution interrompue est nettoyée par le `setup` suivant.
 * Base locale de test uniquement (tests/helpers/test-database.ts).
 */
export const ORG_A = "tnt_org_a";
export const ORG_B = "tnt_org_b";

export const IDS = {
  // Institut A
  ownerA: "tnt_u_owner_a",
  managerA: "tnt_u_manager_a",
  staffA: "tnt_u_staff_a", // e-mail = celui de staffA1
  staffNoEmailA: "tnt_u_staff_noemail_a", // aucun e-mail
  cashierA: "tnt_u_cashier_a",
  staffA1: "tnt_staff_a1",
  staffA2: "tnt_staff_a2", // collègue sans e-mail
  staffA3: "tnt_staff_a3", // collègue avec e-mail vide
  serviceA1: "tnt_svc_a1",
  serviceA2: "tnt_svc_a2",
  resourceA: "tnt_res_a",
  customerA: "tnt_cus_a",
  // Institut B
  ownerB: "tnt_u_owner_b",
  staffB1: "tnt_staff_b1",
  serviceB1: "tnt_svc_b1",
  resourceB: "tnt_res_b",
  customerB: "tnt_cus_b",
} as const;

export const EMAILS = {
  staffA1: "samira@tnt-a.test",
};

type Role = AppSessionUser["role"];

const USERS: Array<{ id: string; org: string; role: Role; email: string | null; first: string; last: string }> = [
  { id: IDS.ownerA, org: ORG_A, role: "OWNER", email: "owner@tnt-a.test", first: "Olfa", last: "Tnt" },
  { id: IDS.managerA, org: ORG_A, role: "MANAGER", email: "manager@tnt-a.test", first: "Meriem", last: "Tnt" },
  { id: IDS.staffA, org: ORG_A, role: "STAFF", email: EMAILS.staffA1, first: "Samira", last: "Tnt" },
  { id: IDS.staffNoEmailA, org: ORG_A, role: "STAFF", email: null, first: "Zineb", last: "Tnt" },
  { id: IDS.cashierA, org: ORG_A, role: "CASHIER", email: "cashier@tnt-a.test", first: "Caroline", last: "Tnt" },
  { id: IDS.ownerB, org: ORG_B, role: "OWNER", email: "owner@tnt-b.test", first: "Bahia", last: "Tnt" },
];

export async function removeTenantFixtures(): Promise<void> {
  await testPool.query(`DELETE FROM "Organization" WHERE id = ANY($1::text[])`, [[ORG_A, ORG_B]]);
}

export async function setupTenantFixtures(): Promise<void> {
  await removeTenantFixtures();
  const seedOrg = await getSeedOrgId();
  const { rows } = await testPool.query<{ planId: string; priceSnapshot: string }>(
    `SELECT "planId", "priceSnapshot"::text FROM "Subscription" WHERE "organizationId" = $1 LIMIT 1`,
    [seedOrg],
  );
  const plan = rows[0];
  if (!plan) throw new Error("Abonnement du seed introuvable.");
  const q = (sql: string, params: unknown[] = []) => testPool.query(sql, params);

  for (const [org, slug] of [
    [ORG_A, "tnt-institut-a"],
    [ORG_B, "tnt-institut-b"],
  ] as const) {
    await q(
      `INSERT INTO "Organization" (id, name, slug, status, "updatedAt") VALUES ($1, $2, $3, 'ACTIVE', NOW())`,
      [org, `Institut ${slug}`, slug],
    );
    await q(
      `INSERT INTO "Subscription" (id, "organizationId", "planId", status, "priceSnapshot", "currencySnapshot",
         "startedAt", "currentPeriodStart", "currentPeriodEnd", "updatedAt")
       VALUES ($1, $2, $3, 'ACTIVE', $4, 'MAD', NOW(), NOW(), NOW() + interval '30 days', NOW())`,
      [`tnt_sub_${org}`, org, plan.planId, plan.priceSnapshot],
    );
  }
  for (const u of USERS) {
    await q(
      `INSERT INTO "User" (id, "organizationId", email, "firstName", "lastName", role, "passwordHash", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6::"UserRole", 'x', NOW())`,
      [u.id, u.org, u.email, u.first, u.last, u.role],
    );
  }

  const staff: Array<[string, string, string, string, string | null]> = [
    [IDS.staffA1, ORG_A, "Samira", "Tnt", EMAILS.staffA1],
    [IDS.staffA2, ORG_A, "Lamia", "Tnt", null],
    [IDS.staffA3, ORG_A, "Nadia", "Tnt", ""],
    [IDS.staffB1, ORG_B, "Bouchra", "Tnt", "staff@tnt-b.test"],
  ];
  for (const [id, org, first, last, email] of staff) {
    await q(
      `INSERT INTO "Staff" (id, "organizationId", "firstName", "lastName", email, status, "updatedAt")
       VALUES ($1, $2, $3, $4, $5, 'ACTIVE'::"StaffStatus", NOW())`,
      [id, org, first, last, email],
    );
  }
  const services: Array<[string, string, string]> = [
    [IDS.serviceA1, ORG_A, "Soin A1"],
    [IDS.serviceA2, ORG_A, "Soin A2"],
    [IDS.serviceB1, ORG_B, "Soin B1"],
  ];
  for (const [id, org, name] of services) {
    await q(
      `INSERT INTO "Service" (id, "organizationId", name, category, price, "durationMin", "prepTimeMin",
         "cleanupTimeMin", active, "updatedAt")
       VALUES ($1, $2, $3, 'Soins', 100, 30, 0, 0, true, NOW())`,
      [id, org, name],
    );
  }
  for (const [id, org] of [
    [IDS.resourceA, ORG_A],
    [IDS.resourceB, ORG_B],
  ]) {
    await q(
      `INSERT INTO "Resource" (id, "organizationId", name, type, capacity, active, "updatedAt")
       VALUES ($1, $2, $3, 'CABINE'::"ResourceType", 1, true, NOW())`,
      [id, org, `Cabine ${id}`],
    );
  }
  for (const [id, org, phone] of [
    [IDS.customerA, ORG_A, "0600000A01"],
    [IDS.customerB, ORG_B, "0600000B01"],
  ]) {
    await q(
      `INSERT INTO "Customer" (id, "organizationId", "firstName", "lastName", phone, status, "updatedAt")
       VALUES ($1, $2, 'Cliente', $3, $4, 'ACTIVE', NOW())`,
      [id, org, `Tnt ${id}`, phone],
    );
  }

  // Liens existants : A1 <-> serviceA1 ; B1 <-> serviceB1 ; resourceA <-> serviceA1 ; resourceB <-> serviceB1.
  await q(`INSERT INTO "ServiceStaff" ("serviceId", "staffId") VALUES ($1, $2), ($3, $4)`, [
    IDS.serviceA1,
    IDS.staffA1,
    IDS.serviceB1,
    IDS.staffB1,
  ]);
  await q(`INSERT INTO "ServiceResource" ("serviceId", "resourceId", quantity) VALUES ($1, $2, 1), ($3, $4, 1)`, [
    IDS.serviceA1,
    IDS.resourceA,
    IDS.serviceB1,
    IDS.resourceB,
  ]);
}

export async function sessionUser(userId: string): Promise<AppSessionUser> {
  const { rows } = await testPool.query(
    `SELECT u.id, u.email, u."firstName", u."lastName", u.role::text AS role, u."organizationId",
            u."sessionVersion", o.name AS "orgName", o.slug AS "orgSlug"
     FROM "User" u JOIN "Organization" o ON o.id = u."organizationId" WHERE u.id = $1`,
    [userId],
  );
  const u = rows[0];
  if (!u) throw new Error(`Utilisateur de test introuvable : ${userId}`);
  return {
    id: u.id,
    email: u.email ?? "",
    firstName: u.firstName,
    lastName: u.lastName,
    role: u.role as Role,
    organizationId: u.organizationId,
    orgName: u.orgName,
    orgSlug: u.orgSlug,
    scope: "app",
    accountType: "ORGANIZATION",
    mustChangePassword: false,
    sessionVersion: u.sessionVersion ?? 0,
  };
}

/** Requête authentifiée par un jeton de session signé, comme celle d'un navigateur. */
export async function authedRequest(
  userId: string,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<NextRequest> {
  const user = await sessionUser(userId);
  const token = signJwt({ ...user, scope: "app", accountType: "ORGANIZATION" }, getSessionSecret(), SESSION_MAX_AGE_SEC);
  const method = init.method ?? "GET";
  return new NextRequest(new URL(path, "http://localhost"), {
    method,
    headers: { cookie: `${SESSION_COOKIE}=${token}`, "content-type": "application/json" },
    body: method === "GET" || init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

export const hasTestDatabase = Boolean(process.env.DATABASE_URL);
