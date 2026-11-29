import { soinLabelsFromNotes } from "@/components/agenda/service-notes";
import {
  isPosPayment,
  isUnpaidDue,
  type GroupedPaymentItem,
} from "@/components/finance/payment-helpers";
import type { listBillableAppointments } from "@/modules/finance/service";
import { listPosSalesApi } from "@/modules/pos/service";
import type { Appointment } from "@/types/appointment";
import type { PaymentItem } from "@/types/finance";
import type { PosSaleDetail } from "@/types/pos";

type PaymentServiceLine = {
  name: string;
  price: number | null;
};

type PaymentSoldProductLine = {
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

type PaymentUsedProductLine = {
  name: string;
  quantity: number;
};

/** Ce qui a été enregistré sur le rendez-vous : un seul prix pour tous les soins. */
type BilledAppointment = {
  /** agenda = fiche du rendez-vous ; billing = liste d'encaissement (rôles sans accès agenda). */
  source: "agenda" | "billing";
  serviceName: string;
  soinNames: string[];
  price: number;
  /** agenda : remise de la promotion liée ; billing : prix moins la dernière facture ou la promotion. */
  discount: number;
  /** Total de la dernière facture du RDV (agenda seulement). */
  amountDue: number | null;
  promotionLabel: string | null;
  status: string;
};

export type PaymentBreakdown = {
  services: PaymentServiceLine[];
  soldProducts: PaymentSoldProductLine[];
  usedProducts: PaymentUsedProductLine[];
  billing?: BilledAppointment | null;
  /** Ventes boutique (tous statuts) liées au paiement ou au RDV ; « unknown » si illisibles. */
  posSales?: "none" | "present" | "unknown";
};

function clean(value: string) {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function uniqueSales(sales: PosSaleDetail[]): PosSaleDetail[] {
  const seen = new Set<string>();
  return sales.filter((sale) => {
    if (seen.has(sale.id)) return false;
    seen.add(sale.id);
    return true;
  });
}

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { credentials: "include", cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/**
 * La fiche RDV exige l'accès agenda (refusé au rôle Caisse) : on se replie alors sur la
 * liste d'encaissement, accessible à tout rôle qui peut ouvrir un ticket.
 */
async function loadAppointment(appointmentId: string): Promise<BilledAppointment | null> {
  const id = encodeURIComponent(appointmentId);
  const apt = await fetchJson<Appointment>(`/api/appointments/${id}/`);
  if (apt && Number.isFinite(apt.price)) {
    return {
      source: "agenda",
      serviceName: apt.serviceName ?? "",
      soinNames: soinLabelsFromNotes(apt.notes),
      price: apt.price,
      discount: apt.discount ?? 0,
      amountDue: apt.amountDue ?? null,
      promotionLabel: apt.promotionCode || apt.promotionName || null,
      status: apt.status,
    };
  }

  const list = await fetchJson<{ data?: Awaited<ReturnType<typeof listBillableAppointments>> }>(
    `/api/payments/?billable=1&appointmentId=${id}`,
  );
  const row = list?.data?.find((item) => item.id === appointmentId);
  if (!row || !Number.isFinite(row.price)) return null;
  return {
    source: "billing",
    serviceName: row.serviceName ?? "",
    soinNames: [],
    price: row.price,
    discount: row.discount ?? 0,
    amountDue: null,
    promotionLabel: row.promotionCode || row.promotionName || null,
    status: row.status,
  };
}

/** Sert uniquement à détailler plusieurs soins ; ne fixe jamais le montant facturé. */
async function loadServiceCatalog(): Promise<{ name: string; price: number }[]> {
  const raw = await fetchJson<{ data?: { name: string; price?: number }[] }>(
    "/api/services/?agenda=1",
  );
  return (raw?.data ?? []).map((service) => ({
    name: service.name,
    price: Number(service.price) || 0,
  }));
}

function serviceLabel(name: string | null | undefined) {
  const value = name?.trim();
  return !value || value === "Service inconnu" ? "Prestation" : value;
}

/**
 * Prestations uniquement — jamais les noms de produits vendus.
 * Le montant vient du rendez-vous, jamais du tarif actuel du catalogue. Le détail par soin
 * n'est affiché que si les tarifs du catalogue retombent exactement sur ce montant ;
 * sinon une seule ligne regroupe les soins, sans inventer de répartition.
 */
function resolveServiceLines(
  payment: PaymentItem,
  appointment: BilledAppointment | null,
  catalog: { name: string; price: number }[],
  soldProductNames: Set<string>,
): PaymentServiceLine[] {
  if (!payment.appointmentId) return [];

  if (!appointment) {
    // Prix inconnu : le ticket affichera le montant réglé.
    return isPosPayment(payment)
      ? []
      : [{ name: serviceLabel(payment.serviceName), price: null }];
  }

  const catalogByName = new Map(catalog.map((service) => [clean(service.name), service]));
  let names = appointment.soinNames;
  if (appointment.source === "billing" && !catalogByName.has(clean(appointment.serviceName))) {
    names = appointment.serviceName
      .split(" + ")
      .map((name) => name.trim())
      .filter(Boolean);
  }
  names = names.filter((name) => !soldProductNames.has(clean(name)));
  if (names.length === 0) names = [serviceLabel(appointment.serviceName)];

  if (names.length === 1) return [{ name: names[0], price: appointment.price }];

  const lines = names.map((name) => ({
    name,
    price: catalogByName.get(clean(name))?.price ?? 0,
  }));
  const cents = lines.reduce((sum, line) => sum + Math.round(line.price * 100), 0);
  if (lines.every((line) => line.price > 0) && cents === Math.round(appointment.price * 100)) {
    return lines;
  }
  return [{ name: names.join(" + "), price: appointment.price }];
}

async function loadSoldProducts(payment: PaymentItem): Promise<{
  lines: PaymentSoldProductLine[];
  posSales: NonNullable<PaymentBreakdown["posSales"]>;
}> {
  const sales: PosSaleDetail[] = [];
  const grouped = payment as GroupedPaymentItem;
  let failed = false;

  try {
    if (payment.appointmentId) {
      const byApt = await listPosSalesApi({
        appointmentId: payment.appointmentId,
        limit: 30,
      });
      sales.push(...byApt.data);
    }

    const paymentIds = new Set<string>();
    if (!isUnpaidDue(payment)) {
      paymentIds.add(payment.id);
    }
    for (const id of grouped.groupIds ?? []) {
      if (!id.startsWith("due:")) paymentIds.add(id);
    }

    await Promise.all(
      [...paymentIds].map(async (paymentId) => {
        const byPay = await listPosSalesApi({ paymentId, limit: 10 });
        sales.push(...byPay.data);
      }),
    );
  } catch {
    failed = true;
  }

  const lines: PaymentSoldProductLine[] = [];
  for (const sale of uniqueSales(sales)) {
    if (sale.status !== "COMPLETED") continue;
    for (const line of sale.lines) {
      if (!line.name?.trim()) continue;
      lines.push({
        name: line.name,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        lineTotal: line.lineTotal,
      });
    }
  }
  // Une lecture partielle ne prouve rien : « unknown » prime sur les ventes déjà lues.
  return { lines, posSales: failed ? "unknown" : sales.length > 0 ? "present" : "none" };
}

export async function fetchPaymentBreakdown(
  payment: PaymentItem,
): Promise<PaymentBreakdown> {
  const appointment = payment.appointmentId
    ? await loadAppointment(payment.appointmentId)
    : null;
  const [catalog, sold] = await Promise.all([
    loadServiceCatalog(),
    loadSoldProducts(payment),
  ]);
  const soldProductNames = new Set(sold.lines.map((line) => clean(line.name)));

  return {
    services: resolveServiceLines(payment, appointment, catalog, soldProductNames),
    soldProducts: sold.lines,
    usedProducts: [],
    billing: appointment,
    posSales: sold.posSales,
  };
}

export function breakdownToTicketLines(breakdown: PaymentBreakdown): {
  name: string;
  price: number;
  quantity?: number;
  detail?: string;
}[] {
  const lines: {
    name: string;
    price: number;
    quantity?: number;
    detail?: string;
  }[] = [];

  for (const service of breakdown.services) {
    lines.push({
      name: service.name,
      price: service.price ?? 0,
      detail: "Prestation",
    });
  }

  for (const product of breakdown.soldProducts) {
    lines.push({
      name: product.name,
      // prix unitaire : le ticket multiplie déjà par quantity
      price: product.unitPrice,
      quantity: product.quantity,
      detail: "Produit vendu",
    });
  }

  return lines;
}
