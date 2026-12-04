import type { AppointmentSource, AppointmentStatus } from "@/types/appointment";
import {
  ID_MAX_LENGTH,
  isAbsent,
  readDate,
  readId,
  readMoney,
} from "@/lib/validation/money";

const STATUSES: AppointmentStatus[] = [
  "PENDING",
  "CONFIRMED",
  "ARRIVED",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
  "NO_SHOW",
];
const SOURCES: AppointmentSource[] = ["MANUAL", "ONLINE_BOOKING", "PHONE", "WHATSAPP"];

/** Notes d'un rendez-vous : lignes structurées (soins, extras, consommations) + texte libre. */
const NOTES_MAX_LENGTH = 4000;
const PROMO_CODE_MAX_LENGTH = 32;
/** Un rendez-vous ne dure pas plus de 24 h. */
const MAX_DURATION_MS = 24 * 3600 * 1000;

export type AppointmentWriteBody = {
  customerId?: string;
  serviceId?: string;
  /** null ou chaîne vide : retire l'employée. */
  staffId?: string | null;
  /** null : retire la ressource. */
  resourceId?: string | null;
  startAt?: string;
  endAt?: string;
  price?: number;
  deposit?: number;
  notes?: string;
  source?: AppointmentSource;
  status?: AppointmentStatus;
  promotionId?: string | null;
  promotionCode?: string;
};

type Result<T> = { ok: true; data: T } | { ok: false; errors: string[] };

function parse(raw: Record<string, unknown>, mode: "create" | "update"): Result<AppointmentWriteBody> {
  const errors: string[] = [];
  const data: AppointmentWriteBody = {};
  const required = mode === "create";

  const id = (key: "customerId" | "serviceId") => {
    const r = readId(raw[key]);
    if (r.invalid || (required && !r.value)) errors.push(key);
    else if (r.value) data[key] = r.value;
  };
  id("customerId");
  id("serviceId");

  // Valeurs nulles acceptées : staffId/resourceId « retirés » (la grille déplace un rendez-vous sans employée).
  if (raw.staffId !== undefined) {
    if (raw.staffId === null || raw.staffId === "") data.staffId = null;
    else {
      const r = readId(raw.staffId);
      if (r.invalid || !r.value) errors.push("staffId");
      else data.staffId = r.value;
    }
  }
  if (raw.resourceId !== undefined) {
    if (raw.resourceId === null || raw.resourceId === "") data.resourceId = null;
    else {
      const r = readId(raw.resourceId);
      if (r.invalid || !r.value) errors.push("resourceId");
      else data.resourceId = r.value;
    }
  }

  const start = isAbsent(raw.startAt) ? undefined : readDate(raw.startAt);
  const end = isAbsent(raw.endAt) ? undefined : readDate(raw.endAt);
  if ((!isAbsent(raw.startAt) && !start) || (required && !start)) errors.push("startAt");
  if ((!isAbsent(raw.endAt) && !end) || (required && !end)) errors.push("endAt");
  if (start) data.startAt = String(raw.startAt).trim();
  if (end) data.endAt = String(raw.endAt).trim();
  if (start && end) {
    const span = end.getTime() - start.getTime();
    if (span <= 0 || span > MAX_DURATION_MS) errors.push("endAt");
  }

  // Le prix reste facultatif : sans droit de tarification, ou sans valeur, le serveur applique le catalogue.
  if (!isAbsent(raw.price)) {
    const price = readMoney(raw.price);
    if (price === undefined) errors.push("price");
    else data.price = price;
  }
  if (!isAbsent(raw.deposit)) {
    const deposit = readMoney(raw.deposit);
    if (deposit === undefined) errors.push("deposit");
    else data.deposit = deposit;
  }

  if (raw.notes !== undefined && raw.notes !== null) {
    if (typeof raw.notes !== "string" || raw.notes.length > NOTES_MAX_LENGTH) errors.push("notes");
    else data.notes = raw.notes;
  } else if (raw.notes === null && mode === "update") {
    data.notes = "";
  }

  if (!isAbsent(raw.source)) {
    if (typeof raw.source === "string" && (SOURCES as string[]).includes(raw.source)) {
      data.source = raw.source as AppointmentSource;
    } else errors.push("source");
  }

  if (!isAbsent(raw.promotionCode)) {
    if (typeof raw.promotionCode !== "string" || raw.promotionCode.length > PROMO_CODE_MAX_LENGTH) {
      errors.push("promotionCode");
    } else data.promotionCode = raw.promotionCode;
  }

  if (mode === "update") {
    if (!isAbsent(raw.status)) {
      if (typeof raw.status === "string" && (STATUSES as string[]).includes(raw.status)) {
        data.status = raw.status as AppointmentStatus;
      } else errors.push("status");
    }
    if (raw.promotionId !== undefined) {
      if (raw.promotionId === null || raw.promotionId === "") data.promotionId = null;
      else {
        const r = readId(raw.promotionId, ID_MAX_LENGTH);
        if (r.invalid || !r.value) errors.push("promotionId");
        else data.promotionId = r.value;
      }
    }
  }

  if (errors.length) return { ok: false, errors: [...new Set(errors)] };
  return { ok: true, data };
}

/**
 * Un rôle sans droit de tarification peut-il appliquer ce PATCH ? Faux (403) seulement si prix, acompte ou
 * promotion changent. Un prix qui change avec la prestation reste accepté quand il égale le total du
 * catalogue (`catalogPrice`, calculé côté serveur pour la prestation et les notes du PATCH).
 */
export function pricingPatchForbidden(
  body: { price?: number; deposit?: number; promotionId?: string | null },
  existing: { price: number; deposit?: number | null; promotionId?: string | null },
  catalogPrice: number,
): boolean {
  if (body.price !== undefined && Math.abs(body.price - existing.price) > 0.004) {
    if (Math.abs(body.price - catalogPrice) > 0.004) return true;
  }
  if (body.deposit !== undefined && Math.abs(body.deposit - (existing.deposit ?? 0)) > 0.004) return true;
  if (body.promotionId !== undefined && (body.promotionId ?? null) !== (existing.promotionId ?? null)) return true;
  return false;
}

/** Corps de POST /api/appointments : champs inconnus ignorés, types et bornes vérifiés. */
export function validateCreateAppointmentBody(raw: Record<string, unknown>): Result<AppointmentWriteBody> {
  const parsed = parse(raw, "create");
  if (!parsed.ok) return parsed;
  // La création ne fixe jamais un statut ni une promotion par identifiant.
  delete parsed.data.status;
  delete parsed.data.promotionId;
  return parsed;
}

/** Corps de PATCH /api/appointments/:id : champs inconnus ignorés, types et bornes vérifiés. */
export function validateUpdateAppointmentBody(raw: Record<string, unknown>): Result<AppointmentWriteBody> {
  return parse(raw, "update");
}
