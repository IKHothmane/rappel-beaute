import { randomBytes } from "crypto";
import type { PoolClient } from "pg";
import { promotionDiscount, shopInvoiceSql, shopPaymentSql } from "@/lib/db/appointments";
import { writeAuditLog } from "@/lib/db/audit";
import { pool } from "@/lib/db/pool";
import { canCreateRefund, type AppRole } from "@/lib/rbac";
import type {
  AppointmentPaymentSummary,
  CashRegisterState,
  CashSessionSummary,
  CashTxnItem,
  CashTxnType,
  ClosedSessionPreview,
  CloseCashInput,
  CreatePaymentsInput,
  ManualCashTxnInput,
  OpenCashInput,
  PaymentItem,
  PaymentKind,
  PaymentMethod,
  RefundPaymentInput,
} from "@/types/finance";

function newId(prefix: string) {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: string }).code === "23505"
  );
}

function mapPaymentRow(r: Record<string, unknown>): PaymentItem {
  const fromCustomer =
    r.customerFirst || r.customerLast
      ? `${r.customerFirst ?? ""} ${r.customerLast ?? ""}`.trim()
      : "";
  const fromInvoice = String(r.invoiceCustomerName ?? "").trim();
  return {
    id: String(r.id),
    appointmentId: (r.appointmentId as string) ?? null,
    customerId: (r.customerId as string) ?? null,
    customerName: fromCustomer || fromInvoice || null,
    customerPhone: (r.customerPhone as string) ?? (r.invoiceCustomerPhone as string) ?? null,
    serviceName: (r.serviceName as string) ?? null,
    amount: parseFloat(String(r.amount)) || 0,
    method: r.method as PaymentMethod,
    kind: r.kind as PaymentKind,
    status: r.status as PaymentItem["status"],
    parentPaymentId: (r.parentPaymentId as string) ?? null,
    giftCardId: (r.giftCardId as string) ?? null,
    ticketNumber: (r.ticketNumber as string) ?? null,
    notes: (r.notes as string) ?? null,
    userId: (r.userId as string) ?? null,
    userName:
      r.userFirst || r.userLast
        ? `${r.userFirst ?? ""} ${r.userLast ?? ""}`.trim()
        : null,
    paidAt: new Date(r.paidAt as Date).toISOString(),
    createdAt: new Date(r.createdAt as Date).toISOString(),
  };
}

export type PaymentTicket = {
  /** Libellé affiché JJ/MM-NNN (sans année). */
  ticketNumber: string;
  /** Jour calendaire (YYYY-MM-DD, Africa/Casablanca) : l'année qui manque au libellé. */
  ticketDay: string;
};

/**
 * Numéro de passage journalier JJ/MM-NNN (fuseau Africa/Casablanca) et son jour calendaire.
 * L'unicité en base porte sur (organizationId, ticketDay, ticketNumber) : le libellé seul se
 * répète chaque année. À appeler dans la transaction qui insère le Payment.
 */
export async function nextPaymentTicket(
  organizationId: string,
  client: PoolClient,
): Promise<PaymentTicket> {
  const { rows: dayRows } = await client.query<{ dayKey: string; dayLabel: string }>(
    `SELECT
       to_char((NOW() AT TIME ZONE 'Africa/Casablanca'), 'YYYY-MM-DD') AS "dayKey",
       to_char((NOW() AT TIME ZONE 'Africa/Casablanca'), 'DD/MM') AS "dayLabel"`,
  );
  const dayKey = dayRows[0]?.dayKey ?? new Date().toISOString().slice(0, 10);
  const dayLabel =
    dayRows[0]?.dayLabel ??
    new Date().toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });

  await client.query(
    `INSERT INTO "PaymentTicketSequence" ("organizationId", "dayKey", "lastValue", "updatedAt")
     VALUES ($1, $2, 0, NOW())
     ON CONFLICT ("organizationId", "dayKey") DO NOTHING`,
    [organizationId, dayKey],
  );
  const { rows } = await client.query<{ lastValue: number }>(
    `UPDATE "PaymentTicketSequence"
     SET "lastValue" = "lastValue" + 1, "updatedAt" = NOW()
     WHERE "organizationId" = $1 AND "dayKey" = $2
     RETURNING "lastValue"`,
    [organizationId, dayKey],
  );
  const seq = rows[0]?.lastValue ?? 1;
  return { ticketNumber: `${dayLabel}-${String(seq).padStart(3, "0")}`, ticketDay: dayKey };
}

/** Libellé seul. Préférer nextPaymentTicket, qui fournit aussi ticketDay à écrire avec le Payment. */
export async function nextPaymentTicketNumber(
  organizationId: string,
  client: PoolClient,
): Promise<string> {
  return (await nextPaymentTicket(organizationId, client)).ticketNumber;
}

function mapCashTxn(r: Record<string, unknown>): CashTxnItem {
  return {
    id: String(r.id),
    sessionId: String(r.sessionId),
    type: r.type as CashTxnType,
    amount: parseFloat(String(r.amount)) || 0,
    method: (r.method as PaymentMethod) ?? null,
    reason: (r.reason as string) ?? null,
    paymentId: (r.paymentId as string) ?? null,
    userId: (r.userId as string) ?? null,
    userName:
      r.userFirst || r.userLast
        ? `${r.userFirst ?? ""} ${r.userLast ?? ""}`.trim()
        : null,
    createdAt: new Date(r.createdAt as Date).toISOString(),
  };
}

/**
 * Session de caisse ouverte. Avec `lock` (et un client de transaction) la ligne est verrouillée :
 * "share" pour toute écriture espèces (elle ne peut plus être clôturée avant le COMMIT), "update"
 * pour la clôture (elle attend les écritures espèces en cours).
 */
async function getOpenSessionRow(
  organizationId: string,
  client?: PoolClient,
  lock?: "share" | "update",
) {
  const c = client ?? pool;
  const lockClause = client && lock ? (lock === "update" ? "FOR UPDATE OF s" : "FOR SHARE OF s") : "";
  const { rows } = await c.query(
    `SELECT
      s.id, s.status::text, s."openingFloat"::text, s."openedAt", s."openedById",
      s."closedAt", s."closedById", s."closingCounted"::text, s."expectedBalance"::text,
      s.difference::text, s."closeReason", s.notes,
      ou."firstName" AS "openFirst", ou."lastName" AS "openLast",
      cu."firstName" AS "closeFirst", cu."lastName" AS "closeLast"
     FROM "CashRegisterSession" s
     LEFT JOIN "User" ou ON ou.id = s."openedById"
     LEFT JOIN "User" cu ON cu.id = s."closedById"
     WHERE s."organizationId" = $1 AND s.status = 'OPEN'
     LIMIT 1
     ${lockClause}`,
    [organizationId],
  );
  return rows[0] ?? null;
}

