import type { PoolClient } from "pg";
import type { PlatformSessionUser } from "@/lib/auth/types";
import { newId } from "@/lib/db/ids";
import { writePlatformAuditLog } from "@/lib/db/platform-audit";
import { pool } from "@/lib/db/pool";
import { withTransaction } from "@/lib/db/transaction";
import { DEFAULT_PROSPECTION_CONTENT, type ProspectionContent } from "@/lib/email/prospection";
import {
  CAMPAIGN_STATUSES,
  type AudiencePreview,
  type CampaignDto,
  type CampaignInput,
  type CampaignStats,
  type CampaignStatus,
} from "@/lib/prospects/campaigns/types";
import { normalizeEmail } from "@/lib/prospects/validation";

/**
 * Campagnes e-mail de prospection (tables plateforme : migration 20261205100000_prospect_email_campaigns).
 * Accès réservé à la portée « platform » : routes du back-office, et routes cron / webhook / désinscription qui
 * l'adoptent explicitement après avoir vérifié leur secret ou leur signature.
 */

const actorName = (actor: PlatformSessionUser) => `${actor.firstName} ${actor.lastName}`.trim();

export class CampaignNotFoundError extends Error {
  constructor() {
    super("CAMPAIGN_NOT_FOUND");
    this.name = "CampaignNotFoundError";
  }
}
export class CampaignStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CampaignStateError";
  }
}

type CampaignRow = {
  id: string;
  name: string;
  subject: string;
  content: Partial<ProspectionContent> | null;
  cities: string[];
  categories: string[];
  status: string;
  scheduledFor: Date | null;
  perRun: number;
  totalRecipients: number;
  createdByName: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
} & Partial<Record<keyof CampaignStats, string | number>>;

const STATS_SQL = `
  count(r.id) AS "total",
  count(*) FILTER (WHERE r.status = 'PENDING') AS "pending",
  count(*) FILTER (WHERE r.status = 'SENDING') AS "sending",
  count(*) FILTER (WHERE r.status = 'SENT') AS "sent",
  count(*) FILTER (WHERE r.status = 'FAILED') AS "failed",
  count(*) FILTER (WHERE r.status = 'SKIPPED') AS "skipped",
  count(r."deliveredAt") AS "delivered",
  count(r."openedAt") AS "opened",
  count(r."clickedAt") AS "clicked",
  count(r."bouncedAt") AS "bounced"`;

const SELECT_CAMPAIGN = `
  SELECT c.id, c.name, c.subject, c.content, c.cities, c.categories, c.status, c."scheduledFor", c."perRun",
         c."totalRecipients", c."createdByName", c."startedAt", c."completedAt", c."createdAt", c."updatedAt",
         ${STATS_SQL}
  FROM "ProspectEmailCampaign" c
  LEFT JOIN "ProspectEmailRecipient" r ON r."campaignId" = c.id`;

function toDto(row: CampaignRow): CampaignDto {
  const n = (key: keyof CampaignStats) => Number(row[key] ?? 0);
  return {
    id: row.id,
    name: row.name,
    subject: row.subject,
    content: { ...DEFAULT_PROSPECTION_CONTENT, ...(row.content ?? {}) },
    cities: row.cities,
    categories: row.categories,
    status: (CAMPAIGN_STATUSES as readonly string[]).includes(row.status) ? (row.status as CampaignStatus) : "DRAFT",
    scheduledFor: row.scheduledFor?.toISOString() ?? null,
    perRun: row.perRun,
    totalRecipients: row.totalRecipients,
    createdByName: row.createdByName,
    startedAt: row.startedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    stats: {
      total: n("total"), pending: n("pending"), sending: n("sending"), sent: n("sent"), failed: n("failed"),
      skipped: n("skipped"), delivered: n("delivered"), opened: n("opened"), clicked: n("clicked"), bounced: n("bounced"),
    },
  };
}

