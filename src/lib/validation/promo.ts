import type {
  CreateGiftCardInput,
  CreatePromotionInput,
  PromotionStatus,
  PromotionType,
} from "@/types/promo";
import { PROMOTION_CREATABLE_TYPES } from "@/types/promo";
import {
  MONEY_MAX,
  isAbsent,
  readDate,
  readId,
  readMoney,
  readText,
} from "@/lib/validation/money";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function str(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t.length ? t : undefined;
}

function int(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : undefined;
  if (n === undefined || !Number.isFinite(n) || !Number.isInteger(n)) return undefined;
  return n;
}

export function parsePromotionListQuery(sp: URLSearchParams) {
  return {
    page: Math.max(1, Number(sp.get("page")) || 1),
    limit: Math.min(100, Math.max(1, Number(sp.get("limit")) || 40)),
    status: sp.get("status")?.trim() || null,
    search: (sp.get("search")?.trim() || "").slice(0, 100),
  };
}

const PROMOTION_STATUSES: PromotionStatus[] = ["DRAFT", "ACTIVE", "INACTIVE", "EXPIRED"];
const MAX_USES_LIMIT = 1_000_000;
/** Plafond technique d'une carte cadeau (MAD), pas une règle par rôle. */
export const GIFT_CARD_MAX_AMOUNT = 100_000;

export function isPromotionStatus(v: unknown): v is PromotionStatus {
  return typeof v === "string" && (PROMOTION_STATUSES as string[]).includes(v);
}

function boundedInt(v: unknown): { value?: number; invalid: boolean } {
  if (isAbsent(v)) return { invalid: false };
  const n = int(v);
  if (n === undefined || n < 1 || n > MAX_USES_LIMIT) return { invalid: true };
  return { value: n, invalid: false };
}

function optionalDate(v: unknown): { value?: string; invalid: boolean } {
  if (isAbsent(v)) return { invalid: false };
  const d = readDate(v);
  return d ? { value: String(v).trim(), invalid: false } : { invalid: true };
}

export function validateCreatePromotion(
  raw: Record<string, unknown>,
): { ok: true; data: CreatePromotionInput } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const name = readText(raw.name, 120);
  const type = str(raw.type) as PromotionType | undefined;
  if (!name) errors.push("name");
  if (!type || !PROMOTION_CREATABLE_TYPES.includes(type)) errors.push("type");

  const statusRaw = str(raw.status);
  if (statusRaw !== undefined && !isPromotionStatus(statusRaw)) errors.push("status");

  let value: number | undefined;
  if (!isAbsent(raw.value)) {
    value = readMoney(raw.value, { exclusiveMin: true, max: type === "PERCENTAGE" ? 100 : MONEY_MAX });
    if (value === undefined) errors.push("value");
  }
  let minAmount: number | undefined;
  if (!isAbsent(raw.minAmount)) {
    minAmount = readMoney(raw.minAmount);
    if (minAmount === undefined) errors.push("minAmount");
  }
  const maxUses = boundedInt(raw.maxUses);
  if (maxUses.invalid) errors.push("maxUses");
  const maxUsesPerCustomer = boundedInt(raw.maxUsesPerCustomer);
  if (maxUsesPerCustomer.invalid) errors.push("maxUsesPerCustomer");

  const startsAt = optionalDate(raw.startsAt);
  if (startsAt.invalid) errors.push("startsAt");
  const endsAt = optionalDate(raw.endsAt);
  if (endsAt.invalid) errors.push("endsAt");
  if (
    startsAt.value &&
    endsAt.value &&
    new Date(endsAt.value).getTime() < new Date(startsAt.value).getTime()
  ) {
    errors.push("endsAt");
  }

  const timeStart = str(raw.timeStart);
  const timeEnd = str(raw.timeEnd);
  if (timeStart !== undefined && !TIME_RE.test(timeStart)) errors.push("timeStart");
  if (timeEnd !== undefined && !TIME_RE.test(timeEnd)) errors.push("timeEnd");
  const weekdays = str(raw.weekdays);
  if (weekdays !== undefined && !/^[0-6](\s*,\s*[0-6]){0,6}$/.test(weekdays)) errors.push("weekdays");

  const serviceId = readId(raw.serviceId);
  if (serviceId.invalid) errors.push("serviceId");
  const customerId = readId(raw.customerId);
  if (customerId.invalid) errors.push("customerId");
  const code = str(raw.code);
  if (code !== undefined && code.length > 32) errors.push("code");

  if (errors.length || !name || !type) return { ok: false, errors };
  return {
    ok: true,
    data: {
      name,
      code: code?.toUpperCase(),
      type,
      status: (statusRaw as PromotionStatus | undefined) || "ACTIVE",
      value,
      serviceId: serviceId.value,
      category: readText(raw.category, 100),
      customerId: customerId.value,
      minAmount,
      maxUses: maxUses.value,
      maxUsesPerCustomer: maxUsesPerCustomer.value,
      startsAt: startsAt.value,
      endsAt: endsAt.value,
      timeStart,
      timeEnd,
      weekdays,
      description: readText(raw.description),
    },
  };
}

export function validateCreateGiftCard(
  raw: Record<string, unknown>,
): { ok: true; data: CreateGiftCardInput } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const amount = readMoney(raw.amount, { exclusiveMin: true, max: GIFT_CARD_MAX_AMOUNT });
  if (amount === undefined) errors.push("amount");
  const buyer = readId(raw.buyerCustomerId);
  if (buyer.invalid) errors.push("buyerCustomerId");
  const beneficiary = readId(raw.beneficiaryCustomerId);
  if (beneficiary.invalid) errors.push("beneficiaryCustomerId");
  const expiresAt = optionalDate(raw.expiresAt);
  if (expiresAt.invalid) errors.push("expiresAt");
  if (errors.length || amount === undefined) return { ok: false, errors };
  return {
    ok: true,
    data: {
      amount,
      buyerCustomerId: buyer.value,
      beneficiaryCustomerId: beneficiary.value,
      expiresAt: expiresAt.value,
      notes: readText(raw.notes),
    },
  };
}

export function parseGiftCardListQuery(sp: URLSearchParams) {
  return {
    page: Math.max(1, Number(sp.get("page")) || 1),
    limit: Math.min(200, Math.max(1, Number(sp.get("limit")) || 40)),
    status: sp.get("status")?.trim() || null,
    search: (sp.get("search")?.trim() || "").slice(0, 100),
  };
}
