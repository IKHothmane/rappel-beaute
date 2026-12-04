import { writeAuditLog } from "@/lib/db/audit";
import { pool } from "@/lib/db/pool";
import { newId } from "@/lib/db/ids";
import type { Appointment, AppointmentPaymentState, CreateAppointmentInput } from "@/types/appointment";

function paymentState(amountDue: number, netPaid: number): AppointmentPaymentState {
  const due = Math.round(Math.max(0, amountDue) * 100) / 100;
  const paid = Math.round(netPaid * 100) / 100;
  const remaining = Math.max(0, Math.round((due - paid) * 100) / 100);
  if (remaining <= 0.01) return "paid";
  if (paid > 0.009) return "partial";
  return "unpaid";
}

/**
 * Vente boutique rattachée à un rendez-vous : sa facture et son règlement n'entrent jamais dans le
 * solde de la prestation. Une facture boutique est celle qu'une PosSale référence (jamais les notes).
 * Les arguments sont des références SQL écrites dans le code, jamais des valeurs reçues.
 */
export function shopInvoiceSql(invoiceIdRef: string): string {
  return `EXISTS (SELECT 1 FROM "PosSale" ps WHERE ps."invoiceId" = ${invoiceIdRef})`;
}

/**
 * Règlement boutique : celui de la vente (PosSale."paymentId", porté par sa facture) ou un
 * remboursement de ce règlement (le remboursement n'a pas d'invoiceId : on passe par
 * parentPaymentId). Un règlement de prestation rattaché par erreur à une facture boutique n'en est
 * pas un. Avec `saleInvoiceIdRef`, limite à la vente de cette facture.
 */
export function shopPaymentSql(paymentAlias: string, saleInvoiceIdRef?: string): string {
  return `EXISTS (
    SELECT 1 FROM "Payment" sp
    JOIN "PosSale" ps ON ps."invoiceId" = sp."invoiceId"
      AND (ps."paymentId" = sp.id OR ps."paymentId" IS NULL)
    WHERE sp.id IN (
      ${paymentAlias}.id,
      CASE WHEN ${paymentAlias}.kind = 'REFUND' THEN ${paymentAlias}."parentPaymentId" END
    )${saleInvoiceIdRef ? ` AND ps."invoiceId" = ${saleInvoiceIdRef}` : ""}
  )`;
}

export type AppointmentRow = {
  id: string;
  organizationId: string;
  customerId: string;
  customerFirstName: string | null;
  customerLastName: string | null;
  serviceId: string | null;
  serviceName: string | null;
  servicePrice: string | null;
  staffId: string | null;
  staffFirstName: string | null;
  staffLastName: string | null;
  resourceId: string | null;
  resourceName: string | null;
  startAt: Date;
  endAt: Date;
  price: string;
  promotionId: string | null;
  promotionCode: string | null;
  promotionName: string | null;
  promotionType: string | null;
  promotionValue: string | null;
  amountDue: string | null;
  netPaid: string | null;
  deposit: string | null;
  depositState: string;
  depositDueAt: Date | null;
  status: Appointment["status"];
  notes: string | null;
};

