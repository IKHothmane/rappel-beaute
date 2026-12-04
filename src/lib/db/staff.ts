import { randomBytes } from "crypto";
import type { PoolClient } from "pg";
import { pool } from "@/lib/db/pool";
import { withTransaction } from "@/lib/db/transaction";
import type {
  CreateStaffInput,
  CreateStaffLeaveInput,
  StaffAgendaContext,
  StaffDetail,
  StaffLeaveItem,
  StaffListItem,
  StaffPerformance,
  StaffStatus,
  UpdateStaffInput,
  UpdateStaffLeaveInput,
  UpdateStaffScheduleInput,
} from "@/types/staff";
import { staffDisplayName } from "@/types/staff";

function newId(prefix: string) {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

const STAFF_NAME_SQL = `TRIM(CONCAT(st."firstName", ' ', NULLIF(st."lastName", '')))`;

/**
 * Aligne Staff.status sur les congés APPROUVÉS en cours :
 * - congé terminé / annulé → ACTIVE
 * - congé en cours → ON_LEAVE
 */
export async function syncStaffLeaveStatuses(organizationId: string): Promise<void> {
  await pool.query(
    `UPDATE "Staff" st
     SET status = 'ACTIVE', "updatedAt" = NOW()
     WHERE st."organizationId" = $1
       AND st.status = 'ON_LEAVE'
       AND st."deletedAt" IS NULL
       AND NOT EXISTS (
         SELECT 1
         FROM "StaffLeave" l
         WHERE l."staffId" = st.id
           AND l.status = 'APPROVED'
           AND l."startAt" <= NOW()
           AND l."endAt" >= NOW()
       )`,
    [organizationId],
  );

  await pool.query(
    `UPDATE "Staff" st
     SET status = 'ON_LEAVE', "updatedAt" = NOW()
     WHERE st."organizationId" = $1
       AND st.status = 'ACTIVE'
       AND st."deletedAt" IS NULL
       AND EXISTS (
         SELECT 1
         FROM "StaffLeave" l
         WHERE l."staffId" = st.id
           AND l.status = 'APPROVED'
           AND l."startAt" <= NOW()
           AND l."endAt" >= NOW()
       )`,
    [organizationId],
  );
}

type StaffStatsRow = {
  id: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  position: string | null;
  status: StaffStatus;
  hireDate: Date | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  appointmentCount: string;
  completedCount: string;
  cancelledCount: string;
  noShowCount: string;
  revenue: string;
  serviceNames: string[] | null;
  serviceIds: string[] | null;
};

function computeRating(completed: number, noShow: number, cancelled: number): number | null {
  const total = completed + noShow + cancelled;
  if (total === 0) return null;
  const score = 10 - (noShow / total) * 3 - (cancelled / total) * 1;
  return Math.round(Math.max(5, Math.min(10, score)) * 10) / 10;
}

function rowToListItem(row: StaffStatsRow): StaffListItem {
  const appointmentCount = parseInt(row.appointmentCount, 10) || 0;
  const completed = parseInt(row.completedCount, 10) || 0;
  const noShow = parseInt(row.noShowCount, 10) || 0;
  const cancelled = parseInt(row.cancelledCount, 10) || 0;
  const revenue = parseFloat(row.revenue) || 0;

  return {
    id: row.id,
    firstName: row.firstName,
    lastName: row.lastName,
    displayName: staffDisplayName(row.firstName, row.lastName),
    phone: row.phone,
    email: row.email,
    position: row.position,
    status: row.status,
    hireDate: row.hireDate?.toISOString() ?? null,
    appointmentCount,
    revenue,
    rating: computeRating(completed, noShow, cancelled),
    serviceNames: row.serviceNames ?? [],
    serviceIds: row.serviceIds ?? [],
  };
}

const LIST_FROM = `
  FROM "Staff" st
  LEFT JOIN "Appointment" a ON a."staffId" = st.id
  LEFT JOIN "ServiceStaff" ss ON ss."staffId" = st.id
  LEFT JOIN "Service" s ON s.id = ss."serviceId"
  WHERE st."organizationId" = $1 AND st."deletedAt" IS NULL
`;

export async function listStaff(
  organizationId: string,
  opts: {
    page: number;
    limit: number;
    search?: string;
    status?: StaffStatus | null;
    serviceId?: string | null;
    agenda?: boolean;
  },
): Promise<{ items: StaffListItem[] | StaffAgendaContext[]; total: number }> {
  const { page, limit, search, status, serviceId, agenda } = opts;
  // Remet ACTIVE les employées dont le congé est terminé (évite les faux « En congé »)
  await syncStaffLeaveStatuses(organizationId);
  const conditions = [`st."organizationId" = $1`, `st."deletedAt" IS NULL`];
  const params: unknown[] = [organizationId];
  let pi = 2;

  if (search) {
    conditions.push(
      `(st."firstName" ILIKE $${pi} OR st."lastName" ILIKE $${pi} OR COALESCE(st.phone, '') ILIKE $${pi} OR COALESCE(st.email, '') ILIKE $${pi} OR COALESCE(st.position, '') ILIKE $${pi})`,
    );
    params.push(`%${search}%`);
    pi++;
  }
  if (status) {
    conditions.push(`st.status = $${pi}`);
    params.push(status);
    pi++;
  }
  if (serviceId) {
    conditions.push(`EXISTS (SELECT 1 FROM "ServiceStaff" ss2 WHERE ss2."staffId" = st.id AND ss2."serviceId" = $${pi})`);
    params.push(serviceId);
    pi++;
  }

  const where = conditions.join(" AND ");

  if (agenda) {
    const { rows } = await pool.query<{
      id: string;
      firstName: string;
      lastName: string;
      status: StaffStatus;
    }>(
      `SELECT st.id, st."firstName", st."lastName", st.status
       FROM "Staff" st
       WHERE ${where} AND st.status IN ('ACTIVE', 'ON_LEAVE')
       ORDER BY st."firstName", st."lastName"`,
      params,
    );

    // Une requête par table enfant pour tout le lot (au lieu de 6 requêtes par employée) :
    // évite de saturer le pool de connexions sur les agendas de grandes équipes.
    const children = await loadAgendaChildren(
      rows.map((r) => r.id),
      organizationId,
    );
    const items: StaffAgendaContext[] = rows.map((row) => ({
      id: row.id,
      firstName: row.firstName,
      lastName: row.lastName,
      displayName: staffDisplayName(row.firstName, row.lastName),
      status: row.status,
      schedules: children.schedules.get(row.id) ?? [],
      breaks: children.breaks.get(row.id) ?? [],
      leaves: children.leaves.get(row.id) ?? [],
      overtimes: children.overtimes.get(row.id) ?? [],
      replacementsAsAbsent: children.replacementsAsAbsent.get(row.id) ?? [],
      replacementsAsSubstitute: children.replacementsAsSubstitute.get(row.id) ?? [],
    }));
    return { items, total: items.length };
  }

  const countSql = `SELECT COUNT(DISTINCT st.id)::int AS total FROM "Staff" st WHERE ${where}`;

  const listSql = `
    SELECT
      st.id,
      st."firstName",
      st."lastName",
      st.phone,
      st.email,
      st.position,
      st.status,
      st."hireDate",
      st.notes,
      st."createdAt",
      st."updatedAt",
      COUNT(DISTINCT a.id)::text AS "appointmentCount",
      COUNT(DISTINCT a.id) FILTER (WHERE a.status = 'COMPLETED')::text AS "completedCount",
      COUNT(DISTINCT a.id) FILTER (WHERE a.status = 'CANCELLED')::text AS "cancelledCount",
      COUNT(DISTINCT a.id) FILTER (WHERE a.status = 'NO_SHOW')::text AS "noShowCount",
      COALESCE(SUM(a.price) FILTER (WHERE a.status = 'COMPLETED'), 0)::text AS revenue,
      COALESCE(array_agg(DISTINCT s.name) FILTER (WHERE s.name IS NOT NULL), '{}') AS "serviceNames",
      COALESCE(array_agg(DISTINCT s.id) FILTER (WHERE s.id IS NOT NULL), '{}') AS "serviceIds"
    FROM "Staff" st
    LEFT JOIN "Appointment" a ON a."staffId" = st.id
    LEFT JOIN "ServiceStaff" ss ON ss."staffId" = st.id
    LEFT JOIN "Service" s ON s.id = ss."serviceId"
    WHERE ${where}
    GROUP BY st.id
    ORDER BY st.status = 'ACTIVE' DESC, st."firstName", st."lastName"
    LIMIT $${pi} OFFSET $${pi + 1}
  `;

  const offset = (page - 1) * limit;
  const [countRes, listRes] = await Promise.all([
    pool.query<{ total: number }>(countSql, params),
    pool.query<StaffStatsRow>(listSql, [...params, limit, offset]),
  ]);

  return {
    items: listRes.rows.map(rowToListItem),
    total: countRes.rows[0]?.total ?? 0,
  };
}

function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  }
  return map;
}

