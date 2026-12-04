import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as loyaltyPost } from "@/app/api/loyalty/route";
import {
  adjustLoyaltyPoints,
  createPackage,
  listPackages,
  redeemReward,
} from "@/lib/db/loyalty";
import { insertTestAppointment, testPool } from "../helpers/db";
import {
  IDS,
  ORG_A,
  ORG_B,
  authedRequest,
  hasTestDatabase,
  removeTenantFixtures,
  setupTenantFixtures,
} from "./tenant-fixtures";

/**
 * Z-11 : cliente, rendez-vous et service désignés par le corps de la requête doivent appartenir à l'institut,
 * sans effet de bord (pas de compte de fidélité, de transaction ni de forfait créé).
 */
const run = hasTestDatabase ? describe : describe.skip;
const actor = { id: IDS.ownerA, name: "Olfa Tnt" };

const count = async (table: string, where: string, params: unknown[]) =>
  Number(
    (await testPool.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM "${table}" WHERE ${where}`, params)).rows[0].c,
  );

run("références inter-instituts de la fidélité (Z-11)", () => {
  let rewardId = "";
  let appointmentB = "";
  let appointmentA = "";

  beforeAll(async () => {
    await setupTenantFixtures();
    rewardId = "tnt_reward_a";
    await testPool.query(
      `INSERT INTO "LoyaltyReward" (id, "organizationId", name, "pointsCost", type, active, "updatedAt")
       VALUES ($1, $2, 'Récompense A', 10, 'DISCOUNT_FIXED'::"LoyaltyRewardType", true, NOW())`,
      [rewardId, ORG_A],
    );
    // Cliente de A avec 50 points pour pouvoir racheter une récompense.
    await adjustLoyaltyPoints(ORG_A, IDS.customerA, 50, "dotation de test", actor);
    appointmentA = await insertTestAppointment({
      organizationId: ORG_A,
      customerId: IDS.customerA,
      serviceId: IDS.serviceA1,
      staffId: IDS.staffA1,
      resourceId: null,
    });
    appointmentB = await insertTestAppointment({
      organizationId: ORG_B,
      customerId: IDS.customerB,
      serviceId: IDS.serviceB1,
      staffId: IDS.staffB1,
      resourceId: null,
    });
  });
  afterAll(removeTenantFixtures);

  it("adjustLoyaltyPoints : cliente d'un autre institut refusée, aucun compte ni transaction créé", async () => {
    await expect(adjustLoyaltyPoints(ORG_A, IDS.customerB, 25, "piratage", actor)).rejects.toThrow("REFERENCE_NOT_FOUND");
    expect(await count("LoyaltyAccount", `"customerId" = $1`, [IDS.customerB])).toBe(0);
    expect(await count("LoyaltyTransaction", `"customerId" = $1`, [IDS.customerB])).toBe(0);
  });

  it("POST /api/loyalty adjust : cliente d'un autre institut : 404", async () => {
    const res = await loyaltyPost(
      await authedRequest(IDS.ownerA, "/api/loyalty", {
        method: "POST",
        body: { action: "adjust", customerId: IDS.customerB, points: 10, reason: "x" },
      }),
    );
    expect(res.status).toBe(404);
    expect(await count("LoyaltyAccount", `"customerId" = $1`, [IDS.customerB])).toBe(0);
  });

  it("redeemReward : cliente ou rendez-vous d'un autre institut refusés, rien n'est consommé", async () => {
    await expect(
      redeemReward(ORG_A, { customerId: IDS.customerB, rewardId, idempotencyKey: "tnt-redeem-1" }, actor),
    ).rejects.toThrow("REFERENCE_NOT_FOUND");
    await expect(
      redeemReward(ORG_A, { customerId: IDS.customerA, rewardId, appointmentId: appointmentB, idempotencyKey: "tnt-redeem-2" }, actor),
    ).rejects.toThrow("REFERENCE_NOT_FOUND");
    expect(await count("LoyaltyRedemption", `"organizationId" = $1`, [ORG_A])).toBe(0);
    const { rows } = await testPool.query(`SELECT "redemptionCount" FROM "LoyaltyReward" WHERE id = $1`, [rewardId]);
    expect(rows[0].redemptionCount).toBe(0);
    const account = await testPool.query(`SELECT balance FROM "LoyaltyAccount" WHERE "customerId" = $1`, [IDS.customerA]);
    expect(account.rows[0].balance).toBe(50);
  });

  it("redeemReward légitime : inchangé, et rejouable avec la même clé d'idempotence", async () => {
    const input = { customerId: IDS.customerA, rewardId, appointmentId: appointmentA, idempotencyKey: "tnt-redeem-ok" };
    const first = await redeemReward(ORG_A, input, actor);
    const replay = await redeemReward(ORG_A, input, actor);
    expect(replay).toEqual(first);
    expect(await count("LoyaltyRedemption", `"organizationId" = $1`, [ORG_A])).toBe(1);
    const account = await testPool.query(`SELECT balance FROM "LoyaltyAccount" WHERE "customerId" = $1`, [IDS.customerA]);
    expect(account.rows[0].balance).toBe(40);
  });

  it("createPackage : cliente ou service d'un autre institut refusés, aucun forfait créé", async () => {
    const base = { name: "Forfait", sessionTotal: 5, pricePaid: 100 };
    await expect(
      createPackage(ORG_A, { ...base, customerId: IDS.customerB, serviceId: IDS.serviceA1 } as Parameters<typeof createPackage>[1], actor),
    ).rejects.toThrow("REFERENCE_NOT_FOUND");
    await expect(
      createPackage(ORG_A, { ...base, customerId: IDS.customerA, serviceId: IDS.serviceB1 } as Parameters<typeof createPackage>[1], actor),
    ).rejects.toThrow("REFERENCE_NOT_FOUND");
    expect(await count("Package", `"organizationId" = $1`, [ORG_A])).toBe(0);

    const ok = await createPackage(
      ORG_A,
      { ...base, customerId: IDS.customerA, serviceId: IDS.serviceA1 } as Parameters<typeof createPackage>[1],
      actor,
    );
    expect(ok.customerId).toBe(IDS.customerA);
  });

  it("listPackages : un forfait rattaché à une cliente d'un autre institut n'est pas exposé", async () => {
    // Donnée corrompue : forfait de A dont la cliente et le service sont de B.
    await testPool.query(
      `INSERT INTO "Package" (id, "organizationId", "customerId", name, "serviceId", "sessionTotal", "sessionUsed",
         "pricePaid", status, "updatedAt")
       VALUES ('tnt_pkg_bad', $1, $2, 'Forfait croisé', $3, 3, 0, 10, 'ACTIVE'::"PackageStatus", NOW())`,
      [ORG_A, IDS.customerB, IDS.serviceB1],
    );
    const listed = await listPackages(ORG_A);
    expect(listed.map((p) => p.id)).not.toContain("tnt_pkg_bad");
    expect(JSON.stringify(listed)).not.toContain("Tnt tnt_cus_b");
    expect(listed.length).toBeGreaterThanOrEqual(1);
  });
});