const SELECT = `
  SELECT
    a.id,
    a."organizationId",
    a."customerId",
    c."firstName" AS "customerFirstName",
    c."lastName" AS "customerLastName",
    a."serviceId",
    COALESCE(s.name, a."serviceNameSnapshot") AS "serviceName",
    s.price::text AS "servicePrice",
    a."staffId",
    st."firstName" AS "staffFirstName",
    st."lastName" AS "staffLastName",
    a."resourceId",
    r.name AS "resourceName",
    a."startAt",
    a."endAt",
    a.price::text,
    a."promotionId",
    promo.code AS "promotionCode",
    promo.name AS "promotionName",
    promo.type::text AS "promotionType",
    promo.value::text AS "promotionValue",
    COALESCE((
      SELECT i.total::text
      FROM "Invoice" i
      WHERE i."appointmentId" = a.id
        AND i."organizationId" = a."organizationId"
        AND i.status <> 'VOID'
        AND NOT ${shopInvoiceSql("i.id")}
      ORDER BY i."createdAt" DESC
      LIMIT 1
    ), a.price::text) AS "amountDue",
    COALESCE((
      SELECT SUM(
        CASE WHEN p.kind = 'REFUND' THEN -p.amount ELSE p.amount END
      )::text
      FROM "Payment" p
      WHERE p."appointmentId" = a.id
        AND p."organizationId" = a."organizationId"
        AND p.status = 'COMPLETED'
        AND NOT ${shopPaymentSql("p")}
    ), '0') AS "netPaid",
    a.deposit::text,
    a."depositState"::text AS "depositState",
    a."depositDueAt",
    a.status,
    a.notes
  FROM "Appointment" a
  LEFT JOIN "Customer" c ON c.id = a."customerId"
  LEFT JOIN "Service" s ON s.id = a."serviceId"
  LEFT JOIN "Staff" st ON st.id = a."staffId"
  LEFT JOIN "Resource" r ON r.id = a."resourceId"
  LEFT JOIN "Promotion" promo ON promo.id = a."promotionId" AND promo."deletedAt" IS NULL
`;

function personName(
  first: string | null,
  last: string | null,
  fallback: string,
): string {
  const name = `${first ?? ""} ${last ?? ""}`.trim();
  return name || fallback;
}

export function promotionDiscount(ticket: number, servicePrice: number, type: string | null, value: string | null) {
  if (!type) return 0;
  const base = servicePrice > 0 ? Math.min(ticket, servicePrice) : ticket;
  const amount = value != null ? Number(value) : 0;
  if (type === "FREE_SERVICE") return base;
  if (type === "PERCENTAGE") return Math.round(base * (amount / 100) * 100) / 100;
  if (type === "FIXED_AMOUNT" || type === "HAPPY_HOUR" || type === "PACKAGE") return Math.min(base, Math.max(0, amount));
  return 0;
}

export function rowToDto(row: AppointmentRow): Appointment {
  const price = Number(row.price);
  const servicePrice = Number(row.servicePrice ?? 0);
  const discount = promotionDiscount(price, servicePrice, row.promotionType, row.promotionValue);
  return {
    id: row.id,
    organizationId: row.organizationId,
    customerId: row.customerId,
    customerName: personName(row.customerFirstName, row.customerLastName, "Cliente inconnue"),
    serviceId: row.serviceId ?? "",
    serviceName: row.serviceName?.trim() || "Service inconnu",
    staffId: row.staffId ?? "",
    staffName: row.staffId
      ? personName(row.staffFirstName, row.staffLastName, "Employée")
      : "Sans employée",
    resourceId: row.resourceId ?? undefined,
    resourceName: row.resourceName ?? undefined,
    startAt: row.startAt.toISOString(),
    endAt: row.endAt.toISOString(),
    price,
    promotionId: row.promotionId,
    promotionCode: row.promotionCode,
    promotionName: row.promotionName,
    discount,
    amountDue: Number(row.amountDue ?? row.price),
    netPaid: Number(row.netPaid ?? 0),
    paymentState: paymentState(Number(row.amountDue ?? row.price), Number(row.netPaid ?? 0)),
    deposit: row.deposit != null ? Number(row.deposit) : undefined,
    depositState: (row.depositState as Appointment["depositState"]) ?? "NOT_REQUIRED",
    depositDueAt: row.depositDueAt?.toISOString() ?? null,
    status: row.status,
    notes: row.notes ?? undefined,
  };
}

