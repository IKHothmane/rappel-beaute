import type {
  CloseCashInput,
  CreatePaymentsInput,
  ManualCashTxnInput,
  OpenCashInput,
  PaymentKind,
  PaymentMethod,
  RefundPaymentInput,
} from "@/types/finance";
import { isPaymentMethod, isSelectablePaymentMethod } from "@/types/finance";
import {
  ID_MAX_LENGTH,
  KEY_MAX_LENGTH,
  readId,
  readMoney,
  readText,
} from "@/lib/validation/money";

const MAX_PAYMENT_ITEMS = 20;

function str(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t.length ? t : undefined;
}

function method(v: unknown): PaymentMethod | undefined {
  const s = str(v);
  return s && isPaymentMethod(s) ? s : undefined;
}

export function validateOpenCash(
  raw: Record<string, unknown>,
): { ok: true; data: OpenCashInput } | { ok: false; errors: string[] } {
  const openingFloat = readMoney(raw.openingFloat);
  if (openingFloat === undefined) {
    return { ok: false, errors: ["openingFloat"] };
  }
  return { ok: true, data: { openingFloat, notes: readText(raw.notes) } };
}

export function validateCloseCash(
  raw: Record<string, unknown>,
): { ok: true; data: CloseCashInput } | { ok: false; errors: string[] } {
  const countedAmount = readMoney(raw.countedAmount);
  // Le motif est facultatif quand le comptage correspond au solde attendu ; il reste obligatoire en cas
  // d'écart, ce que seule la base peut trancher (solde calculé sous verrou) : voir closeCashRegister.
  const reason = readText(raw.reason);
  if (countedAmount === undefined) return { ok: false, errors: ["countedAmount"] };
  return { ok: true, data: { countedAmount, reason } };
}

export function validateManualCashTxn(
  raw: Record<string, unknown>,
): { ok: true; data: ManualCashTxnInput } | { ok: false; errors: string[] } {
  const type = str(raw.type);
  const amount = readMoney(raw.amount, { exclusiveMin: true });
  const reason = readText(raw.reason);
  const key = readId(raw.idempotencyKey, KEY_MAX_LENGTH);
  const errors: string[] = [];
  if (type !== "CASH_OUT" && type !== "CASH_IN") errors.push("type");
  if (amount === undefined) errors.push("amount");
  if (!reason) errors.push("reason");
  if (key.invalid) errors.push("idempotencyKey");
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    data: {
      type: type as "CASH_OUT" | "CASH_IN",
      amount: amount!,
      reason: reason!,
      idempotencyKey: key.value,
    },
  };
}

export function validateCreatePayments(
  raw: Record<string, unknown>,
): { ok: true; data: CreatePaymentsInput } | { ok: false; errors: string[] } {
  const appointmentId = readId(raw.appointmentId, ID_MAX_LENGTH).value;
  if (!appointmentId) return { ok: false, errors: ["appointmentId"] };
  const key = readId(raw.idempotencyKey, KEY_MAX_LENGTH);
  if (key.invalid) return { ok: false, errors: ["idempotencyKey"] };
  if (!Array.isArray(raw.items) || raw.items.length === 0 || raw.items.length > MAX_PAYMENT_ITEMS) {
    return { ok: false, errors: ["items"] };
  }

  const items: CreatePaymentsInput["items"] = [];
  for (const row of raw.items) {
    if (!row || typeof row !== "object") return { ok: false, errors: ["items"] };
    const r = row as Record<string, unknown>;
    const amount = readMoney(r.amount, { exclusiveMin: true });
    const m = method(r.method);
    const kindRaw = str(r.kind);
    const kind =
      kindRaw === "DEPOSIT" || kindRaw === "PAYMENT" || kindRaw === "REFUND"
        ? (kindRaw as PaymentKind)
        : "PAYMENT";
    if (amount === undefined || !m) return { ok: false, errors: ["items"] };
    if (!isSelectablePaymentMethod(m)) return { ok: false, errors: ["items"] };
    if (kind === "REFUND") return { ok: false, errors: ["items"] };
    items.push({
      amount,
      method: m,
      kind,
      giftCardId: str(r.giftCardId)?.slice(0, ID_MAX_LENGTH),
      giftCardCode: str(r.giftCardCode)?.slice(0, 64),
    });
  }

  return {
    ok: true,
    data: {
      appointmentId,
      items,
      notes: readText(raw.notes),
      idempotencyKey: key.value,
    },
  };
}

export function validateRefund(
  raw: Record<string, unknown>,
): { ok: true; data: RefundPaymentInput } | { ok: false; errors: string[] } {
  const amount = readMoney(raw.amount, { exclusiveMin: true });
  const m = method(raw.method);
  const key = readId(raw.idempotencyKey, KEY_MAX_LENGTH);
  const errors: string[] = [];
  if (amount === undefined) errors.push("amount");
  if (!m) errors.push("method");
  if (key.invalid) errors.push("idempotencyKey");
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    data: {
      amount: amount!,
      method: m!,
      reason: readText(raw.reason),
      idempotencyKey: key.value,
    },
  };
}