export async function listCampaigns(): Promise<CampaignDto[]> {
  const { rows } = await pool.query<CampaignRow>(`${SELECT_CAMPAIGN} GROUP BY c.id ORDER BY c."createdAt" DESC LIMIT 200`);
  return rows.map(toDto);
}

export async function getCampaign(id: string, client: Pick<PoolClient, "query"> = pool): Promise<CampaignDto> {
  const { rows } = await client.query<CampaignRow>(`${SELECT_CAMPAIGN} WHERE c.id = $1 GROUP BY c.id`, [id]);
  if (!rows[0]) throw new CampaignNotFoundError();
  return toDto(rows[0]);
}

export async function createCampaign(actor: PlatformSessionUser, input: CampaignInput): Promise<CampaignDto> {
  return withTransaction(async (client) => {
    const id = newId("pcmp");
    await client.query(
      `INSERT INTO "ProspectEmailCampaign" (id, name, subject, content, cities, categories, "perRun", "createdByName", "updatedAt")
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, now())`,
      [id, input.name, input.subject, JSON.stringify(input.content), input.cities, input.categories, input.perRun, actorName(actor)],
    );
    await writePlatformAuditLog({
      client, platformUserId: actor.id, platformUserName: actorName(actor), entityType: "ProspectEmailCampaign",
      entityId: id, action: "PROSPECT_CAMPAIGN_CREATED", after: { cities: input.cities.length, categories: input.categories.length },
    });
    return getCampaign(id, client);
  });
}

/** Un brouillon seulement : une campagne lancée a déjà figé ses destinataires et son contenu. */
export async function updateCampaignDraft(actor: PlatformSessionUser, id: string, input: CampaignInput): Promise<CampaignDto> {
  return withTransaction(async (client) => {
    const current = await client.query<{ status: string }>(`SELECT status FROM "ProspectEmailCampaign" WHERE id = $1 FOR UPDATE`, [id]);
    if (!current.rows[0]) throw new CampaignNotFoundError();
    if (current.rows[0].status !== "DRAFT") throw new CampaignStateError("Seul un brouillon peut être modifié.");
    await client.query(
      `UPDATE "ProspectEmailCampaign"
       SET name = $2, subject = $3, content = $4::jsonb, cities = $5, categories = $6, "perRun" = $7, "updatedAt" = now()
       WHERE id = $1`,
      [id, input.name, input.subject, JSON.stringify(input.content), input.cities, input.categories, input.perRun],
    );
    return getCampaign(id, client);
  });
}

export async function deleteCampaignDraft(actor: PlatformSessionUser, id: string): Promise<void> {
  await withTransaction(async (client) => {
    const current = await client.query<{ status: string }>(`SELECT status FROM "ProspectEmailCampaign" WHERE id = $1 FOR UPDATE`, [id]);
    if (!current.rows[0]) throw new CampaignNotFoundError();
    if (!["DRAFT", "CANCELLED"].includes(current.rows[0].status)) throw new CampaignStateError("Annulez la campagne avant de la supprimer.");
    const sent = await client.query(`SELECT 1 FROM "ProspectEmailRecipient" WHERE "campaignId" = $1 AND status = 'SENT' LIMIT 1`, [id]);
    if (sent.rowCount) throw new CampaignStateError("Cette campagne a déjà envoyé des e-mails : son historique est conservé.");
    await client.query(`DELETE FROM "ProspectEmailCampaign" WHERE id = $1`, [id]);
    await writePlatformAuditLog({
      client, platformUserId: actor.id, platformUserName: actorName(actor), entityType: "ProspectEmailCampaign",
      entityId: id, action: "PROSPECT_CAMPAIGN_DELETED",
    });
  });
}

// ---------------------------------------------------------------------------
// Audience
// ---------------------------------------------------------------------------

type Candidate = { id: string; name: string; email: string };

/**
 * Destinataires d'un ciblage : fiches avec e-mail valide, hors « Client » et « Refusé », une seule fois par adresse,
 * hors adresses désinscrites ou invalides et hors adresses ayant déjà reçu une campagne.
 */
