import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "crypto";
import { Client, Pool } from "pg";
import { bindOrganization, runInScope } from "@/lib/db/tenant-context";
import { appPool, prepareRoles, rolesAdminUrl } from "../db/role-pools";

/**
 * Régressions des correctifs « données financières » (audit D-01, D-02, D-06 à D-11, D-16, D-18, D-19) sur une
 * vraie base PostgreSQL locale jetable, avec le rôle rappel_app sous RLS. Deux instituts fictifs par test.
 */
const h = vi.hoisted(() => ({
  pool: null as unknown as Pool,
  earned: [] as Array<{ customerId: string; paymentId: string }>,
}));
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
// La fidélité est un autre module : on observe seulement à quelle cliente les points sont attribués.
vi.mock("@/lib/db/loyalty", () => ({
  earnPointsFromPayment: vi.fn(async (opts: { customerId: string; paymentId: string }) => {
    h.earned.push({ customerId: opts.customerId, paymentId: opts.paymentId });
  }),
  consumePackageSessionForAppointment: vi.fn(async () => undefined),
  adjustPointsForRefund: vi.fn(async () => undefined),
}));

import {
  createAppointmentRow,
  resolveCatalogPrice,
  updateAppointmentRow,
} from "@/lib/db/appointments";
import { listCustomers } from "@/lib/db/customers";
import {
  closeCashRegister,
  createManualCashTxn,
  createPayments,
  openCashRegister,
  refundPayment,
} from "@/lib/db/finance";
import { getGiftCardByCode, listGiftCards } from "@/lib/db/gift-cards";
import { issueInvoiceFromAppointment, voidInvoice } from "@/lib/db/invoices";
import { createPosSale } from "@/lib/db/pos";
import { computePromotionDiscount } from "@/lib/db/promotions";

const adminUrl = rolesAdminUrl();
const RUN = `finsec_${randomBytes(4).toString("hex")}`;
const USER = "u_finsec";

type Fixture = {
  org: string;
  other: string;
  customer: string;
  otherCustomer: string;
  service: string;
  service2: string;
  product: string;
  apt: string;
};

