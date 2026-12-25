import { describe, expect, it, beforeAll } from "vitest";
import { authenticateUser } from "@/lib/db/users";
import { requireAppSession } from "@/lib/auth/api-guard";
import { mockAppRequest } from "../helpers/session";
import { authenticatePlatformUser } from "@/lib/db/platform-users";
import {
  archiveOrganization,
  createOrganization,
  getOrganizationById,
  listOrganizationUsers,
  reactivateOrganization,
  setOrganizationUserStatus,
  startSupportSession,
  suspendOrganization,
  updateSubscription,
} from "@/lib/db/admin-organizations";
import { getPlanByCode } from "@/lib/subscriptions/plans";
import { countRows, getSeedOrgId, testId, testPool } from "../helpers/db";

// authenticateUser is in users.ts - platform in platform-users
import { hashPassword } from "@/lib/auth/crypto";
import { testPassword, withInstituteAccount, withPlatformAccount } from "../helpers/auth-fixtures";
import type { PlatformSessionUser } from "@/lib/auth/types";

const run = process.env.DATABASE_URL ? describe : describe.skip;

function platformActor(): PlatformSessionUser {
  return {
    id: "pu_super_admin",
    email: "admin@rappelbeaute.ma",
    firstName: "Osman",
    lastName: "Benali",
    role: "SUPER_ADMIN",
    scope: "platform",
    accountType: "PLATFORM",
  };
}

run("Super Admin — séparation Platform / Organization", () => {
  it("PlatformUser authentifié séparément", async () => {
    await withPlatformAccount(async ({ email, password }) => {
      const session = await authenticatePlatformUser(email, password);
      expect(session?.accountType).toBe("PLATFORM");
      expect(session?.scope).toBe("platform");
    });
  });

  it("OWNER institut → login app OK, login platform refusé", async () => {
    await withInstituteAccount(async ({ email, password }) => {
      const app = await authenticateUser(email, password);
      expect(app?.accountType).toBe("ORGANIZATION");
      expect(await authenticatePlatformUser(email, password)).toBeNull();
    });
  });

  it("STAFF → login platform refusé", async () => {
    await withInstituteAccount(async ({ email, password }) => {
      expect((await authenticateUser(email, password))?.accountType).toBe("ORGANIZATION");
      expect(await authenticatePlatformUser(email, password)).toBeNull();
    }, "STAFF");
  });
});

run("Super Admin — création institut atomique", () => {
  let orgId: string;

  it("crée Organization + OWNER + Subscription + settings", async () => {
    const slug = testId("org").replace(/_/g, "-");
    const email = `${testId("owner")}@test.local`;
    const result = await createOrganization(platformActor(), {
      name: "Institut Test Super Admin",
      slug,
      phone: "0612345678",
      email: "contact@test.local",
      city: "Rabat",
      owner: {
        firstName: "Test",
        lastName: "Owner",
        email,
        phone: "0612345678",
      },
      plan: "INSTITUT",
    });

    orgId = result.organizationId;
    expect(result.activationToken.length).toBeGreaterThan(20);

    const org = await getOrganizationById(orgId);
    expect(org?.status).toBe("ACTIVE");
    expect(org?.subscription?.plan).toBe("INSTITUT");
    // Le tarif vient du catalogue (modifié par migration), pas d'un montant figé ici.
    const catalogPlan = await getPlanByCode("INSTITUT");
    expect(org?.subscription?.price).toBe(catalogPlan?.price);

    const users = await listOrganizationUsers(orgId);
    expect(users.some((u) => u.role === "OWNER" && u.email === email)).toBe(true);

    const settings = await testPool.query(
      `SELECT
        (SELECT COUNT(*) FROM "ReactivationSettings" WHERE "organizationId" = $1) AS r,
        (SELECT COUNT(*) FROM "ReviewSettings" WHERE "organizationId" = $1) AS v,
        (SELECT COUNT(*) FROM "LoyaltyProgram" WHERE "organizationId" = $1) AS l`,
      [orgId],
    );
    expect(parseInt(settings.rows[0].r, 10)).toBe(1);
    expect(parseInt(settings.rows[0].v, 10)).toBe(1);
    expect(parseInt(settings.rows[0].l, 10)).toBe(1);
  });

  it("audit ORGANIZATION_CREATED + OWNER_CREATED", async () => {
    const count = await countRows(
      "PlatformAuditLog",
      `"organizationId" = $1 AND action IN ('ORGANIZATION_CREATED', 'OWNER_CREATED')`,
      [orgId],
    );
    expect(count).toBeGreaterThanOrEqual(2);
  });

  it("rollback si OWNER email dupliqué — pas d'org orpheline", async () => {
    const slug = testId("dup").replace(/_/g, "-");
    await expect(
      createOrganization(platformActor(), {
        name: "Dup Org",
        slug,
        phone: "0611111111",
        email: "dup@test.local",
        owner: {
          firstName: "Nadia",
          lastName: "Bennani",
          email: "app@beauty.ma",
        },
        plan: "STARTER",
      }),
    ).rejects.toThrow("OWNER_EMAIL_TAKEN");

    const orphan = await testPool.query(
      `SELECT id FROM "Organization" WHERE slug = $1`,
      [slug],
    );
    expect(orphan.rows.length).toBe(0);
  });
});