type AgendaChildren = {
  schedules: Map<string, StaffAgendaContext["schedules"]>;
  breaks: Map<string, StaffAgendaContext["breaks"]>;
  leaves: Map<string, StaffLeaveItem[]>;
  overtimes: Map<string, StaffAgendaContext["overtimes"]>;
  replacementsAsAbsent: Map<string, StaffAgendaContext["replacementsAsAbsent"]>;
  replacementsAsSubstitute: Map<string, StaffAgendaContext["replacementsAsSubstitute"]>;
};

/**
 * Charge en 6 requêtes (quel que soit le nombre d'employées) les tables enfants de l'agenda.
 * Mêmes filtres et tris que loadSchedules/loadBreaks/loadLeaves, et mêmes bornes [-7 j, +90 j] que les
 * anciens chargeurs unitaires des heures supplémentaires et remplacements; seuls les congés APPROUVÉS
 * sont conservés (comme avant).
 * Les identifiants proviennent d'une liste déjà filtrée par organisation.
 */
async function loadAgendaChildren(staffIds: string[], organizationId: string): Promise<AgendaChildren> {
  const out: AgendaChildren = {
    schedules: new Map(),
    breaks: new Map(),
    leaves: new Map(),
    overtimes: new Map(),
    replacementsAsAbsent: new Map(),
    replacementsAsSubstitute: new Map(),
  };
  if (staffIds.length === 0) return out;

  const from = new Date();
  from.setDate(from.getDate() - 7);
  const to = new Date();
  to.setDate(to.getDate() + 90);

  const [schedRes, breakRes, leaveRes, overtimeRes, absentRes, substituteRes] = await Promise.all([
    pool.query<{ staffId: string; id: string; dayOfWeek: number; startTime: string; endTime: string; active: boolean }>(
      `SELECT sc."staffId", sc.id, sc."dayOfWeek", sc."startTime", sc."endTime", sc.active
       FROM "StaffSchedule" sc
       JOIN "Staff" st ON st.id = sc."staffId"
       WHERE sc."staffId" = ANY($1::text[]) AND st."organizationId" = $2
       ORDER BY sc."dayOfWeek"`,
      [staffIds, organizationId],
    ),
    pool.query<{ staffId: string; id: string; dayOfWeek: number; startTime: string; endTime: string }>(
      `SELECT b."staffId", b.id, b."dayOfWeek", b."startTime", b."endTime"
       FROM "StaffBreak" b
       JOIN "Staff" st ON st.id = b."staffId"
       WHERE b."staffId" = ANY($1::text[]) AND st."organizationId" = $2
       ORDER BY b."dayOfWeek", b."startTime"`,
      [staffIds, organizationId],
    ),
    pool.query<{
      staffId: string;
      id: string;
      startAt: Date;
      endAt: Date;
      type: string;
      reason: string | null;
      status: string;
      createdAt: Date;
    }>(
      `SELECT l."staffId", l.id, l."startAt", l."endAt", l.type::text, l.reason, l.status::text, l."createdAt"
       FROM "StaffLeave" l
       JOIN "Staff" st ON st.id = l."staffId"
       WHERE l."staffId" = ANY($1::text[]) AND st."organizationId" = $2
       ORDER BY l."startAt" DESC`,
      [staffIds, organizationId],
    ),
    pool.query<{ staffId: string; id: string; startAt: Date; endAt: Date; reason: string | null }>(
      `SELECT "staffId", id, "startAt", "endAt", reason FROM "StaffOvertime"
       WHERE "staffId" = ANY($1::text[]) AND "organizationId" = $2
         AND "endAt" >= $3 AND "startAt" <= $4
       ORDER BY "startAt"`,
      [staffIds, organizationId, from, to],
    ),
    pool.query<{
      absentStaffId: string;
      id: string;
      startAt: Date;
      endAt: Date;
      substituteStaffId: string;
      substituteName: string;
    }>(
      `SELECT r."absentStaffId", r.id, r."startAt", r."endAt", r."substituteStaffId",
              CONCAT(s."firstName", ' ', s."lastName") AS "substituteName"
       FROM "StaffReplacement" r
       JOIN "Staff" s ON s.id = r."substituteStaffId"
       WHERE r."absentStaffId" = ANY($1::text[]) AND r."organizationId" = $2 AND r.active = true
         AND r."endAt" >= $3 AND r."startAt" <= $4
       ORDER BY r."startAt"`,
      [staffIds, organizationId, from, to],
    ),
    pool.query<{
      substituteStaffId: string;
      id: string;
      startAt: Date;
      endAt: Date;
      absentStaffId: string;
      absentName: string;
    }>(
      `SELECT r."substituteStaffId", r.id, r."startAt", r."endAt", r."absentStaffId",
              CONCAT(a."firstName", ' ', a."lastName") AS "absentName"
       FROM "StaffReplacement" r
       JOIN "Staff" a ON a.id = r."absentStaffId"
       WHERE r."substituteStaffId" = ANY($1::text[]) AND r."organizationId" = $2 AND r.active = true
         AND r."endAt" >= $3 AND r."startAt" <= $4
       ORDER BY r."startAt"`,
      [staffIds, organizationId, from, to],
    ),
  ]);

  for (const [id, list] of groupBy(schedRes.rows, (r) => r.staffId)) {
    out.schedules.set(
      id,
      list.map((r) => ({ id: r.id, dayOfWeek: r.dayOfWeek, startTime: r.startTime, endTime: r.endTime, active: r.active })),
    );
  }
  for (const [id, list] of groupBy(breakRes.rows, (r) => r.staffId)) {
    out.breaks.set(
      id,
      list.map((r) => ({ id: r.id, dayOfWeek: r.dayOfWeek, startTime: r.startTime, endTime: r.endTime })),
    );
  }
  for (const [id, list] of groupBy(leaveRes.rows, (r) => r.staffId)) {
    out.leaves.set(
      id,
      list
        .map((r) => ({
          id: r.id,
          startAt: r.startAt.toISOString(),
          endAt: r.endAt.toISOString(),
          type: r.type as StaffLeaveItem["type"],
          reason: r.reason,
          status: r.status as StaffLeaveItem["status"],
          createdAt: r.createdAt.toISOString(),
        }))
        .filter((l) => l.status === "APPROVED"),
    );
  }
  for (const [id, list] of groupBy(overtimeRes.rows, (r) => r.staffId)) {
    out.overtimes.set(
      id,
      list.map((r) => ({ id: r.id, startAt: r.startAt.toISOString(), endAt: r.endAt.toISOString(), reason: r.reason })),
    );
  }
  for (const [id, list] of groupBy(absentRes.rows, (r) => r.absentStaffId)) {
    out.replacementsAsAbsent.set(
      id,
      list.map((r) => ({
        id: r.id,
        startAt: r.startAt.toISOString(),
        endAt: r.endAt.toISOString(),
        substituteStaffId: r.substituteStaffId,
        substituteName: r.substituteName.trim(),
      })),
    );
  }
  for (const [id, list] of groupBy(substituteRes.rows, (r) => r.substituteStaffId)) {
    out.replacementsAsSubstitute.set(
      id,
      list.map((r) => ({
        id: r.id,
        startAt: r.startAt.toISOString(),
        endAt: r.endAt.toISOString(),
        absentStaffId: r.absentStaffId,
        absentName: r.absentName.trim(),
      })),
    );
  }
  return out;
}

