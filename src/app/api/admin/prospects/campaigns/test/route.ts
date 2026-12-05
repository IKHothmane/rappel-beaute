import type { NextRequest } from "next/server";
import { adminError, adminJson, requireSuperAdmin } from "@/lib/admin/api-helpers";
import { readJsonObject } from "@/lib/auth/auth-route-utils";
import { checkJsonSameOrigin } from "@/lib/auth/google-http";
import { EmailSendError, isEmailConfigured } from "@/lib/email/send";
import { platformRoute } from "@/lib/http/route-scope";
import { checkRateLimit } from "@/lib/rate-limit";
import { campaignError } from "@/lib/prospects/campaigns/http";
import { sendCampaignTest } from "@/lib/prospects/campaigns/send";
import { parseCampaignInput, parseTestRecipient } from "@/lib/prospects/campaigns/validation";

export const runtime = "nodejs";

/** E-mail de test { to, subject, content } : un seul destinataire, objet préfixé « [TEST] », aucune campagne créée. */
export const POST = platformRoute(async (request: NextRequest) => {
  const refused = checkJsonSameOrigin(request);
  if (refused) return refused;
  const auth = await requireSuperAdmin(request);
  if (!auth.ok) return auth.response;
  const body = await readJsonObject(request, 32 * 1024);
  if (!body) return adminError("Corps JSON invalide.", 400);
  const to = parseTestRecipient(body.to);
  if (!to) return adminError("Adresse e-mail de test invalide.", 400);
  const parsed = parseCampaignInput({ ...body, name: "test" });
  if (!parsed.ok) return adminError(parsed.error, 400);
  if (!isEmailConfigured()) return adminError("L'envoi d'e-mails n'est pas configuré sur le serveur (RESEND_API_KEY manquante).", 503);
  const limit = await checkRateLimit({ key: `admin:campaign-test:${auth.session.id}`, limit: 20, windowMs: 3_600_000, sensitivity: "sensitive" });
  if (!limit.allowed) return adminError("Trop d'e-mails de test. Patientez avant de recommencer.", 429);
  try {
    await sendCampaignTest({ to, subject: parsed.value.subject, content: parsed.value.content });
    return adminJson({ ok: true, to });
  } catch (error) {
    if (error instanceof EmailSendError) return adminError(error.userMessage, 502);
    return campaignError("POST /api/admin/prospects/campaigns/test", error);
  }
});
