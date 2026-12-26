import { randomUUID } from "node:crypto";
import { pool } from "@/lib/db/pool";
import { runInScope } from "@/lib/db/tenant-context";
import { logger } from "@/lib/logger";
import { vapidCredentials } from "@/lib/push/vapid";
import { validPushEndpoint, validPushKey, subscriptionExpiration, PUSH_SEND_TIMEOUT_MS, pushGoneStatus } from "@/lib/push/eligibility";
import type { AppSessionUser } from "@/lib/auth/types";
import { sessionAbsoluteExpiry } from "@/lib/auth/session";

type Sub = { id: string; endpoint: string; p256dh: string; auth: string };
type Scope = Pick<AppSessionUser, "id" | "organizationId" | "jti" | "authAt" | "sessionVersion" | "scope" | "remember">;

export function eligibleStaffPushSession(session: Scope): boolean {
  return Boolean(session.jti && session.authAt && session.remember !== false && sessionAbsoluteExpiry(session).getTime() > Date.now());
}

export function staffPushPayload(test = false): string {
  // Lock screens must never expose customer names, payments or institute data.
  return JSON.stringify({
    title: "Rappel Beauty",
    body: test ? "Les notifications de cet appareil fonctionnent." : "Vous avez une nouvelle notification. Ouvrez votre application pour la consulter.",
    url: "/notifications/",
    tag: test ? "rb-staff-test" : "rb-staff-notification",
  });
}

export function parseStaffSubscription(body: Record<string, unknown>) {
  const expires = subscriptionExpiration(body.expirationTime, new Date());
  if (!validPushEndpoint(body.endpoint) || !validPushKey(body.p256dh) || !validPushKey(body.auth) || expires === "expired") return null;
  // Validate actual Web Push key lengths (not merely base64url spelling).
  const pub = Buffer.from(body.p256dh, "base64url");
  const auth = Buffer.from(body.auth, "base64url");
  if (pub.length !== 65 || pub[0] !== 4 || auth.length !== 16) return null;
  return { endpoint: body.endpoint, p256dh: body.p256dh, auth: body.auth, expires };
}

const SUBSCRIPTION_LIVE = `s."revokedAt" IS NULL AND s."sessionExpiresAt" > NOW()
  AND (s."expirationTime" IS NULL OR s."expirationTime" > NOW())
  AND NOT EXISTS (SELECT 1 FROM "SessionRevocation" r WHERE r.jti=s."sessionJti" AND r.kind='session')`;
// The job role intentionally cannot browse User. Recheck these predicates within the institute's tenant scope.
const LIVE = `${SUBSCRIPTION_LIVE}
  AND EXISTS (SELECT 1 FROM "User" u JOIN "Organization" o ON o.id = u."organizationId"
    WHERE u.id=s."userId" AND u."organizationId"=s."organizationId" AND u.status='ACTIVE'
      AND o.status='ACTIVE' AND u."sessionVersion"=s."sessionVersion" AND NOT u."mustChangePassword")`;

export async function getStaffPushSubscription(session: Scope, endpoint: string): Promise<Sub | null> {
  if (!eligibleStaffPushSession(session)) return null;
  const result = await pool.query<Sub>(
    `SELECT s.id,s.endpoint,s.p256dh,s.auth FROM "StaffPushSubscription" s
      WHERE s."organizationId"=$1 AND s."userId"=$2 AND s.endpoint=$3 AND s."sessionJti"=$4 AND ${LIVE}`,
    [session.organizationId, session.id, endpoint, session.jti],
  );
  return result.rows[0] ?? null;
}

export async function enableStaffPush(session: Scope, input: NonNullable<ReturnType<typeof parseStaffSubscription>>): Promise<boolean> {
  if (!eligibleStaffPushSession(session) || !vapidCredentials()) return false;
  // Same endpoint can only be renewed by its original authenticated user and institute.
  const result = await pool.query(
    `INSERT INTO "StaffPushSubscription" (id,"organizationId","userId",endpoint,p256dh,auth,"sessionJti","sessionVersion","sessionExpiresAt","expirationTime")
     SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10
     WHERE (SELECT count(*) FROM "StaffPushSubscription" s WHERE s."organizationId"=$2 AND s."userId"=$3 AND s.endpoint<>$4 AND ${LIVE}) < 5
     ON CONFLICT (endpoint) DO UPDATE SET p256dh=EXCLUDED.p256dh,auth=EXCLUDED.auth,
      "sessionJti"=EXCLUDED."sessionJti","sessionVersion"=EXCLUDED."sessionVersion",
      "sessionExpiresAt"=EXCLUDED."sessionExpiresAt","expirationTime"=EXCLUDED."expirationTime","revokedAt"=NULL,
      "enabledAt"=CASE WHEN "StaffPushSubscription"."sessionJti"=EXCLUDED."sessionJti" AND "StaffPushSubscription"."revokedAt" IS NULL
        THEN "StaffPushSubscription"."enabledAt" ELSE NOW() END
     WHERE "StaffPushSubscription"."organizationId"=$2 AND "StaffPushSubscription"."userId"=$3 RETURNING id`,
    [randomUUID(), session.organizationId, session.id, input.endpoint, input.p256dh, input.auth,
      session.jti, session.sessionVersion, sessionAbsoluteExpiry(session), input.expires],
  );
  return Boolean(result.rowCount);
}