async function sumSessionCash(sessionId: string, client?: PoolClient) {
  const c = client ?? pool;
  const { rows } = await c.query<{ cashIn: string; cashOut: string; balance: string }>(
    `SELECT
      COALESCE(SUM(amount) FILTER (WHERE amount > 0 AND type <> 'OPENING'), 0)::text AS "cashIn",
      COALESCE(SUM(ABS(amount)) FILTER (WHERE amount < 0 AND type <> 'CLOSING'), 0)::text AS "cashOut",
      COALESCE(SUM(amount), 0)::text AS balance
     FROM "CashRegisterTransaction"
     WHERE "sessionId" = $1 AND type <> 'CLOSING'`,
    [sessionId],
  );
  return {
    cashIn: parseFloat(rows[0]?.cashIn ?? "0") || 0,
    cashOut: parseFloat(rows[0]?.cashOut ?? "0") || 0,
    balance: parseFloat(rows[0]?.balance ?? "0") || 0,
  };
}

async function paymentsTodayTotals(organizationId: string) {
  const { rows } = await pool.query<{ method: string; total: string }>(
    `SELECT method::text, COALESCE(SUM(
        CASE WHEN kind = 'REFUND' THEN -amount ELSE amount END
      ), 0)::text AS total
     FROM "Payment"
     WHERE "organizationId" = $1
       AND status = 'COMPLETED'
       AND "paidAt" >= date_trunc('day', NOW())
     GROUP BY method`,
    [organizationId],
  );
  const out = { cash: 0, card: 0, transfer: 0, online: 0, other: 0, total: 0 };
  for (const r of rows) {
    const n = parseFloat(r.total) || 0;
    out.total += n;
    if (r.method === "CASH") out.cash += n;
    else if (r.method === "CARD") out.card += n;
    else if (r.method === "TRANSFER") out.transfer += n;
    else if (r.method === "ONLINE") out.online += n;
    else out.other += n;
  }
  return out;
}

async function buildSessionSummary(
  organizationId: string,
  row: Record<string, unknown>,
): Promise<CashSessionSummary> {
  const sums = await sumSessionCash(String(row.id));
  const paymentsToday = await paymentsTodayTotals(organizationId);
  const openingFloat = parseFloat(String(row.openingFloat)) || 0;
  return {
    id: String(row.id),
    status: row.status as CashSessionSummary["status"],
    openingFloat,
    openedAt: new Date(row.openedAt as Date).toISOString(),
    openedById: String(row.openedById),
    openedByName:
      row.openFirst || row.openLast
        ? `${row.openFirst ?? ""} ${row.openLast ?? ""}`.trim()
        : null,
    closedAt: row.closedAt ? new Date(row.closedAt as Date).toISOString() : null,
    closedById: (row.closedById as string) ?? null,
    closedByName:
      row.closeFirst || row.closeLast
        ? `${row.closeFirst ?? ""} ${row.closeLast ?? ""}`.trim()
        : null,
    closingCounted:
      row.closingCounted != null ? parseFloat(String(row.closingCounted)) : null,
    expectedBalance:
      row.expectedBalance != null ? parseFloat(String(row.expectedBalance)) : null,
    difference: row.difference != null ? parseFloat(String(row.difference)) : null,
    closeReason: (row.closeReason as string) ?? null,
    notes: (row.notes as string) ?? null,
    cashIn: sums.cashIn,
    cashOut: sums.cashOut,
    theoreticalBalance: sums.balance,
    paymentsToday,
  };
}

async function listRecentClosedSessions(
  organizationId: string,
  limit = 6,
): Promise<ClosedSessionPreview[]> {
  const { rows } = await pool.query(
    `SELECT
      s.id, s."openedAt", s."closedAt",
      s."closingCounted"::text, s."expectedBalance"::text, s.difference::text,
      cu."firstName" AS "closeFirst", cu."lastName" AS "closeLast"
     FROM "CashRegisterSession" s
     LEFT JOIN "User" cu ON cu.id = s."closedById"
     WHERE s."organizationId" = $1 AND s.status = 'CLOSED'
     ORDER BY COALESCE(s."closedAt", s."openedAt") DESC
     LIMIT $2`,
    [organizationId, limit],
  );
  return rows.map((r) => ({
    id: String(r.id),
    openedAt: new Date(r.openedAt as Date).toISOString(),
    closedAt: r.closedAt ? new Date(r.closedAt as Date).toISOString() : null,
    closedByName:
      r.closeFirst || r.closeLast
        ? `${r.closeFirst ?? ""} ${r.closeLast ?? ""}`.trim()
        : null,
    closingCounted:
      r.closingCounted != null ? parseFloat(String(r.closingCounted)) : null,
    expectedBalance:
      r.expectedBalance != null ? parseFloat(String(r.expectedBalance)) : null,
    difference: r.difference != null ? parseFloat(String(r.difference)) : null,
  }));
}

export async function getCashRegisterState(
  organizationId: string,
): Promise<CashRegisterState> {
  const recentClosed = await listRecentClosedSessions(organizationId);
  const open = await getOpenSessionRow(organizationId);
  if (!open) {
    // Dernière session fermée (aperçu)
    const { rows } = await pool.query(
      `SELECT
        s.id, s.status::text, s."openingFloat"::text, s."openedAt", s."openedById",
        s."closedAt", s."closedById", s."closingCounted"::text, s."expectedBalance"::text,
        s.difference::text, s."closeReason", s.notes,
        ou."firstName" AS "openFirst", ou."lastName" AS "openLast",
        cu."firstName" AS "closeFirst", cu."lastName" AS "closeLast"
       FROM "CashRegisterSession" s
       LEFT JOIN "User" ou ON ou.id = s."openedById"
       LEFT JOIN "User" cu ON cu.id = s."closedById"
       WHERE s."organizationId" = $1
       ORDER BY s."openedAt" DESC LIMIT 1`,
      [organizationId],
    );
    if (!rows[0]) return { session: null, transactions: [], recentClosed };
    const session = await buildSessionSummary(organizationId, rows[0]);
    const txns = await listCashTransactions(organizationId, { sessionId: session.id, limit: 50 });
    return { session, transactions: txns, recentClosed };
  }

  const session = await buildSessionSummary(organizationId, open);
  const transactions = await listCashTransactions(organizationId, {
    sessionId: session.id,
    limit: 80,
  });
  return { session, transactions, recentClosed };
}

