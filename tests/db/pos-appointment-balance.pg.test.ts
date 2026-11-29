import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "crypto";
import { Client, Pool } from "pg";
import { bindOrganization, runInScope } from "@/lib/db/tenant-context";
import { appPool, prepareRoles, rolesAdminUrl } from "./role-pools";

/**
 * Solde d'un rendez-vous quand une vente boutique lui est rattachée : ni la facture de la vente ni
 * son règlement (remboursements compris) ne doivent entrer dans le montant dû ou le net payé.
 * Les requêtes passent par le rôle rappel_app sous RLS. Base locale jetable uniquement.
 */
const h = vi.hoisted(() => ({ pool: null as unknown as Pool }));
vi.mock("@/lib/db/pool", () => ({
  pool: new Proxy(
    {},
    {
      get: (_target, key) => {
        const value = (h.pool as unknown as Record<PropertyKey, unknown>)[key];
        return typeof value === "function" ? value.bind(h.pool) : value;
      },
    },
  ),
}));

import { getAppointmentById } from "@/lib/db/appointments";
import {
  createPayments,
  getAppointmentPaymentSummary,
  listBillableAppointments,
  refundPayment,
} from "@/lib/db/finance";
import {
  getInvoiceById,
  issueInvoiceFromAppointment,
  listInvoices,
  onAppointmentCompleted,
} from "@/lib/db/invoices";
import { createPosSale, refundPosSale } from "@/lib/db/pos";

const adminUrl = rolesAdminUrl();
const RUN = `posbal_${randomBytes(4).toString("hex")}`;
const USER = "u_posbal";

type Fixture = {
  org: string;
  customer: string;
  service: string;
  product: string;
  apt: string;
};