async function loadSchedules(staffId: string, organizationId: string) {
  const { rows } = await pool.query<{
    id: string;
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    active: boolean;
  }>(
    `SELECT sc.id, sc."dayOfWeek", sc."startTime", sc."endTime", sc.active
     FROM "StaffSchedule" sc
     JOIN "Staff" st ON st.id = sc."staffId"
     WHERE sc."staffId" = $1 AND st."organizationId" = $2
     ORDER BY sc."dayOfWeek"`,
    [staffId, organizationId],
  );
  return rows.map((r) => ({
    id: r.id,
    dayOfWeek: r.dayOfWeek,
    startTime: r.startTime,
    endTime: r.endTime,
    active: r.active,
  }));
}

async function loadBreaks(staffId: string, organizationId: string) {
  const { rows } = await pool.query<{
    id: string;
    dayOfWeek: number;
    startTime: string;
    endTime: string;
  }>(
    `SELECT b.id, b."dayOfWeek", b."startTime", b."endTime"
     FROM "StaffBreak" b
     JOIN "Staff" st ON st.id = b."staffId"
     WHERE b."staffId" = $1 AND st."organizationId" = $2
     ORDER BY b."dayOfWeek", b."startTime"`,
    [staffId, organizationId],
  );
  return rows.map((r) => ({
    id: r.id,
    dayOfWeek: r.dayOfWeek,
    startTime: r.startTime,
    endTime: r.endTime,
  }));
}

