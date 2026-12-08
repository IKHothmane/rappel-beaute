import { createHash } from "node:crypto";
import { isIP } from "node:net";
import type { NextRequest } from "next/server";
import { clientIp } from "@/lib/http/client-ip";
import { logger } from "@/lib/logger";
import { pool } from "@/lib/db/pool";
import { runAsJob } from "@/lib/db/tenant-context";
import { SITE } from "@/lib/site";
import { NEW_INSTITUTE_TRIAL_DAYS } from "@/lib/subscriptions/subscription-service";

/**
 * Conversions API Meta avec file d'envoi durable ("MetaConversionEvent").
 *
 * 1. L'événement est écrit DANS la transaction qui crée l'institut (aucune perte si la requête HTTP s'achève).
 * 2. Un premier envoi part sans attente après le COMMIT ; la route cron /api/cron/meta-conversions reprend les échecs.
 * 3. Sans accord publicitaire, rien n'est écrit ni envoyé. Le jeton n'apparaît que dans l'en-tête Authorization.
 */

/** Identifiants déterministes, communs au navigateur et au serveur : Meta déduplique sur (nom, event_id). */
export const registrationEventId = (organizationId: string) => `cr-${organizationId}`;
export const trialEventId = (organizationId: string) => `st-${organizationId}`;

/** Données de la requête conservées pour Meta ; n'existe que si l'accord publicitaire a été donné. */
export type MetaSignupContext = { ip?: string; userAgent?: string; fbp?: string; fbc?: string };

export const MAX_ATTEMPTS = 6;
/** Délais entre essais, en minutes : environ 15 h au total. */
const BACKOFF_MINUTES = [1, 5, 30, 120, 720];
/** Codes d'erreur Graph passagers ou corrigeables côté configuration (jeton, droits, quotas). */
const RETRYABLE_GRAPH_CODES = new Set([1, 2, 4, 10, 17, 190, 200, 341]);

const pixelIdFromEnv = () => {
  const id = process.env.NEXT_PUBLIC_META_PIXEL_ID?.trim() ?? "";
  return /^\d{5,20}$/.test(id) ? id : null;
};

export function metaSignupContext(request: NextRequest, adConsent: unknown): MetaSignupContext | null {
  if ((adConsent !== true && adConsent !== "1") || !pixelIdFromEnv()) return null;
  const context: MetaSignupContext = {};
  const ip = clientIp(request);
  if (isIP(ip)) context.ip = ip;
  const agent = request.headers.get("user-agent");
  if (agent) context.userAgent = agent.slice(0, 512);
  for (const [cookie, key] of [["_fbp", "fbp"], ["_fbc", "fbc"]] as const) {
    const value = request.cookies.get(cookie)?.value;
    if (value && /^fb\.[\w.-]{1,500}$/.test(value)) context[key] = value;
  }
  return context;
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** Numéro marocain local (0612345678) vers le format international sans « + » attendu par Meta. */
function metaPhone(raw: string): string {
  let digits = raw.replace(/\D/g, "").replace(/^00/, "");
  if (digits.startsWith("0")) digits = `212${digits.slice(1)}`;
  else if (digits.length === 9) digits = `212${digits}`;
  return digits;
}

type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rowCount?: number | null }> };

export type EnqueuedConversions = { trialStarted: boolean };

/**
 * À appeler dans la transaction de création, après l'institut et son abonnement. StartTrial n'est écrit que si
 * l'abonnement d'essai de NEW_INSTITUTE_TRIAL_DAYS jours existe réellement. Un échec est isolé par un SAVEPOINT :
 * la mesure publicitaire ne fait jamais échouer une inscription.
 */