describe.skipIf(!adminUrl)("Finance : régressions de sécurité sur base réelle", () => {
  let admin: Client;
  let restoreEnv: () => void;
  const orgs: string[] = [];
  let sequence = 0;

  const tenant = <T,>(org: string, fn: () => Promise<T>) =>
    runInScope({ kind: "tenant", organizationId: null }, async () => {
      bindOrganization(org);
      return fn();
    });

  async function seedOrg(org: string, tag: string) {
    orgs.push(org);
    await admin.query(
      `INSERT INTO "Organization"(id,name,slug,"updatedAt") VALUES ($1,'Org',$1,now())`,
      [org],
    );
    const ids = {
      customer: `${org}_c`,
      service: `${org}_s`,
      service2: `${org}_s2`,
      product: `${org}_p`,
      apt: `${org}_a`,
    };
    await admin.query(
      `INSERT INTO "Customer"(id,"organizationId","firstName","lastName",phone,"updatedAt")
       VALUES ($1,$2,'Sara',$3,'0600000000',now())`,
      [ids.customer, org, tag],
    );
    await admin.query(
      `INSERT INTO "Service"(id,"organizationId",name,price,"durationMin","updatedAt")
       VALUES ($1,$2,'Soin visage',400,60,now()), ($3,$2,'Massage',150,30,now())`,
      [ids.service, org, ids.service2],
    );
    await admin.query(
      `INSERT INTO "Product"(id,"organizationId",name,sku,category,"purchasePrice","salePrice",stock,sellable,active,"updatedAt")
       VALUES ($1,$2,'Sérum','SKU-FIN','VENTE',50,135,500,true,true,now())`,
      [ids.product, org],
    );
    await admin.query(
      `INSERT INTO "Appointment"(id,"organizationId","customerId","serviceId","startAt","endAt",price,status,"updatedAt")
       VALUES ($1,$2,$3,$4, now() + interval '3 days', now() + interval '3 days 1 hour', 400, 'CONFIRMED', now())`,
      [ids.apt, org, ids.customer, ids.service],
    );
    return ids;
  }

  /** Deux instituts : le second sert de source d'identifiants étrangers. */
  async function fixture(): Promise<Fixture> {
    const org = `${RUN}_o${++sequence}`;
    const other = `${RUN}_x${sequence}`;
    const a = await seedOrg(org, "Alami");
    const b = await seedOrg(other, "Benani");
    return { org, other, otherCustomer: b.customer, ...a };
  }

  /** Paiement TRANSFER de `amount` sur le rendez-vous : renvoie l'identifiant du paiement. */
  async function payment(f: Fixture, amount: number, method: "TRANSFER" | "CASH" = "TRANSFER") {
    const result = await createPayments(
      f.org,
      {
        appointmentId: f.apt,
        idempotencyKey: `${f.org}:pay:${++sequence}`,
        items: [{ method, amount, kind: "PAYMENT" }],
      },
      USER,
    );
    return result.payments[0].id;
  }

  const refundRows = async (paymentId: string) =>
    (
      await admin.query<{ id: string; amount: string }>(
        `SELECT id, amount::text FROM "Payment" WHERE "parentPaymentId" = $1 AND kind = 'REFUND'`,
        [paymentId],
      )
    ).rows;

  const audits = async (org: string, action: string) =>
    (
      await admin.query<{ entityId: string; actorId: string | null; before: unknown; after: unknown }>(
        `SELECT "entityId","actorId","before","after" FROM "AuditLog" WHERE "organizationId" = $1 AND action = $2`,
        [org, action],
      )
    ).rows;

  const reason = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };

  beforeAll(async () => {
    admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    restoreEnv = await prepareRoles(admin, adminUrl);
    h.pool = appPool(adminUrl, 10);
  });

  afterAll(async () => {
    await h.pool?.end().catch(() => null);
    for (const table of [
      "AuditLog",
      "PromotionUsage",
      "CashRegisterTransaction",
      "PosSale",
      "InventoryMovement",
      "Payment",
      "InvoiceItem",
      "Invoice",
      "GiftCardTransaction",
      "GiftCard",
      "CashRegisterSession",
      "Appointment",
      "Promotion",
    ]) {
      await admin
        ?.query(
          table === "InvoiceItem"
            ? `DELETE FROM "InvoiceItem" WHERE "invoiceId" IN (SELECT id FROM "Invoice" WHERE "organizationId" = ANY($1::text[]))`
            : `DELETE FROM "${table}" WHERE "organizationId" = ANY($1::text[])`,
          [orgs],
        )
        .catch(() => null);
    }
    await admin?.query(`DELETE FROM "Organization" WHERE id = ANY($1::text[])`, [orgs]).catch(() => null);
    await admin?.end();
    restoreEnv?.();
  });

  // ─── D-01 : remboursement concurrent ─────────────────────────────────────────────────────────────

  it("D-01 : deux remboursements complets simultanés (deux connexions) : un seul réussit, l'autre OVER_REFUND", async () => {
    const f = await fixture();
    for (let round = 0; round < 5; round++) {
      await tenant(f.org, async () => {
        const id = await payment(f, 100);
        const attempt = (key: string) =>
          refundPayment(f.org, id, { amount: 100, method: "TRANSFER", idempotencyKey: key }, USER);
        const results = await Promise.allSettled([attempt(`${id}:a`), attempt(`${id}:b`)]);
        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
        expect((failed.reason as Error).message).toBe("OVER_REFUND");
        const rows = await refundRows(id);
        expect(rows).toHaveLength(1);
        expect(Number(rows[0].amount)).toBe(100);
      });
    }
  });

  it("D-01 : sans clé d'idempotence, le remboursement concurrent est aussi refusé", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      const id = await payment(f, 80);
      const results = await Promise.allSettled([
        refundPayment(f.org, id, { amount: 80, method: "TRANSFER" }, USER),
        refundPayment(f.org, id, { amount: 80, method: "TRANSFER" }, USER),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await refundRows(id)).toHaveLength(1);
    });
  });

  it("D-01 : la même clé d'idempotence rejouée en parallèle renvoie le même remboursement", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      const id = await payment(f, 60);
      const input = { amount: 60, method: "TRANSFER" as const, idempotencyKey: `${id}:same` };
      const [a, b] = await Promise.all([
        refundPayment(f.org, id, input, USER),
        refundPayment(f.org, id, input, USER),
      ]);
      expect(a.id).toBe(b.id);
      expect(await refundRows(id)).toHaveLength(1);
    });
  });

  it("D-01 : un remboursement partiel puis le reste passent, l'excès est refusé", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      const id = await payment(f, 100);
      await refundPayment(f.org, id, { amount: 40, method: "TRANSFER" }, USER);
      await refundPayment(f.org, id, { amount: 60, method: "TRANSFER" }, USER);
      expect(await reason(refundPayment(f.org, id, { amount: 1, method: "TRANSFER" }, USER))).toBe("OVER_REFUND");
    });
  });

  it("D-01 : un paiement d'un autre institut n'est pas remboursable", async () => {
    const f = await fixture();
    const foreign = await tenant(f.other, () => payment({ ...f, org: f.other, apt: `${f.other}_a` }, 50));
    await tenant(f.org, async () => {
      expect(await reason(refundPayment(f.org, foreign, { amount: 50, method: "TRANSFER" }, USER))).toBe("NOT_FOUND");
    });
  });

  // ─── D-07 : seuil caissier cumulé par paiement ──────────────────────────────────────────────────

  it("D-07 : le seuil caissier (200) s'applique au cumul des remboursements d'un même paiement", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      const id = await payment(f, 400);
      const cashier = { actorRole: "CASHIER" as const };
      await refundPayment(f.org, id, { amount: 150, method: "TRANSFER" }, USER, cashier);
      expect(
        await reason(refundPayment(f.org, id, { amount: 100, method: "TRANSFER" }, USER, cashier)),
      ).toBe("REFUND_THRESHOLD_EXCEEDED");
      // jusqu'au seuil exact : accepté
      await refundPayment(f.org, id, { amount: 50, method: "TRANSFER" }, USER, cashier);
      // un responsable n'est pas limité
      await refundPayment(f.org, id, { amount: 100, method: "TRANSFER" }, USER, { actorRole: "MANAGER" });
      expect((await refundRows(id)).map((r) => Number(r.amount)).sort((a, b) => a - b)).toEqual([50, 100, 150]);
    });
  });

  // ─── D-06 : caisse (verrous) ────────────────────────────────────────────────────────────────────

  it("D-06 : deux clôtures simultanées : une seule réussit, l'autre NO_OPEN_SESSION", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      await openCashRegister(f.org, { openingFloat: 100 }, USER);
      const close = () => closeCashRegister(f.org, { countedAmount: 100, reason: "Fin de journée" }, USER);
      const results = await Promise.allSettled([close(), close()]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason as Error).message).toBe(
        "NO_OPEN_SESSION",
      );
    });
  });

  it("D-06 : la clôture attend une écriture espèces en cours et en tient compte", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      await openCashRegister(f.org, { openingFloat: 100 }, USER);
      const session = (
        await admin.query<{ id: string }>(
          `SELECT id FROM "CashRegisterSession" WHERE "organizationId" = $1 AND status = 'OPEN'`,
          [f.org],
        )
      ).rows[0].id;

      // Une écriture espèces « en cours » : la session est tenue FOR SHARE jusqu'au COMMIT.
      const writer = new Client({ connectionString: adminUrl });
      await writer.connect();
      try {
        await writer.query("BEGIN");
        await writer.query(`SELECT id FROM "CashRegisterSession" WHERE id = $1 FOR SHARE`, [session]);
        let settled = false;
        const closing = closeCashRegister(f.org, { countedAmount: 150, reason: "Fin de journée" }, USER).finally(() => {
          settled = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(settled).toBe(false); // bloquée par le verrou, pas de clôture sur des données incomplètes

        await writer.query(
          `INSERT INTO "CashRegisterTransaction"(id,"organizationId","sessionId",type,amount,method,reason,"userId","idempotencyKey")
           VALUES ($1,$2,$3,'CASH_IN'::"CashTxnType",50,'CASH'::"PaymentMethod",'Apport',$4,$5)`,
          [`${f.org}_ctx`, f.org, session, USER, `${f.org}:in`],
        );
        await writer.query("COMMIT");
        const state = await closing;
        expect(state.session?.status ?? "CLOSED").toBe("CLOSED");
        const { rows } = await admin.query<{ expectedBalance: string; difference: string }>(
          `SELECT "expectedBalance"::text, difference::text FROM "CashRegisterSession" WHERE id = $1`,
          [session],
        );
        expect(Number(rows[0].expectedBalance)).toBe(150);
        expect(Number(rows[0].difference)).toBe(0);
      } finally {
        await writer.query("ROLLBACK").catch(() => null);
        await writer.end();
      }
    });
  });

  it("D-06 / D-11 / D-18 : parcours espèces complet (ouverture, encaissement, retrait, remboursement, clôture) journalisé", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      await openCashRegister(f.org, { openingFloat: 100 }, USER);
      const id = await payment(f, 200, "CASH");
      await createManualCashTxn(f.org, { type: "CASH_OUT", amount: 30, reason: "Petite caisse", idempotencyKey: `${f.org}:out` }, USER);
      await refundPayment(f.org, id, { amount: 20, method: "CASH", idempotencyKey: `${id}:r` }, USER);
      // D-18 : sans clé fournie, chaque appel reçoit sa propre clé (deux retraits identiques = deux lignes)
      await createManualCashTxn(f.org, { type: "CASH_OUT", amount: 5, reason: "Café" }, USER);
      await createManualCashTxn(f.org, { type: "CASH_OUT", amount: 5, reason: "Café" }, USER);
      // avec une clé fournie, la reprise ne double pas l'écriture
      const first = await createManualCashTxn(f.org, { type: "CASH_IN", amount: 10, reason: "Apport", idempotencyKey: `${f.org}:in` }, USER);
      const replay = await createManualCashTxn(f.org, { type: "CASH_IN", amount: 10, reason: "Apport", idempotencyKey: `${f.org}:in` }, USER);
      expect(replay.id).toBe(first.id);
      const keys = (
        await admin.query<{ idempotencyKey: string }>(
          `SELECT "idempotencyKey" FROM "CashRegisterTransaction" WHERE "organizationId" = $1 AND reason = 'Café'`,
          [f.org],
        )
      ).rows.map((r) => r.idempotencyKey);
      expect(keys).toHaveLength(2);
      expect(new Set(keys).size).toBe(2);
      expect(keys.every((k) => !/\d{13}/.test(k))).toBe(true);

      // 100 + 200 - 30 - 20 - 5 - 5 + 10 = 250
      await closeCashRegister(f.org, { countedAmount: 250, reason: "Fin de journée" }, USER);
    });

    for (const action of [
      "CASH_SESSION_OPENED",
      "PAYMENT_CREATED",
      "CASH_OUT_RECORDED",
      "PAYMENT_REFUNDED",
      "CASH_IN_RECORDED",
      "CASH_SESSION_CLOSED",
    ]) {
      const rows = await audits(f.org, action);
      expect(rows.length, action).toBeGreaterThan(0);
      expect(rows.every((r) => r.actorId === USER)).toBe(true);
    }
    const closed = (await audits(f.org, "CASH_SESSION_CLOSED"))[0];
    expect(closed.after).toMatchObject({ expectedBalance: 250, countedAmount: 250, difference: 0 });
    // aucune donnée personnelle ni secret dans les journaux financiers
    const dump = JSON.stringify(
      (
        await admin.query(
          `SELECT "before","after" FROM "AuditLog" WHERE "organizationId" = $1 AND action IN ('PAYMENT_CREATED','PAYMENT_REFUNDED')`,
          [f.org],
        )
      ).rows,
    );
    expect(dump).not.toMatch(/0600000000|Sara|Alami/);
  });

  // ─── D-08 / D-09 : POS ──────────────────────────────────────────────────────────────────────────

  it("D-08 : avec un rendez-vous, les points fidélité vont à la cliente du rendez-vous, pas au customerId reçu", async () => {
    const f = await fixture();
    h.earned.length = 0;
    await tenant(f.org, async () => {
      const sale = await createPosSale(
        f.org,
        {
          appointmentId: f.apt,
          customerId: f.otherCustomer, // cliente d'un autre institut
          lines: [{ productId: f.product, quantity: 1 }],
          paymentMethod: "CARD",
          idempotencyKey: `${f.org}:sale:${++sequence}`,
        },
        { id: USER, name: "Test", role: "OWNER" },
      );
      expect(sale.total).toBe(135);
    });
    expect(h.earned).toHaveLength(1);
    expect(h.earned[0].customerId).toBe(f.customer);
  });

  it("D-08 : un customerId d'un autre institut sans rendez-vous est refusé et ne crédite aucune fidélité", async () => {
    const f = await fixture();
    h.earned.length = 0;
    await tenant(f.org, async () => {
      expect(
        await reason(
          createPosSale(
            f.org,
            {
              customerId: f.otherCustomer,
              lines: [{ productId: f.product, quantity: 1 }],
              paymentMethod: "CARD",
              idempotencyKey: `${f.org}:sale:${++sequence}`,
            },
            { id: USER, name: "Test", role: "OWNER" },
          ),
        ),
      ).toBe("CUSTOMER_NOT_FOUND");
    });
    expect(h.earned).toHaveLength(0);
  });

  it("D-09 / Z-13 : remise POS plafonnée au sous-total ; remise libre élevée réservée aux responsables", async () => {
    const f = await fixture();
    const sale = (role: "OWNER" | "CASHIER", discountTotal: number, qty = 3) =>
      createPosSale(
        f.org,
        {
          lines: [{ productId: f.product, quantity: qty }],
          paymentMethod: "CARD",
          discountTotal,
          idempotencyKey: `${f.org}:sale:${++sequence}`,
        },
        { id: USER, name: "Test", role },
      );
    await tenant(f.org, async () => {
      // jamais au-delà du sous-total (3 x 135 = 405)
      const capped = await sale("OWNER", 10_000);
      expect(capped.total).toBe(0);
      expect(capped.discountTotal).toBe(405);
      // caissier : jusqu'au seuil de 200, accepté
      expect((await sale("CASHIER", 150)).total).toBe(255);
      // caissier : au-delà du seuil sans promotion active : refusé
      expect(await reason(sale("CASHIER", 300))).toBe("DISCOUNT_NOT_ALLOWED");
      // une promotion ACTIVE de 80 % couvre 324 : la remise de 300 est alors celle d'une promotion
      await admin.query(
        `INSERT INTO "Promotion"(id,"organizationId",name,type,status,value,"updatedAt")
         VALUES ($1,$2,'Soldes','PERCENTAGE'::"PromotionType",'ACTIVE'::"PromotionStatus",80,now())`,
        [`${f.org}_promo80`, f.org],
      );
      expect((await sale("CASHIER", 300)).total).toBe(105);
      expect(await reason(sale("CASHIER", 400))).toBe("DISCOUNT_NOT_ALLOWED");
    });
  });

  // ─── D-10 : promotions ──────────────────────────────────────────────────────────────────────────

  it("D-10 : une promotion nominative est refusée à une autre cliente", async () => {
    const f = await fixture();
    await admin.query(
      `INSERT INTO "Promotion"(id,"organizationId",name,type,status,value,"customerId","updatedAt")
       VALUES ($1,$2,'Offre Sara','PERCENTAGE'::"PromotionType",'ACTIVE'::"PromotionStatus",10,$3,now())`,
      [`${f.org}_nominative`, f.org, f.customer],
    );
    await admin.query(
      `INSERT INTO "Customer"(id,"organizationId","firstName","lastName",phone,"updatedAt") VALUES ($1,$2,'Nora','Autre','0611111111',now())`,
      [`${f.org}_c2`, f.org],
    );
    await tenant(f.org, async () => {
      const base = { organizationId: f.org, promotionId: `${f.org}_nominative`, serviceId: f.service, serviceCategory: null, amount: 400 };
      expect(await reason(computePromotionDiscount({ ...base, customerId: `${f.org}_c2` }))).toBe("PROMO_CUSTOMER_MISMATCH");
      expect((await computePromotionDiscount({ ...base, customerId: f.customer }))?.discountAmount).toBe(40);
    });
  });

  it("D-10 : maxUses = 1, deux factures simultanées avec la même promotion : une seule la reçoit", async () => {
    const f = await fixture();
    const apt2 = `${f.org}_a2`;
    await admin.query(
      `INSERT INTO "Appointment"(id,"organizationId","customerId","serviceId","startAt","endAt",price,status,"updatedAt")
       VALUES ($1,$2,$3,$4, now() + interval '5 days', now() + interval '5 days 1 hour', 400, 'CONFIRMED', now())`,
      [apt2, f.org, f.customer, f.service],
    );
    await admin.query(
      `INSERT INTO "Promotion"(id,"organizationId",name,type,status,value,"maxUses","updatedAt")
       VALUES ($1,$2,'Une fois','PERCENTAGE'::"PromotionType",'ACTIVE'::"PromotionStatus",10,1,now())`,
      [`${f.org}_once`, f.org],
    );
    await tenant(f.org, async () => {
      const issue = (appointmentId: string) =>
        issueInvoiceFromAppointment(f.org, { appointmentId, promotionId: `${f.org}_once`, issue: true }, USER);
      const results = await Promise.allSettled([issue(f.apt), issue(apt2)]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason as Error).message).toBe(
        "PROMO_MAX_USES",
      );
      const usage = await admin.query(`SELECT 1 FROM "PromotionUsage" WHERE "promotionId" = $1`, [`${f.org}_once`]);
      expect(usage.rowCount).toBe(1);
    });
  });

  // ─── D-09 / Z-9 / D-11 : annulation de facture ─────────────────────────────────────────────────

  it("Z-9 : voidInvoice enregistre l'acteur et un audit, une seule fois", async () => {
    const f = await fixture();
    await tenant(f.org, async () => {
      const { invoice } = await issueInvoiceFromAppointment(f.org, { appointmentId: f.apt, issue: true }, USER);
      const voided = await voidInvoice(f.org, invoice.id, { reason: "Erreur de saisie" }, { id: "u_mgr", name: "Sara Alami" });
      expect(voided.status).toBe("VOID");
      await voidInvoice(f.org, invoice.id, { reason: "Encore" }, { id: "u_mgr", name: "Sara Alami" }); // rejeu : sans effet
      expect(await reason(voidInvoice(f.org, `${f.org}_none`, { reason: "x" }))).toBe("NOT_FOUND");
    });
    const rows = await audits(f.org, "INVOICE_VOIDED");
    expect(rows).toHaveLength(1);
    expect(rows[0].actorId).toBe("u_mgr");
    expect(rows[0].before).toMatchObject({ status: expect.any(String) });
  });

  // ─── D-02 / Z-7 / Z-8 : rendez-vous ────────────────────────────────────────────────────────────

  it("D-02 : sans droit de tarification, la création recalcule le prix depuis le catalogue (prestations additionnelles comprises)", async () => {
    const f = await fixture();
    const start = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const end = new Date(Date.now() + 10 * 86_400_000 + 3_600_000).toISOString();
    await tenant(f.org, async () => {
      const base = { customerId: f.customer, serviceId: f.service, startAt: start, endAt: end };
      // catalogue : 400 ; le prix 1 et l'acompte 999 envoyés par un STAFF sont ignorés
      const staff = await createAppointmentRow(f.org, { ...base, price: 1, deposit: 999 }, { allowCustomPricing: false, actor: { id: USER } });
      expect(staff.price).toBe(400);
      expect(await audits(f.org, "APPOINTMENT_PRICE_OVERRIDE")).toHaveLength(0);

      // prestation additionnelle (ligne extras: des notes) : 400 + 150
      const extras = await createAppointmentRow(
        f.org,
        { ...base, startAt: new Date(Date.now() + 11 * 86_400_000).toISOString(), endAt: new Date(Date.now() + 11 * 86_400_000 + 3_600_000).toISOString(), price: 1, notes: `extras:${f.service2}` },
        { allowCustomPricing: false },
      );
      expect(extras.price).toBe(550);
      expect(await resolveCatalogPrice(f.org, f.service, `extras:${f.service2},${f.other}_s`)).toBe(550); // service étranger ignoré

      // OWNER/MANAGER : prix libre, tracé
      const owner = await createAppointmentRow(
        f.org,
        { ...base, startAt: new Date(Date.now() + 12 * 86_400_000).toISOString(), endAt: new Date(Date.now() + 12 * 86_400_000 + 3_600_000).toISOString(), price: 250 },
        { allowCustomPricing: true, actor: { id: "u_owner", name: "Owner" } },
      );
      expect(owner.price).toBe(250);
      const logged = await audits(f.org, "APPOINTMENT_PRICE_OVERRIDE");
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ entityId: owner.id, actorId: "u_owner", after: { price: 250 } });
    });
  });

  it("D-02 : tout changement de prix ou de promotion à la mise à jour est audité ; promotionId d'un autre institut refusé", async () => {
    const f = await fixture();
    await admin.query(
      `INSERT INTO "Promotion"(id,"organizationId",name,type,status,value,"updatedAt") VALUES
       ($1,$2,'Locale','PERCENTAGE'::"PromotionType",'ACTIVE'::"PromotionStatus",10,now()),
       ($3,$4,'Étrangère','PERCENTAGE'::"PromotionType",'ACTIVE'::"PromotionStatus",10,now())`,
      [`${f.org}_pl`, f.org, `${f.other}_pf`, f.other],
    );
    await tenant(f.org, async () => {
      const actor = { id: "u_mgr", name: "Manager" };
      await updateAppointmentRow(f.apt, f.org, { price: 300 }, { actor });
      await updateAppointmentRow(f.apt, f.org, { promotionId: `${f.org}_pl` }, { actor });
      await updateAppointmentRow(f.apt, f.org, { notes: "sans effet sur le prix" }, { actor });
      expect(await reason(updateAppointmentRow(f.apt, f.org, { promotionId: `${f.other}_pf` }, { actor }))).toBe("REFERENCE_NOT_FOUND");
      expect(await reason(updateAppointmentRow(f.apt, f.org, { price: 300 }, { actor }))).toBeNull(); // inchangé : pas d'audit
    });
    const rows = await audits(f.org, "APPOINTMENT_PRICE_CHANGED");
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.before)).toContainEqual(expect.objectContaining({ price: 400 })); // ordre des lignes non garanti sans ORDER BY
    expect(rows.every((r) => r.actorId === "u_mgr")).toBe(true);
    const stored = await admin.query(`SELECT "promotionId" FROM "Appointment" WHERE id = $1`, [f.apt]);
    expect(stored.rows[0].promotionId).toBe(`${f.org}_pl`);
  });

  // ─── D-16 / D-19 ───────────────────────────────────────────────────────────────────────────────

  it("D-16 : un ancien code BEAUTY-XXXX-XXXX reste valable (recherche exacte, insensible à la casse)", async () => {
    const f = await fixture();
    await admin.query(
      `INSERT INTO "GiftCard"(id,"organizationId",code,"initialValue",balance,status,"updatedAt")
       VALUES ($1,$2,'BEAUTY-AB12-CD34',100,100,'ACTIVE'::"GiftCardStatus",now())`,
      [`${f.org}_gc`, f.org],
    );
    await tenant(f.org, async () => {
      expect((await getGiftCardByCode(f.org, "beauty-ab12-cd34"))?.id).toBe(`${f.org}_gc`);
      expect(await getGiftCardByCode(f.other, "BEAUTY-AB12-CD34")).toBeNull();
    });
  });

  it("D-19 : %, _ et \\ saisis dans une recherche sont des caractères ordinaires", async () => {
    const f = await fixture();
    for (const [i, last] of ["50%Promo", "A_B", "Dupont", "C\\D"].entries()) {
      await admin.query(
        `INSERT INTO "Customer"(id,"organizationId","firstName","lastName",phone,"updatedAt") VALUES ($1,$2,'Test',$3,$4,now())`,
        [`${f.org}_s${i}`, f.org, last, `07000000${i}`],
      );
    }
    await tenant(f.org, async () => {
      const names = async (search: string) =>
        (await listCustomers(f.org, { page: 1, limit: 50, search })).items.map((c) => c.lastName).sort();
      expect(await names("%")).toEqual(["50%Promo"]);
      expect(await names("_")).toEqual(["A_B"]);
      expect(await names("\\")).toEqual(["C\\D"]);
      expect(await names("A_B")).toEqual(["A_B"]);
      expect(await names("Dup")).toEqual(["Dupont"]);

      const cards = await listGiftCards(f.org, { page: 1, limit: 10, search: "%" });
      expect(cards.items).toHaveLength(0);
    });
  });
});