export async function resolveAudience(
  cities: string[],
  categories: string[],
  client: Pick<PoolClient, "query"> = pool,
): Promise<{ recipients: Candidate[]; preview: AudiencePreview }> {
  const { rows } = await client.query<{ id: string; name: string; email: string }>(
    `SELECT p.id, p.name, p.email FROM "Prospect" p
     WHERE p.email IS NOT NULL AND btrim(p.email) <> '' AND p.status NOT IN ('DECLINED', 'CUSTOMER')
       AND (cardinality($1::text[]) = 0 OR lower(p.city) = ANY($1::text[]))
       AND (cardinality($2::text[]) = 0 OR p.category = ANY($2::text[]))
     ORDER BY p.name, p.id`,
    [cities.map((c) => c.toLowerCase()), categories],
  );
  let invalid = 0;
  let duplicate = 0;
  const unique = new Map<string, Candidate>();
  for (const row of rows) {
    const email = normalizeEmail(row.email);
    if (!email) {
      invalid += 1;
    } else if (unique.has(email)) {
      duplicate += 1;
    } else {
      unique.set(email, { id: row.id, name: row.name, email });
    }
  }
  const emails = Array.from(unique.keys());
  const blocked = new Set<string>();
  const contacted = new Set<string>();
  if (emails.length) {
    const suppressed = await client.query<{ email: string }>(`SELECT email FROM "ProspectEmailSuppression" WHERE email = ANY($1::text[])`, [emails]);
    suppressed.rows.forEach((r) => blocked.add(r.email));
    // Déjà contactées, ou déjà promises à une autre campagne active : jamais deux e-mails pour la même adresse.
    const sent = await client.query<{ email: string }>(
      `SELECT DISTINCT r.email FROM "ProspectEmailRecipient" r
       JOIN "ProspectEmailCampaign" c ON c.id = r."campaignId"
       WHERE r.email = ANY($1::text[])
         AND (r.status = 'SENT' OR (r.status IN ('PENDING', 'SENDING') AND c.status IN ('SCHEDULED', 'SENDING')))`,
      [emails],
    );
    sent.rows.forEach((r) => contacted.add(r.email));
  }
  const recipients = Array.from(unique.values()).filter((c) => !blocked.has(c.email) && !contacted.has(c.email));
  return {
    recipients,
    preview: {
      recipients: recipients.length,
      withEmail: rows.length,
      excluded: { invalid, duplicate, unsubscribed: blocked.size, alreadyContacted: contacted.size },
      sample: recipients.slice(0, 5).map((c) => ({ name: c.name, email: c.email })),
    },
  };
}

// ---------------------------------------------------------------------------
// Cycle de vie
// ---------------------------------------------------------------------------

/**
 * Lance une campagne : fige les destinataires (instantané) et la passe en « Programmée ». L'envoi réel a lieu par
 * lots (cron ou bouton « Envoyer un lot »). Le verrou de ligne empêche un double lancement.
 */
