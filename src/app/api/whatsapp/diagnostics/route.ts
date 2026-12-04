import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireFeatureRead } from "@/lib/auth/api-guard";
import { getMetaWhatsAppHealth } from "@/lib/whatsapp/send";
import { tenantRoute } from "@/lib/http/route-scope";

/**
 * GET /api/whatsapp/diagnostics
 * Statut minimal de la connexion WhatsApp de la plateforme pour les utilisateurs connectés autorisés.
 * Le numéro, le jeton (même masqué) et les métadonnées Meta sont des secrets de la plateforme : ils ne sont
 * jamais renvoyés ici (le diagnostic complet `diagnoseMetaWhatsAppConnection` reste réservé au back-office).
 */
export const GET = tenantRoute(async function GET(request: NextRequest) {
  const auth = await requireFeatureRead(request, "whatsapp");
  if (!auth.ok) return auth.response;

  try {
    const status = await getMetaWhatsAppHealth();
    return NextResponse.json(status, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[GET /api/whatsapp/diagnostics]", error);
    return NextResponse.json(
      { error: "Impossible d'exécuter le diagnostic WhatsApp." },
      { status: 500 },
    );
  }
});