export async function disableStaffPush(session: Scope, endpoint: string) {
  await pool.query(`UPDATE "StaffPushSubscription" SET "revokedAt"=NOW()
    WHERE "organizationId"=$1 AND "userId"=$2 AND endpoint=$3`, [session.organizationId, session.id, endpoint]);
}

export async function sendStaffPush(sub: Sub, test = false): Promise<"sent" | "gone" | "retry"> {
  if (!validPushEndpoint(sub.endpoint)) return "gone";
  const credentials = vapidCredentials();
  if (!credentials) return "retry";
  try {
    const mod = await import("web-push");
    const client = mod.default ?? mod;
    await client.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      staffPushPayload(test), { vapidDetails: credentials, TTL: 300, timeout: PUSH_SEND_TIMEOUT_MS });
    return "sent";
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (pushGoneStatus(status)) return "gone";
    logger.warn("staff push send failed", { status: status ?? 0 });
    return "retry";
  }
}

/** Job only. Durable rows are deduplicated per notification and device. No customer data leaves the service. */
export async function dispatchStaffPushes(): Promise<number> {
  if (!vapidCredentials()) return 0;
  await pool.query(`INSERT INTO "StaffPushDelivery" ("subscriptionId","notificationId","organizationId")
    SELECT s.id,n.id,s."organizationId" FROM "StaffPushSubscription" s
    JOIN "Notification" n ON n."organizationId"=s."organizationId" AND n."userId"=s."userId"
    WHERE ${SUBSCRIPTION_LIVE} AND n."readAt" IS NULL AND n."createdAt">s."enabledAt" AND n."createdAt">NOW()-interval '24 hours'
    AND NOT EXISTS (SELECT 1 FROM "StaffPushDelivery" d WHERE d."subscriptionId"=s.id AND d."notificationId"=n.id)
    ORDER BY n."createdAt" LIMIT 100 ON CONFLICT DO NOTHING`);
  const deliveries = await pool.query<{ subscriptionId: string; notificationId: string; organizationId: string; attemptCount: number }>(
    `WITH picked AS (SELECT "subscriptionId","notificationId" FROM "StaffPushDelivery"
      WHERE status='PENDING' AND "nextAttemptAt"<=NOW() AND ("lockedUntil" IS NULL OR "lockedUntil"<=NOW())
      ORDER BY "nextAttemptAt" LIMIT 12 FOR UPDATE SKIP LOCKED)
      UPDATE "StaffPushDelivery" d SET "lockedUntil"=NOW()+interval '5 minutes',"attemptCount"=d."attemptCount"+1
      FROM picked p WHERE d."subscriptionId"=p."subscriptionId" AND d."notificationId"=p."notificationId"
      RETURNING d."subscriptionId",d."notificationId",d."organizationId",d."attemptCount"`);
  let sent = 0;
  for (const d of deliveries.rows) {
    // Recheck account, session, institute, device, unread state and consent immediately before sending.
    const result = await runInScope({kind:"tenant",organizationId:d.organizationId}, () => pool.query<Sub>(
      `SELECT s.id,s.endpoint,s.p256dh,s.auth FROM "StaffPushSubscription" s
        JOIN "Notification" n ON n."organizationId"=s."organizationId" AND n."userId"=s."userId"
        WHERE s.id=$1 AND n.id=$2 AND s."organizationId"=$3 AND ${LIVE}
        AND n."readAt" IS NULL AND n."createdAt">s."enabledAt" AND n."createdAt">NOW()-interval '24 hours'`,
      [d.subscriptionId,d.notificationId,d.organizationId]));
    const sub = result.rows[0];
    const outcome = sub ? await sendStaffPush(sub) : "gone";
    if (outcome === "gone" && sub) await pool.query(
      `UPDATE "StaffPushSubscription" SET "revokedAt"=NOW() WHERE id=$1 AND "organizationId"=$2`,[sub.id,d.organizationId]);
    if (outcome === "sent") sent++;
    const status = outcome === "sent" ? "SENT" : outcome === "gone" ? "SKIPPED" : d.attemptCount >= 3 ? "FAILED" : "PENDING";
    await pool.query(`UPDATE "StaffPushDelivery" SET status=$4,"lockedUntil"=NULL,"nextAttemptAt"=NOW()+interval '5 minutes'
      WHERE "subscriptionId"=$1 AND "notificationId"=$2 AND "organizationId"=$3 AND "attemptCount"=$5`,
      [d.subscriptionId,d.notificationId,d.organizationId,status,d.attemptCount]);
  }
  // Deduplication rows survive longer than the maximum age of an eligible notification.
  await pool.query(`DELETE FROM "StaffPushDelivery" WHERE "createdAt"<NOW()-interval '7 days'`);
  await pool.query(`DELETE FROM "StaffPushSubscription" WHERE "sessionExpiresAt"<NOW()-interval '7 days' OR "revokedAt"<NOW()-interval '7 days'`);
  return sent;
}
