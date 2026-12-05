import type { NextRequest } from "next/server";
import { adminError, adminJson, requireSuperAdmin } from "@/lib/admin/api-helpers";
import { readJsonObject } from "@/lib/auth/auth-route-utils";
import { checkJsonSameOrigin } from "@/lib/auth/google-http";
import { createCampaign, listCampaigns } from "@/lib/db/prospect-campaigns";
import { platformRoute } from "@/lib/http/route-scope";
import { campaignError } from "@/lib/prospects/campaigns/http";
import { parseCampaignInput } from "@/lib/prospects/campaigns/validation";

export const runtime = "nodejs";

/** Historique des campagnes (les plus récentes d'abord) avec leurs statistiques. */
export const GET = platformRoute(async (request: NextRequest) => {
  const auth = await requireSuperAdmin(request);
  if (!auth.ok) return auth.response;
  try {
    return adminJson({ items: await listCampaigns() });
  } catch (error) {
    return campaignError("GET /api/admin/prospects/campaigns", error);
  }
});

/** Création d'un brouillon { name, subject, content, cities, categories, perRun } → { item }. */
export const POST = platformRoute(async (request: NextRequest) => {
  const refused = checkJsonSameOrigin(request);
  if (refused) return refused;
  const auth = await requireSuperAdmin(request);
  if (!auth.ok) return auth.response;
  const body = await readJsonObject(request, 32 * 1024);
  if (!body) return adminError("Corps JSON invalide.", 400);
  const parsed = parseCampaignInput(body);
  if (!parsed.ok) return adminError(parsed.error, 400);
  try {
    return adminJson({ item: await createCampaign(auth.session, parsed.value) }, 201);
  } catch (error) {
    return campaignError("POST /api/admin/prospects/campaigns", error);
  }
});
