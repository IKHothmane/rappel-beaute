import type { NextResponse } from "next/server";
import { pool } from "@/lib/db/pool";

/**
 * CORS du widget assistant (/api/public/assistant/session/) : le script assistant.js, chargé sur le site d'un
 * institut, appelle cette route depuis une autre origine. Règles :
 * - Access-Control-Allow-Origin ne porte JAMAIS « * » : seulement l'origine exacte d'un domaine enregistré pour
 *   un widget actif (table PublicWidgetOrigin) ;
 * - jamais Access-Control-Allow-Credentials : l'authentification est un jeton Bearer, aucun cookie ;
 * - Vary: Origin sur toute réponse, y compris les refus, pour qu'un cache ne serve pas l'en-tête d'un autre site.
 */
export async function isRegisteredWidgetOrigin(origin: string): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1
     FROM "PublicWidgetOrigin" o
     JOIN "PublicWidget" w ON w.id = o."widgetId"
     WHERE o.origin = $1 AND w.status = 'ACTIVE'
     LIMIT 1`,
    [origin],
  );
  return (result.rowCount ?? 0) > 0;
}

/** `verifiedOrigin` : origine déjà confrontée aux domaines enregistrés, ou null (aucun en-tête d'autorisation). */
export function withAssistantCors(response: NextResponse, verifiedOrigin: string | null, preflight = false) {
  response.headers.set("Vary", "Origin");
  if (!verifiedOrigin) return response;
  response.headers.set("Access-Control-Allow-Origin", verifiedOrigin);
  if (preflight) {
    response.headers.set("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
    response.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
    response.headers.set("Access-Control-Max-Age", "600");
  }
  return response;
}
