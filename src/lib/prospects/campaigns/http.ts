import { adminError } from "@/lib/admin/api-helpers";
import { CampaignNotFoundError, CampaignStateError } from "@/lib/db/prospect-campaigns";
import { logProspectFailure } from "@/lib/prospects/http";
import { isProspectId } from "@/lib/prospects/validation";

export const isCampaignId = isProspectId;

export const MIGRATION_MISSING_MESSAGE =
  "Les tables des campagnes e-mail n'existent pas encore dans la base : appliquez la migration 20261205100000_prospect_email_campaigns, puis réessayez.";

/** PostgreSQL 42P01 : table absente (migration pas encore appliquée sur cette base). */
export function isMissingTableError(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "42P01";
}

/** Réponse d'erreur commune : métier (404, 409) ou 500 sans détail. */
export function campaignError(route: string, error: unknown) {
  if (error instanceof CampaignNotFoundError) return adminError("Campagne introuvable.", 404);
  if (error instanceof CampaignStateError) return adminError(error.message, 409);
  if (isMissingTableError(error)) return adminError(MIGRATION_MISSING_MESSAGE, 503);
  logProspectFailure(route, error);
  return adminError("Opération impossible.", 500);
}
