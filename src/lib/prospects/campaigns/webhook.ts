import { createHmac, timingSafeEqual } from "node:crypto";
import type { ProviderEventKind } from "@/lib/db/prospect-campaigns";

/** Tolérance d'horloge de la signature Svix (utilisée par Resend). */
export const WEBHOOK_TOLERANCE_SEC = 5 * 60;

/**
 * Vérifie la signature Svix d'un webhook Resend : HMAC-SHA256 de `${id}.${timestamp}.${corps}` avec la clé
 * `whsec_<base64>`. L'en-tête peut porter plusieurs signatures (« v1,xxx v1,yyy »).
 */
export function verifySvixSignature(opts: {
  secret: string;
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  body: string;
  nowSec?: number;
}): boolean {
  const { secret, id, timestamp, signature, body } = opts;
  if (!secret || !id || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > WEBHOOK_TOLERANCE_SEC) return false;
  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  return signature.split(" ").some((part) => {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

const EVENTS: Record<string, ProviderEventKind> = {
  "email.delivered": "delivered",
  "email.opened": "opened",
  "email.clicked": "clicked",
  "email.bounced": "bounced",
  "email.complained": "complained",
};

/** Événement Resend utile à la prospection : { kind, emailId }, sinon null (événement ignoré). */
export function parseResendEvent(payload: unknown): { kind: ProviderEventKind; emailId: string } | null {
  if (!payload || typeof payload !== "object") return null;
  const { type, data } = payload as { type?: unknown; data?: { email_id?: unknown } };
  const kind = typeof type === "string" ? EVENTS[type] : undefined;
  const emailId = data && typeof data.email_id === "string" ? data.email_id : "";
  return kind && emailId && emailId.length <= 100 ? { kind, emailId } : null;
}