export async function enqueueSignupConversions(
  client: Queryable,
  input: { organizationId: string; context: MetaSignupContext | null | undefined; email?: string | null; phone?: string | null },
): Promise<EnqueuedConversions> {
  const { organizationId, context } = input;
  if (!context) return { trialStarted: false };

  const userData: Record<string, unknown> = {};
  const email = input.email?.trim().toLowerCase();
  if (email) userData.em = [sha256(email)];
  const phone = input.phone ? metaPhone(input.phone) : "";
  if (phone) userData.ph = [sha256(phone)];
  if (context.ip) userData.client_ip_address = context.ip;
  if (context.userAgent) userData.client_user_agent = context.userAgent;
  if (context.fbp) userData.fbp = context.fbp;
  if (context.fbc) userData.fbc = context.fbc;
  const payload = JSON.stringify(userData);

  await client.query("SAVEPOINT meta_conversion");
  try {
    // ON CONFLICT sans cible : rappel_public n'a que le droit INSERT.
    await client.query(
      `INSERT INTO "MetaConversionEvent" ("eventId", "eventName", "organizationId", "userData")
       VALUES ($1, 'CompleteRegistration', $2, $3::jsonb) ON CONFLICT DO NOTHING`,
      [registrationEventId(organizationId), organizationId, payload],
    );
    const trial = await client.query(
      `INSERT INTO "MetaConversionEvent" ("eventId", "eventName", "organizationId", "userData")
       SELECT $1, 'StartTrial', $2, $3::jsonb
        WHERE EXISTS (SELECT 1 FROM "Subscription" WHERE "organizationId" = $2 AND status::text = 'TRIAL'
                        AND "trialEndsAt" > NOW() + ($4::int * INTERVAL '1 day'))
       ON CONFLICT DO NOTHING`,
      [trialEventId(organizationId), organizationId, payload, NEW_INSTITUTE_TRIAL_DAYS - 1],
    );
    await client.query("RELEASE SAVEPOINT meta_conversion");
    return { trialStarted: trial.rowCount === 1 };
  } catch (error) {
    await client.query("ROLLBACK TO SAVEPOINT meta_conversion");
    logger.error("meta conversion enqueue failed", { organizationId, error: error instanceof Error ? error.name : "unknown" });
    return { trialStarted: false };
  }
}

type Row = { eventId: string; eventName: string; userData: Record<string, unknown>; attemptCount: number; eventTime: number };
type Outcome = { status: "SENT" | "PENDING" | "DEAD"; httpStatus: number | null; error: string | null; fbtraceId: string | null };

