import { describe, expect, it } from "vitest";
import { groupPaymentsByClient } from "@/components/finance/payment-helpers";
import type { PaymentItem } from "@/types/finance";

/** Données fictives : une même cliente encaissée à quelques minutes d'intervalle. */
function row(
  id: string,
  appointmentId: string | null,
  amount: number,
  minute: number,
  patch: Partial<PaymentItem> = {},
): PaymentItem {
  const at = new Date(Date.UTC(2026, 10, 28, 10, minute)).toISOString();
  return {
    id,
    appointmentId,
    customerId: "cus_1",
    customerName: "Cliente Démo",
    customerPhone: null,
    serviceName: "Brushing",
    amount,
    method: "CASH",
    kind: "PAYMENT",
    status: "COMPLETED",
    parentPaymentId: null,
    giftCardId: null,
    ticketNumber: null,
    notes: null,
    userId: null,
    userName: null,
    paidAt: at,
    createdAt: at,
    ...patch,
  };
}

const shop = { serviceName: "Shampoing", notes: "Vente POS · avec service" };

const shape = (rows: PaymentItem[]) =>
  groupPaymentsByClient(rows)
    .map((g) => ({ ids: [...(g.groupIds ?? [g.id])].sort(), amount: g.amount, kind: g.kind }))
    .sort((a, b) => a.ids[0].localeCompare(b.ids[0]));

const twoAppointments = [
  { ids: ["a_service"], amount: 200, kind: "PAYMENT" },
  { ids: ["b_service", "b_shop"], amount: 315, kind: "PAYMENT" },
];

describe("regroupement des paiements", () => {
  it("RDV B (prestation + produits) puis RDV A : deux tickets", () => {
    const rows = [
      row("b_service", "apt_b", 180, 0),
      row("b_shop", "apt_b", 135, 1, shop),
      row("a_service", "apt_a", 200, 2),
    ];
    expect(shape(rows)).toEqual(twoAppointments);
  });

  it("ordre inverse : deux tickets", () => {
    const rows = [
      row("a_service", "apt_a", 200, 0),
      row("b_service", "apt_b", 180, 1),
      row("b_shop", "apt_b", 135, 2, shop),
    ];
    expect(shape(rows)).toEqual(twoAppointments);
  });

  it("vente sans RDV entre deux rendez-vous : rattachement ambigu, laissée seule", () => {
    const rows = [
      row("a_service", "apt_a", 200, 0),
      row("c_shop", null, 135, 1, shop),
      row("d_service", "apt_d", 180, 2),
    ];
    expect(shape(rows)).toEqual([
      { ids: ["a_service"], amount: 200, kind: "PAYMENT" },
      { ids: ["c_shop"], amount: 135, kind: "PAYMENT" },
      { ids: ["d_service"], amount: 180, kind: "PAYMENT" },
    ]);
  });

  it("ancienne vente sans RDV près d'un seul rendez-vous : toujours regroupée", () => {
    const rows = [row("a_service", "apt_a", 200, 0), row("c_shop", null, 135, 1, shop)];
    expect(shape(rows)).toEqual([{ ids: ["a_service", "c_shop"], amount: 335, kind: "PAYMENT" }]);
  });

  it("un remboursement reste une ligne distincte", () => {
    const refund = row("z_refund", "apt_a", 50, 3, {
      kind: "REFUND",
      parentPaymentId: "a_service",
    });
    expect(shape([row("a_service", "apt_a", 180, 0), refund])).toEqual([
      { ids: ["a_service"], amount: 180, kind: "PAYMENT" },
      { ids: ["z_refund"], amount: 50, kind: "REFUND" },
    ]);
  });
});