describe.skipIf(!adminUrl)("Solde d'un rendez-vous avec vente boutique", () => {
  let admin: Client;
  let restoreEnv: () => void;
  const orgs: string[] = [];
  let sequence = 0;

  const tenant = <T,>(org: string, fn: () => Promise<T>) =>
    runInScope({ kind: "tenant", organizationId: null }, async () => {
      bindOrganization(org);
      return fn();
    });

  /** Institut neuf avec un rendez-vous à 400 : les indicateurs de facturation restent isolés par test. */
  async function fixture(): Promise<Fixture> {
    const org = `${RUN}_o${++sequence}`;
    const f = {
      org,
      customer: `${org}_c`,
      service: `${org}_s`,
      product: `${org}_p`,
      apt: `${org}_a`,
    };
    orgs.push(org);
    await admin.query(
      `INSERT INTO "Organization"(id,name,slug,"updatedAt") VALUES ($1,'Org',$1,now())`,
      [org],
    );
    await admin.query(
      `INSERT INTO "Customer"(id,"organizationId","firstName","lastName",phone,"updatedAt")
       VALUES ($1,$2,'Sara','Test','0600000000',now())`,
      [f.customer, org],
    );
    await admin.query(
      `INSERT INTO "Service"(id,"organizationId",name,price,"durationMin","updatedAt")
       VALUES ($1,$2,'Soin visage',400,60,now())`,
      [f.service, org],
    );
    await admin.query(
      `INSERT INTO "Product"(id,"organizationId",name,sku,category,"purchasePrice","salePrice",stock,sellable,active,"updatedAt")
       VALUES ($1,$2,'Sérum','SKU-POSBAL','VENTE',50,135,50,true,true,now())`,
      [f.product, org],
    );
    await admin.query(
      `INSERT INTO "Appointment"(id,"organizationId","customerId","serviceId","startAt","endAt",price,status,"updatedAt")
       VALUES ($1,$2,$3,$4, now() + interval '3 days', now() + interval '3 days 1 hour', 400, 'CONFIRMED', now())`,
      [f.apt, org, f.customer, f.service],
    );
    return f;
  }

  const pay = (f: Fixture, amount: number, kind: "DEPOSIT" | "PAYMENT" = "PAYMENT", key?: string) =>
    createPayments(
      f.org,
      {
        appointmentId: f.apt,
        idempotencyKey: key ?? `${f.org}:pay:${++sequence}`,
        items: [{ method: "TRANSFER", amount, kind }],
      },
      USER,
    );

  const shopSale = (f: Fixture) =>
    createPosSale(
      f.org,
      {
        appointmentId: f.apt,
        lines: [{ productId: f.product, quantity: 1 }],
        paymentMethod: "CARD",
        idempotencyKey: `${f.org}:sale:${++sequence}`,
      },
      { id: USER, name: "Test" },
    );

  /** Les trois lectures du solde doivent donner les mêmes chiffres. */
  async function expectBalance(f: Fixture, due: number, netPaid: number) {
    const remaining = Math.max(0, due - netPaid);
    const dto = await getAppointmentById(f.apt, f.org);
    expect({ due: dto?.amountDue, netPaid: dto?.netPaid }).toEqual({ due, netPaid });
    const summary = await getAppointmentPaymentSummary(f.org, f.apt);
    expect({ due: summary?.price, netPaid: summary?.netPaid, remaining: summary?.remaining }).toEqual({
      due,
      netPaid,
      remaining,
    });
    const billable = await listBillableAppointments(f.org, f.apt);
    expect(billable.find((row) => row.id === f.apt)?.remaining).toBe(remaining);
  }

  const paymentRows = async (f: Fixture) =>
    (
      await admin.query<{ id: string; kind: string; amount: string; invoiceId: string | null }>(
        `SELECT id, kind::text, amount::text, "invoiceId" FROM "Payment"
         WHERE "organizationId" = $1 ORDER BY "createdAt", id`,
        [f.org],
      )
    ).rows;

  async function serviceInvoiceId(f: Fixture) {
    const { rows } = await admin.query<{ id: string }>(
      `SELECT id FROM "Invoice" WHERE "organizationId" = $1 AND "idempotencyKey" = $2`,
      [f.org, `apt:${f.apt}:invoice`],
    );
    return rows[0]?.id ?? null;
  }

  const complete = (f: Fixture) =>
    onAppointmentCompleted({
      organizationId: f.org,
      appointmentId: f.apt,
      serviceId: f.service,
      userId: USER,
    });

  beforeAll(async () => {
    admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    restoreEnv = await prepareRoles(admin, adminUrl);
    h.pool = appPool(adminUrl, 6);
  });

  afterAll(async () => {
    await h.pool?.end().catch(() => null);
    for (const table of ["CashRegisterTransaction", "PosSale", "InventoryMovement", "Payment", "Invoice", "Appointment"]) {
      await admin
        ?.query(`DELETE FROM "${table}" WHERE "organizationId" = ANY($1::text[])`, [orgs])
        .catch(() => null);
    }
    await admin?.query(`DELETE FROM "Organization" WHERE id = ANY($1::text[])`, [orgs]).catch(() => null);
    await admin?.end();
    restoreEnv?.();
  });

  it("sans vente boutique : acompte puis solde, calcul inchangé", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      await expectBalance(f, 400, 0);
      await pay(f, 100, "DEPOSIT");
      await expectBalance(f, 400, 100);
      await complete(f);
      const invoice = await getInvoiceById(f.org, (await serviceInvoiceId(f))!);
      expect(invoice).toMatchObject({ total: 400, paidAmount: 100, status: "PARTIALLY_PAID" });
      await pay(f, 300);
      await expectBalance(f, 400, 400);
      expect(await getInvoiceById(f.org, invoice!.id)).toMatchObject({ paidAmount: 400, status: "PAID" });
    });
  });

  it("acompte 100 puis vente boutique 135 : reste 300 et le solde est accepté", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      await pay(f, 100, "DEPOSIT");
      const sale = await shopSale(f);
      await expectBalance(f, 400, 100);

      const result = await pay(f, 300);
      expect(result.summary).toMatchObject({ price: 400, paid: 400, refunded: 0, netPaid: 400, remaining: 0 });
      // La liste des règlements reste complète : le ticket en a besoin pour détailler la boutique.
      expect(result.summary.payments.map((p) => p.amount).sort((a, b) => a - b)).toEqual([100, 135, 300]);
      await expectBalance(f, 400, 400);

      const service = (await paymentRows(f)).filter((p) => Number(p.amount) !== 135);
      expect(service.map((p) => p.invoiceId)).toEqual([null, null]);
      expect(await getInvoiceById(f.org, sale.invoiceId)).toMatchObject({
        total: 135,
        paidAmount: 135,
        status: "PAID",
      });
    });
  });

  it("vente boutique avant l'acompte : le règlement de la prestation ne va pas sur la facture boutique", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      const sale = await shopSale(f);
      await expectBalance(f, 400, 0);
      await pay(f, 100, "DEPOSIT");
      await expectBalance(f, 400, 100);
      const deposit = (await paymentRows(f)).find((p) => p.kind === "DEPOSIT");
      expect(deposit?.invoiceId).not.toBe(sale.invoiceId);
      await pay(f, 300);
      await expectBalance(f, 400, 400);
      expect(await getInvoiceById(f.org, sale.invoiceId)).toMatchObject({ paidAmount: 135, status: "PAID" });
    });
  });

  it("vente boutique avant la clôture : facture de prestation créée, correcte et distincte", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      const sale = await shopSale(f);
      await pay(f, 100, "DEPOSIT");
      await complete(f);
      await complete(f);

      const invoiceId = await serviceInvoiceId(f);
      expect(invoiceId).not.toBeNull();
      expect(invoiceId).not.toBe(sale.invoiceId);
      expect(await getInvoiceById(f.org, invoiceId!)).toMatchObject({
        total: 400,
        paidAmount: 100,
        remaining: 300,
        status: "PARTIALLY_PAID",
      });
      const rows = await paymentRows(f);
      expect(rows.find((p) => p.kind === "DEPOSIT")?.invoiceId).toBe(invoiceId);
      expect(rows.find((p) => Number(p.amount) === 135)?.invoiceId).toBe(sale.invoiceId);
      await expectBalance(f, 400, 100);

      const list = await listInvoices(f.org, { page: 1, limit: 10 });
      expect(
        Object.fromEntries(list.items.map((i) => [i.id, [i.paidAmount, i.remaining, i.paymentMethods]])),
      ).toEqual({
        [sale.invoiceId]: [135, 0, ["CARD"]],
        [invoiceId!]: [100, 300, ["TRANSFER"]],
      });
      expect(list.kpis).toMatchObject({
        billedTotal: 535,
        paidTotal: 235,
        unpaidTotal: 300,
        paidCount: 1,
        partialCount: 1,
        unpaidCount: 0,
      });
      const byCard = await listInvoices(f.org, { page: 1, limit: 10, method: "CARD" });
      expect(byCard.items.map((i) => i.id)).toEqual([sale.invoiceId]);
      const byTransfer = await listInvoices(f.org, { page: 1, limit: 10, method: "TRANSFER" });
      expect(byTransfer.items.map((i) => i.id)).toEqual([invoiceId]);

      await pay(f, 300);
      await expectBalance(f, 400, 400);
      expect(await getInvoiceById(f.org, invoiceId!)).toMatchObject({ paidAmount: 400, status: "PAID" });
    });
  });

  it("vente boutique remboursée : reste 300, le remboursement n'est pas imputé à la prestation", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      await pay(f, 100, "DEPOSIT");
      const sale = await shopSale(f);
      await refundPosSale(f.org, sale.id, { id: USER });
      await expectBalance(f, 400, 100);

      await complete(f);
      const invoiceId = (await serviceInvoiceId(f))!;
      expect(await getInvoiceById(f.org, invoiceId)).toMatchObject({ paidAmount: 100, status: "PARTIALLY_PAID" });
      const refund = (await paymentRows(f)).find((p) => p.kind === "REFUND");
      expect(refund?.invoiceId).not.toBe(invoiceId);

      const result = await pay(f, 300);
      expect(result.summary).toMatchObject({ paid: 400, refunded: 0, netPaid: 400, remaining: 0 });
      expect(await getInvoiceById(f.org, invoiceId)).toMatchObject({ paidAmount: 400, status: "PAID" });
    });
  });

  it("remboursement partiel du règlement boutique : le solde de la prestation ne bouge pas", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      await pay(f, 100, "DEPOSIT");
      const sale = await shopSale(f);
      await refundPayment(f.org, sale.paymentId!, { amount: 35, method: "CARD", reason: "Geste" }, USER);
      await expectBalance(f, 400, 100);
      expect(await getInvoiceById(f.org, sale.invoiceId)).toMatchObject({ paidAmount: 100 });
    });
  });

  it("données déjà enregistrées : un règlement de prestation rattaché à la facture boutique reste compté", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      await pay(f, 100, "DEPOSIT");
      const sale = await shopSale(f);
      // État laissé par l'ancien rattachement.
      await admin.query(`UPDATE "Payment" SET "invoiceId" = $1 WHERE "organizationId" = $2 AND kind = 'DEPOSIT'`, [
        sale.invoiceId,
        f.org,
      ]);
      await expectBalance(f, 400, 100);
      expect(await getInvoiceById(f.org, sale.invoiceId)).toMatchObject({ paidAmount: 135 });

      await complete(f);
      const invoiceId = (await serviceInvoiceId(f))!;
      expect(await getInvoiceById(f.org, invoiceId)).toMatchObject({ paidAmount: 100, status: "PARTIALLY_PAID" });
      const list = await listInvoices(f.org, { page: 1, limit: 10, method: "TRANSFER" });
      expect(list.items.map((i) => i.id)).toEqual([invoiceId]);
      expect(list.kpis).toMatchObject({ paidTotal: 235, unpaidTotal: 300 });
      await pay(f, 300);
      await expectBalance(f, 400, 400);
    });
  });

  it("refuse un surpaiement réel, avec ou sans vente boutique, sans rien écrire", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      await pay(f, 100, "DEPOSIT");
      await shopSale(f);
      await expect(pay(f, 300.02)).rejects.toThrow("OVERPAY");
      await pay(f, 300);
      await expect(pay(f, 1)).rejects.toThrow("OVERPAY");
      expect(await paymentRows(f)).toHaveLength(3);
    });
  });

  it("deux encaissements simultanés du solde : un seul passe", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      await pay(f, 100, "DEPOSIT");
      const results = await Promise.allSettled([pay(f, 300), pay(f, 300)]);
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect((rejected.reason as Error).message).toBe("OVERPAY");
      expect(await paymentRows(f)).toHaveLength(2);
      await expectBalance(f, 400, 400);
    });
  });

  it("même clé d'idempotence en simultané : un seul règlement, aucune erreur", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      const key = `${f.org}:replay`;
      const results = await Promise.all([pay(f, 400, "PAYMENT", key), pay(f, 400, "PAYMENT", key)]);
      expect(results.map((r) => r.summary.netPaid)).toEqual([400, 400]);
      expect(await paymentRows(f)).toHaveLength(1);
    });
  });

  it("isolation : un autre institut ne lit ni n'encaisse le rendez-vous", async () => {
    const a = await fixture();
    const b = await fixture();
    await tenant(a.org, async () => {
      await pay(a, 100, "DEPOSIT");
      await shopSale(a);
    });
    await tenant(b.org, async () => {
      expect(await getAppointmentById(a.apt, b.org)).toBeNull();
      expect(await getAppointmentPaymentSummary(b.org, a.apt)).toBeNull();
      expect((await listBillableAppointments(b.org, a.apt)).map((r) => r.id)).toEqual([b.apt]);
      await expect(pay({ ...b, apt: a.apt }, 10)).rejects.toThrow("APPOINTMENT_NOT_FOUND");
      await expect(issueInvoiceFromAppointment(b.org, { appointmentId: a.apt }, USER)).rejects.toThrow(
        "APPOINTMENT_NOT_FOUND",
      );
      expect((await listInvoices(b.org, { page: 1, limit: 10 })).items).toEqual([]);
      await expectBalance(b, 400, 0);
    });
    expect(await paymentRows(a)).toHaveLength(2);
    expect(await paymentRows(b)).toEqual([]);
    await tenant(a.org, () => expectBalance(a, 400, 100));
  });
});
