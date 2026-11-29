import { afterEach, describe, expect, it, vi } from "vitest";
import {
  breakdownToTicketLines,
  fetchPaymentBreakdown,
} from "@/components/finance/payment-breakdown";
import { isPosPayment } from "@/components/finance/payment-helpers";
import { buildPaymentTicket } from "@/components/tickets/build-payment-ticket";
import { printBeautyTicket } from "@/components/tickets/print-beauty-ticket";
import type { AppointmentPaymentSummary, PaymentItem } from "@/types/finance";

/** Données fictives : aucune base, aucun serveur — `fetch` est remplacé. */
function payment(patch: Partial<PaymentItem> = {}): PaymentItem {
  return {
    id: "pay_service",
    appointmentId: "apt_1",
    customerId: "cus_1",
    customerName: "Cliente Démo",
    customerPhone: null,
    serviceName: "Brushing",
    amount: 180,
    method: "CASH",
    kind: "PAYMENT",
    status: "COMPLETED",
    parentPaymentId: null,
    giftCardId: null,
    ticketNumber: "28/11-001",
    notes: null,
    userId: null,
    userName: null,
    paidAt: "2026-11-28T10:00:00.000Z",
    createdAt: "2026-11-28T10:00:00.000Z",
    ...patch,
  };
}

type Fixture = {
  /** null = accès agenda refusé (rôle Caisse). */
  appointment?: Record<string, unknown> | null;
  /** null = accès services refusé. */
  catalog?: { id: string; name: string; price: number }[] | null;
  billable?: Record<string, unknown>[] | null;
  /** null = ventes boutique refusées (formule sans stock). */
  sales?: Record<string, unknown>[] | null;
  /** Seule la recherche par paiement échoue (lecture partielle). */
  denySalesByPayment?: boolean;
};

function appointment(patch: Record<string, unknown> = {}) {
  return {
    id: "apt_1",
    serviceId: "srv_brushing",
    serviceName: "Brushing",
    price: 180,
    discount: 0,
    amountDue: 180,
    promotionCode: null,
    promotionName: null,
    status: "COMPLETED",
    notes: undefined,
    ...patch,
  };
}

const CATALOG = [
  { id: "srv_brushing", name: "Brushing", price: 180 },
  { id: "srv_manucure", name: "Manucure", price: 120 },
];

function stubApi({
  appointment: apt = appointment(),
  catalog = CATALOG,
  billable = [],
  sales = [],
  denySalesByPayment = false,
}: Fixture) {
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const denied = () => reply({ error: "Accès refusé." }, 403);

  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input, "http://ticket.test");
    if (url.pathname.startsWith("/api/appointments/")) return apt ? reply(apt) : denied();
    if (url.pathname === "/api/services/") return catalog ? reply({ data: catalog }) : denied();
    if (url.pathname === "/api/payments/" && url.searchParams.get("billable") === "1") {
      return billable ? reply({ data: billable }) : denied();
    }
    if (url.pathname === "/api/pos/sales/") {
      if (!sales || (denySalesByPayment && url.searchParams.has("paymentId"))) return denied();
      const byApt = url.searchParams.get("appointmentId");
      const byPay = url.searchParams.get("paymentId");
      const status = url.searchParams.get("status");
      const data = sales.filter(
        (sale) =>
          (!byApt || sale.appointmentId === byApt) &&
          (!byPay || sale.paymentId === byPay) &&
          (!status || sale.status === status),
      );
      return reply({ data, kpis: {} });
    }
    return reply({ error: "introuvable" }, 404);
  });
}