async function deliver(row: Row, token: string, pixelId: string): Promise<Outcome> {
  const testCode = process.env.META_CAPI_TEST_EVENT_CODE?.trim();
  const version = process.env.META_GRAPH_API_VERSION?.trim() || "v26.0";
  let httpStatus: number | null = null;
  let error: string;
  let fbtraceId: string | null = null;
  let retryable = true;
  try {
    const response = await fetch(`https://graph.facebook.com/${version}/${pixelId}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(4000),
      body: JSON.stringify({
        data: [
          {
            event_name: row.eventName,
            event_time: row.eventTime,
            event_id: row.eventId,
            action_source: "website",
            event_source_url: `${SITE.url}/professionnel/`,
            user_data: row.userData,
          },
        ],
        ...(testCode ? { test_event_code: testCode } : {}),
      }),
    });
    httpStatus = response.status;
    // Seuls des champs bornés de la réponse sont conservés, jamais le corps ni le message.
    const body = (await response.json().catch(() => null)) as {
      events_received?: number;
      fbtrace_id?: unknown;
      error?: { code?: unknown; is_transient?: unknown; fbtrace_id?: unknown };
    } | null;
    const trace = body?.fbtrace_id ?? body?.error?.fbtrace_id;
    if (typeof trace === "string" && /^[\w+/=-]{1,100}$/.test(trace)) fbtraceId = trace;
    if (response.ok && Number(body?.events_received) > 0) return { status: "SENT", httpStatus, error: null, fbtraceId };
    const code = Number(body?.error?.code);
    error = response.ok ? "NOT_RECEIVED" : Number.isInteger(code) ? `GRAPH_${code}` : "HTTP";
    retryable =
      response.ok || httpStatus >= 500 || [401, 403, 408, 429].includes(httpStatus) ||
      body?.error?.is_transient === true || RETRYABLE_GRAPH_CODES.has(code);
  } catch (cause) {
    error = cause instanceof Error && /^\w{1,40}$/.test(cause.name) ? cause.name : "NETWORK";
  }
  return { status: retryable && row.attemptCount < MAX_ATTEMPTS ? "PENDING" : "DEAD", httpStatus, error, fbtraceId };
}

export type ConversionRun = { configured: boolean; sent: number; retry: number; dead: number };

/** Envoie les événements dus (tous, ou ceux d'un institut). À exécuter en portée « job ». */
export async function processMetaConversions(options: { organizationId?: string; limit?: number } = {}): Promise<ConversionRun> {
  const token = process.env.META_CAPI_ACCESS_TOKEN?.trim();
  const pixelId = pixelIdFromEnv();
  const run: ConversionRun = { configured: Boolean(token && pixelId), sent: 0, retry: 0, dead: 0 };

  if (!options.organizationId) {
    // Meta refuse les événements de plus de 7 jours ; les lignes terminées sont purgées après 90 jours.
    const expired = await pool.query(
      `UPDATE "MetaConversionEvent" SET status = 'DEAD', "lastError" = 'EXPIRED', "userData" = '{}'::jsonb
        WHERE status = 'PENDING' AND "createdAt" < NOW() - INTERVAL '7 days' AND ("lockedUntil" IS NULL OR "lockedUntil" < NOW())`,
    );
    run.dead += expired.rowCount ?? 0;
    await pool.query(`DELETE FROM "MetaConversionEvent" WHERE status <> 'PENDING' AND "createdAt" < NOW() - INTERVAL '90 days'`);
  }
  if (!token || !pixelId) return run;

  // Un seul événement réservé à la fois : le verrou reste plus long que l'envoi (4 s au plus).
  for (let i = 0; i < (options.limit ?? 50); i++) {
    const { rows } = await pool.query<Row>(
      `UPDATE "MetaConversionEvent" SET "attemptCount" = "attemptCount" + 1, "lockedUntil" = NOW() + INTERVAL '1 minute'
        WHERE "eventId" = (
          SELECT "eventId" FROM "MetaConversionEvent"
           WHERE status = 'PENDING' AND "nextAttemptAt" <= NOW() AND ("lockedUntil" IS NULL OR "lockedUntil" < NOW())
             AND ($1::text IS NULL OR "organizationId" = $1)
           ORDER BY "nextAttemptAt", "eventId" LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING "eventId", "eventName", "userData", "attemptCount", FLOOR(EXTRACT(EPOCH FROM "createdAt"))::int AS "eventTime"`,
      [options.organizationId ?? null],
    );
    const row = rows[0];
    if (!row) break;
    const outcome = await deliver(row, token, pixelId);
    const delay = BACKOFF_MINUTES[Math.min(row.attemptCount, BACKOFF_MINUTES.length) - 1] ?? 1;
    await pool.query(
      `UPDATE "MetaConversionEvent"
          SET status = $2, "lastHttpStatus" = $3, "lastError" = $4, "fbtraceId" = $5, "lockedUntil" = NULL,
              "nextAttemptAt" = NOW() + ($6::int * INTERVAL '1 minute'),
              "sentAt" = CASE WHEN $2 = 'SENT' THEN NOW() ELSE NULL END,
              "userData" = CASE WHEN $2 = 'PENDING' THEN "userData" ELSE '{}'::jsonb END
        WHERE "eventId" = $1`,
      [row.eventId, outcome.status, outcome.httpStatus, outcome.error, outcome.fbtraceId, delay],
    );
    const meta = {
      eventId: row.eventId,
      eventName: row.eventName,
      httpStatus: outcome.httpStatus,
      error: outcome.error,
      fbtraceId: outcome.fbtraceId,
      attempt: row.attemptCount,
    };
    if (outcome.status === "SENT") {
      run.sent++;
      logger.info("meta capi sent", meta);
    } else if (outcome.status === "PENDING") {
      run.retry++;
      logger.warn("meta capi retry", meta);
    } else {
      run.dead++;
      logger.error("meta capi abandoned", meta);
    }
  }
  return run;
}

const SCHEDULER_MS = 5 * 60_000;
const globalForMeta = globalThis as unknown as { __rappelMetaScheduler?: NodeJS.Timeout };

/** Reprise dans le serveur lui-même (production) : les essais ne dépendent pas d'un planificateur externe. */
export function startMetaConversionScheduler(): void {
  if (process.env.NODE_ENV !== "production" || globalForMeta.__rappelMetaScheduler) return;
  globalForMeta.__rappelMetaScheduler = setInterval(() => {
    void runAsJob("meta-conversions", () => processMetaConversions()).catch((error) => {
      logger.warn("meta capi scheduler failed", { error: error instanceof Error ? error.name : "unknown" });
    });
  }, SCHEDULER_MS);
  globalForMeta.__rappelMetaScheduler.unref();
}

/** Premier essai après le COMMIT, sans attente : la réponse d'inscription ne dépend jamais de Meta. */
export function flushMetaConversions(organizationId: string, context: MetaSignupContext | null): void {
  if (!context) return;
  void runAsJob("meta-conversions", () => processMetaConversions({ organizationId, limit: 2 })).catch((error) => {
    logger.warn("meta capi flush failed", { organizationId, error: error instanceof Error ? error.name : "unknown" });
  });
}