export async function launchCampaign(actor: PlatformSessionUser, id: string, scheduledFor: Date): Promise<CampaignDto> {
  return withTransaction(async (client) => {
    const current = await client.query<{ status: string; cities: string[]; categories: string[] }>(
      `SELECT status, cities, categories FROM "ProspectEmailCampaign" WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const row = current.rows[0];
    if (!row) throw new CampaignNotFoundError();
    if (row.status !== "DRAFT") throw new CampaignStateError("Cette campagne est déjà lancée.");
    const { recipients } = await resolveAudience(row.cities, row.categories, client);
    if (recipients.length === 0) throw new CampaignStateError("Aucun destinataire : élargissez le ciblage ou importez des prospects avec e-mail.");
    await client.query(
      `INSERT INTO "ProspectEmailRecipient" (id, "campaignId", "prospectId", email, name)
       SELECT t.rid, $1, t.pid, t.email, t.name
       FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) AS t(rid, pid, email, name)
       ON CONFLICT ("campaignId", email) DO NOTHING`,
      [id, recipients.map(() => newId("pcrc")), recipients.map((r) => r.id), recipients.map((r) => r.email), recipients.map((r) => r.name)],
    );
    await client.query(
      `UPDATE "ProspectEmailCampaign" SET status = 'SCHEDULED', "scheduledFor" = $2, "totalRecipients" = $3, "updatedAt" = now() WHERE id = $1`,
      [id, scheduledFor, recipients.length],
    );
    await writePlatformAuditLog({
      client, platformUserId: actor.id, platformUserName: actorName(actor), entityType: "ProspectEmailCampaign",
      entityId: id, action: "PROSPECT_CAMPAIGN_LAUNCHED", after: { recipients: recipients.length, scheduledFor: scheduledFor.toISOString() },
    });
    return getCampaign(id, client);
  });
}

export async function cancelCampaign(actor: PlatformSessionUser, id: string): Promise<CampaignDto> {
  return withTransaction(async (client) => {
    const current = await client.query<{ status: string }>(`SELECT status FROM "ProspectEmailCampaign" WHERE id = $1 FOR UPDATE`, [id]);
    if (!current.rows[0]) throw new CampaignNotFoundError();
    if (!["SCHEDULED", "SENDING"].includes(current.rows[0].status)) throw new CampaignStateError("Seule une campagne programmée ou en cours peut être annulée.");
    await client.query(`UPDATE "ProspectEmailRecipient" SET status = 'SKIPPED', "skipReason" = 'cancelled' WHERE "campaignId" = $1 AND status = 'PENDING'`, [id]);
    await client.query(`UPDATE "ProspectEmailCampaign" SET status = 'CANCELLED', "completedAt" = now(), "updatedAt" = now() WHERE id = $1`, [id]);
    await writePlatformAuditLog({
      client, platformUserId: actor.id, platformUserName: actorName(actor), entityType: "ProspectEmailCampaign",
      entityId: id, action: "PROSPECT_CAMPAIGN_CANCELLED",
    });
    return getCampaign(id, client);
  });
}

/** Remet les envois échoués en file : la campagne reprend au prochain lot. */
export async function retryFailedRecipients(actor: PlatformSessionUser, id: string): Promise<CampaignDto> {
  return withTransaction(async (client) => {
    const current = await client.query<{ status: string }>(`SELECT status FROM "ProspectEmailCampaign" WHERE id = $1 FOR UPDATE`, [id]);
    if (!current.rows[0]) throw new CampaignNotFoundError();
    if (!["SENDING", "COMPLETED"].includes(current.rows[0].status)) throw new CampaignStateError("Aucun envoi à reprendre.");
    const moved = await client.query(`UPDATE "ProspectEmailRecipient" SET status = 'PENDING', "claimedAt" = NULL WHERE "campaignId" = $1 AND status = 'FAILED'`, [id]);
    if (!moved.rowCount) throw new CampaignStateError("Aucun envoi échoué.");
    await client.query(`UPDATE "ProspectEmailCampaign" SET status = 'SENDING', "completedAt" = NULL, "updatedAt" = now() WHERE id = $1`, [id]);
    await writePlatformAuditLog({
      client, platformUserId: actor.id, platformUserName: actorName(actor), entityType: "ProspectEmailCampaign",
      entityId: id, action: "PROSPECT_CAMPAIGN_RETRY", after: { requeued: moved.rowCount },
    });
    return getCampaign(id, client);
  });
}

// ---------------------------------------------------------------------------
// Envoi par lots
// ---------------------------------------------------------------------------

export type ClaimedRecipient = { id: string; email: string; name: string };

/** Campagnes à traiter : programmées dont l'heure est venue, ou déjà en cours. */
export async function listDueCampaignIds(now: Date): Promise<string[]> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM "ProspectEmailCampaign"
     WHERE status = 'SENDING' OR (status = 'SCHEDULED' AND "scheduledFor" <= $1)
     ORDER BY "scheduledFor" NULLS FIRST, "createdAt" LIMIT 10`,
    [now],
  );
  return rows.map((r) => r.id);
}

/** Passe une campagne programmée en cours d'envoi ; renvoie sa définition, ou null si elle n'est pas à traiter. */
export async function startCampaignIfDue(id: string, now: Date): Promise<{ id: string; subject: string; content: ProspectionContent; perRun: number } | null> {
  await pool.query(
    `UPDATE "ProspectEmailCampaign" SET status = 'SENDING', "startedAt" = COALESCE("startedAt", $2), "updatedAt" = now()
     WHERE id = $1 AND status = 'SCHEDULED' AND "scheduledFor" <= $2`,
    [id, now],
  );
  const { rows } = await pool.query<{ id: string; subject: string; content: Partial<ProspectionContent> | null; perRun: number }>(
    `SELECT id, subject, content, "perRun" FROM "ProspectEmailCampaign" WHERE id = $1 AND status = 'SENDING'`,
    [id],
  );
  const row = rows[0];
  return row ? { id: row.id, subject: row.subject, content: { ...DEFAULT_PROSPECTION_CONTENT, ...(row.content ?? {}) }, perRun: row.perRun } : null;
}

/**
 * Réserve jusqu'à `limit` destinataires en attente. Le passage en « SENDING » est atomique (SKIP LOCKED) : deux
 * traitements simultanés ne prennent jamais le même destinataire. Un destinataire resté « SENDING » après un
 * arrêt brutal n'est PAS repris automatiquement : mieux vaut un envoi manquant qu'un doublon.
 */
export async function claimRecipients(campaignId: string, limit: number): Promise<ClaimedRecipient[]> {
  const { rows } = await pool.query<ClaimedRecipient>(
    `UPDATE "ProspectEmailRecipient" SET status = 'SENDING', "claimedAt" = now()
     WHERE id IN (
       SELECT id FROM "ProspectEmailRecipient" WHERE "campaignId" = $1 AND status = 'PENDING'
       ORDER BY "createdAt", id LIMIT $2 FOR UPDATE SKIP LOCKED
     ) RETURNING id, email, name`,
    [campaignId, limit],
  );
  return rows;
}

export async function isSuppressed(email: string): Promise<boolean> {
  const { rowCount } = await pool.query(`SELECT 1 FROM "ProspectEmailSuppression" WHERE email = $1`, [email]);
  return Boolean(rowCount);
}

/** Parmi ces adresses, celles qui figurent dans la liste d'exclusion (désinscrites, invalides, rebonds). */
export async function listSuppressedEmails(emails: string[]): Promise<Set<string>> {
  if (!emails.length) return new Set();
  const { rows } = await pool.query<{ email: string }>(`SELECT email FROM "ProspectEmailSuppression" WHERE email = ANY($1::text[])`, [emails]);
  return new Set(rows.map((r) => r.email));
}

export async function markRecipientSent(id: string, providerMessageId: string | null): Promise<void> {
  // Une seule requête : l'e-mail est compté envoyé et la fiche « À contacter » passe à « Contacté » (jamais l'inverse :
  // un client ou un refus garde son statut).
  await pool.query(
    `WITH r AS (
       UPDATE "ProspectEmailRecipient" SET status = 'SENT', "providerMessageId" = $2, "sentAt" = now()
       WHERE id = $1 RETURNING "prospectId"
     )
     UPDATE "Prospect" SET status = 'CONTACTED', "updatedAt" = now()
     WHERE id IN (SELECT "prospectId" FROM r WHERE "prospectId" IS NOT NULL) AND status = 'TO_CONTACT'`,
    [id, providerMessageId],
  );
}

/** La campagne est-elle toujours en cours d'envoi ? (une annulation arrive pendant un lot) */
export async function isCampaignSending(id: string): Promise<boolean> {
  const { rowCount } = await pool.query(`SELECT 1 FROM "ProspectEmailCampaign" WHERE id = $1 AND status = 'SENDING'`, [id]);
  return Boolean(rowCount);
}

/** Écarte des destinataires déjà réservés (campagne annulée pendant le lot). */
export async function skipRecipients(ids: string[], reason: string): Promise<void> {
  if (!ids.length) return;
  await pool.query(`UPDATE "ProspectEmailRecipient" SET status = 'SKIPPED', "skipReason" = $2 WHERE id = ANY($1::text[]) AND status = 'SENDING'`, [ids, reason]);
}

/** Remet en file des destinataires réservés mais non tentés. */
export async function releaseRecipients(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await pool.query(`UPDATE "ProspectEmailRecipient" SET status = 'PENDING', "claimedAt" = NULL WHERE id = ANY($1::text[]) AND status = 'SENDING'`, [ids]);
}

export async function markRecipientFailed(id: string): Promise<void> {
  await pool.query(`UPDATE "ProspectEmailRecipient" SET status = 'FAILED' WHERE id = $1`, [id]);
}

export async function markRecipientSkipped(id: string, reason: string): Promise<void> {
  await pool.query(`UPDATE "ProspectEmailRecipient" SET status = 'SKIPPED', "skipReason" = $2 WHERE id = $1`, [id, reason]);
}

/** Termine la campagne quand plus rien n'est en attente ni en cours d'envoi depuis moins d'une heure. */
export async function completeCampaignIfDone(campaignId: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE "ProspectEmailCampaign" c SET status = 'COMPLETED', "completedAt" = now(), "updatedAt" = now()
     WHERE c.id = $1 AND c.status = 'SENDING'
       AND NOT EXISTS (
         SELECT 1 FROM "ProspectEmailRecipient" r WHERE r."campaignId" = c.id
           AND (r.status = 'PENDING' OR (r.status = 'SENDING' AND r."claimedAt" > now() - interval '1 hour'))
       )`,
    [campaignId],
  );
  return Boolean(rowCount);
}

// ---------------------------------------------------------------------------
// Désinscriptions et événements du fournisseur
// ---------------------------------------------------------------------------

export type SuppressionReason = "UNSUBSCRIBED" | "INVALID" | "BOUNCED" | "COMPLAINT";

/** Adresse à ne plus jamais contacter ; les envois encore en attente vers elle sont annulés. */
export async function suppressEmail(email: string, reason: SuppressionReason): Promise<void> {
  const clean = email.trim().toLowerCase();
  await withTransaction(async (client) => {
    await client.query(`INSERT INTO "ProspectEmailSuppression" (email, reason) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING`, [clean, reason]);
    await client.query(
      `UPDATE "ProspectEmailRecipient" SET status = 'SKIPPED', "skipReason" = 'suppressed' WHERE email = $1 AND status = 'PENDING'`,
      [clean],
    );
  });
}

export type ProviderEventKind = "delivered" | "opened" | "clicked" | "bounced" | "complained";

/** Applique un événement Resend au destinataire concerné (identifié par l'identifiant du message). */
export async function applyProviderEvent(providerMessageId: string, kind: ProviderEventKind): Promise<boolean> {
  const column = { delivered: "deliveredAt", opened: "openedAt", clicked: "clickedAt", bounced: "bouncedAt", complained: "bouncedAt" }[kind];
  const { rows } = await pool.query<{ email: string }>(
    `UPDATE "ProspectEmailRecipient" SET "${column}" = COALESCE("${column}", now()) WHERE "providerMessageId" = $1 RETURNING email`,
    [providerMessageId],
  );
  if (!rows[0]) return false;
  if (kind === "bounced" || kind === "complained") await suppressEmail(rows[0].email, kind === "bounced" ? "BOUNCED" : "COMPLAINT");
  return true;
}
