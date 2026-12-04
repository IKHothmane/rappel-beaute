import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PATCH as patchStaff } from "@/app/api/staff/[id]/route";
import { PATCH as patchResource } from "@/app/api/resources/[id]/route";
import { updateStaffSchedule, createStaffLeave, createStaff } from "@/lib/db/staff";
import { listTicketMessages } from "@/lib/db/support-tickets";
import { testPool } from "../helpers/db";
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
 * Z-2 : les liens employée/service et ressource/service ne se modifient jamais avant le contrôle d'institut.
 * Deux instituts fictifs : le propriétaire de A vise les identifiants (publics) de B.
 */
const run = hasTestDatabase ? describe : describe.skip;

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const serviceLinks = async (staffId: string) =>
  (
    await testPool.query<{ serviceId: string }>(
      `SELECT "serviceId" FROM "ServiceStaff" WHERE "staffId" = $1 ORDER BY "serviceId"`,
      [staffId],
    )
  ).rows.map((r) => r.serviceId);
const resourceLinks = async (resourceId: string) =>
  (
    await testPool.query<{ serviceId: string }>(
      `SELECT "serviceId" FROM "ServiceResource" WHERE "resourceId" = $1 ORDER BY "serviceId"`,
      [resourceId],
    )
  ).rows.map((r) => r.serviceId);

