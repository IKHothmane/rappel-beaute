import {
  breakdownToTicketLines,
  type PaymentBreakdown,
} from "@/components/finance/payment-breakdown";
import {
  formatPaymentDateTime,
  isPosPayment,
  signedPaymentAmount,
  type GroupedPaymentItem,
} from "@/components/finance/payment-helpers";
import type { BeautyTicket } from "@/components/tickets/TicketPrinterAnimation";
import { PAYMENT_KIND_LABEL, PAYMENT_METHOD_LABEL } from "@/modules/finance/service";
import type { AppointmentPaymentSummary, PaymentItem } from "@/types/finance";

/*
 * Règle de ce fichier : un montant incertain ne s'affiche pas. On préfère omettre une ligne
 * (total, autres règlements, reste) plutôt que d'en montrer une fausse. Le montant dû et le
 * reste du serveur (prestation seule, hors boutique) font foi : le ticket ne les contredit jamais.
 */

function round(value: number) {
  return Math.round(value * 100) / 100;
}

function sum<T>(items: T[], amount: (item: T) => number) {
  return round(items.reduce((total, item) => total + amount(item), 0));
}

/** Montant de ce ticket, signé : négatif pour un remboursement. */
function receivedAmount(payment: PaymentItem) {
  const parts = (payment as GroupedPaymentItem).groupParts;
  return parts?.length ? sum(parts, (part) => part.amount) : signedPaymentAmount(payment);
}

/**
 * Règlements enregistrés du RDV, rapportés aux paiements de ce ticket. `null` dès que
 * l'historique ne contient pas tous les identifiants du ticket.
 */
function readHistory(payment: PaymentItem, summary: AppointmentPaymentSummary | null) {
  if (!summary || summary.appointmentId !== payment.appointmentId) return null;
  const ids = new Set(
    ((payment as GroupedPaymentItem).groupIds ?? [payment.id]).filter(
      (id) => !id.startsWith("due:"),
    ),
  );
  if (![...ids].every((id) => summary.payments.some((item) => item.id === id))) return null;

  const done = summary.payments.filter((item) => item.status === "COMPLETED");
  const refunds = done.filter((item) => item.kind === "REFUND");
  const collected = done.filter((item) => item.kind !== "REFUND");
  const refundsElsewhere = refunds.filter((item) => !ids.has(item.parentPaymentId ?? ""));
  // Un remboursement impossible à rattacher rend le net des autres règlements incertain.
  const attributable = refundsElsewhere.every((item) =>
    collected.some((other) => other.id === item.parentPaymentId),
  );

  return {
    payments: summary.payments,
    /** Reste de la prestation calculé par le serveur. */
    remaining: summary.remaining,
    hasRefund: refunds.length > 0,
    collected: sum(collected, (item) => item.amount),
    /** Remboursé sur les paiements de ce ticket. */
    refundedHere: sum(
      refunds.filter((item) => ids.has(item.parentPaymentId ?? "")),
      (item) => item.amount,
    ),
    /** Net des autres paiements du RDV. */
    others: attributable
      ? round(
          sum(
            collected.filter((item) => !ids.has(item.id)),
            (item) => item.amount,
          ) - sum(refundsElsewhere, (item) => item.amount),
        )
      : null,
    /** Net des ventes boutique d'après les règlements (remboursements compris). */
    shopNet: sum(done.filter(isPosPayment), signedPaymentAmount),
    /** Part boutique de ce ticket. */
    shopHere: sum(
      collected.filter((item) => ids.has(item.id) && isPosPayment(item)),
      (item) => item.amount,
    ),
  };
}