run("Super Admin — cycle de vie institut", () => {
  let orgId: string;
  let ownerEmail: string;
  const ownerPassword = testPassword();

  beforeAll(async () => {
    const slug = testId("life").replace(/_/g, "-");
    ownerEmail = `${testId("life_owner")}@test.local`;
    const r = await createOrganization(platformActor(), {
      name: "Life Cycle Org",
      slug,
      phone: "0622222222",
      email: "life@test.local",
      owner: {
        firstName: "Life",
        lastName: "Cycle",
        email: ownerEmail,
      },
      plan: "STARTER",
    });
    orgId = r.organizationId;
    await testPool.query(`UPDATE "User" SET "passwordHash" = $1 WHERE "organizationId" = $2 AND email = $3`, [
      hashPassword(ownerPassword),
      orgId,
      ownerEmail,
    ]);
  });

  it("suspension permet la connexion en lecture seule mais bloque les écritures métier", async () => {
    expect(await authenticateUser(ownerEmail, ownerPassword)).not.toBeNull();
    await suspendOrganization(platformActor(), orgId);
    const org = await getOrganizationById(orgId);
    expect(org?.status).toBe("SUSPENDED");

    const login = await authenticateUser(ownerEmail, ownerPassword);
    expect(login).not.toBeNull();
    if (!login) throw new Error("Session suspendue attendue");
    expect((await requireAppSession(mockAppRequest(login, "http://localhost/api/customers"))).ok).toBe(true);
    const write = await requireAppSession(mockAppRequest(login, "http://localhost/api/customers", "POST"));
    expect(write.ok).toBe(false);
    if (!write.ok) expect((await write.response.json()).code).toBe("ORGANIZATION_INACTIVE");
    expect((await requireAppSession(mockAppRequest(login, "http://localhost/api/support/tickets", "POST"))).ok).toBe(true);
  });

  it("réactivation restaure l’accès", async () => {
    await reactivateOrganization(platformActor(), orgId);
    expect((await getOrganizationById(orgId))?.status).toBe("ACTIVE");
    const owner = (await listOrganizationUsers(orgId)).find((u) => u.role === "OWNER")!;
    expect(await authenticateUser(owner.email, ownerPassword)).not.toBeNull();
  });

  it("utilisateur désactivé → login refusé", async () => {
    const users = await listOrganizationUsers(orgId);
    const owner = users.find((u) => u.role === "OWNER")!;
    expect(await authenticateUser(owner.email, ownerPassword)).not.toBeNull();
    await setOrganizationUserStatus(platformActor(), orgId, owner.id, "DISABLED");
    const login = await authenticateUser(owner.email, ownerPassword);
    expect(login).toBeNull();
    await setOrganizationUserStatus(platformActor(), orgId, owner.id, "ACTIVE");
    expect(await authenticateUser(owner.email, ownerPassword)).not.toBeNull();
  });

  it("modification abonnement + audit", async () => {
    const premium = await getPlanByCode("PREMIUM");
    expect(premium).toBeTruthy();
    await updateSubscription(platformActor(), orgId, "PREMIUM");
    const org = await getOrganizationById(orgId);
    expect(org?.subscription?.plan).toBe("PREMIUM");
    expect(org?.subscription?.price).toBe(premium!.price);

    const audit = await countRows(
      "PlatformAuditLog",
      `"organizationId" = $1 AND action = 'SUBSCRIPTION_CHANGED'`,
      [orgId],
    );
    expect(audit).toBeGreaterThanOrEqual(1);
  });

  it("archivage (soft) sans suppression données", async () => {
    await archiveOrganization(platformActor(), orgId);
    expect((await getOrganizationById(orgId))?.status).toBe("ARCHIVED");
    expect(await authenticateUser(ownerEmail, ownerPassword)).toBeNull();
    const customers = await countRows("Customer", `"organizationId" = $1`, [orgId]);
    expect(customers).toBe(0);
  });

  it("session support auditée", async () => {
    const orgA = await getSeedOrgId();
    const { sessionId } = await startSupportSession(platformActor(), orgA, "Test support");
    expect(sessionId).toBeTruthy();
    const audit = await countRows(
      "PlatformAuditLog",
      `action = 'SUPPORT_SESSION_STARTED' AND "entityId" = $1`,
      [sessionId],
    );
    expect(audit).toBe(1);
  });
});

run("Super Admin — isolation multi-tenant", () => {
  it("deux instituts distincts avec même téléphone owner possible", async () => {
    const phone = "0699887766";
    const slug1 = testId("iso1").replace(/_/g, "-");
    const slug2 = testId("iso2").replace(/_/g, "-");
    const email1 = `${testId("iso_e1")}@test.local`;
    const email2 = `${testId("iso_e2")}@test.local`;

    await createOrganization(platformActor(), {
      name: "Iso A",
      slug: slug1,
      phone,
      email: "a@test.local",
      owner: { firstName: "A", lastName: "Test", email: email1, phone },
      plan: "STARTER",
    });
    await createOrganization(platformActor(), {
      name: "Iso B",
      slug: slug2,
      phone,
      email: "b@test.local",
      owner: { firstName: "B", lastName: "Test", email: email2, phone },
      plan: "STARTER",
    });

    const c1 = await testPool.query(`SELECT COUNT(*)::text AS c FROM "User" WHERE phone = $1`, [phone]);
    expect(parseInt(c1.rows[0].c, 10)).toBeGreaterThanOrEqual(2);
  });
});