async function loadLeaves(staffId: string, organizationId: string): Promise<StaffLeaveItem[]> {
  const { rows } = await pool.query<{
    id: string;
    startAt: Date;
    endAt: Date;
    type: string;
    reason: string | null;
    status: string;
    createdAt: Date;
  }>(
    `SELECT l.id, l."startAt", l."endAt", l.type::text, l.reason, l.status::text, l."createdAt"
     FROM "StaffLeave" l
     JOIN "Staff" st ON st.id = l."staffId"
     WHERE l."staffId" = $1 AND st."organizationId" = $2
     ORDER BY l."startAt" DESC`,
    [staffId, organizationId],
  );
  return rows.map((r) => ({
    id: r.id,
    startAt: r.startAt.toISOString(),
    endAt: r.endAt.toISOString(),
    type: r.type as StaffLeaveItem["type"],
    reason: r.reason,
    status: r.status as StaffLeaveItem["status"],
    createdAt: r.createdAt.toISOString(),
  }));
}

async function loadPerformance(staffId: string, organizationId: string): Promise<StaffPerformance> {
  const { rows } = await pool.query<{
    appointmentCount: string;
    completedCount: string;
    cancelledCount: string;
    noShowCount: string;
    revenue: string;
  }>(
    `SELECT
      COUNT(*)::text AS "appointmentCount",
      COUNT(*) FILTER (WHERE status = 'COMPLETED')::text AS "completedCount",
      COUNT(*) FILTER (WHERE status = 'CANCELLED')::text AS "cancelledCount",
      COUNT(*) FILTER (WHERE status = 'NO_SHOW')::text AS "noShowCount",
      COALESCE(SUM(price) FILTER (WHERE status = 'COMPLETED'), 0)::text AS revenue
     FROM "Appointment" WHERE "staffId" = $1 AND "organizationId" = $2`,
    [staffId, organizationId],
  );

  const monthly = await pool.query<{ month: string; revenue: string }>(
    `SELECT to_char("startAt", 'YYYY-MM') AS month,
            COALESCE(SUM(price), 0)::text AS revenue
     FROM "Appointment"
     WHERE "staffId" = $1 AND "organizationId" = $2 AND status = 'COMPLETED'
       AND "startAt" >= NOW() - INTERVAL '6 months'
     GROUP BY 1 ORDER BY 1`,
    [staffId, organizationId],
  );

  const completed = parseInt(rows[0]?.completedCount ?? "0", 10);
  const noShow = parseInt(rows[0]?.noShowCount ?? "0", 10);
  const cancelled = parseInt(rows[0]?.cancelledCount ?? "0", 10);
  const revenue = parseFloat(rows[0]?.revenue ?? "0") || 0;

  return {
    appointmentCount: parseInt(rows[0]?.appointmentCount ?? "0", 10),
    completedCount: completed,
    cancelledCount: cancelled,
    noShowCount: noShow,
    revenue,
    averageTicket: completed > 0 ? Math.round((revenue / completed) * 100) / 100 : 0,
    rating: computeRating(completed, noShow, cancelled),
    monthlyRevenue: monthly.rows.map((r) => ({
      month: r.month,
      revenue: parseFloat(r.revenue) || 0,
    })),
  };
}