export function buildPaymentTicket({
  payment,
  breakdown,
  orgName,
  summary,
}: {
  payment: PaymentItem;
  breakdown: PaymentBreakdown | null;
  orgName: string;
  summary: AppointmentPaymentSummary | null;
}): BeautyTicket {
  const received = receivedAmount(payment);
  const isRefund = payment.kind === "REFUND" || received < 0;
  const history = readHistory(payment, summary);
  const billing = breakdown?.billing ?? null;
  const products = breakdown?.soldProducts ?? [];
  const productsTotal = sum(products, (line) => line.lineTotal);
  // Montant dû de la prestation selon le serveur (facture, sinon promotion), hors boutique.
  const serverDue =
    summary && summary.appointmentId === payment.appointmentId ? summary.price : null;

  // Ventes illisibles : seul un historique complet sans règlement boutique prouve leur absence.
  const shopUnproven =
    breakdown?.posSales === "unknown" &&
    (!history || history.payments.some(isPosPayment) || isPosPayment(payment));

  const priced =
    breakdown != null &&
    breakdown.services.length + products.length > 0 &&
    breakdown.services.every((line) => line.price != null);

  // Remise de la prestation ; null = impossible à établir.
  let discount: number | null = 0;
  let priceContradicted = false;
  if (billing) {
    const hasPromo =
      Boolean(billing.promotionLabel) || (billing.source === "agenda" && billing.discount > 0);
    const due = serverDue ?? billing.amountDue;
    // Sans montant dû (rôle Caisse sans résumé), l'écart est celui de la liste d'encaissement.
    const gap = due != null ? round(billing.price - due) : billing.discount;
    if (shopUnproven) {
      discount = hasPromo ? null : 0;
    } else if (Math.abs(gap) < 0.01) {
      // Sans résumé, la fiche ne déduit pas une promotion non facturée : remise indéterminée.
      discount = serverDue == null && hasPromo && billing.discount > 0 ? null : 0;
    } else if (hasPromo && gap > 0 && Math.abs(gap - billing.discount) < 0.01) {
      discount = gap;
    } else {
      // L'écart ne s'explique pas par la promotion : prix modifié après la facture.
      priceContradicted = true;
    }
  }

  let lines: BeautyTicket["lines"] = [];
  let complete = false;

  const usable =
    priced &&
    !isRefund &&
    billing?.status !== "CANCELLED" &&
    billing?.status !== "NO_SHOW" &&
    // Un paiement boutique dont les articles manquent (vente remboursée ou illisible).
    !(history && history.shopHere > 0 && history.refundedHere > 0) &&
    (history ? history.shopHere : isPosPayment(payment) ? received : 0) <= productsTotal + 0.009;

  if (usable) {
    lines = breakdownToTicketLines(breakdown);
    if (breakdown.services.length > 0 && discount != null && discount > 0) {
      const label = billing?.promotionLabel;
      // La liste d'encaissement donne « prix - facture » : impossible d'y reconnaître la promotion.
      const name =
        billing?.source === "billing"
          ? "Écart avec le montant dû"
          : label
            ? `Remise ${label}`
            : "Remise";
      lines.splice(breakdown.services.length, 0, { name, price: -discount });
    }
    const productDiscount = round(
      sum(products, (line) => line.unitPrice * line.quantity) - productsTotal,
    );
    if (productDiscount > 0) {
      lines.push({ name: "Remise produits", price: -productDiscount });
    }
    // Les lignes doivent couvrir ce qui a été encaissé sur ce ticket.
    complete = received <= sum(lines, (line) => line.price * (line.quantity ?? 1)) + 0.009;
  }

  if (!complete) {
    // On n'affiche que le montant du règlement, nommé comme tel.
    const kind = isRefund ? "Remboursement" : "Règlement";
    lines = [
      {
        name: payment.serviceName ? `${kind} · ${payment.serviceName}` : kind,
        price: Math.abs(received),
        detail: "Règlement",
      },
    ];
  }

  const totalConfirmed = !complete || (!shopUnproven && !priceContradicted);
  const total = totalConfirmed
    ? sum(lines, (line) => line.price * (line.quantity ?? 1))
    : undefined;
  const discountOmitted = complete && discount == null;

  const rows: NonNullable<BeautyTicket["summary"]> = [
    {
      label: isRefund ? "Remboursé (ce ticket)" : "Encaissé (ce ticket)",
      amount: Math.abs(received),
    },
  ];

  if (history && !isRefund) {
    if (history.refundedHere > 0) {
      rows.push({ label: "Remboursé sur ce paiement", amount: history.refundedHere });
    }
    // Les articles listés doivent correspondre aux ventes réglées, sinon le compte est faux.
    const shopMatches = !shopUnproven && Math.abs(history.shopNet - productsTotal) < 0.01;
    if (shopMatches && history.others != null && history.others > 0) {
      rows.push({ label: "Autres règlements du RDV", amount: history.others });
    }
    if (
      shopMatches &&
      complete &&
      billing &&
      total != null &&
      !discountOmitted &&
      !history.hasRefund &&
      history.remaining > 0 &&
      // Le reste vient du serveur, et seulement si les montants du ticket retombent dessus.
      Math.abs(total - history.collected - history.remaining) < 0.01
    ) {
      rows.push({ label: "Reste à payer", amount: history.remaining });
    }
  }

  return {
    instituteName: orgName || "Institut",
    ticketNumber: payment.ticketNumber?.trim() || `RB-${payment.id.slice(-8).toUpperCase()}`,
    date: formatPaymentDateTime(payment.paidAt),
    clientName: payment.customerName ?? "Cliente",
    paymentMethod: `${PAYMENT_KIND_LABEL[payment.kind]} · ${PAYMENT_METHOD_LABEL[payment.method]}`,
    lines,
    total,
    totalLabel: !complete
      ? isRefund
        ? "Montant remboursé"
        : "Montant réglé"
      : discountOmitted && total != null
        ? "Total avant remise"
        : "Total",
    summary: rows,
    currency: "DH",
  };
}
