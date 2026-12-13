/**
 * Règles pures (sans base de données) quand l'essai ou l'abonnement n'est plus actif : utilisables côté client.
 */

/** Entrées de navigation qui restent ouvertes ; toutes les autres sont cadenassées. */
const OPEN_NAV_KEYS = new Set(["dashboard", "settings", "support", "profile", "security"]);

export function isSubscriptionOperational(sub: { status: string; trialEndsAt?: string | null }): boolean {
  if (sub.status === "TRIAL" && sub.trialEndsAt) {
    if (new Date(sub.trialEndsAt).getTime() < Date.now()) return false;
  }
  return ["TRIAL", "ACTIVE", "PAST_DUE"].includes(sub.status);
}

export function isNavKeyOpenWhenInactive(navKey: string): boolean {
  return OPEN_NAV_KEYS.has(navKey);
}

/** Un institut suspendu peut encore se connecter (accès limité) ; archivé ou inconnu : non. */
export function canOrganizationSignIn(orgStatus: string | null | undefined): boolean {
  return orgStatus === "ACTIVE" || orgStatus === "SUSPENDED";
}

/** Écritures encore permises à un institut suspendu : support et compte (mot de passe, déconnexion). */
export function isWriteAllowedWhenSuspended(pathname: string): boolean {
  return pathname.startsWith("/api/support") || pathname.startsWith("/api/auth/");
}