export async function getStaffById(
  organizationId: string,
  staffId: string,
): Promise<StaffDetail | null> {
  const { rows } = await pool.query<StaffStatsRow>(
    `SELECT
      st.id, st."firstName", st."lastName", st.phone, st.email, st.position,
      st.status, st."hireDate", st.notes, st."createdAt", st."updatedAt",
      COUNT(DISTINCT a.id)::text AS "appointmentCount",
      COUNT(DISTINCT a.id) FILTER (WHERE a.status = 'COMPLETED')::text AS "completedCount",
      COUNT(DISTINCT a.id) FILTER (WHERE a.status = 'CANCELLED')::text AS "cancelledCount",
      COUNT(DISTINCT a.id) FILTER (WHERE a.status = 'NO_SHOW')::text AS "noShowCount",
      COALESCE(SUM(a.price) FILTER (WHERE a.status = 'COMPLETED'), 0)::text AS revenue,
      COALESCE(array_agg(DISTINCT s.name) FILTER (WHERE s.name IS NOT NULL), '{}') AS "serviceNames",
      COALESCE(array_agg(DISTINCT s.id) FILTER (WHERE s.id IS NOT NULL), '{}') AS "serviceIds"
    FROM "Staff" st
    LEFT JOIN "Appointment" a ON a."staffId" = st.id
    LEFT JOIN "ServiceStaff" ss ON ss."staffId" = st.id
    LEFT JOIN "Service" s ON s.id = ss."serviceId"
    WHERE st.id = $1 AND st."organizationId" = $2 AND st."deletedAt" IS NULL
    GROUP BY st.id`,
    [staffId, organizationId],
  );
  if (!rows[0]) return null;

  const base = rowToListItem(rows[0]);
  const [schedules, breaks, leaves, services, commissions, performance] = await Promise.all([
    loadSchedules(staffId, organizationId),
    loadBreaks(staffId, organizationId),
    loadLeaves(staffId, organizationId),
    pool.query<{ serviceId: string; serviceName: string; category: string | null; active: boolean }>(
      `SELECT s.id AS "serviceId", s.name AS "serviceName", s.category, s.active
       FROM "ServiceStaff" ss JOIN "Service" s ON s.id = ss."serviceId"
       WHERE ss."staffId" = $1 ORDER BY s.name`,
      [staffId],
    ),
    pool.query<{
      id: string;
      serviceId: string;
      serviceName: string;
      type: string;
      percentage: string | null;
      fixedAmount: string | null;
    }>(
      `SELECT sc.id, sc."serviceId", s.name AS "serviceName", sc.type::text,
              sc.percentage::text, sc."fixedAmount"::text
       FROM "ServiceCommission" sc
       JOIN "Service" s ON s.id = sc."serviceId"
       WHERE sc."staffId" = $1 ORDER BY s.name`,
      [staffId],
    ),
    loadPerformance(staffId, organizationId),
  ]);

  return {
    ...base,
    notes: rows[0].notes,
    schedules,
    breaks,
    leaves,
    services: services.rows.map((s) => ({
      serviceId: s.serviceId,
      serviceName: s.serviceName,
      category: s.category,
      active: s.active,
    })),
    commissions: commissions.rows.map((c) => ({
      id: c.id,
      serviceId: c.serviceId,
      serviceName: c.serviceName,
      type: c.type as "PERCENTAGE" | "FIXED",
      percentage: c.percentage != null ? parseFloat(c.percentage) : null,
      fixedAmount: c.fixedAmount != null ? parseFloat(c.fixedAmount) : null,
    })),
    performance,
    createdAt: rows[0].createdAt.toISOString(),
    updatedAt: rows[0].updatedAt.toISOString(),
  };
}

