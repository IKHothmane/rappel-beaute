import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findOrCreateCustomerByPhone } from "@/lib/db/customers";
import { createPublicProductOrder } from "@/lib/db/public-shop";
import { testId, testPool, withClient } from "../helpers/db";

/**
 * Y-1 : un flux public (commande boutique, réservation) n'écrase ni le nom, ni l'e-mail, ni les consentements
 * marketing d'une fiche existante pour un numéro connu. Base réelle, deux instituts fictifs.
 */
const run = process.env.DATABASE_URL ? describe : describe.skip;

run("flux publics sur un téléphone déjà connu (Y-1)", () => {
  const suffix = testId("y1");
  const orgA = `org_${suffix}_a`;
  const orgB = `org_${suffix}_b`;
  const slugA = `y1-a-${suffix.slice(3)}`;
  const phone = `06${String(Date.now()).slice(-8)}`;
  const custA = `cust-${suffix}-a`;
  const custB = `cust-${suffix}-b`;
  const productId = `prod_${suffix}`;

  const fiche = async (id: string) =>
    (
      await testPool.query(
        `SELECT "firstName", "lastName", email, "marketingWhatsapp", "marketingEmail", "marketingSms", "updatedAt"
         FROM "Customer" WHERE id = $1`,
        [id],
      )
    ).rows[0];

  beforeAll(async () => {
    for (const [id, slug] of [[orgA, slugA], [orgB, `y1-b-${suffix.slice(3)}`]]) {
      await testPool.query(
        `INSERT INTO "Organization" (id, name, slug, "updatedAt") VALUES ($1, $2, $3, NOW())`,
        [id, `Institut ${id}`, slug],
      );
    }
    for (const [id, org, first] of [[custA, orgA, "Amina"], [custB, orgB, "Basma"]]) {
      await testPool.query(
        `INSERT INTO "Customer" (id, "organizationId", "firstName", "lastName", phone, email, status,
                                 "marketingWhatsapp", "marketingEmail", "marketingSms", "updatedAt")
         VALUES ($1,$2,$3,'Existante',$4,'existante@example.test','ACTIVE',false,false,false,NOW())`,
        [id, org, first, phone],
      );
    }
    await testPool.query(
      `INSERT INTO "Product" (id, "organizationId", name, sku, "salePrice", stock, sellable, active, "updatedAt")
       VALUES ($1,$2,'Sérum Test',$3,120,10,true,true,NOW())`,
      [productId, orgA, `SKU-${suffix}`],
    );
  });

  afterAll(async () => {
    await testPool.query(`DELETE FROM "AuditLog" WHERE "organizationId" = ANY($1::text[])`, [[orgA, orgB]]).catch(() => null);
    await testPool.query(`DELETE FROM "Organization" WHERE id = ANY($1::text[])`, [[orgA, orgB]]);
  });

  it("commande boutique : la fiche existante est réutilisée sans être modifiée", async () => {
    const before = await fiche(custA);
    const result = await createPublicProductOrder(slugA, {
      lines: [{ productId, quantity: 1 }],
      customer: {
        firstName: "Pirate",
        lastName: "Usurpateur",
        phone,
        email: "pirate@example.test",
        marketingOptIn: true,
      },
      notes: null,
    });
    expect(result.customerId).toBe(custA);
    expect(await fiche(custA)).toEqual(before);
    expect(await fiche(custB)).toMatchObject({ firstName: "Basma", email: "existante@example.test", marketingWhatsapp: false });
  });

  it("réservation (même fonction, dans une transaction) : fiche inchangée, aucun doublon", async () => {
    const before = await fiche(custA);
    const outcome = await withClient(async (client) => {
      await client.query("BEGIN");
      try {
        return await findOrCreateCustomerByPhone(
          orgA,
          { firstName: "Autre", lastName: "Nom", phone, email: "autre@example.test", marketingOptIn: true },
          client,
        );
      } finally {
        await client.query("COMMIT");
      }
    });
    expect(outcome).toEqual({ customerId: custA, created: false });
    expect(await fiche(custA)).toEqual(before);
    const { rows } = await testPool.query(`SELECT count(*)::int AS n FROM "Customer" WHERE "organizationId" = $1 AND phone = $2`, [orgA, phone]);
    expect(rows[0].n).toBe(1);
  });

  it("nouveau téléphone : la fiche est créée avec les valeurs et l'opt-in du flux", async () => {
    const fresh = `07${String(Date.now()).slice(-8)}`;
    const created = await findOrCreateCustomerByPhone(orgA, {
      firstName: "Nouvelle",
      lastName: "Cliente",
      phone: fresh,
      email: "nouvelle@example.test",
      marketingOptIn: true,
    });
    expect(created.created).toBe(true);
    expect(await fiche(created.customerId)).toMatchObject({
      firstName: "Nouvelle",
      lastName: "Cliente",
      email: "nouvelle@example.test",
      marketingWhatsapp: true,
      marketingEmail: true,
      marketingSms: false,
    });
  });
});