export async function listCashTransactions(
  organizationId: string,
  opts: { sessionId?: string; limit?: number },
): Promise<CashTxnItem[]> {
  const conditions = [`t."organizationId" = $1`];
  const params: unknown[] = [organizationId];
  let pi = 2;
  if (opts.sessionId) {
    conditions.push(`t."sessionId" = $${pi}`);
    params.push(opts.sessionId);
    pi++;
  }
  params.push(opts.limit ?? 50);
  const { rows } = await pool.query(
    `SELECT
      t.id, t."sessionId", t.type::text, t.amount::text, t.method::text,
      t.reason, t."paymentId", t."userId", t."createdAt",
      u."firstName" AS "userFirst", u."lastName" AS "userLast"
     FROM "CashRegisterTransaction" t
     LEFT JOIN "User" u ON u.id = t."userId"
     WHERE ${conditions.join(" AND ")}
     ORDER BY t."createdAt" DESC
     LIMIT $${pi}`,
    params,
  );
  return rows.map((r) => mapCashTxn(r as Record<string, unknown>));
}

export async function openCashRegister(
  organizationId: string,
  input: OpenCashInput,
  userId: string,
): Promise<CashRegisterState> {
  const existing = await getOpenSessionRow(organizationId);
  if (existing) throw new Error("ALREADY_OPEN");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const id = newId("crs");
    await client.query(
      `INSERT INTO "CashRegisterSession" (
        id, "organizationId", "openedById", "openingFloat", status, notes, "updatedAt"
      ) VALUES ($1,$2,$3,$4,'OPEN'::"CashRegisterStatus",$5,NOW())`,
      [id, organizationId, userId, input.openingFloat, input.notes ?? null],
    );
    await client.query(
      `INSERT INTO "CashRegisterTransaction" (
        id, "organizationId", "sessionId", type, amount, method, reason, "userId", "idempotencyKey"
      ) VALUES ($1,$2,$3,'OPENING'::"CashTxnType",$4,'CASH'::"PaymentMethod",$5,$6,$7)`,
      [
        newId("ctx"),
        organizationId,
        id,
        input.openingFloat,
        "Fond de caisse",
        userId,
        `open:${id}`,
      ],
    );
    await writeAuditLog({
      organizationId,
      actorId: userId,
      entityType: "CashRegisterSession",
      entityId: id,
      action: "CASH_SESSION_OPENED",
      after: { openingFloat: input.openingFloat },
      client,
    });
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    if (isUniqueViolation(e)) throw new Error("ALREADY_OPEN");
    throw e;
  } finally {
    client.release();
  }

  return getCashRegisterState(organizationId);
}

/**
 * Clôture : la session est verrouillée FOR UPDATE, ce qui attend les écritures espèces en cours (elles
 * la tiennent FOR SHARE jusqu'à leur COMMIT) ; le solde attendu est donc calculé sur des données
 * définitives. L'UPDATE exige status = 'OPEN' : une seconde clôture simultanée échoue.
 */
export async function closeCashRegister(
  organizationId: string,
  input: CloseCashInput,
  userId: string,
): Promise<CashRegisterState> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const open = await getOpenSessionRow(organizationId, client, "update");
    if (!open) throw new Error("NO_OPEN_SESSION");

    const sums = await sumSessionCash(String(open.id), client);
    const expected = sums.balance;
    const difference =
      Math.round((input.countedAmount - expected) * 100) / 100;
    if (difference !== 0 && !input.reason) throw new Error("REASON_REQUIRED");

    await client.query(
      `INSERT INTO "CashRegisterTransaction" (
        id, "organizationId", "sessionId", type, amount, method, reason, "userId", "idempotencyKey"
      ) VALUES ($1,$2,$3,'CLOSING'::"CashTxnType",$4,'CASH'::"PaymentMethod",$5,$6,$7)`,
      [
        newId("ctx"),
        organizationId,
        open.id,
        0,
        input.reason ?? null,
        userId,
        `close:${open.id}`,
      ],
    );

    const closed = await client.query(
      `UPDATE "CashRegisterSession"
       SET status = 'CLOSED'::"CashRegisterStatus",
           "closedById" = $1,
           "closedAt" = NOW(),
           "closingCounted" = $2,
           "expectedBalance" = $3,
           difference = $4,
           "closeReason" = $5,
           "updatedAt" = NOW()
       WHERE id = $6 AND "organizationId" = $7 AND status = 'OPEN'::"CashRegisterStatus"`,
      [userId, input.countedAmount, expected, difference, input.reason ?? null, open.id, organizationId],
    );
    if (closed.rowCount !== 1) throw new Error("ALREADY_CLOSED");

    await writeAuditLog({
      organizationId,
      actorId: userId,
      entityType: "CashRegisterSession",
      entityId: String(open.id),
      action: "CASH_SESSION_CLOSED",
      after: { expectedBalance: expected, countedAmount: input.countedAmount, difference },
      client,
    });
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    if (isUniqueViolation(e)) throw new Error("ALREADY_CLOSED");
    throw e;
  } finally {
    client.release();
  }

  return getCashRegisterState(organizationId);
}

async function loadCashTxn(organizationId: string, id: string): Promise<CashTxnItem | null> {
  const { rows } = await pool.query(
    `SELECT
      t.id, t."sessionId", t.type::text, t.amount::text, t.method::text,
      t.reason, t."paymentId", t."userId", t."createdAt",
      u."firstName" AS "userFirst", u."lastName" AS "userLast"
     FROM "CashRegisterTransaction" t
     LEFT JOIN "User" u ON u.id = t."userId"
     WHERE t."organizationId" = $1 AND t.id = $2`,
    [organizationId, id],
  );
  return rows[0] ? mapCashTxn(rows[0] as Record<string, unknown>) : null;
}

