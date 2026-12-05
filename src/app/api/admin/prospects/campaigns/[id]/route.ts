import type { NextRequest } from "next/server";
import { adminError, adminJson, requireSuperAdmin } from "@/lib/admin/api-helpers";
import { readJsonObject } from "@/lib/auth/auth-route-utils";
import { checkJsonSameOrigin } from "@/lib/auth/google-http";
import {
  cancelCampaign,
  deleteCampaignDraft,
  getCampaign,
  launchCampaign,
  retryFailedRecipients,
  updateCampaignDraft,
} from "@/lib/db/prospect-campaigns";
import { platformRoute } from "@/lib/http/route-scope";
import { checkRateLimit } from "@/lib/rate-limit";
import { campaignError, isCampaignId } from "@/lib/prospects/campaigns/http";
import { sendCampaignBatch } from "@/lib/prospects/campaigns/send";
import { parseCampaignInput, parseScheduledFor } from "@/lib/prospects/campaigns/validation";

export const runtime = "nodejs";
export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };

export const GET = platformRoute(async (request: NextRequest, ctx: Ctx) => {
  const auth = await requireSuperAdmin(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!isCampaignId(id)) return adminError("Campagne introuvable.", 404);
  try {
    return adminJson({ item: await getCampaign(id) });
  } catch (error) {
    return campaignError("GET /api/admin/prospects/campaigns/[id]", error);
  }
});

/** Modification d'un brouillon (même corps que la création). */
export const PATCH = platformRoute(async (request: NextRequest, ctx: Ctx) => {
  const refused = checkJsonSameOrigin(request);
  if (refused) return refused;
  const auth = await requireSuperAdmin(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!isCampaignId(id)) return adminError("Campagne introuvable.", 404);
  const body = await readJsonObject(request, 32 * 1024);
  if (!body) return adminError("Corps JSON invalide.", 400);
  const parsed = parseCampaignInput(body);
  if (!parsed.ok) return adminError(parsed.error, 400);
  try {
    return adminJson({ item: await updateCampaignDraft(auth.session, id, parsed.value) });
  } catch (error) {
    return campaignError("PATCH /api/admin/prospects/campaigns/[id]", error);
  }
});

export const DELETE = platformRoute(async (request: NextRequest, ctx: Ctx) => {
  const refused = checkJsonSameOrigin(request);
  if (refused) return refused;
  const auth = await requireSuperAdmin(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!isCampaignId(id)) return adminError("Campagne introuvable.", 404);
  try {
    await deleteCampaignDraft(auth.session, id);
    return adminJson({ ok: true });
  } catch (error) {
    return campaignError("DELETE /api/admin/prospects/campaigns/[id]", error);
  }
});

/**
 * Actions { action } :
 *  - "launch" { scheduledFor? } : fige les destinataires et programme l'envoi (immédiat sans date) ;
 *  - "cancel" ; "retry" (remet les échecs en file) ;
 *  - "send-batch" : envoie tout de suite un lot (cadence de la campagne) sans attendre le cron.
 */
export const POST = platformRoute(async (request: NextRequest, ctx: Ctx) => {
  const refused = checkJsonSameOrigin(request);
  if (refused) return refused;
  const auth = await requireSuperAdmin(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!isCampaignId(id)) return adminError("Campagne introuvable.", 404);
  const body = await readJsonObject(request, 4 * 1024);
  if (!body) return adminError("Corps JSON invalide.", 400);
  try {
    switch (body.action) {
      case "launch": {
        const when = parseScheduledFor(body.scheduledFor);
        if (!when.ok) return adminError(when.error, 400);
        return adminJson({ item: await launchCampaign(auth.session, id, when.value) });
      }
      case "cancel":
        return adminJson({ item: await cancelCampaign(auth.session, id) });
      case "retry":
        return adminJson({ item: await retryFailedRecipients(auth.session, id) });
      case "send-batch": {
        // Pas plus de 3 lots manuels par minute et par campagne : Resend accepte 2 envois par seconde.
        const limit = await checkRateLimit({ key: `admin:campaign-batch:${id}`, limit: 3, windowMs: 60_000, sensitivity: "sensitive" });
        if (!limit.allowed) return adminError("Un lot vient d'être envoyé. Patientez une minute avant le suivant.", 429);
        const batch = await sendCampaignBatch(id);
        return adminJson({ batch, item: await getCampaign(id) });
      }
      default:
        return adminError("Action inconnue.", 400);
    }
  } catch (error) {
    return campaignError("POST /api/admin/prospects/campaigns/[id]", error);
  }
});
