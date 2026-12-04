import type { PublicBookingInput, PublicProductOrderInput } from "@/types/public-booking";
import { localPhoneDigits, limitPhoneDigits, PHONE_MAX_DIGITS } from "@/lib/validation/customer";

/** Longueurs maximales des champs texte saisis par une cliente. */
export const PUBLIC_FIELD_MAX = {
  firstName: 80,
  lastName: 80,
  email: 120,
  notes: 500,
} as const;

/** Plafond d'un identifiant de référence (service, employée) et d'un téléphone saisi avant normalisation. */
const REF_MAX = 100;
const PHONE_RAW_MAX = 40;

function str(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t.length ? t : undefined;
}

function isoDate(v: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function timeHm(v: string): boolean {
  return /^\d{2}:\d{2}$/.test(v);
}

const FORBIDDEN_KEYS = new Set([
  "organizationId",
  "price",
  "duration",
  "durationMin",
  "endAt",
  "startAt",
  "commission",
]);

export function parsePublicBookingBody(
  body: unknown,
): { ok: true; data: PublicBookingInput } | { ok: false; error: string } {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Corps de requête invalide." };
  }

  if (Array.isArray(body)) return { ok: false, error: "Corps de requête invalide." };

  const raw = body as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) {
      return { ok: false, error: `Paramètre interdit : ${key}.` };
    }
  }

  const serviceId = str(raw.serviceId);
  const date = str(raw.date);
  const time = str(raw.time);
  if (!serviceId || serviceId.length > REF_MAX) return { ok: false, error: "Service requis." };
  if (!date || !isoDate(date)) return { ok: false, error: "Date invalide." };
  if (!time || !timeHm(time)) return { ok: false, error: "Heure invalide." };

  const customerRaw = raw.customer;
  if (!customerRaw || typeof customerRaw !== "object") {
    return { ok: false, error: "Informations cliente requises." };
  }
  const c = customerRaw as Record<string, unknown>;
  const firstName = str(c.firstName);
  const lastName = str(c.lastName);
  if (c.phone != null && typeof c.phone !== "string" && typeof c.phone !== "number") {
    return { ok: false, error: "Téléphone invalide." };
  }
  const phoneRaw = String(c.phone ?? "");
  if (phoneRaw.length > PHONE_RAW_MAX) return { ok: false, error: "Téléphone invalide." };
  const phone = limitPhoneDigits(phoneRaw);
  if (!firstName) return { ok: false, error: "Prénom requis." };
  if (!lastName) return { ok: false, error: "Nom requis." };
  if (firstName.length > PUBLIC_FIELD_MAX.firstName) {
    return { ok: false, error: `Le prénom ne doit pas dépasser ${PUBLIC_FIELD_MAX.firstName} caractères.` };
  }
  if (lastName.length > PUBLIC_FIELD_MAX.lastName) {
    return { ok: false, error: `Le nom ne doit pas dépasser ${PUBLIC_FIELD_MAX.lastName} caractères.` };
  }
  if (localPhoneDigits(phoneRaw).length > PHONE_MAX_DIGITS) {
    return { ok: false, error: "Le téléphone ne doit pas dépasser 10 chiffres." };
  }
  if (phone.length < 8) return { ok: false, error: "Téléphone invalide." };

  if (c.email != null && typeof c.email !== "string") return { ok: false, error: "E-mail invalide." };
  const email = str(c.email);
  if (email && (email.length > PUBLIC_FIELD_MAX.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return { ok: false, error: "E-mail invalide." };
  }

  if (raw.notes != null && typeof raw.notes !== "string") return { ok: false, error: "Note invalide." };
  const notes = str(raw.notes);
  if (notes && notes.length > PUBLIC_FIELD_MAX.notes) {
    return { ok: false, error: `La note ne doit pas dépasser ${PUBLIC_FIELD_MAX.notes} caractères.` };
  }

  const staffIdRaw = str(raw.staffId);
  if (staffIdRaw && staffIdRaw.length > REF_MAX) return { ok: false, error: "Employée invalide." };
  const staffId =
    staffIdRaw === "any" || staffIdRaw === "" ? null : staffIdRaw ?? null;

  return {
    ok: true,
    data: {
      serviceId,
      staffId,
      date,
      time,
      customer: {
        firstName,
        lastName,
        phone,
        email: email ?? null,
        marketingOptIn: c.marketingOptIn === true,
      },
      notes: notes ?? null,
      attributionSource: str(raw.attributionSource)?.slice(0, 40) ?? null,
    },
  };
}

/** Valide la forme et les longueurs d'une commande boutique publique (le métier est revérifié côté service). */
export function parsePublicProductOrderBody(
  body: unknown,
): { ok: true; data: PublicProductOrderInput } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Requête invalide." };
  }
  const raw = body as Record<string, unknown>;
  if (!Array.isArray(raw.lines) || raw.lines.length === 0) return { ok: false, error: "Panier vide." };
  if (raw.lines.length > 50) return { ok: false, error: "Trop de produits dans la demande." };
  const lines: PublicProductOrderInput["lines"] = [];
  for (const line of raw.lines) {
    if (!line || typeof line !== "object" || Array.isArray(line)) {
      return { ok: false, error: "Quantité invalide." };
    }
    const { productId, quantity } = line as Record<string, unknown>;
    if (typeof productId !== "string" || !productId || productId.length > REF_MAX) {
      return { ok: false, error: "Quantité invalide." };
    }
    if (typeof quantity !== "number" && typeof quantity !== "string") {
      return { ok: false, error: "Quantité invalide." };
    }
    lines.push({ productId, quantity: Number(quantity) });
  }

  const customer = raw.customer;
  if (!customer || typeof customer !== "object" || Array.isArray(customer)) {
    return { ok: false, error: "Nom et prénom requis." };
  }
  const c = customer as Record<string, unknown>;
  const firstName = str(c.firstName);
  const lastName = str(c.lastName);
  if (!firstName || !lastName) return { ok: false, error: "Nom et prénom requis." };
  if (firstName.length > PUBLIC_FIELD_MAX.firstName || lastName.length > PUBLIC_FIELD_MAX.lastName) {
    return { ok: false, error: "Nom et prénom : 80 caractères maximum." };
  }
  if (typeof c.phone !== "string" && typeof c.phone !== "number") return { ok: false, error: "Téléphone invalide." };
  const phone = String(c.phone).trim();
  if (phone.length > PHONE_RAW_MAX) return { ok: false, error: "Téléphone invalide." };
  if (c.email != null && typeof c.email !== "string") return { ok: false, error: "E-mail invalide." };
  const email = str(c.email);
  if (email && (email.length > PUBLIC_FIELD_MAX.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return { ok: false, error: "E-mail invalide." };
  }
  if (raw.notes != null && typeof raw.notes !== "string") return { ok: false, error: "Note invalide." };
  const notes = str(raw.notes);
  if (notes && notes.length > PUBLIC_FIELD_MAX.notes) {
    return { ok: false, error: `La note ne doit pas dépasser ${PUBLIC_FIELD_MAX.notes} caractères.` };
  }

  return {
    ok: true,
    data: {
      lines,
      customer: { firstName, lastName, phone, email: email ?? null, marketingOptIn: c.marketingOptIn === true },
      notes: notes ?? null,
    },
  };
}

export { getClientIp as clientIp } from "@/lib/http/client-ip";