/**
 * Verrouille l'employée de l'institut dans la transaction de l'appelant.
 * Même erreur pour une employée absente, supprimée ou d'un autre institut : aucune écriture n'a eu lieu.
 */
async function lockStaffInOrganization(
  client: PoolClient,
  organizationId: string,
  staffId: string,
): Promise<void> {
  const { rowCount } = await client.query(
    `SELECT id FROM "Staff" WHERE id = $1 AND "organizationId" = $2 AND "deletedAt" IS NULL FOR UPDATE`,
    [staffId, organizationId],
  );
  if (!rowCount) throw new Error("NOT_FOUND");
}

/**
 * Remplace les services d'une employée. À appeler dans la transaction qui a déjà verrouillé l'employée
 * (lockStaffInOrganization) : la suppression passe malgré tout par une jointure filtrée par institut, et seuls les
 * services de l'institut sont insérés (les identifiants étrangers sont ignorés).
 */
async function syncStaffServices(
  client: PoolClient,
  staffId: string,
  serviceIds: string[],
  organizationId: string,
) {
  await client.query(
    `DELETE FROM "ServiceStaff" ss
     USING "Staff" st
     WHERE ss."staffId" = st.id AND st.id = $1 AND st."organizationId" = $2`,
    [staffId, organizationId],
  );
  if (serviceIds.length === 0) return;
  await client.query(
    `INSERT INTO "ServiceStaff" ("serviceId", "staffId")
     SELECT s.id, st.id
     FROM "Service" s
     JOIN "Staff" st ON st.id = $2 AND st."organizationId" = s."organizationId"
     WHERE s.id = ANY($1::text[]) AND s."organizationId" = $3
     ON CONFLICT DO NOTHING`,
    [serviceIds, staffId, organizationId],
  );
}

