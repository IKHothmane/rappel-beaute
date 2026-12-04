import { randomBytes } from "crypto";
import { type PoolClient } from "pg";
import { writeAuditLog } from "@/lib/db/audit";
import type {
  ComputedPromotionDiscount,
  CreatePromotionInput,
  PromotionKpis,
  PromotionListItem,
  PromotionStatus,
  PromotionType,
} from "@/types/promo";
import { pool } from "@/lib/db/pool";
import { containsPattern } from "@/lib/validation/like-escape";

function newId(prefix: string) {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

function mapPromo(r: Record<string, unknown>): PromotionListItem {
  return {
    id: String(r.id),
    name: String(r.name),
    code: (r.code as string) ?? null,
    type: r.type as PromotionType,
    status: r.status as PromotionStatus,
    value: r.value != null ? parseFloat(String(r.value)) : null,
    serviceId: (r.serviceId as string) ?? null,
    category: (r.category as string) ?? null,
    customerId: (r.customerId as string) ?? null,
    minAmount: r.minAmount != null ? parseFloat(String(r.minAmount)) : null,
    maxUses: r.maxUses != null ? Number(r.maxUses) : null,
    maxUsesPerCustomer: r.maxUsesPerCustomer != null ? Number(r.maxUsesPerCustomer) : null,
    usageCount: Number(r.usageCount) || 0,
    monthUses: Number(r.monthUses) || 0,
    monthDiscount: r.monthDiscount != null ? parseFloat(String(r.monthDiscount)) : 0,
    monthRevenue: r.monthRevenue != null ? parseFloat(String(r.monthRevenue)) : 0,
    startsAt: r.startsAt ? new Date(r.startsAt as Date).toISOString() : null,
    endsAt: r.endsAt ? new Date(r.endsAt as Date).toISOString() : null,
    timeStart: (r.timeStart as string) ?? null,
    timeEnd: (r.timeEnd as string) ?? null,
    weekdays: (r.weekdays as string) ?? null,
    description: (r.description as string) ?? null,
  };
}

async function getPromotionKpis(organizationId: string): Promise<PromotionKpis> {
  const { rows } = await pool.query<{
    activeCount: number;
    usedThisMonth: number;
    discountTotalMonth: string;
    estimatedRevenueMonth: string;
    customersTouchedMonth: number;
    usedPrevMonth: number;
    discountPrevMonth: string;
    revenuePrevMonth: string;
    archivedCount: number;
    totalCount: number;
  }>(
    `SELECT
      (SELECT COUNT(*)::int FROM "Promotion"
       WHERE "organizationId" = $1 AND status = 'ACTIVE' AND "deletedAt" IS NULL) AS "activeCount",
      (SELECT COUNT(*)::int FROM "Promotion"
       WHERE "organizationId" = $1 AND "deletedAt" IS NULL) AS "totalCount",
      (SELECT COUNT(*)::int FROM "Promotion"
       WHERE "organizationId" = $1 AND "deletedAt" IS NULL
         AND status IN ('INACTIVE','EXPIRED')) AS "archivedCount",
      (SELECT COUNT(*)::int FROM "PromotionUsage"
       WHERE "organizationId" = $1
         AND "createdAt" >= date_trunc('month', NOW())) AS "usedThisMonth",
      COALESCE((SELECT SUM("discountAmount") FROM "PromotionUsage"
        WHERE "organizationId" = $1
          AND "createdAt" >= date_trunc('month', NOW())), 0)::text AS "discountTotalMonth",
      COALESCE((SELECT SUM(i.total) FROM "Invoice" i
        WHERE i."organizationId" = $1 AND i."promotionId" IS NOT NULL
          AND i."issuedAt" >= date_trunc('month', NOW())
          AND i.status <> 'VOID'), 0)::text AS "estimatedRevenueMonth",
      (SELECT COUNT(DISTINCT "customerId")::int FROM "PromotionUsage"
       WHERE "organizationId" = $1
         AND "createdAt" >= date_trunc('month', NOW())
         AND "customerId" IS NOT NULL) AS "customersTouchedMonth",
      (SELECT COUNT(*)::int FROM "PromotionUsage"
       WHERE "organizationId" = $1
         AND "createdAt" >= date_trunc('month', NOW()) - interval '1 month'
         AND "createdAt" < date_trunc('month', NOW())) AS "usedPrevMonth",
      COALESCE((SELECT SUM("discountAmount") FROM "PromotionUsage"
        WHERE "organizationId" = $1
          AND "createdAt" >= date_trunc('month', NOW()) - interval '1 month'
          AND "createdAt" < date_trunc('month', NOW())), 0)::text AS "discountPrevMonth",
      COALESCE((SELECT SUM(i.total) FROM "Invoice" i
        WHERE i."organizationId" = $1 AND i."promotionId" IS NOT NULL
          AND i."issuedAt" >= date_trunc('month', NOW()) - interval '1 month'
          AND i."issuedAt" < date_trunc('month', NOW())
          AND i.status <> 'VOID'), 0)::text AS "revenuePrevMonth"`,
    [organizationId],
  );
  return {
    activeCount: rows[0]?.activeCount ?? 0,
    usedThisMonth: rows[0]?.usedThisMonth ?? 0,
    discountTotalMonth: Math.round((parseFloat(rows[0]?.discountTotalMonth ?? "0") || 0) * 100) / 100,
    estimatedRevenueMonth:
      Math.round((parseFloat(rows[0]?.estimatedRevenueMonth ?? "0") || 0) * 100) / 100,
    customersTouchedMonth: rows[0]?.customersTouchedMonth ?? 0,
    usedPrevMonth: rows[0]?.usedPrevMonth ?? 0,
    discountPrevMonth: Math.round((parseFloat(rows[0]?.discountPrevMonth ?? "0") || 0) * 100) / 100,
    revenuePrevMonth: Math.round((parseFloat(rows[0]?.revenuePrevMonth ?? "0") || 0) * 100) / 100,
    archivedCount: rows[0]?.archivedCount ?? 0,
    totalCount: rows[0]?.totalCount ?? 0,
  };
}

export async function listPromotions(
  organizationId: string,
  opts: { page: number; limit: number; status?: string | null; search?: string },
): Promise<{ items: PromotionListItem[]; total: number; kpis: PromotionKpis }> {
  const conditions = [`p."organizationId" = $1`, `p."deletedAt" IS NULL`];
  const params: unknown[] = [organizationId];
  let pi = 2;
  if (opts.status) {
    conditions.push(`p.status = $${pi}::"PromotionStatus"`);
    params.push(opts.status);
    pi++;
  }
  if (opts.search) {
    conditions.push(`(p.name ILIKE $${pi} OR COALESCE(p.code,'') ILIKE $${pi})`);
    params.push(containsPattern(opts.search));
    pi++;
  }
  const where = conditions.join(" AND ");
  const offset = (opts.page - 1) * opts.limit;
  const [countRes, listRes, kpis] = await Promise.all([
    pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM "Promotion" p WHERE ${where}`,
      params,
    ),
    pool.query(
      `SELECT p.id, p.name, p.code, p.type::text, p.status::text, p.value::text, p."serviceId", p.category,
              p."minAmount"::text, p."maxUses", p."maxUsesPerCustomer", p."usageCount", p."startsAt", p."endsAt",
              p."timeStart", p."timeEnd", p.weekdays, p.description, p."customerId",
              COALESCE(u."monthUses", 0)::int AS "monthUses",
              COALESCE(u."monthDiscount", 0)::text AS "monthDiscount",
              COALESCE(inv."monthRevenue", 0)::text AS "monthRevenue"
       FROM "Promotion" p
       LEFT JOIN (
         SELECT "promotionId", COUNT(*)::int AS "monthUses", SUM("discountAmount") AS "monthDiscount"
         FROM "PromotionUsage"
         WHERE "organizationId" = $1 AND "createdAt" >= date_trunc('month', NOW())
         GROUP BY "promotionId"
       ) u ON u."promotionId" = p.id
       LEFT JOIN (
         SELECT "promotionId", SUM(total) AS "monthRevenue"
         FROM "Invoice"
         WHERE "organizationId" = $1 AND "promotionId" IS NOT NULL
           AND "issuedAt" >= date_trunc('month', NOW())
           AND status <> 'VOID'
         GROUP BY "promotionId"
       ) inv ON inv."promotionId" = p.id
       WHERE ${where}
       ORDER BY p."createdAt" DESC
       LIMIT $${pi} OFFSET $${pi + 1}`,
      [...params, opts.limit, offset],
    ),
    getPromotionKpis(organizationId),
  ]);
  return {
    items: listRes.rows.map((r) => mapPromo(r as Record<string, unknown>)),
    total: countRes.rows[0]?.total ?? 0,
    kpis,
  };
}

export async function createPromotion(
  organizationId: string,
  input: CreatePromotionInput,
  actor: { id: string; name?: string | null },
): Promise<PromotionListItem> {
  const id = newId("promo");
  // Service et cliente visés doivent appartenir à cet institut (les clés étrangères ne le vérifient pas).
  for (const [table, ref] of [
    ["Service", input.serviceId],
    ["Customer", input.customerId],
  ] as const) {
    if (!ref) continue;
    const { rowCount } = await pool.query(
      `SELECT 1 FROM "${table}" WHERE id = $1 AND "organizationId" = $2`,
      [ref, organizationId],
    );
    if (!rowCount) throw new Error("REFERENCE_NOT_FOUND");
  }
  await pool.query(
    `INSERT INTO "Promotion" (
      id, "organizationId", name, code, type, status, value, "serviceId", category,
      "customerId", "minAmount", "maxUses", "maxUsesPerCustomer", "usageCount",
      "startsAt", "endsAt", "timeStart", "timeEnd", weekdays, description, "updatedAt"
    ) VALUES (
      $1,$2,$3,$4,$5::"PromotionType",$6::"PromotionStatus",$7,$8,$9,
      $10,$11,$12,$13,0,$14,$15,$16,$17,$18,$19,NOW()
    )`,
    [
      id,
      organizationId,
      input.name,
      input.code ?? null,
      input.type,
      input.status ?? "ACTIVE",
      input.value ?? null,
      input.serviceId ?? null,
      input.category ?? null,
      input.customerId ?? null,
      input.minAmount ?? null,
      input.maxUses ?? null,
      input.maxUsesPerCustomer ?? null,
      input.startsAt ? new Date(input.startsAt) : null,
      input.endsAt ? new Date(input.endsAt) : null,
      input.timeStart ?? null,
      input.timeEnd ?? null,
      input.weekdays ?? null,
      input.description ?? null,
    ],
  );
  await writeAuditLog({
    organizationId,
    actorId: actor.id,
    actorName: actor.name,
    entityType: "Promotion",
    entityId: id,
    action: "CREATE",
    after: input,
  });
  const { items } = await listPromotions(organizationId, { page: 1, limit: 1, search: input.name });
  return items.find((p) => p.id === id) ?? items[0];
}

export async function setPromotionStatus(
  organizationId: string,
  promotionId: string,
  status: PromotionStatus,
  actor: { id: string; name?: string | null },
): Promise<PromotionListItem> {
  const updated = await pool.query(
    `UPDATE "Promotion" SET status = $1::"PromotionStatus", "updatedAt" = NOW()
     WHERE id = $2 AND "organizationId" = $3 AND "deletedAt" IS NULL`,
    [status, promotionId, organizationId],
  );
  if (!updated.rowCount) throw new Error("NOT_FOUND");
  await writeAuditLog({
    organizationId,
    actorId: actor.id,
    actorName: actor.name,
    entityType: "Promotion",
    entityId: promotionId,
    action: "STATUS",
    after: { status },
  });
  const { rows } = await pool.query(
    `SELECT id, name, code, type::text, status::text, value::text, "serviceId", category,
            "minAmount"::text, "maxUses", "maxUsesPerCustomer", "usageCount", "startsAt", "endsAt",
            "timeStart", "timeEnd", weekdays, description, "customerId"
     FROM "Promotion" WHERE id = $1 AND "organizationId" = $2`,
    [promotionId, organizationId],
  );
  if (!rows[0]) throw new Error("NOT_FOUND");
  return mapPromo(rows[0] as Record<string, unknown>);
}

/**
 * Recalcule la remise côté serveur — ne jamais faire confiance au frontend.
 * Avec `client` (transaction qui enregistrera l'usage), la promotion est verrouillée FOR UPDATE : le
 * contrôle de maxUses / maxUsesPerCustomer et l'enregistrement de l'usage sont alors sérialisés.
 */
export async function computePromotionDiscount(opts: {
  organizationId: string;
  promotionId?: string | null;
  promotionCode?: string | null;
  serviceId: string;
  serviceCategory?: string | null;
  customerId: string;
  amount: number;
  at?: Date;
  client?: PoolClient;
}): Promise<ComputedPromotionDiscount | null> {
  const at = opts.at ?? new Date();
  const c = opts.client ?? pool;
  const lock = opts.client ? " FOR UPDATE" : "";
  let promo: Record<string, unknown> | null = null;

  if (opts.promotionId) {
    const { rows } = await c.query(
      `SELECT * FROM "Promotion"
       WHERE id = $1 AND "organizationId" = $2 AND "deletedAt" IS NULL${lock}`,
      [opts.promotionId, opts.organizationId],
    );
    promo = (rows[0] as Record<string, unknown>) ?? null;
  } else if (opts.promotionCode) {
    const { rows } = await c.query(
      `SELECT * FROM "Promotion"
       WHERE "organizationId" = $1 AND upper(code) = upper($2) AND "deletedAt" IS NULL
       ORDER BY CASE WHEN status = 'ACTIVE' THEN 0 ELSE 1 END, "updatedAt" DESC${lock}`,
      [opts.organizationId, opts.promotionCode.trim()],
    );
    promo = (rows[0] as Record<string, unknown>) ?? null;
  }
  if (!promo) return null;
  if (String(promo.status) !== "ACTIVE") throw new Error("PROMO_INACTIVE");

  // Promotion réservée à une cliente (récompense fidélité, offre nominative).
  if (promo.customerId && String(promo.customerId) !== opts.customerId) {
    throw new Error("PROMO_CUSTOMER_MISMATCH");
  }

  if (promo.startsAt && new Date(promo.startsAt as Date) > at) throw new Error("PROMO_NOT_STARTED");
  if (promo.endsAt && new Date(promo.endsAt as Date) < at) throw new Error("PROMO_EXPIRED");

  if (promo.serviceId && String(promo.serviceId) !== opts.serviceId) {
    throw new Error("PROMO_SERVICE_MISMATCH");
  }
  if (promo.category && opts.serviceCategory && String(promo.category) !== opts.serviceCategory) {
    throw new Error("PROMO_CATEGORY_MISMATCH");
  }
  const minAmount = promo.minAmount != null ? parseFloat(String(promo.minAmount)) : 0;
  if (opts.amount < minAmount) throw new Error("PROMO_MIN_AMOUNT");

  if (promo.maxUses != null && Number(promo.usageCount) >= Number(promo.maxUses)) {
    throw new Error("PROMO_MAX_USES");
  }
  if (promo.maxUsesPerCustomer != null) {
    const { rows } = await c.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM "PromotionUsage"
       WHERE "promotionId" = $1 AND "customerId" = $2`,
      [promo.id, opts.customerId],
    );
    if ((rows[0]?.n ?? 0) >= Number(promo.maxUsesPerCustomer)) {
      throw new Error("PROMO_MAX_PER_CUSTOMER");
    }
  }

  const type = String(promo.type) as PromotionType;
  if (type === "HAPPY_HOUR" || promo.timeStart || promo.weekdays) {
    if (promo.weekdays) {
      const days = String(promo.weekdays).split(",").map((d) => d.trim());
      if (!days.includes(String(at.getDay()))) throw new Error("PROMO_WEEKDAY");
    }
    if (promo.timeStart && promo.timeEnd) {
      const hhmm = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
      if (hhmm < String(promo.timeStart) || hhmm > String(promo.timeEnd)) {
        throw new Error("PROMO_TIME");
      }
    }
  }

  const value = promo.value != null ? parseFloat(String(promo.value)) : 0;
  let discount = 0;
  if (type === "PERCENTAGE") {
    discount = Math.round(opts.amount * (value / 100) * 100) / 100;
  } else if (type === "FIXED_AMOUNT" || type === "HAPPY_HOUR" || type === "PACKAGE") {
    discount = Math.min(opts.amount, value);
  } else if (type === "FREE_SERVICE") {
    discount = opts.amount;
  }
  discount = Math.max(0, Math.min(opts.amount, discount));
  if (discount <= 0) return null;

  return {
    promotionId: String(promo.id),
    name: String(promo.name),
    code: (promo.code as string) ?? null,
    type,
    discountAmount: discount,
  };
}

export async function recordPromotionUsage(opts: {
  organizationId: string;
  promotionId: string;
  customerId: string;
  appointmentId?: string | null;
  invoiceId?: string | null;
  discountAmount: number;
  idempotencyKey: string;
  client?: PoolClient;
}): Promise<void> {
  const c = opts.client ?? pool;
  if (opts.client) {
    // Même verrou que computePromotionDiscount : l'usage et le compteur sont écrits sous verrou.
    await c.query(
      `SELECT id FROM "Promotion" WHERE id = $1 AND "organizationId" = $2 FOR UPDATE`,
      [opts.promotionId, opts.organizationId],
    );
  }
  await c.query(
    `INSERT INTO "PromotionUsage" (
      id, "organizationId", "promotionId", "customerId", "appointmentId",
      "invoiceId", "discountAmount", "idempotencyKey"
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT ("organizationId", "idempotencyKey") DO NOTHING`,
    [
      newId("prus"),
      opts.organizationId,
      opts.promotionId,
      opts.customerId,
      opts.appointmentId ?? null,
      opts.invoiceId ?? null,
      opts.discountAmount,
      opts.idempotencyKey,
    ],
  );
  await c.query(
    `UPDATE "Promotion" SET "usageCount" = "usageCount" + 1, "updatedAt" = NOW()
     WHERE id = $1 AND "organizationId" = $2
       AND NOT EXISTS (
         SELECT 1 FROM "PromotionUsage"
         WHERE "organizationId" = $2 AND "idempotencyKey" = $3
           AND id <> (
             SELECT id FROM "PromotionUsage"
             WHERE "organizationId" = $2 AND "idempotencyKey" = $3
             LIMIT 1
           )
       )`,
    [opts.promotionId, opts.organizationId, opts.idempotencyKey],
  );
  // Simpler usage count: only increment if insert happened
  // The ON CONFLICT makes increment tricky — use a safer approach:
  await c.query(
    `UPDATE "Promotion" p SET "usageCount" = (
       SELECT COUNT(*) FROM "PromotionUsage" u WHERE u."promotionId" = p.id
     ), "updatedAt" = NOW()
     WHERE p.id = $1 AND p."organizationId" = $2`,
    [opts.promotionId, opts.organizationId],
  );
  await c.query(
    `UPDATE "LoyaltyVisitReward" r
     SET status = 'REDEEMED', "usedAt" = NOW()
     FROM "Promotion" p
     WHERE p.id = $1 AND p."organizationId" = $2
       AND p.description = 'loyalty:' || r.id
       AND r."organizationId" = $2 AND r."customerId" = $3 AND r.status = 'AVAILABLE'`,
    [opts.promotionId, opts.organizationId, opts.customerId],
  );
}