run("liens inter-instituts (Z-2)", () => {
  beforeAll(setupTenantFixtures);
  afterAll(removeTenantFixtures);

  it("PATCH serviceIds: [] sur une employée d'un autre institut : 404 et ServiceStaff inchangé", async () => {
    const before = await serviceLinks(IDS.staffB1);
    expect(before).toEqual([IDS.serviceB1]);

    const res = await patchStaff(
      await authedRequest(IDS.ownerA, `/api/staff/${IDS.staffB1}`, { method: "PATCH", body: { serviceIds: [] } }),
      ctx(IDS.staffB1),
    );
    expect(res.status).toBe(404);
    expect(await serviceLinks(IDS.staffB1)).toEqual(before);
  });

  it("PATCH avec un service de A sur une employée de B : 404, aucun lien créé, aucun champ modifié", async () => {
    const res = await patchStaff(
      await authedRequest(IDS.ownerA, `/api/staff/${IDS.staffB1}`, {
        method: "PATCH",
        body: { serviceIds: [IDS.serviceA1], firstName: "PIRATE" },
      }),
      ctx(IDS.staffB1),
    );
    expect(res.status).toBe(404);
    expect(await serviceLinks(IDS.staffB1)).toEqual([IDS.serviceB1]);
    const { rows } = await testPool.query(`SELECT "firstName" FROM "Staff" WHERE id = $1`, [IDS.staffB1]);
    expect(rows[0].firstName).toBe("Bouchra");
  });

  it("PATCH légitime : remplace les liens de l'institut et ignore les services d'un autre institut", async () => {
    const res = await patchStaff(
      await authedRequest(IDS.ownerA, `/api/staff/${IDS.staffA1}`, {
        method: "PATCH",
        body: { serviceIds: [IDS.serviceA2, IDS.serviceB1] },
      }),
      ctx(IDS.staffA1),
    );
    expect(res.status).toBe(200);
    expect(await serviceLinks(IDS.staffA1)).toEqual([IDS.serviceA2]);
    // Les liens de B n'ont pas bougé.
    expect(await serviceLinks(IDS.staffB1)).toEqual([IDS.serviceB1]);
    // Rétablit l'état initial pour la suite.
    await patchStaff(
      await authedRequest(IDS.ownerA, `/api/staff/${IDS.staffA1}`, { method: "PATCH", body: { serviceIds: [IDS.serviceA1] } }),
      ctx(IDS.staffA1),
    );
  });

  it("PATCH serviceIds: [] sur une ressource d'un autre institut : 404 et ServiceResource inchangé", async () => {
    const res = await patchResource(
      await authedRequest(IDS.ownerA, `/api/resources/${IDS.resourceB}`, { method: "PATCH", body: { serviceIds: [] } }),
      ctx(IDS.resourceB),
    );
    expect(res.status).toBe(404);
    expect(await resourceLinks(IDS.resourceB)).toEqual([IDS.serviceB1]);
  });

  it("ressource de l'institut : remplacement des liens limité aux services de l'institut", async () => {
    const res = await patchResource(
      await authedRequest(IDS.ownerA, `/api/resources/${IDS.resourceA}`, {
        method: "PATCH",
        body: { serviceIds: [IDS.serviceA2, IDS.serviceB1] },
      }),
      ctx(IDS.resourceA),
    );
    expect(res.status).toBe(200);
    expect(await resourceLinks(IDS.resourceA)).toEqual([IDS.serviceA2]);
    expect(await resourceLinks(IDS.resourceB)).toEqual([IDS.serviceB1]);
  });

  it("horaires et congés d'une employée d'un autre institut : NOT_FOUND sans effet de bord", async () => {
    await testPool.query(
      `INSERT INTO "StaffSchedule" (id, "staffId", "dayOfWeek", "startTime", "endTime", active)
       VALUES ('tnt_sch_b1', $1, 1, '09:00', '18:00', true)`,
      [IDS.staffB1],
    );
    await expect(
      updateStaffSchedule(ORG_A, IDS.staffB1, { schedules: [], breaks: [] }),
    ).rejects.toThrow("NOT_FOUND");
    const sched = await testPool.query(`SELECT id FROM "StaffSchedule" WHERE "staffId" = $1`, [IDS.staffB1]);
    expect(sched.rows.map((r) => r.id)).toEqual(["tnt_sch_b1"]);

    await expect(
      createStaffLeave(ORG_A, IDS.staffB1, { startAt: "2031-01-01T00:00:00Z", endAt: "2031-01-02T00:00:00Z" }),
    ).rejects.toThrow("NOT_FOUND");
    const leaves = await testPool.query(`SELECT id FROM "StaffLeave" WHERE "staffId" = $1`, [IDS.staffB1]);
    expect(leaves.rowCount).toBe(0);
  });

  it("création : l'employée et ses liens sont écrits ensemble, seuls les services de l'institut sont liés", async () => {
    const created = await createStaff(ORG_A, {
      firstName: "Nouvelle",
      lastName: "Tnt",
      serviceIds: [IDS.serviceA1, IDS.serviceB1],
    } as Parameters<typeof createStaff>[1]);
    expect(await serviceLinks(created.id)).toEqual([IDS.serviceA1]);
  });
});

run("défense en profondeur sur les lectures/écritures par id (item 8)", () => {
  beforeAll(setupTenantFixtures);
  afterAll(removeTenantFixtures);

  it("listTicketMessages ne renvoie le fil que pour l'institut propriétaire du ticket", async () => {
    await testPool.query(
      `INSERT INTO "SupportTicket" (id, "organizationId", "createdByUserId", subject, category, "updatedAt")
       VALUES ('tnt_ticket_a', $1, $2, 'Ticket A', (enum_range(NULL::"SupportTicketCategory"))[1], NOW())`,
      [ORG_A, IDS.ownerA],
    );
    await testPool.query(
      `INSERT INTO "SupportMessage" (id, "ticketId", "senderType", "senderUserId", message, "isInternal")
       VALUES ('tnt_msg_a', 'tnt_ticket_a', 'INSTITUT'::"SupportMessageSenderType", $1, 'Message privé A', false)`,
      [IDS.ownerA],
    );
    expect((await listTicketMessages("tnt_ticket_a", { organizationId: ORG_A })).map((m) => m.id)).toEqual(["tnt_msg_a"]);
    expect(await listTicketMessages("tnt_ticket_a", { organizationId: ORG_B })).toEqual([]);
  });
});