export async function createStaff(
  organizationId: string,
  input: CreateStaffInput,
): Promise<StaffDetail> {
  const id = newId("emp");
  // Création et liens de services dans la même transaction : pas d'employée à moitié configurée.
  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO "Staff" (
        id, "organizationId", "firstName", "lastName", phone, email, position,
        status, "hireDate", notes, "updatedAt"
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())`,
      [
        id,
        organizationId,
        input.firstName,
        input.lastName ?? "",
        input.phone ?? null,
        input.email ?? null,
        input.position ?? null,
        input.status ?? "ACTIVE",
        input.hireDate ? new Date(input.hireDate) : null,
        input.notes ?? null,
      ],
    );
    if (input.serviceIds) {
      await syncStaffServices(client, id, input.serviceIds, organizationId);
    }
  });

  const detail = await getStaffById(organizationId, id);
  if (!detail) throw new Error("Staff introuvable après création.");
  return detail;
}

export async function updateStaff(
  organizationId: string,
  staffId: string,
  input: UpdateStaffInput,
): Promise<StaffDetail> {
  const sets: string[] = [];
  const params: unknown[] = [];
  let pi = 1;

  const setField = (col: string, val: unknown) => {
    sets.push(`"${col}" = $${pi}`);
    params.push(val);
    pi++;
  };

  if (input.firstName !== undefined) setField("firstName", input.firstName);
  if (input.lastName !== undefined) setField("lastName", input.lastName);
  if (input.phone !== undefined) setField("phone", input.phone ?? null);
  if (input.email !== undefined) setField("email", input.email ?? null);
  if (input.position !== undefined) setField("position", input.position ?? null);
  if (input.status !== undefined) setField("status", input.status);
  if (input.hireDate !== undefined) {
    setField("hireDate", input.hireDate ? new Date(input.hireDate) : null);
  }
  if (input.notes !== undefined) setField("notes", input.notes ?? null);

  // Le contrôle d'appartenance précède toute suppression ou insertion de lien ; le tout est atomique.
  await withTransaction(async (client) => {
    await lockStaffInOrganization(client, organizationId, staffId);

    if (input.serviceIds !== undefined) {
      await syncStaffServices(client, staffId, input.serviceIds, organizationId);
    }

    if (sets.length > 0) {
      sets.push(`"updatedAt" = NOW()`);
      params.push(staffId, organizationId);
      await client.query(
        `UPDATE "Staff" SET ${sets.join(", ")} WHERE id = $${pi} AND "organizationId" = $${pi + 1} AND "deletedAt" IS NULL`,
        params,
      );
    }
  });

  const detail = await getStaffById(organizationId, staffId);
  if (!detail) throw new Error("NOT_FOUND");
  return detail;
}

export async function updateStaffSchedule(
  organizationId: string,
  staffId: string,
  input: UpdateStaffScheduleInput,
): Promise<StaffDetail> {
  await withTransaction(async (client) => {
    await lockStaffInOrganization(client, organizationId, staffId);
    await client.query(
      `DELETE FROM "StaffSchedule" sc USING "Staff" st
       WHERE sc."staffId" = st.id AND st.id = $1 AND st."organizationId" = $2`,
      [staffId, organizationId],
    );
    await client.query(
      `DELETE FROM "StaffBreak" b USING "Staff" st
       WHERE b."staffId" = st.id AND st.id = $1 AND st."organizationId" = $2`,
      [staffId, organizationId],
    );

    for (const s of input.schedules) {
      await client.query(
        `INSERT INTO "StaffSchedule" (id, "staffId", "dayOfWeek", "startTime", "endTime", active)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [newId("sch"), staffId, s.dayOfWeek, s.startTime, s.endTime, s.active],
      );
    }
    for (const b of input.breaks) {
      await client.query(
        `INSERT INTO "StaffBreak" (id, "staffId", "dayOfWeek", "startTime", "endTime")
         VALUES ($1,$2,$3,$4,$5)`,
        [newId("brk"), staffId, b.dayOfWeek, b.startTime, b.endTime],
      );
    }
  });

  const detail = await getStaffById(organizationId, staffId);
  if (!detail) throw new Error("NOT_FOUND");
  return detail;
}