export async function createManualCashTxn(
  organizationId: string,
  input: ManualCashTxnInput,
  userId: string,
): Promise<CashTxnItem> {
  const signed = input.type === "CASH_IN" ? Math.abs(input.amount) : -Math.abs(input.amount);
  const id = newId("ctx");
  let resultId = id;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Session verrouillée FOR SHARE : elle ne peut pas être clôturée avant le COMMIT de cette écriture.
    const open = await getOpenSessionRow(organizationId, client, "share");
    if (!open) throw new Error("NO_OPEN_SESSION");

    // Sans clé fournie par le client, une clé aléatoire propre à cet appel : aucun horodatage devinable.
    const key = input.idempotencyKey ?? `manual:${id}`;
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM "CashRegisterTransaction"
       WHERE "organizationId" = $1 AND "idempotencyKey" = $2`,
      [organizationId, key],
    );
    if (existing.rows[0]) {
      resultId = existing.rows[0].id;
    } else {
      await client.query(
        `INSERT INTO "CashRegisterTransaction" (
          id, "organizationId", "sessionId", type, amount, method, reason, "userId", "idempotencyKey"
        ) VALUES ($1,$2,$3,$4::"CashTxnType",$5,'CASH'::"PaymentMethod",$6,$7,$8)`,
        [id, organizationId, open.id, input.type, signed, input.reason, userId, key],
      );
      await writeAuditLog({
        organizationId,
        actorId: userId,
        entityType: "CashRegisterTransaction",
        entityId: id,
        action: input.type === "CASH_IN" ? "CASH_IN_RECORDED" : "CASH_OUT_RECORDED",
        after: { sessionId: String(open.id), amount: signed },
        client,
      });
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    if (isUniqueViolation(e) && input.idempotencyKey) {
      const dup = await pool.query<{ id: string }>(
        `SELECT id FROM "CashRegisterTransaction"
         WHERE "organizationId" = $1 AND "idempotencyKey" = $2`,
        [organizationId, input.idempotencyKey],
      );
      const found = dup.rows[0] ? await loadCashTxn(organizationId, dup.rows[0].id) : null;
      if (found) return found;
    }
    throw e;
  } finally {
    client.release();
  }

  const created = await loadCashTxn(organizationId, resultId);
  if (!created) throw new Error("TXN_NOT_FOUND");
  return created;
}

async function insertCashTxnForPayment(
  client: PoolClient,
  opts: {
    organizationId: string;
    sessionId: string;
    type: "SALE" | "REFUND_OUT";
    amount: number;
    paymentId: string;
    userId: string | null;
    reason: string;
    idempotencyKey: string;
  },
) {
  const signed = opts.type === "SALE" ? Math.abs(opts.amount) : -Math.abs(opts.amount);
  await client.query(
    `INSERT INTO "CashRegisterTransaction" (
      id, "organizationId", "sessionId", type, amount, method, reason, "paymentId", "userId", "idempotencyKey"
    ) VALUES ($1,$2,$3,$4::"CashTxnType",$5,'CASH'::"PaymentMethod",$6,$7,$8,$9)
    ON CONFLICT ("organizationId", "idempotencyKey") DO NOTHING`,
    [
      newId("ctx"),
      opts.organizationId,
      opts.sessionId,
      opts.type,
      signed,
      opts.reason,
      opts.paymentId,
      opts.userId,
      opts.idempotencyKey,
    ],
  );
}

/**
 * Solde de la prestation d'un rendez-vous, hors ventes boutique. Passer le client de la transaction
 * quand le résultat conditionne une écriture.
 */
async function loadAppointmentBalance(
  organizationId: string,
  appointmentId: string,
  client?: PoolClient,
): Promise<Omit<AppointmentPaymentSummary, "payments"> | null> {
  const c = client ?? pool;
  const apt = await c.query<{
    price: string;
    servicePrice: string | null;
    promotionType: string | null;
    promotionValue: string | null;
  }>(
    `SELECT a.price::text, s.price::text AS "servicePrice",
            promo.type::text AS "promotionType", promo.value::text AS "promotionValue"
     FROM "Appointment" a
     LEFT JOIN "Service" s ON s.id = a."serviceId"
     LEFT JOIN "Promotion" promo ON promo.id = a."promotionId" AND promo."deletedAt" IS NULL
     WHERE a.id = $1 AND a."organizationId" = $2`,
    [appointmentId, organizationId],
  );
  if (!apt.rows[0]) return null;

  // Prefer invoice total (après promo) si facture émise
  const inv = await c.query<{ total: string }>(
    `SELECT i.total::text FROM "Invoice" i
     WHERE i."appointmentId" = $1 AND i."organizationId" = $2
       AND i.status <> 'VOID'
       AND NOT ${shopInvoiceSql("i.id")}
     ORDER BY i."createdAt" DESC LIMIT 1`,
    [appointmentId, organizationId],
  );

  const totals = await c.query<{ paid: string; refunded: string }>(
    `SELECT
       COALESCE(SUM(p.amount) FILTER (WHERE p.kind <> 'REFUND'), 0)::text AS paid,
       COALESCE(SUM(p.amount) FILTER (WHERE p.kind = 'REFUND'), 0)::text AS refunded
     FROM "Payment" p
     WHERE p."appointmentId" = $1 AND p."organizationId" = $2
       AND p.status = 'COMPLETED'
       AND NOT ${shopPaymentSql("p")}`,
    [appointmentId, organizationId],
  );
  const paid = parseFloat(totals.rows[0]?.paid ?? "0") || 0;
  const refunded = parseFloat(totals.rows[0]?.refunded ?? "0") || 0;
  const netPaid = Math.round((paid - refunded) * 100) / 100;
  const ticket = parseFloat(apt.rows[0].price) || 0;
  const promoOff = promotionDiscount(
    ticket,
    parseFloat(apt.rows[0].servicePrice ?? "") || 0,
    apt.rows[0].promotionType,
    apt.rows[0].promotionValue,
  );
  const price =
    inv.rows[0] != null
      ? parseFloat(inv.rows[0].total) || 0
      : Math.max(0, Math.round((ticket - promoOff) * 100) / 100);
  const remaining = Math.max(0, Math.round((price - netPaid) * 100) / 100);

  return {
    appointmentId,
    price,
    paid: Math.round(paid * 100) / 100,
    refunded: Math.round(refunded * 100) / 100,
    netPaid,
    remaining,
  };
}

/** Les chiffres excluent la boutique ; la liste des règlements reste complète (ticket, historique). */
export async function getAppointmentPaymentSummary(
  organizationId: string,
  appointmentId: string,
): Promise<AppointmentPaymentSummary | null> {
  const balance = await loadAppointmentBalance(organizationId, appointmentId);
  if (!balance) return null;
  const payments = await listPayments(organizationId, { appointmentId, limit: 100 });
  return { ...balance, payments };
}

export async function listPayments(
  organizationId: string,
  opts: {
    page?: number;
    limit?: number;
    appointmentId?: string | null;
    customerId?: string | null;
  },
): Promise<PaymentItem[]> {
  const conditions = [`p."organizationId" = $1`];
  const params: unknown[] = [organizationId];
  let pi = 2;
  if (opts.appointmentId) {
    conditions.push(`p."appointmentId" = $${pi}`);
    params.push(opts.appointmentId);
    pi++;
  }
  if (opts.customerId) {
    conditions.push(`p."customerId" = $${pi}`);
    params.push(opts.customerId);
    pi++;
  }
  const limit = opts.limit ?? 40;
  params.push(limit);

  const { rows } = await pool.query(
    `SELECT
      p.id, p."appointmentId", p."customerId", p.amount::text, p.method::text,
      p.kind::text, p.status::text, p."parentPaymentId", p."giftCardId", p."ticketNumber",
      p.notes, p."userId",
      p."paidAt", p."createdAt",
      c."firstName" AS "customerFirst", c."lastName" AS "customerLast",
      c.phone AS "customerPhone",
      inv."customerNameSnapshot" AS "invoiceCustomerName",
      inv."customerPhoneSnapshot" AS "invoiceCustomerPhone",
      COALESCE(
        CASE
          WHEN p.notes ILIKE '%POS%' OR p.notes ILIKE '%vente%' THEN (
            SELECT NULLIF(string_agg(ii."nameSnapshot", ' + ' ORDER BY ii."sortOrder"), '')
            FROM "InvoiceItem" ii
            WHERE ii."invoiceId" = COALESCE(
              p."invoiceId",
              (SELECT s."invoiceId" FROM "PosSale" s WHERE s."paymentId" = p.id LIMIT 1)
            )
          )
          ELSE NULL
        END,
        NULLIF((
          SELECT trim(both FROM substr(line, 7))
          FROM unnest(string_to_array(COALESCE(a.notes, ''), E'\n')) AS line
          WHERE line LIKE 'Soins:%'
          LIMIT 1
        ), ''),
        s.name,
        a."serviceNameSnapshot",
        (
          SELECT NULLIF(string_agg(ii."nameSnapshot", ' + ' ORDER BY ii."sortOrder"), '')
          FROM "InvoiceItem" ii
          WHERE ii."invoiceId" = p."invoiceId"
        ),
        CASE
          WHEN p.notes ILIKE '%POS%' OR p.notes ILIKE '%vente%' THEN 'Vente produits'
          ELSE NULL
        END
      ) AS "serviceName",
      u."firstName" AS "userFirst", u."lastName" AS "userLast"
     FROM "Payment" p
     LEFT JOIN "Customer" c ON c.id = p."customerId"
     LEFT JOIN "Appointment" a ON a.id = p."appointmentId"
     LEFT JOIN "Service" s ON s.id = a."serviceId"
     LEFT JOIN "Invoice" inv ON inv.id = p."invoiceId"
     LEFT JOIN "User" u ON u.id = p."userId"
     WHERE ${conditions.join(" AND ")}
     ORDER BY p."paidAt" DESC
     LIMIT $${pi}`,
    params,
  );
  return rows.map((r) => mapPaymentRow(r as Record<string, unknown>));
}

export async function getPaymentById(
  organizationId: string,
  paymentId: string,
): Promise<PaymentItem | null> {
  const { rows } = await pool.query(
    `SELECT
      p.id, p."appointmentId", p."customerId", p.amount::text, p.method::text,
      p.kind::text, p.status::text, p."parentPaymentId", p."giftCardId", p."ticketNumber",
      p.notes, p."userId",
      p."paidAt", p."createdAt",
      c."firstName" AS "customerFirst", c."lastName" AS "customerLast",
      c.phone AS "customerPhone",
      inv."customerNameSnapshot" AS "invoiceCustomerName",
      inv."customerPhoneSnapshot" AS "invoiceCustomerPhone",
      COALESCE(
        CASE
          WHEN p.notes ILIKE '%POS%' OR p.notes ILIKE '%vente%' THEN (
            SELECT NULLIF(string_agg(ii."nameSnapshot", ' + ' ORDER BY ii."sortOrder"), '')
            FROM "InvoiceItem" ii
            WHERE ii."invoiceId" = COALESCE(
              p."invoiceId",
              (SELECT s."invoiceId" FROM "PosSale" s WHERE s."paymentId" = p.id LIMIT 1)
            )
          )
          ELSE NULL
        END,
        NULLIF((
          SELECT trim(both FROM substr(line, 7))
          FROM unnest(string_to_array(COALESCE(a.notes, ''), E'\n')) AS line
          WHERE line LIKE 'Soins:%'
          LIMIT 1
        ), ''),
        s.name,
        a."serviceNameSnapshot",
        (
          SELECT NULLIF(string_agg(ii."nameSnapshot", ' + ' ORDER BY ii."sortOrder"), '')
          FROM "InvoiceItem" ii
          WHERE ii."invoiceId" = p."invoiceId"
        ),
        CASE
          WHEN p.notes ILIKE '%POS%' OR p.notes ILIKE '%vente%' THEN 'Vente produits'
          ELSE NULL
        END
      ) AS "serviceName",
      u."firstName" AS "userFirst", u."lastName" AS "userLast"
     FROM "Payment" p
     LEFT JOIN "Customer" c ON c.id = p."customerId"
     LEFT JOIN "Appointment" a ON a.id = p."appointmentId"
     LEFT JOIN "Service" s ON s.id = a."serviceId"
     LEFT JOIN "Invoice" inv ON inv.id = p."invoiceId"
     LEFT JOIN "User" u ON u.id = p."userId"
     WHERE p.id = $1 AND p."organizationId" = $2`,
    [paymentId, organizationId],
  );
  if (!rows[0]) return null;
  return mapPaymentRow(rows[0] as Record<string, unknown>);
}

/**
 * Crée un ou plusieurs paiements (multi-méthodes).
 * Si method=CASH → CashRegisterTransaction SALE (caisse ouverte obligatoire).
 */
export async function createPayments(
  organizationId: string,
  input: CreatePaymentsInput,
  userId: string,
): Promise<{ payments: PaymentItem[]; summary: AppointmentPaymentSummary }> {
  if (input.idempotencyKey) {
    const existing = await pool.query<{ id: string }>(
      `SELECT id FROM "Payment"
       WHERE "organizationId" = $1 AND "idempotencyKey" = $2`,
      [organizationId, input.idempotencyKey],
    );
    if (existing.rows[0]) {
      const summary = await getAppointmentPaymentSummary(organizationId, input.appointmentId);
      if (!summary) throw new Error("APPOINTMENT_NOT_FOUND");
      return { payments: summary.payments, summary };
    }
  }

  const needsCash = input.items.some((i) => i.method === "CASH");
  const createdIds: string[] = [];
  let customerId = "";
  let replayed = false;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Verrou du rendez-vous : deux encaissements simultanés ne peuvent pas lire le même reste.
    const apt = await client.query<{ customerId: string }>(
      `SELECT "customerId" FROM "Appointment"
       WHERE id = $1 AND "organizationId" = $2
       FOR NO KEY UPDATE`,
      [input.appointmentId, organizationId],
    );
    if (!apt.rows[0]) throw new Error("APPOINTMENT_NOT_FOUND");
    customerId = apt.rows[0].customerId;

    // La même demande a pu être enregistrée pendant l'attente du verrou.
    if (input.idempotencyKey) {
      const existing = await client.query(
        `SELECT 1 FROM "Payment" WHERE "organizationId" = $1 AND "idempotencyKey" = $2`,
        [organizationId, input.idempotencyKey],
      );
      replayed = existing.rows.length > 0;
    }

    let open: Awaited<ReturnType<typeof getOpenSessionRow>> = null;
    if (!replayed) {
      open = needsCash ? await getOpenSessionRow(organizationId, client, "share") : null;
      if (needsCash && !open) throw new Error("NO_OPEN_SESSION");

      const balance = await loadAppointmentBalance(organizationId, input.appointmentId, client);
      const totalNew = input.items.reduce((s, i) => s + i.amount, 0);
      if (balance && totalNew > balance.remaining + 0.01) {
        throw new Error("OVERPAY");
      }
    }

    for (let i = 0; !replayed && i < input.items.length; i++) {
      const line = input.items[i];
      const id = newId("pay");
      const key =
        input.idempotencyKey && i === 0
          ? input.idempotencyKey
          : input.idempotencyKey
            ? `${input.idempotencyKey}:${i}`
            : null;

      let giftCardId: string | null = line.giftCardId ?? null;
      if (line.method === "GIFT_CARD") {
        const { redeemGiftCard } = await import("@/lib/db/gift-cards");
        const redeemed = await redeemGiftCard({
          organizationId,
          giftCardId: line.giftCardId,
          code: line.giftCardCode,
          amount: line.amount,
          paymentId: id,
          userId,
          client,
        });
        giftCardId = redeemed.giftCardId;
        // Montant réellement débité (plafonné au solde)
        if (Math.abs(redeemed.redeemed - line.amount) > 0.01) {
          line.amount = redeemed.redeemed;
        }
      }

      const ticket = await nextPaymentTicket(organizationId, client);
      await client.query(
        `INSERT INTO "Payment" (
          id, "organizationId", "appointmentId", "customerId", amount, method, kind,
          status, "giftCardId", "ticketNumber", "ticketDay", notes, "userId", "idempotencyKey", "paidAt", "updatedAt"
        ) VALUES (
          $1,$2,$3,$4,$5,$6::"PaymentMethod",$7::"PaymentKind",
          'COMPLETED'::"PaymentStatus",$8,$9,$10::date,$11,$12,$13,NOW(),NOW()
        )`,
        [
          id,
          organizationId,
          input.appointmentId,
          customerId,
          line.amount,
          line.method,
          line.kind ?? "PAYMENT",
          giftCardId,
          ticket.ticketNumber,
          ticket.ticketDay,
          input.notes ?? null,
          userId,
          key,
        ],
      );
      createdIds.push(id);

      if (line.method === "CASH" && open) {
        await insertCashTxnForPayment(client, {
          organizationId,
          sessionId: String(open.id),
          type: "SALE",
          amount: line.amount,
          paymentId: id,
          userId,
          reason: `Encaissement RDV`,
          idempotencyKey: `cashpay:${id}`,
        });
      }

      await writeAuditLog({
        organizationId,
        actorId: userId,
        entityType: "Payment",
        entityId: id,
        action: "PAYMENT_CREATED",
        after: {
          appointmentId: input.appointmentId,
          amount: line.amount,
          method: line.method,
          kind: line.kind ?? "PAYMENT",
          giftCardId,
          ticketNumber: ticket.ticketNumber,
        },
        client,
      });
    }

    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    if (isUniqueViolation(e) && input.idempotencyKey) {
      const summary = await getAppointmentPaymentSummary(organizationId, input.appointmentId);
      if (!summary) throw new Error("APPOINTMENT_NOT_FOUND");
      return { payments: summary.payments, summary };
    }
    throw e;
  } finally {
    client.release();
  }

  const summary = await getAppointmentPaymentSummary(organizationId, input.appointmentId);
  if (!summary) throw new Error("APPOINTMENT_NOT_FOUND");
  if (replayed) return { payments: summary.payments, summary };
  const payments = summary.payments.filter((p) => createdIds.includes(p.id));

  // Mettre à jour le statut facture liée si elle existe
  try {
    const { refreshInvoiceStatusForAppointment } = await import("@/lib/db/invoices");
    await refreshInvoiceStatusForAppointment(organizationId, input.appointmentId);
  } catch {
    /* facture optionnelle */
  }

  try {
    const { earnPointsFromPayment } = await import("@/lib/db/loyalty");
    for (const p of payments) {
      if (p.kind === "REFUND") continue;
      await earnPointsFromPayment({
        organizationId,
        customerId,
        paymentId: p.id,
        amountMad: p.amount,
        appointmentId: input.appointmentId,
        userId,
      });
    }
  } catch (e) {
    console.error("[createPayments] loyalty earn", e);
  }

  try {
    const { notifyPaymentReceived } = await import("@/lib/notifications/emitter");
    const { PAYMENT_METHOD_LABEL } = await import("@/types/analytics");
    for (const p of payments) {
      if (p.kind !== "PAYMENT") continue;
      await notifyPaymentReceived(organizationId, {
        paymentId: p.id,
        appointmentId: input.appointmentId,
        amount: p.amount,
        method: PAYMENT_METHOD_LABEL[p.method] ?? p.method,
      });
    }
  } catch (e) {
    console.error("[createPayments] notification", e);
  }

  // Acompte : confirmation auto si montant couvert
  if (payments.some((p) => p.kind === "DEPOSIT")) {
    try {
      const { applyDepositPaymentEffects } = await import("@/lib/db/booking-policy");
      await applyDepositPaymentEffects(organizationId, input.appointmentId, {
        id: userId,
        name: null,
      });
    } catch (e) {
      console.error("[createPayments] deposit effects", e);
    }
  }

  return { payments, summary };
}

/**
 * Remboursement. Le paiement d'origine est verrouillé FOR UPDATE dans la transaction et le total déjà
 * remboursé est recalculé sous ce verrou : deux remboursements simultanés ne peuvent pas dépasser le
 * montant payé (OVER_REFUND). La clé d'idempotence reste facultative ; avec une clé, une reprise
 * renvoie le remboursement déjà enregistré. `actorRole` applique le seuil caissier, cumulé par paiement.
 */
export async function refundPayment(
  organizationId: string,
  paymentId: string,
  input: RefundPaymentInput,
  userId: string,
  opts: { actorRole?: AppRole; actorName?: string | null } = {},
): Promise<PaymentItem> {
  if (input.idempotencyKey) {
    const existing = await pool.query<{ id: string }>(
      `SELECT id FROM "Payment"
       WHERE "organizationId" = $1 AND "idempotencyKey" = $2`,
      [organizationId, input.idempotencyKey],
    );
    if (existing.rows[0]) {
      const p = await getPaymentById(organizationId, existing.rows[0].id);
      if (p) return p;
    }
  }

  const id = newId("pay");
  const needsCash = input.method === "CASH";
  let replayId: string | null = null;
  const original = { appointmentId: null as string | null, customerId: null as string | null, amount: 0 };

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const parent = await client.query<{
      appointmentId: string | null;
      customerId: string | null;
      amount: string;
      kind: string;
      status: string;
    }>(
      `SELECT "appointmentId", "customerId", amount::text, kind::text, status::text
       FROM "Payment"
       WHERE id = $1 AND "organizationId" = $2
       FOR UPDATE`,
      [paymentId, organizationId],
    );
    const row = parent.rows[0];
    if (!row) throw new Error("NOT_FOUND");
    if (row.kind === "REFUND") throw new Error("CANNOT_REFUND_REFUND");
    if (row.status !== "COMPLETED") throw new Error("NOT_REFUNDABLE");
    original.appointmentId = row.appointmentId;
    original.customerId = row.customerId;
    original.amount = parseFloat(row.amount) || 0;

    // La même demande a pu être enregistrée pendant l'attente du verrou.
    if (input.idempotencyKey) {
      const dup = await client.query<{ id: string }>(
        `SELECT id FROM "Payment" WHERE "organizationId" = $1 AND "idempotencyKey" = $2`,
        [organizationId, input.idempotencyKey],
      );
      replayId = dup.rows[0]?.id ?? null;
    }

    if (!replayId) {
      // Total déjà remboursé, lu sous le verrou du paiement d'origine.
      const { rows: refundedRows } = await client.query<{ t: string }>(
        `SELECT COALESCE(SUM(amount), 0)::text AS t FROM "Payment"
         WHERE "parentPaymentId" = $1 AND "organizationId" = $2
           AND kind = 'REFUND' AND status = 'COMPLETED'`,
        [paymentId, organizationId],
      );
      const already = parseFloat(refundedRows[0]?.t ?? "0") || 0;
      if (input.amount > original.amount - already + 0.01) throw new Error("OVER_REFUND");
      if (opts.actorRole && !canCreateRefund(opts.actorRole, input.amount, already)) {
        throw new Error("REFUND_THRESHOLD_EXCEEDED");
      }

      const open = needsCash ? await getOpenSessionRow(organizationId, client, "share") : null;
      if (needsCash && !open) throw new Error("NO_OPEN_SESSION");

      const ticket = await nextPaymentTicket(organizationId, client);
      await client.query(
        `INSERT INTO "Payment" (
          id, "organizationId", "appointmentId", "customerId", amount, method, kind,
          status, "parentPaymentId", "ticketNumber", "ticketDay", notes, "userId", "idempotencyKey", "paidAt", "updatedAt"
        ) VALUES (
          $1,$2,$3,$4,$5,$6::"PaymentMethod",'REFUND'::"PaymentKind",
          'COMPLETED'::"PaymentStatus",$7,$8,$9::date,$10,$11,$12,NOW(),NOW()
        )`,
        [
          id,
          organizationId,
          original.appointmentId,
          original.customerId,
          input.amount,
          input.method,
          paymentId,
          ticket.ticketNumber,
          ticket.ticketDay,
          input.reason ?? "Remboursement",
          userId,
          input.idempotencyKey ?? null,
        ],
      );

      if (needsCash && open) {
        await insertCashTxnForPayment(client, {
          organizationId,
          sessionId: String(open.id),
          type: "REFUND_OUT",
          amount: input.amount,
          paymentId: id,
          userId,
          reason: input.reason ?? "Remboursement espèces",
          idempotencyKey: `cashrefund:${id}`,
        });
      }

      await writeAuditLog({
        organizationId,
        actorId: userId,
        actorName: opts.actorName,
        entityType: "Payment",
        entityId: id,
        action: "PAYMENT_REFUNDED",
        after: {
          parentPaymentId: paymentId,
          appointmentId: original.appointmentId,
          amount: input.amount,
          method: input.method,
          alreadyRefunded: Math.round(already * 100) / 100,
        },
        client,
      });
    }

    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    if (isUniqueViolation(e) && input.idempotencyKey) {
      const existing = await pool.query<{ id: string }>(
        `SELECT id FROM "Payment" WHERE "organizationId" = $1 AND "idempotencyKey" = $2`,
        [organizationId, input.idempotencyKey],
      );
      const p = existing.rows[0]
        ? await getPaymentById(organizationId, existing.rows[0].id)
        : null;
      if (p) return p;
    }
    throw e;
  } finally {
    client.release();
  }

  if (replayId) {
    const replayed = await getPaymentById(organizationId, replayId);
    if (replayed) return replayed;
    throw new Error("NOT_FOUND");
  }

  const created = await getPaymentById(organizationId, id);
  if (!created) throw new Error("NOT_FOUND");

  // Correction commission historisée (jamais de suppression du CommissionRecord)
  try {
    const { adjustCommissionsForRefund } = await import("@/lib/db/commissions");
    await adjustCommissionsForRefund({
      organizationId,
      appointmentId: original.appointmentId,
      refundPaymentId: id,
      refundAmount: input.amount,
      originalPaymentAmount: original.amount,
      actorId: userId,
      reason: input.reason ?? "Remboursement cliente",
    });
  } catch (e) {
    console.error("[refundPayment] commission adjustment", e);
  }

  // Fidélité : retrait points proportionnel (ledger ADJUSTMENT)
  if (original.customerId) {
    try {
      const { adjustPointsForRefund } = await import("@/lib/db/loyalty");
      await adjustPointsForRefund({
        organizationId,
        customerId: original.customerId,
        refundPaymentId: id,
        refundAmount: input.amount,
        originalPaymentAmount: original.amount,
        userId,
      });
    } catch (e) {
      console.error("[refundPayment] loyalty adjustment", e);
    }
  }

  try {
    const { notifyRefundCreated } = await import("@/lib/notifications/emitter");
    const { PAYMENT_METHOD_LABEL } = await import("@/types/analytics");
    if (original.appointmentId) {
      await notifyRefundCreated(organizationId, {
        paymentId: created.id,
        appointmentId: original.appointmentId,
        amount: created.amount,
        method: PAYMENT_METHOD_LABEL[created.method] ?? created.method,
      });
    }
  } catch (e) {
    console.error("[refundPayment] notification", e);
  }

  return created;
}

/** RDVs à encaisser (solde > 0), y compris dès la création. */
export async function listBillableAppointments(
  organizationId: string,
  includeAppointmentId?: string | null,
): Promise<
  {
    id: string;
    customerId: string;
    serviceId: string | null;
    customerName: string;
    serviceName: string;
    price: number;
    remaining: number;
    discount: number;
    promotionCode: string | null;
    promotionName: string | null;
    status: string;
    startAt: string;
    createdAt: string;
    customerPhone: string | null;
  }[]
> {
  const params: unknown[] = [organizationId];
  const forced = includeAppointmentId ? "a.id = $2 OR" : "";
  if (includeAppointmentId) params.push(includeAppointmentId);

  const { rows } = await pool.query(
    `SELECT
      a.id, a."customerId", a."serviceId", a.status::text, a.price::text, a."startAt", a."createdAt",
      c."firstName" AS "customerFirst", c."lastName" AS "customerLast",
      c.phone AS "customerPhone",
      COALESCE(
        NULLIF((
          SELECT trim(both FROM substr(line, 7))
          FROM unnest(string_to_array(COALESCE(a.notes, ''), E'\n')) AS line
          WHERE line LIKE 'Soins:%'
          LIMIT 1
        ), ''),
        s.name,
        a."serviceNameSnapshot",
        'Prestation'
      ) AS "serviceName",
      s.price::text AS "servicePrice",
      promo.code AS "promotionCode",
      promo.name AS "promotionName",
      promo.type::text AS "promotionType",
      promo.value::text AS "promotionValue",
      (
        SELECT i.total::text
        FROM "Invoice" i
        WHERE i."appointmentId" = a.id
          AND i."organizationId" = a."organizationId"
          AND i.status <> 'VOID'
          AND NOT ${shopInvoiceSql("i.id")}
        ORDER BY i."createdAt" DESC
        LIMIT 1
      ) AS "invoiceTotal",
      COALESCE((
        SELECT SUM(CASE WHEN p.kind = 'REFUND' THEN -p.amount ELSE p.amount END)
        FROM "Payment" p
        WHERE p."appointmentId" = a.id
          AND p."organizationId" = a."organizationId"
          AND p.status = 'COMPLETED'
          AND NOT ${shopPaymentSql("p")}
      ), 0)::text AS "netPaid"
     FROM "Appointment" a
     JOIN "Customer" c ON c.id = a."customerId"
     LEFT JOIN "Service" s ON s.id = a."serviceId"
     LEFT JOIN "Promotion" promo ON promo.id = a."promotionId" AND promo."deletedAt" IS NULL
     WHERE a."organizationId" = $1
       AND a.status NOT IN ('CANCELLED', 'NO_SHOW')
       AND (
         ${forced}
         (
           a."startAt" >= (date_trunc('day', NOW() AT TIME ZONE 'Africa/Casablanca') AT TIME ZONE 'Africa/Casablanca') - INTERVAL '365 days'
           AND a."startAt" < (date_trunc('day', NOW() AT TIME ZONE 'Africa/Casablanca') AT TIME ZONE 'Africa/Casablanca') + INTERVAL '365 days'
         )
       )
     ORDER BY a."startAt" DESC
     LIMIT 200`,
    params,
  );

  return rows
    .map((r) => {
      const price = parseFloat(r.price) || 0;
      const netPaid = parseFloat(r.netPaid) || 0;
      const invoiceTotal = r.invoiceTotal != null ? parseFloat(r.invoiceTotal) || 0 : null;
      const computedDiscount = promotionDiscount(
        price,
        parseFloat(r.servicePrice ?? "") || 0,
        (r.promotionType as string) ?? null,
        (r.promotionValue as string) ?? null,
      );
      const due =
        invoiceTotal != null
          ? invoiceTotal
          : Math.max(0, Math.round((price - computedDiscount) * 100) / 100);
      const discount =
        invoiceTotal != null
          ? Math.max(0, Math.round((price - invoiceTotal) * 100) / 100)
          : computedDiscount;
      const remaining = Math.max(0, Math.round((due - netPaid) * 100) / 100);
      return {
        id: r.id as string,
        customerId: r.customerId as string,
        serviceId: (r.serviceId as string) ?? null,
        customerName: `${r.customerFirst} ${r.customerLast}`.trim(),
        serviceName: r.serviceName as string,
        price,
        remaining,
        discount,
        promotionCode: (r.promotionCode as string) ?? null,
        promotionName: (r.promotionName as string) ?? null,
        status: r.status as string,
        startAt: new Date(r.startAt as Date).toISOString(),
        createdAt: new Date(r.createdAt as Date).toISOString(),
        customerPhone: (r.customerPhone as string) ?? null,
      };
    })
    .filter((r) => r.remaining > 0 || r.id === includeAppointmentId);
}