async function serviceLines(fixture: Fixture, patch: Partial<PaymentItem> = {}) {
  stubApi(fixture);
  const breakdown = await fetchPaymentBreakdown(payment(patch));
  return breakdownToTicketLines(breakdown)
    .filter((line) => line.detail === "Prestation")
    .map(({ name, price }) => ({ name, price }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ticket de caisse — prix de la prestation", () => {
  it("prestation seule", async () => {
    expect(await serviceLines({})).toEqual([{ name: "Brushing", price: 180 }]);
  });

  it("reprend le prix du rendez-vous quand le catalogue est à 0", async () => {
    const lines = await serviceLines({
      appointment: appointment({ price: 250, amountDue: 250 }),
      catalog: [{ id: "srv_brushing", name: "Brushing", price: 0 }],
    });
    expect(lines).toEqual([{ name: "Brushing", price: 250 }]);
  });

  it("reprend le prix du rendez-vous quand le catalogue a un autre tarif", async () => {
    const lines = await serviceLines({ appointment: appointment({ price: 150, amountDue: 150 }) });
    expect(lines).toEqual([{ name: "Brushing", price: 150 }]);
  });

  it("garde le prix quand le service est désactivé (absent du catalogue actif)", async () => {
    const lines = await serviceLines({ catalog: [] });
    expect(lines).toEqual([{ name: "Brushing", price: 180 }]);
  });

  it("détaille plusieurs soins quand la somme du catalogue égale le prix facturé", async () => {
    const lines = await serviceLines({
      appointment: appointment({ price: 300, amountDue: 300, notes: "Soins: Brushing + Manucure" }),
    });
    expect(lines).toEqual([
      { name: "Brushing", price: 180 },
      { name: "Manucure", price: 120 },
    ]);
  });

  it("n'invente pas de répartition quand le prix global diffère du catalogue", async () => {
    const lines = await serviceLines({
      appointment: appointment({ price: 270, amountDue: 270, notes: "Soins: Brushing + Manucure" }),
    });
    expect(lines).toEqual([{ name: "Brushing + Manucure", price: 270 }]);
  });

  it("n'affiche pas 0 DH pour un soin désactivé parmi plusieurs", async () => {
    const lines = await serviceLines({
      appointment: appointment({ price: 300, amountDue: 300, notes: "Soins: Brushing + Soin retiré" }),
    });
    expect(lines).toEqual([{ name: "Brushing + Soin retiré", price: 300 }]);
  });

  it("rendez-vous sans serviceId", async () => {
    const lines = await serviceLines(
      {
        appointment: appointment({ serviceId: "", serviceName: "Service inconnu", price: 90, amountDue: 90 }),
        catalog: [],
      },
      { serviceName: null, amount: 90 },
    );
    expect(lines).toEqual([{ name: "Prestation", price: 90 }]);
  });

  it("rôle sans accès services : le prix du rendez-vous reste affiché", async () => {
    expect(await serviceLines({ catalog: null })).toEqual([{ name: "Brushing", price: 180 }]);
  });

  it("rôle Caisse sans accès agenda : prix du rendez-vous, pas le tarif catalogue", async () => {
    const lines = await serviceLines(
      {
        appointment: null,
        billable: [{ id: "apt_1", serviceName: "Brushing", price: 150, discount: 0 }],
      },
      { amount: 150 },
    );
    expect(lines).toEqual([{ name: "Brushing", price: 150 }]);
  });

  it("rôle Caisse, service désactivé : le prix du rendez-vous reste affiché", async () => {
    const lines = await serviceLines({
      appointment: null,
      catalog: [],
      billable: [{ id: "apt_1", serviceName: "Brushing", price: 180, discount: 0 }],
    });
    expect(lines).toEqual([{ name: "Brushing", price: 180 }]);
  });
});

/**
 * history = tous les règlements du RDV, boutique comprise ; due = montant dû de la prestation.
 * Comme le serveur, due, payé, remboursé et reste excluent la boutique.
 */
type Account = { history: PaymentItem[]; due: number; remaining?: number };

function accountOf({ history, due, remaining }: Account): AppointmentPaymentSummary {
  // Dans ces données, les règlements boutique (et leurs remboursements) visent un id « pay_pos… ».
  const service = history.filter(
    (p) => !(p.kind === "REFUND" ? (p.parentPaymentId ?? "") : p.id).startsWith("pay_pos"),
  );
  const total = (rows: PaymentItem[]) => rows.reduce((sum, p) => sum + p.amount, 0);
  const collected = total(service.filter((p) => p.kind !== "REFUND"));
  const refunded = total(service.filter((p) => p.kind === "REFUND"));
  const netPaid = collected - refunded;
  return {
    appointmentId: "apt_1",
    price: due,
    paid: collected,
    refunded,
    netPaid,
    remaining: remaining ?? Math.max(0, Math.round((due - netPaid) * 100) / 100),
    payments: history,
  };
}

const paid = (amount: number, patch: Partial<PaymentItem> = {}) => payment({ amount, ...patch });
const shop = (amount: number, patch: Partial<PaymentItem> = {}) =>
  paid(amount, {
    id: "pay_pos",
    serviceName: "Shampoing",
    notes: "Vente POS · avec service",
    ...patch,
  });
const refundOf = (parentPaymentId: string, amount: number, patch: Partial<PaymentItem> = {}) =>
  paid(amount, {
    id: `ref_${parentPaymentId}`,
    kind: "REFUND",
    parentPaymentId,
    notes: "Remboursement",
    ...patch,
  });

async function ticketFor(fixture: Fixture, patch: Partial<PaymentItem> = {}, account?: Account) {
  stubApi(fixture);
  const item = payment(patch);
  const ticket = buildPaymentTicket({
    payment: item,
    breakdown: await fetchPaymentBreakdown(item),
    orgName: "Institut Démo",
    summary: account ? accountOf(account) : null,
  });
  const cents = (value: number) => Math.round(value * 100);
  const sum = ticket.lines.reduce((total, line) => total + line.price * (line.quantity ?? 1), 0);
  const row = (label: string) => ticket.summary?.find((entry) => entry.label === label)?.amount;
  const received = row("Encaissé (ce ticket)");
  // Invariants : total = lignes ; jamais d'encaissé au-dessus ; un reste affiché boucle au centime.
  if (ticket.total != null) {
    expect(cents(ticket.total)).toBe(cents(sum));
    if (received != null) expect(cents(received)).toBeLessThanOrEqual(cents(ticket.total));
  }
  const rest = row("Reste à payer");
  if (rest != null) {
    // Jamais un autre reste que celui du serveur.
    expect(account).toBeDefined();
    expect(cents(rest)).toBe(cents(accountOf(account as Account).remaining));
    expect(cents((received ?? 0) + (row("Autres règlements du RDV") ?? 0) + rest)).toBe(
      cents(ticket.total as number),
    );
  }
  return {
    lines: ticket.lines.map((line) => [line.name, line.price, line.quantity ?? 1]),
    total: ticket.total,
    totalLabel: ticket.totalLabel,
    rows: ticket.summary?.map((entry) => [entry.label, entry.amount]),
    ticket,
  };
}

/** Vente boutique remisée : 2 × 75 − 15 = 135. */
const SALE = {
  id: "sale_1",
  paymentId: "pay_pos",
  appointmentId: "apt_1",
  status: "COMPLETED",
  lines: [{ name: "Shampoing", quantity: 2, unitPrice: 75, lineTotal: 135 }],
};

function printed(ticket: Parameters<typeof printBeautyTicket>[0]) {
  let html = "";
  vi.stubGlobal("window", {
    open: () => ({ document: { open() {}, close() {}, write: (value: string) => (html = value) } }),
  });
  printBeautyTicket(ticket);
  return html.replace(/\s+/g, " ");
}

describe("ticket de caisse — total et montant encaissé", () => {
  it("prestation + produits : total cohérent et part de ce ticket distincte", async () => {
    const result = await ticketFor({ sales: [SALE] }, {}, {
      history: [paid(180), shop(135)],
      due: 180,
    });
    expect(result.lines).toEqual([
      ["Brushing", 180, 1],
      ["Shampoing", 75, 2],
      ["Remise produits", -15, 1],
    ]);
    expect(result.total).toBe(315);
    expect(result.rows).toEqual([
      ["Encaissé (ce ticket)", 180],
      ["Autres règlements du RDV", 135],
    ]);
  });

  it("paiement boutique ouvert seul : mêmes lignes, encaissé = produits", async () => {
    const result = await ticketFor({ sales: [SALE] }, shop(135), {
      history: [paid(180), shop(135)],
      due: 180,
    });
    expect(result.total).toBe(315);
    expect(result.rows).toEqual([
      ["Encaissé (ce ticket)", 135],
      ["Autres règlements du RDV", 180],
    ]);
  });

  it("paiements regroupés : encaissé = somme du groupe", async () => {
    const grouped = {
      amount: 315,
      groupIds: ["pay_service", "pay_pos"],
      groupParts: [
        { label: "Brushing", amount: 180 },
        { label: "Shampoing", amount: 135 },
      ],
    };
    const result = await ticketFor({ sales: [SALE] }, grouped as Partial<PaymentItem>, {
      history: [paid(180), shop(135)],
      due: 180,
    });
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 315]]);
  });

  it("acompte : total facturé, acompte encaissé et reste", async () => {
    const result = await ticketFor(
      { appointment: appointment({ price: 400, amountDue: 400 }) },
      { amount: 100, kind: "DEPOSIT" },
      { history: [paid(100, { kind: "DEPOSIT" })], due: 400 },
    );
    expect(result.total).toBe(400);
    expect(result.rows).toEqual([
      ["Encaissé (ce ticket)", 100],
      ["Reste à payer", 300],
    ]);
  });

  it("remise promo : ligne de remise visible", async () => {
    const result = await ticketFor(
      {
        appointment: appointment({
          price: 400,
          amountDue: 360,
          discount: 40,
          promotionCode: "BIENVENUE10",
        }),
      },
      { amount: 360 },
      { history: [paid(360)], due: 360 },
    );
    expect(result.lines).toEqual([
      ["Brushing", 400, 1],
      ["Remise BIENVENUE10", -40, 1],
    ]);
    expect(result.total).toBe(360);
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 360]]);
  });

  // La facture est émise à la fin du RDV ; un code appliqué ensuite ne change pas le montant dû.
  const latePromo = appointment({ price: 400, amountDue: 400, discount: 40, promotionCode: "TARD" });

  it("promo postérieure à la facture : aucune remise fictive", async () => {
    const result = await ticketFor(
      { appointment: latePromo },
      { amount: 400 },
      { history: [paid(400)], due: 400 },
    );
    expect(result.lines).toEqual([["Brushing", 400, 1]]);
    expect(result.total).toBe(400);
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 400]]);
  });

  it("promo postérieure à la facture avec produits : le total ne passe pas sous l'encaissé", async () => {
    const result = await ticketFor(
      { appointment: latePromo, sales: [SALE] },
      { amount: 400 },
      { history: [paid(400), shop(135)], due: 400 },
    );
    expect(result.total).toBe(535);
  });

  const promoBillable = [
    { id: "apt_1", serviceName: "Brushing", price: 180, discount: 20, promotionCode: "PROMO" },
  ];

  it("Caisse : montant du serveur repris, écart sous un libellé neutre", async () => {
    const result = await ticketFor(
      { appointment: null, billable: promoBillable },
      { amount: 160 },
      { history: [paid(160)], due: 160 },
    );
    expect(result.lines).toEqual([
      ["Brushing", 180, 1],
      ["Écart avec le montant dû", -20, 1],
    ]);
    expect(result.total).toBe(160);
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 160]]);
  });

  it("Caisse + produits + promo : total du serveur, écart non attribué à la promo", async () => {
    const result = await ticketFor(
      { appointment: null, billable: promoBillable, sales: [SALE] },
      { amount: 160 },
      { history: [paid(160), shop(135)], due: 160 },
    );
    expect(result.lines).toEqual([
      ["Brushing", 180, 1],
      ["Écart avec le montant dû", -20, 1],
      ["Shampoing", 75, 2],
      ["Remise produits", -15, 1],
    ]);
    expect(result.totalLabel).toBe("Total");
    expect(result.total).toBe(295);
    expect(result.rows).toEqual([
      ["Encaissé (ce ticket)", 160],
      ["Autres règlements du RDV", 135],
    ]);
  });

  it("prix du rendez-vous illisible : montant réellement réglé, jamais 0", async () => {
    const result = await ticketFor({ appointment: null, billable: null }, { amount: 100 });
    expect(result.lines).toEqual([["Règlement · Brushing", 100, 1]]);
    expect(result.totalLabel).toBe("Montant réglé");
    expect(result.total).toBe(100);
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 100]]);
  });

  it("Caisse, formule sans stock : l'historique sans vente boutique valide la remise", async () => {
    const result = await ticketFor(
      { appointment: null, billable: promoBillable, sales: null },
      { amount: 100, kind: "DEPOSIT" },
      { history: [paid(100, { kind: "DEPOSIT" })], due: 160 },
    );
    expect(result.total).toBe(160);
    expect(result.rows).toEqual([
      ["Encaissé (ce ticket)", 100],
      ["Reste à payer", 60],
    ]);
  });

  it("l'impression 80 mm reprend prix, remise, total et reste", async () => {
    const { ticket } = await ticketFor(
      {
        appointment: appointment({ price: 400, amountDue: 360, discount: 40, promotionCode: "PROMO" }),
      },
      { amount: 100, kind: "DEPOSIT" },
      { history: [paid(100, { kind: "DEPOSIT" })], due: 360 },
    );
    const text = printed(ticket);
    expect(text).toContain("400,00 DH");
    expect(text).toContain("-40,00 DH");
    expect(text).toContain("<span>TOTAL</span><strong>360,00 DH</strong>");
    expect(text).toContain("<span>Reste à payer</span><span>260,00 DH</span>");
  });
});

