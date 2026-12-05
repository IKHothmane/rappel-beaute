import type { NextRequest } from "next/server";
import { adminError, adminJson, requireSuperAdmin } from "@/lib/admin/api-helpers";
import { readJsonObject } from "@/lib/auth/auth-route-utils";
import { checkJsonSameOrigin } from "@/lib/auth/google-http";
import { resolveAudience } from "@/lib/db/prospect-campaigns";
import { platformRoute } from "@/lib/http/route-scope";
import { campaignError } from "@/lib/prospects/campaigns/http";
import { parseCampaignInput } from "@/lib/prospects/campaigns/validation";

export const runtime = "nodejs";

/** Aperçu du ciblage { cities, categories } → { recipients, withEmail, excluded, sample }. Rien n'est écrit. */
export const POST = platformRoute(async (request: NextRequest) => {
  const refused = checkJsonSameOrigin(request);
  if (refused) return refused;
  const auth = await requireSuperAdmin(request);
  if (!auth.ok) return auth.response;
  const body = await readJsonObject(request, 16 * 1024);
  if (!body) return adminError("Corps JSON invalide.", 400);
  // Mêmes règles de ciblage que la campagne : un nom et un objet factices suffisent à la validation.
  const parsed = parseCampaignInput({ name: "aperçu", subject: "aperçu", cities: body.cities, categories: body.categories });
  if (!parsed.ok) return adminError(parsed.error, 400);
  try {
    const { preview } = await resolveAudience(parsed.value.cities, parsed.value.categories);
    return adminJson(preview);
  } catch (error) {
    return campaignError("POST /api/admin/prospects/campaigns/audience", error);
  }
});
