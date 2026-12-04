import type { InvoiceStatus, VoidInvoiceInput } from "@/types/invoice";
import { INVOICE_STATUSES } from "@/types/invoice";
import { ID_MAX_LENGTH, isAbsent, readId, readMoney, readText } from "@/lib/validation/money";

const DATE_BOUND = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/** Borne de date ISO (AAAA-MM-JJ ou horodatage) : null si absente, undefined si invalide. */
function dateBound(raw: string | null): string | null | undefined {
  const value = raw?.trim();
  if (!value) return null;
  if (!DATE_BOUND.test(value) || Number.isNaN(new Date(value).getTime())) return undefined;
  return value;
}

export function parseInvoiceListQuery(sp: URLSearchParams) {
  const status = sp.get("status");
  const from = dateBound(sp.get("from"));
  const to = dateBound(sp.get("to"));
  return {
    /** true : une borne de date est illisible (la route répond 400 au lieu d'une erreur SQL). */
    invalidDate: from === undefined || to === undefined,
    page: Math.max(1, Number(sp.get("page")) || 1),
    limit: Math.min(100, Math.max(1, Number(sp.get("limit")) || 30)),
    search: sp.get("search")?.trim() || "",
    customerId: sp.get("customerId")?.trim() || null,
    status:
      status && INVOICE_STATUSES.includes(status as InvoiceStatus)
        ? (status as InvoiceStatus)
        : null,
    method: sp.get("method")?.trim() || null,
    from: from ?? null,
    to: to ?? null,
  };
}

export function validateCreateFromAppointment(raw: Record<string, unknown>) {
  const appointmentId = readId(raw.appointmentId, ID_MAX_LENGTH).value;
  if (!appointmentId) return { ok: false as const, errors: ["appointmentId"] };
  // Remise manuelle : montant fini, positif ou nul, arrondi à 2 décimales et plafonné.
  const discountTotal = isAbsent(raw.discountTotal) ? undefined : readMoney(raw.discountTotal);
  if (!isAbsent(raw.discountTotal) && discountTotal === undefined) {
    return { ok: false as const, errors: ["discountTotal"] };
  }
  return {
    ok: true as const,
    data: {
      appointmentId,
      discountTotal,
      notes: readText(raw.notes),
      issue: raw.issue !== false,
    },
  };
}

export function validateVoidInvoice(
  raw: Record<string, unknown>,
): { ok: true; data: VoidInvoiceInput } | { ok: false; errors: string[] } {
  const reason = readText(raw.reason);
  if (!reason) return { ok: false, errors: ["reason"] };
  return { ok: true, data: { reason } };
}