describe("ticket de caisse — aucun montant incertain", () => {
  const rdv = (price: number, patch: Record<string, unknown> = {}) =>
    appointment({ price, amountDue: price, ...patch });

  // Cas 1 : identifiants hors de l'historique du RDV.
  const otherSale = { ...SALE, id: "sale_b", paymentId: "pay_b", appointmentId: "apt_2" };

  it("1 · groupe débordant sur un autre RDV : pas de « reste 135 »", async () => {
    const grouped = {
      amount: 335,
      groupIds: ["pay_service", "pay_b"],
      groupParts: [
        { label: "Brushing", amount: 200 },
        { label: "Shampoing", amount: 135 },
      ],
    };
    const result = await ticketFor(
      { appointment: rdv(200), sales: [otherSale] },
      grouped as Partial<PaymentItem>,
      { history: [paid(200)], due: 200 },
    );
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 335]]);
  });

  it("1 · ordre inverse : jamais 515 encaissés pour un total de 315", async () => {
    const grouped = {
      amount: 515,
      groupIds: ["pay_service", "pay_pos", "pay_a"],
      groupParts: [
        { label: "Brushing", amount: 180 },
        { label: "Shampoing", amount: 135 },
        { label: "Soin", amount: 200 },
      ],
    };
    const result = await ticketFor({ sales: [SALE] }, grouped as Partial<PaymentItem>, {
      history: [paid(180), shop(135)],
      due: 180,
    });
    expect(result.totalLabel).toBe("Montant réglé");
    expect(result.total).toBe(515);
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 515]]);
  });

  // Cas 2 : ventes boutique illisibles.
  it("2 · acompte + produits illisibles : ni « reste 165 », ni total", async () => {
    const result = await ticketFor(
      { appointment: rdv(400), sales: null },
      { amount: 100, kind: "DEPOSIT" },
      { history: [paid(100, { kind: "DEPOSIT" }), shop(135)], due: 400 },
    );
    expect(result.lines).toEqual([["Brushing", 400, 1]]);
    expect(result.total).toBeUndefined();
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 100]]);
    const text = printed(result.ticket);
    expect(text).toContain("<span>TOTAL</span><strong>Non confirmé</strong>");
    expect(text).not.toContain("Reste à payer");
  });

  it("2 · Caisse sans historique : aucun total de 180 pour 160 encaissés", async () => {
    const billable = [
      { id: "apt_1", serviceName: "Brushing", price: 180, discount: 20, promotionCode: "PROMO" },
    ];
    const result = await ticketFor({ appointment: null, billable, sales: null }, { amount: 160 });
    expect(result.lines).toEqual([["Brushing", 180, 1]]);
    expect(result.total).toBeUndefined();
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 160]]);
  });

  it("2 · agenda sans historique : la remise non prouvée n'est pas appliquée", async () => {
    const result = await ticketFor(
      { appointment: rdv(180, { discount: 20, promotionCode: "PROMO" }), sales: null },
      { amount: 160 },
    );
    expect(result.lines).toEqual([["Brushing", 180, 1]]);
    expect(result.total).toBeUndefined();
  });

  it("2 · ticket boutique illisible : montant réglé, pas le prix de la prestation", async () => {
    const result = await ticketFor({ sales: null }, shop(135), {
      history: [paid(180), shop(135)],
      due: 180,
    });
    expect(result.lines).toEqual([["Règlement · Shampoing", 135, 1]]);
    expect(result.total).toBe(135);
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 135]]);
  });

  it("2 · lecture partielle des ventes = illisible", async () => {
    stubApi({ sales: [SALE], denySalesByPayment: true });
    expect((await fetchPaymentBreakdown(payment())).posSales).toBe("unknown");
  });

  // Cas 3 : remboursements.
  it("3 · paiement de 180 remboursé de 50 : montré, jamais présenté comme dette", async () => {
    const result = await ticketFor({}, {}, {
      history: [paid(180), refundOf("pay_service", 50)],
      due: 180,
    });
    expect(result.total).toBe(180);
    expect(result.rows).toEqual([
      ["Encaissé (ce ticket)", 180],
      ["Remboursé sur ce paiement", 50],
    ]);
    expect(printed(result.ticket)).toContain(
      "<span>Remboursé sur ce paiement</span><span>50,00 DH</span>",
    );
  });

  it("3 · remboursement total : pas de « reste 180 »", async () => {
    const result = await ticketFor({}, {}, {
      history: [paid(180), refundOf("pay_service", 180)],
      due: 180,
    });
    expect(result.rows).toEqual([
      ["Encaissé (ce ticket)", 180],
      ["Remboursé sur ce paiement", 180],
    ]);
  });

  it("3 · ticket de remboursement : seul le montant remboursé", async () => {
    const refund = refundOf("pay_service", 50);
    const result = await ticketFor({}, refund, { history: [paid(180), refund], due: 180 });
    expect(result.lines).toEqual([["Remboursement · Brushing", 50, 1]]);
    expect(result.totalLabel).toBe("Montant remboursé");
    expect(result.total).toBe(50);
    expect(result.rows).toEqual([["Remboursé (ce ticket)", 50]]);
  });

  // Cas 4 : réimpression d'un paiement remboursé.
  it("4 · vente remboursée réimprimée : autres règlements 180, pas 45", async () => {
    const result = await ticketFor({ sales: [{ ...SALE, status: "REFUNDED" }] }, shop(135), {
      history: [paid(180), shop(135), refundOf("pay_pos", 135, { notes: "Remboursement POS F-1" })],
      due: 180,
    });
    expect(result.lines).toEqual([["Règlement · Shampoing", 135, 1]]);
    expect(result.rows).toEqual([
      ["Encaissé (ce ticket)", 135],
      ["Remboursé sur ce paiement", 135],
      ["Autres règlements du RDV", 180],
    ]);
  });

  it("4 · paiement annulé puis refait : autres règlements 300, pas 200", async () => {
    const result = await ticketFor({ appointment: rdv(300) }, { amount: 100 }, {
      history: [paid(100), refundOf("pay_service", 100), paid(300, { id: "pay_b" })],
      due: 300,
    });
    expect(result.rows).toEqual([
      ["Encaissé (ce ticket)", 100],
      ["Remboursé sur ce paiement", 100],
      ["Autres règlements du RDV", 300],
    ]);
  });

  it("4 · prestation après produits remboursés : rien d'autre à annoncer", async () => {
    const result = await ticketFor({ sales: [{ ...SALE, status: "REFUNDED" }] }, {}, {
      history: [paid(180), shop(135), refundOf("pay_pos", 135, { notes: "Remboursement POS F-1" })],
      due: 180,
    });
    expect(result.total).toBe(180);
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 180]]);
  });

  it("4 · vente remboursée avec une seconde vente : pas les articles de l'autre", async () => {
    const second = {
      ...SALE,
      id: "sale_2",
      paymentId: "pay_pos_2",
      lines: [{ name: "Huile", quantity: 1, unitPrice: 200, lineTotal: 200 }],
    };
    const result = await ticketFor(
      { sales: [{ ...SALE, status: "REFUNDED" }, second] },
      shop(135),
      {
        history: [
          paid(180),
          shop(135),
          shop(200, { id: "pay_pos_2", serviceName: "Huile" }),
          refundOf("pay_pos", 135, { notes: "Remboursement POS F-1" }),
        ],
        due: 180,
      },
    );
    expect(result.lines).toEqual([["Règlement · Shampoing", 135, 1]]);
    expect(result.rows).toEqual([
      ["Encaissé (ce ticket)", 135],
      ["Remboursé sur ce paiement", 135],
      ["Autres règlements du RDV", 380],
    ]);
  });

  it("facture supérieure au prix, sans historique : total non confirmé", async () => {
    const result = await ticketFor(
      { appointment: appointment({ price: 150, amountDue: 180 }) },
      { amount: 100 },
    );
    expect(result.total).toBeUndefined();
  });

  // Un soin ajouté après la facture : l'écart avec le montant dû n'est pas une remise.
  const editedNotes = "Soins: Brushing + Manucure";

  it("soin ajouté après la facture : aucune remise inventée", async () => {
    const result = await ticketFor(
      { appointment: rdv(300, { amountDue: 180, notes: editedNotes }) },
      {},
      { history: [paid(180)], due: 180 },
    );
    expect(result.lines.filter(([name]) => String(name).startsWith("Remise"))).toEqual([]);
    expect(result.total).toBeUndefined();
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 180]]);
  });

  it("soin ajouté après la facture, sans historique : aucune remise inventée", async () => {
    const result = await ticketFor(
      { appointment: rdv(300, { amountDue: 180, notes: editedNotes }) },
      {},
    );
    expect(result.lines.filter(([name]) => String(name).startsWith("Remise"))).toEqual([]);
    expect(result.total).toBeUndefined();
  });

  it("Caisse, écart de facture sans promo : aucune remise inventée", async () => {
    const billable = [
      { id: "apt_1", serviceName: "Brushing + Manucure", price: 300, discount: 120, promotionCode: null },
    ];
    for (const account of [{ history: [paid(180)], due: 180 }, undefined]) {
      const result = await ticketFor({ appointment: null, billable }, {}, account);
      expect(result.lines.filter(([name]) => String(name).startsWith("Remise"))).toEqual([]);
      expect(result.total).toBeUndefined();
      expect(result.rows).toEqual([["Encaissé (ce ticket)", 180]]);
    }
  });

  // Cas 5.
  it("5 · promo + produits concordants : total et reste 260", async () => {
    const result = await ticketFor(
      {
        appointment: rdv(400, { amountDue: 360, discount: 40, promotionCode: "PROMO" }),
        sales: [SALE],
      },
      { amount: 100, kind: "DEPOSIT" },
      { history: [paid(100, { kind: "DEPOSIT" }), shop(135)], due: 360 },
    );
    expect(result.lines).toEqual([
      ["Brushing", 400, 1],
      ["Remise PROMO", -40, 1],
      ["Shampoing", 75, 2],
      ["Remise produits", -15, 1],
    ]);
    expect(result.totalLabel).toBe("Total");
    expect(result.total).toBe(495);
    expect(result.rows).toEqual([
      ["Encaissé (ce ticket)", 100],
      ["Autres règlements du RDV", 135],
      ["Reste à payer", 260],
    ]);
  });

  // Cas 6 et incertitudes voisines.
  it("6 · RDV annulé avec acompte : pas de total de 400", async () => {
    const result = await ticketFor(
      { appointment: rdv(400, { status: "CANCELLED" }) },
      { amount: 100, kind: "DEPOSIT" },
      { history: [paid(100, { kind: "DEPOSIT" })], due: 400 },
    );
    expect(result.totalLabel).toBe("Montant réglé");
    expect(result.total).toBe(100);
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 100]]);
  });

  it("historique indisponible : une promo non prouvée n'est pas déduite", async () => {
    const result = await ticketFor(
      { appointment: rdv(400, { discount: 40, promotionCode: "PROMO" }) },
      { amount: 360 },
    );
    expect(result.totalLabel).toBe("Total avant remise");
    expect(result.total).toBe(400);
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 360]]);
  });

  it("prix modifié après la facture : total non confirmé et pas de reste", async () => {
    const result = await ticketFor({ appointment: rdv(150) }, { amount: 100 }, {
      history: [paid(100)],
      due: 180,
    });
    expect(result.total).toBeUndefined();
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 100]]);
  });
});