export async function getOrgIdBySlug(slug: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM "Organization" WHERE slug = $1 LIMIT 1`,
    [slug],
  );
  if (!rows[0]) throw new Error(`Organisation introuvable: ${slug}`);
  return rows[0].id;
}

const ELAPSED_STATUSES = `('CONFIRMED', 'ARRIVED', 'IN_PROGRESS')`;

/** Passe en Terminé les RDV dont la durée prévue (endAt) est dépassée. */
async function completeElapsedAppointments(organizationId: string): Promise<void> {
  const { rows } = await pool.query<{ id: string; serviceId: string | null }>(
    `UPDATE "Appointment"
     SET status = 'COMPLETED'::"AppointmentStatus", "updatedAt" = NOW()
     WHERE "organizationId" = $1
       AND "endAt" < NOW()
       AND "endAt" > NOW() - INTERVAL '2 days'
       AND status IN ${ELAPSED_STATUSES}
     RETURNING id, "serviceId"`,
    [organizationId],
  );

  if (rows.length === 0) return;

  const { onAppointmentCompleted } = await import("@/lib/db/invoices");
  for (const row of rows) {
    if (row.serviceId) {
      try {
        await onAppointmentCompleted({
          organizationId,
          appointmentId: row.id,
          serviceId: row.serviceId,
          userId: null,
        });
      } catch (e) {
        console.error("[completeElapsedAppointments]", row.id, e);
      }
    }
  }
}

export async function listAppointmentsByOrg(
  organizationId: string,
  range?: { from?: Date; to?: Date },
): Promise<Appointment[]> {
  try {
    const { expireOverdueDepositAppointments } = await import("@/lib/db/booking-policy");
    await expireOverdueDepositAppointments(organizationId);
  } catch {
    /* ignore */
  }
  try {
    await completeElapsedAppointments(organizationId);
  } catch {
    /* ignore */
  }
  try {
    const { dispatchDueCustomerPushes } = await import("@/lib/push/customer-push");
    await dispatchDueCustomerPushes(organizationId);
  } catch {
    /* ignore */
  }
  const params: unknown[] = [organizationId];
  let where = `WHERE a."organizationId" = $1`;
  if (range?.from) {
    params.push(range.from);
    where += ` AND a."startAt" >= $${params.length}`;
  }
  if (range?.to) {
    params.push(range.to);
    where += ` AND a."startAt" < $${params.length}`;
  }
  const { rows } = await pool.query<AppointmentRow>(
    `${SELECT} ${where} ORDER BY a."startAt" ASC`,
    params,
  );
  return rows.map(rowToDto);
}

/**
 * Les clés étrangères PostgreSQL ne vérifient pas l'institut (les contrôles de référence ignorent RLS) :
 * sans cette garde, un rendez-vous pourrait pointer vers la cliente, l'employée, le service ou la ressource
 * d'un autre institut. Audit RLS, risque R4.
 */
export async function assertAppointmentReferences(
  organizationId: string,
  refs: {
    customerId?: string | null;
    serviceId?: string | null;
    staffId?: string | null;
    resourceId?: string | null;
    promotionId?: string | null;
  },
): Promise<void> {
  const checks: Array<
    ["Customer" | "Service" | "Staff" | "Resource" | "Promotion", string | null | undefined]
  > = [
    ["Customer", refs.customerId],
    ["Service", refs.serviceId],
    ["Staff", refs.staffId],
    ["Resource", refs.resourceId],
    ["Promotion", refs.promotionId],
  ];
  for (const [table, id] of checks) {
    if (!id) continue;
    const { rowCount } = await pool.query(
      `SELECT 1 FROM "${table}" WHERE id = $1 AND "organizationId" = $2`,
      [id, organizationId],
    );
    if (!rowCount) throw new Error("REFERENCE_NOT_FOUND");
  }
}

/**
 * Prix catalogue d'un rendez-vous : prestation principale + prestations additionnelles listées dans la
 * ligne `extras:` des notes (format écrit par l'agenda). Seuls les services de l'institut comptent.
 */
export async function resolveCatalogPrice(
  organizationId: string,
  serviceId: string,
  notes?: string | null,
): Promise<number> {
  const extraIds: string[] = [];
  for (const line of (notes ?? "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("extras:")) continue;
    for (const part of trimmed.slice("extras:".length).split(",")) {
      const id = part.trim();
      if (id && id !== serviceId && id.length <= 100 && !extraIds.includes(id)) extraIds.push(id);
    }
  }
  const ids = [serviceId, ...extraIds.slice(0, 20)];
  const { rows } = await pool.query<{ id: string; price: string }>(
    `SELECT id, price::text FROM "Service" WHERE "organizationId" = $1 AND id = ANY($2::text[])`,
    [organizationId, ids],
  );
  const total = rows.reduce((sum, r) => sum + (parseFloat(r.price) || 0), 0);
  return Math.round(total * 100) / 100;
}

export type CreateAppointmentRowInput = Omit<CreateAppointmentInput, "price" | "resourceId"> & {
  price?: number;
  /** null : sans ressource. */
  resourceId?: string | null;
};

export type AppointmentPatch = Partial<
  Omit<CreateAppointmentInput, "resourceId"> & {
    resourceId: string | null;
    status: Appointment["status"];
    promotionId: string | null;
  }
>;

/**
 * Création. `allowCustomPricing` (OWNER/MANAGER) honore le prix et l'acompte reçus ; sinon le prix est
 * recalculé depuis le catalogue et l'acompte vient du service et de la politique de réservation.
 */
export async function createAppointmentRow(
  organizationId: string,
  rawInput: CreateAppointmentRowInput,
  opts: { actor?: { id: string; name?: string | null }; allowCustomPricing?: boolean } = {},
): Promise<Appointment> {
  await assertAppointmentReferences(organizationId, rawInput);
  const id = newId("apt", "-");

  const catalogPrice = await resolveCatalogPrice(organizationId, rawInput.serviceId, rawInput.notes);
  const customPricing = Boolean(opts.allowCustomPricing);
  const price = customPricing && rawInput.price !== undefined ? rawInput.price : catalogPrice;
  const input = { ...rawInput, price, deposit: customPricing ? rawInput.deposit : undefined };

  let depositAmount = input.deposit ?? null;
  let depositState = "NOT_REQUIRED";
  let depositDueAt: Date | null = null;

  try {
    const { resolveDepositRequirement } = await import("@/lib/db/booking-policy");
    let serviceDeposit = input.deposit ?? null;
    if (serviceDeposit == null) {
      const svc = await pool.query<{ deposit: string | null }>(
        `SELECT deposit::text FROM "Service" WHERE id = $1 AND "organizationId" = $2`,
        [input.serviceId, organizationId],
      );
      serviceDeposit =
        svc.rows[0]?.deposit != null ? parseFloat(svc.rows[0].deposit) : null;
    }
    const req = await resolveDepositRequirement({
      organizationId,
      customerId: input.customerId,
      serviceDeposit,
      price: input.price,
    });
    if (req.amount > 0) {
      depositAmount = req.amount;
      depositState = req.state;
      depositDueAt = req.dueAt;
    }
  } catch (e) {
    console.error("[createAppointmentRow] deposit resolve", e);
  }

  await pool.query(
    `INSERT INTO "Appointment" (
      id, "organizationId", "customerId", "serviceId", "serviceNameSnapshot", "staffId", "resourceId",
      "startAt", "endAt", price, deposit, "depositState", "depositDueAt",
      status, source, notes, "updatedAt"
    ) VALUES (
      $1,$2,$3,$4,(SELECT name FROM "Service" WHERE id = $4),$5,$6,$7,$8,$9,$10,$11::"DepositState",$12,
      'PENDING',$13::"AppointmentSource",$14,NOW()
    )`,
    [
      id,
      organizationId,
      input.customerId,
      input.serviceId,
      input.staffId || null,
      input.resourceId ?? null,
      new Date(input.startAt),
      new Date(input.endAt),
      input.price,
      depositAmount,
      depositState,
      depositDueAt,
      input.source ?? "MANUAL",
      input.notes ?? null,
    ],
  );

  if (Math.abs(price - catalogPrice) > 0.004 || input.deposit !== undefined) {
    // Prix ou acompte fixé hors catalogue : tracé (le rendez-vous est déjà enregistré, l'échec est journalisé).
    try {
      await writeAuditLog({
        organizationId,
        actorId: opts.actor?.id ?? null,
        actorName: opts.actor?.name,
        entityType: "Appointment",
        entityId: id,
        action: "APPOINTMENT_PRICE_OVERRIDE",
        before: { catalogPrice },
        after: { price, deposit: input.deposit ?? null },
      });
    } catch (e) {
      console.error("[createAppointmentRow] audit price", e);
    }
  }

  const { rows } = await pool.query<AppointmentRow>(`${SELECT} WHERE a.id = $1`, [id]);
  const appointment = rowToDto(rows[0]);

  try {
    const { notifyAppointmentCreated } = await import("@/lib/notifications/emitter");
    await notifyAppointmentCreated(organizationId, appointment);
  } catch (e) {
    console.error("[createAppointmentRow] notification", e);
  }

  try {
    const { syncAppointmentToGoogle } = await import("@/lib/integrations/google-calendar-sync");
    syncAppointmentToGoogle(organizationId, appointment);
  } catch (e) {
    console.error("[createAppointmentRow] google calendar", e);
  }

  return appointment;
}

export async function getAppointmentById(
  id: string,
  organizationId: string,
  options: { readOnly?: boolean } = {},
): Promise<Appointment | null> {
  // Lecture publique (page de confirmation) : aucune écriture (statuts, factures, commissions) déclenchée par un GET.
  if (!options.readOnly) {
    try {
      await completeElapsedAppointments(organizationId);
    } catch {
      /* ignore */
    }
  }
  const { rows } = await pool.query<AppointmentRow>(
    `${SELECT} WHERE a.id = $1 AND a."organizationId" = $2`,
    [id, organizationId],
  );
  return rows[0] ? rowToDto(rows[0]) : null;
}

export async function updateAppointmentRow(
  id: string,
  organizationId: string,
  patch: AppointmentPatch,
  opts?: {
    actor?: { id: string; name?: string | null };
    cancelledByInstitute?: boolean;
  },
): Promise<Appointment | null> {
  await assertAppointmentReferences(organizationId, {
    customerId: patch.customerId,
    serviceId: patch.serviceId,
    staffId: patch.staffId,
    resourceId: patch.resourceId,
    promotionId: patch.promotionId,
  });
  const previous = await getAppointmentById(id, organizationId);

  const fields: string[] = [];
  const values: unknown[] = [];
  let i = 1;

  const set = (col: string, val: unknown) => {
    fields.push(`"${col}" = $${i++}`);
    values.push(val);
  };

  if (patch.customerId) set("customerId", patch.customerId);
  if (patch.serviceId) {
    set("serviceId", patch.serviceId);
    fields.push(`"serviceNameSnapshot" = (SELECT name FROM "Service" WHERE id = $${i - 1})`);
  }
  if (patch.staffId !== undefined) set("staffId", patch.staffId || null);
  if (patch.resourceId !== undefined) set("resourceId", patch.resourceId ?? null);
  if (patch.startAt) set("startAt", new Date(patch.startAt));
  if (patch.endAt) set("endAt", new Date(patch.endAt));
  if (patch.price !== undefined) set("price", patch.price);
  if ("promotionId" in patch) set("promotionId", patch.promotionId ?? null);
  if (patch.deposit !== undefined) set("deposit", patch.deposit ?? null);
  if (patch.notes !== undefined) set("notes", patch.notes ?? null);
  if (patch.status) set("status", patch.status);

  if (fields.length === 0) return null;

  fields.push(`"updatedAt" = NOW()`);
  values.push(id, organizationId);

  // Prix, acompte ou promotion modifiés : le journal d'audit est écrit dans la même transaction.
  const pricingBefore = previous
    ? { price: previous.price, deposit: previous.deposit ?? null, promotionId: previous.promotionId ?? null }
    : null;
  const pricingChanged =
    pricingBefore !== null &&
    ((patch.price !== undefined && Math.abs(patch.price - pricingBefore.price) > 0.004) ||
      (patch.deposit !== undefined && (patch.deposit ?? null) !== pricingBefore.deposit) ||
      ("promotionId" in patch && (patch.promotionId ?? null) !== pricingBefore.promotionId));

  const client = await pool.connect();
  let updatedCount = 0;
  try {
    await client.query("BEGIN");
    const updated = await client.query(
      `UPDATE "Appointment" SET ${fields.join(", ")} WHERE id = $${i} AND "organizationId" = $${i + 1}`,
      values,
    );
    updatedCount = updated.rowCount ?? 0;
    if (updatedCount > 0 && pricingChanged && pricingBefore) {
      await writeAuditLog({
        organizationId,
        actorId: opts?.actor?.id ?? "system",
        actorName: opts?.actor?.name,
        entityType: "Appointment",
        entityId: id,
        action: "APPOINTMENT_PRICE_CHANGED",
        before: pricingBefore,
        after: {
          price: patch.price !== undefined ? patch.price : pricingBefore.price,
          deposit: patch.deposit !== undefined ? (patch.deposit ?? null) : pricingBefore.deposit,
          promotionId: "promotionId" in patch ? (patch.promotionId ?? null) : pricingBefore.promotionId,
        },
        client,
      });
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }

  if (updatedCount === 0) return null;

  const { rows } = await pool.query<AppointmentRow>(
    `${SELECT} WHERE a.id = $1 AND a."organizationId" = $2`,
    [id, organizationId],
  );
  const appointment = rows[0] ? rowToDto(rows[0]) : null;

  if (appointment && previous) {
    const moved =
      (patch.startAt && patch.startAt !== previous.startAt) ||
      (patch.endAt && patch.endAt !== previous.endAt) ||
      (patch.staffId && patch.staffId !== previous.staffId) ||
      (patch.resourceId !== undefined && patch.resourceId !== previous.resourceId);

    if (moved) {
      try {
        const { writeAuditLog } = await import("@/lib/db/audit");
        await writeAuditLog({
          organizationId,
          actorId: opts?.actor?.id ?? "system",
          actorName: opts?.actor?.name,
          entityType: "Appointment",
          entityId: id,
          action: "APPOINTMENT_RESCHEDULED",
          before: {
            startAt: previous.startAt,
            endAt: previous.endAt,
            staffId: previous.staffId,
            resourceId: previous.resourceId,
          },
          after: {
            startAt: appointment.startAt,
            endAt: appointment.endAt,
            staffId: appointment.staffId,
            resourceId: appointment.resourceId,
          },
        });
      } catch (e) {
        console.error("[updateAppointmentRow] audit move", e);
      }
      try {
        const { notifyAppointmentRescheduled } = await import("@/lib/notifications/emitter");
        await notifyAppointmentRescheduled(organizationId, appointment, {
          startAt: previous.startAt,
          staffId: previous.staffId,
          staffName: previous.staffName,
        });
      } catch (e) {
        console.error("[updateAppointmentRow] notify move", e);
      }
    }
  }

  if (appointment && previous && patch.status && patch.status !== previous.status) {
    try {
      const { notifyAppointmentStatusChange } = await import("@/lib/notifications/emitter");
      await notifyAppointmentStatusChange(organizationId, appointment, previous.status);
    } catch (e) {
      console.error("[updateAppointmentRow] notification", e);
    }
    try {
      const { applyDepositOnStatusChange } = await import("@/lib/db/booking-policy");
      await applyDepositOnStatusChange({
        organizationId,
        appointmentId: id,
        previousStatus: previous.status,
        nextStatus: patch.status,
        cancelledByInstitute:
          opts?.cancelledByInstitute ??
          (patch.status === "CANCELLED" || patch.status === "NO_SHOW"),
        actor: opts?.actor ?? { id: "system", name: "Système" },
      });
    } catch (e) {
      console.error("[updateAppointmentRow] deposit policy", e);
    }

    if (patch.status === "CANCELLED" && previous.status !== "CANCELLED") {
      try {
        const { notifyWaitingListOnCancellation } = await import("@/lib/db/waiting-list");
        await notifyWaitingListOnCancellation({
          organizationId,
          appointmentId: id,
          serviceId: previous.serviceId,
          staffId: previous.staffId,
          startAt: new Date(previous.startAt),
          actor: opts?.actor ?? { id: "system", name: "Système" },
        });
      } catch (e) {
        console.error("[updateAppointmentRow] waiting list", e);
      }
    }
  }

  const latest = appointment ? await getAppointmentById(id, organizationId) : null;
  if (latest) {
    try {
      const { syncAppointmentToGoogle } = await import("@/lib/integrations/google-calendar-sync");
      syncAppointmentToGoogle(organizationId, latest);
    } catch (e) {
      console.error("[updateAppointmentRow] google calendar", e);
    }
  }
  return latest;
}

export function isExclusionViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: string }).code === "23P01"
  );
}
