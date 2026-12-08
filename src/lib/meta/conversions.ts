import { createHash } from "node:crypto";
import { isIP } from "node:net";
import type { NextRequest } from "next/server";
import { clientIp } from "@/lib/http/client-ip";
import { logger } from "@/lib/logger";
import { SITE } from "@/lib/site";

/**
 * Conversions API Meta, événement CompleteRegistration. À appeler UNIQUEMENT après la création réussie d'un
 * nouvel institut. Sans META_CAPI_ACCESS_TOKEN (secret serveur), sans identifiant ou sans accord publicitaire,
 * rien n'est envoyé.
 */

/** Identifiant déterministe, commun au navigateur et au serveur : Meta déduplique sur (nom, event_id). */
export const registrationEventId = (organizationId: string) => `cr-${organizationId}`;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** Numéro marocain local (0612345678) vers le format international sans « + » attendu par Meta. */
function metaPhone(raw: string): string {
  let digits = raw.replace(/\D/g, "").replace(/^00/, "");
  if (digits.startsWith("0")) digits = `212${digits.slice(1)}`;
  else if (digits.length === 9) digits = `212${digits}`;
  return digits;
}

export function sendCompleteRegistration(
  request: NextRequest,
  input: { adConsent: unknown; organizationId: string; email?: string | null; phone?: string | null },
): void {
  const token = process.env.META_CAPI_ACCESS_TOKEN?.trim();
  const pixelId = process.env.NEXT_PUBLIC_META_PIXEL_ID?.trim() ?? "";
  if (!token || !/^\d{5,20}$/.test(pixelId)) return;
  if (input.adConsent !== true && input.adConsent !== "1") return;

  // Envoi sans attente : la réponse d'inscription ne dépend jamais de Meta, ni en contenu ni en durée.
  void (async () => {
    const userData: Record<string, unknown> = {};
    const email = input.email?.trim().toLowerCase();
    if (email) userData.em = [sha256(email)];
    const phone = input.phone ? metaPhone(input.phone) : "";
    if (phone) userData.ph = [sha256(phone)];
    const ip = clientIp(request);
    if (isIP(ip)) userData.client_ip_address = ip;
    const agent = request.headers.get("user-agent");
    if (agent) userData.client_user_agent = agent;
    for (const [cookie, key] of [["_fbp", "fbp"], ["_fbc", "fbc"]] as const) {
      const value = request.cookies.get(cookie)?.value;
      if (value && /^fb\.[\w.-]{1,500}$/.test(value)) userData[key] = value;
    }
    const testCode = process.env.META_CAPI_TEST_EVENT_CODE?.trim();
    const version = process.env.META_GRAPH_API_VERSION?.trim() || "v26.0";
    const response = await fetch(`https://graph.facebook.com/${version}/${pixelId}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(4000),
      body: JSON.stringify({
        data: [
          {
            event_name: "CompleteRegistration",
            event_time: Math.floor(Date.now() / 1000),
            event_id: registrationEventId(input.organizationId),
            action_source: "website",
            event_source_url: `${SITE.url}/professionnel/`,
            user_data: userData,
          },
        ],
        ...(testCode ? { test_event_code: testCode } : {}),
      }),
    });
    if (!response.ok) logger.warn("meta capi rejected", { status: response.status, organizationId: input.organizationId });
  })().catch((error) => {
    logger.warn("meta capi failed", { error: error instanceof Error ? error.name : "unknown", organizationId: input.organizationId });
  });
}