describe("ticket de caisse — prix modifié après la facture", () => {
  const deposit = paid(100, { kind: "DEPOSIT" });
  const discounts = (lines: unknown[][]) =>
    lines.filter(([name]) => String(name).startsWith("Remise") && name !== "Remise produits");

  /** invoiced = montant dû du serveur ; price = prix actuel du rendez-vous. */
  function edited(
    invoiced: number,
    price: number,
    first: PaymentItem,
    patch: Record<string, unknown> = {},
    sales: Record<string, unknown>[] = [SALE],
  ) {
    return ticketFor(
      { appointment: appointment({ price, amountDue: invoiced, ...patch }), sales },
      first,
      { history: sales.length ? [first, shop(135)] : [first], due: invoiced },
    );
  }

  it.each([
    ["soin ajouté, acompte 100 : pas de reste 200 (serveur 80)", 180, 300, deposit],
    ["soin ajouté, 180 réglés : pas de reste 120 (serveur 0)", 180, 300, paid(180)],
    ["soin retiré, acompte 100 : pas de reste 80 (serveur 200)", 300, 180, deposit],
  ])("avec produits, %s", async (_label, invoiced, price, first) => {
    const result = await edited(invoiced, price, first);
    expect(discounts(result.lines)).toEqual([]);
    expect(result.total).toBeUndefined();
    expect(result.rows).toEqual([
      ["Encaissé (ce ticket)", first.amount],
      ["Autres règlements du RDV", 135],
    ]);
  });

  const promo = { discount: 40, promotionCode: "PROMO" };

  it.each([
    ["sans produits", [] as Record<string, unknown>[]],
    ["avec produits", [SALE] as Record<string, unknown>[]],
  ])("promo %s, facture 360 et prix 520 : aucune remise de 160", async (_label, sales) => {
    const result = await edited(360, 520, deposit, promo, sales);
    expect(discounts(result.lines)).toEqual([]);
    expect(result.total).toBeUndefined();
    expect(result.rows?.map(([label]) => label)).not.toContain("Reste à payer");
  });

  it("promo, prix modifié, historique indisponible : aucune remise de 160", async () => {
    const result = await ticketFor(
      { appointment: appointment({ price: 520, amountDue: 360, ...promo }) },
      deposit,
    );
    expect(discounts(result.lines)).toEqual([]);
    expect(result.total).toBeUndefined();
  });

  it("Caisse, facture 360 et prix 520 : écart non attribué à la promo, reste du serveur", async () => {
    // La liste d'encaissement calcule discount = prix - facture.
    const billable = [
      { id: "apt_1", serviceName: "Brushing", price: 520, discount: 160, promotionCode: "PROMO" },
    ];
    const result = await ticketFor({ appointment: null, billable }, deposit, {
      history: [deposit],
      due: 360,
    });
    expect(result.lines).toEqual([
      ["Brushing", 520, 1],
      ["Écart avec le montant dû", -160, 1],
    ]);
    expect(result.total).toBe(360);
    expect(result.rows).toEqual([
      ["Encaissé (ce ticket)", 100],
      ["Reste à payer", 260],
    ]);
  });

  it("nominal avec produits : reste égal à celui du serveur", async () => {
    const result = await edited(400, 400, deposit);
    expect(result.total).toBe(535);
    expect(result.rows).toEqual([
      ["Encaissé (ce ticket)", 100],
      ["Autres règlements du RDV", 135],
      ["Reste à payer", 300],
    ]);
  });

  it("reste du serveur différent du calcul du ticket : aucun reste affiché", async () => {
    const result = await ticketFor(
      { appointment: appointment({ price: 400, amountDue: 400 }) },
      deposit,
      { history: [deposit], due: 400, remaining: 250 },
    );
    expect(result.rows).toEqual([["Encaissé (ce ticket)", 100]]);
  });
});

describe("règlement boutique reconnu à ses notes", () => {
  it.each([
    ["Vente POS F-2026-001", true],
    ["Vente POS · avec service · Promo: ETE", true],
    ["Remboursement POS F-1", true],
    ["Pose ratée", false],
    ["Posée hier", false],
    ["Dépose gel", false],
  ])("%s", (notes, expected) => {
    expect(isPosPayment(payment({ notes }))).toBe(expected);
  });
});

