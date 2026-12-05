import type { NextRequest } from "next/server";
import { adminError, adminJson, requireSuperAdmin } from "@/lib/admin/api-helpers";
import { platformRoute } from "@/lib/http/route-scope";

export const POST = platformRoute(async function POST(request: NextRequest) {
  const auth = await requireSuperAdmin(request);
  if (!auth.ok) return auth.response;

  const apiKey = process.env.KAPSO_API_KEY?.trim();
  if (!apiKey) {
    return adminError("Ajoutez KAPSO_API_KEY à la configuration du serveur.", 503);
  }

  try {
    const response = await fetch(
      "https://api.kapso.ai/platform/v1/whatsapp/phone_numbers?per_page=1",
      {
        headers: { "X-API-Key": apiKey, Accept: "application/json" },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
      },
    );

    if (response.status === 401 || response.status === 403) {
      return adminError("Kapso a refusé la clé API ou ses permissions.", 502);
    }
    if (response.status === 429) {
      return adminError("Limite de requêtes Kapso atteinte. Réessayez dans un instant.", 503);
    }
    if (!response.ok) return adminError("Kapso n’a pas pu vérifier la connexion.", 502);

    const body = (await response.json()) as { data?: unknown } | null;
    if (!Array.isArray(body?.data)) {
      return adminError("Réponse inattendue de Kapso.", 502);
    }
    return adminJson({ hasPhoneNumber: body.data.length > 0 });
  } catch {
    return adminError("Impossible de lire la réponse de Kapso.", 502);
  }
});
