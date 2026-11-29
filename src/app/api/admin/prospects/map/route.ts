import type { NextRequest } from "next/server";
import { adminError, adminJson, requireSuperAdmin } from "@/lib/admin/api-helpers";
import { listProspectsForMap } from "@/lib/db/prospects";
import { platformRoute } from "@/lib/http/route-scope";
import { logProspectFailure } from "@/lib/prospects/http";
import { parseProspectFilters } from "@/lib/prospects/validation";

export const runtime = "nodejs";

/** Points de la carte (mêmes filtres que la liste) : { points, total, withoutPosition, truncated }. */
export const GET = platformRoute(async (request: NextRequest) => {
  const auth = await requireSuperAdmin(request);
  if (!auth.ok) return auth.response;

  const parsed = parseProspectFilters(request.nextUrl.searchParams);
  if (!parsed.ok) return adminError(parsed.error, 400);
  try {
    return adminJson(await listProspectsForMap(parsed.value));
  } catch (error) {
    logProspectFailure("GET /api/admin/prospects/map", error);
    return adminError("Carte des prospects indisponible.", 500);
  }
});
