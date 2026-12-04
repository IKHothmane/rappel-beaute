import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { resolveOrganizationBySlug } from "@/lib/db/public-booking";
import { getClientIp } from "@/lib/http/client-ip";
import { consumeDimensions, RATE_POLICIES } from "@/lib/rate-limit";
import { publicRoute } from "@/lib/http/route-scope";

type RouteContext = { params: Promise<{ slug: string }> };

export const GET = publicRoute(async function GET(request: NextRequest, context: RouteContext) {
  const { slug } = await context.params;
  const ip = getClientIp(request);
  const rl = await consumeDimensions([{ key: `public:org:${ip}`, ...RATE_POLICIES.publicRead }]);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Trop de requêtes." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec ?? 60) } },
    );
  }
  try {
    const org = await resolveOrganizationBySlug(slug);
    if (!org) {
      return NextResponse.json({ error: "Institut introuvable." }, { status: 404 });
    }
    // Organization.phone / email reprennent l'identifiant de connexion du propriétaire à l'inscription : ils ne sont
    // jamais renvoyés par cette API publique (la page publique les lit côté serveur). Même forme JSON qu'avant,
    // valeurs nulles : aucun appelant de l'API n'utilise ces deux champs.
    return NextResponse.json({ ...org, phone: null, email: null });
  } catch (error) {
    console.error("[GET /api/public/[slug]]", error);
    return NextResponse.json({ error: "Erreur." }, { status: 500 });
  }
});