export async function createStaffLeave(
  organizationId: string,
  staffId: string,
  input: CreateStaffLeaveInput,
): Promise<StaffLeaveItem> {
  const id = newId("lv");
  await withTransaction(async (client) => {
    await lockStaffInOrganization(client, organizationId, staffId);
    await client.query(
      `INSERT INTO "StaffLeave" (id, "staffId", "startAt", "endAt", type, reason, status, "updatedAt")
       VALUES ($1,$2,$3,$4,$5::"LeaveType",$6,$7::"LeaveStatus",NOW())`,
      [
        id,
        staffId,
        new Date(input.startAt),
        new Date(input.endAt),
        input.type ?? "CONGE",
        input.reason ?? null,
        input.status ?? "APPROVED",
      ],
    );
  });

  await syncStaffLeaveStatuses(organizationId);

  const leaves = await loadLeaves(staffId, organizationId);
  const created = leaves.find((l) => l.id === id);
  if (!created) throw new Error("Leave introuvable.");
  return created;
}

export async function updateStaffLeave(
  organizationId: string,
  staffId: string,
  leaveId: string,
  input: UpdateStaffLeaveInput,
): Promise<StaffLeaveItem> {
  const sets: string[] = [];
  const params: unknown[] = [];
  let pi = 1;

  if (input.startAt !== undefined) {
    sets.push(`"startAt" = $${pi}`);
    params.push(new Date(input.startAt));
    pi++;
  }
  if (input.endAt !== undefined) {
    sets.push(`"endAt" = $${pi}`);
    params.push(new Date(input.endAt));
    pi++;
  }
  if (input.type !== undefined) {
    sets.push(`type = $${pi}::"LeaveType"`);
    params.push(input.type);
    pi++;
  }
  if (input.reason !== undefined) {
    sets.push(`reason = $${pi}`);
    params.push(input.reason ?? null);
    pi++;
  }
  if (input.status !== undefined) {
    sets.push(`status = $${pi}::"LeaveStatus"`);
    params.push(input.status);
    pi++;
  }

  if (sets.length === 0) {
    const leaves = await loadLeaves(staffId, organizationId);
    const found = leaves.find((l) => l.id === leaveId);
    if (!found) throw new Error("NOT_FOUND");
    return found;
  }

  sets.push(`"updatedAt" = NOW()`);
  params.push(leaveId, staffId, organizationId);

  const { rowCount } = await pool.query(
    `UPDATE "StaffLeave" l SET ${sets.join(", ")}
     FROM "Staff" st
     WHERE l.id = $${pi} AND l."staffId" = $${pi + 1} AND st.id = l."staffId" AND st."organizationId" = $${pi + 2}`,
    params,
  );
  if (!rowCount) throw new Error("NOT_FOUND");

  await syncStaffLeaveStatuses(organizationId);

  const leaves = await loadLeaves(staffId, organizationId);
  const updated = leaves.find((l) => l.id === leaveId);
  if (!updated) throw new Error("NOT_FOUND");
  return updated;
}

export { STAFF_NAME_SQL };
