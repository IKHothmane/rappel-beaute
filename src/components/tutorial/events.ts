import { TUTORIAL_REFRESH_EVENT } from "@/lib/tutorial-events";

export { TUTORIAL_REFRESH_EVENT };

/** Demande à l'agenda de lancer sa visite détaillée (étape « agenda » du parcours). */
export const AGENDA_TUTORIAL_REQUEST_EVENT = "rb:agenda-tutorial-request";
/** Émis par l'agenda quand sa visite détaillée démarre (detail.active = true) ou se termine (false). */
export const AGENDA_TUTORIAL_STATE_EVENT = "rb:agenda-tutorial-state";

/** Report en session de la carte de bienvenue : filet quand la réponse n'a pas pu être enregistrée côté serveur. */
export function tutorialDeferralKey(userId: string): string {
  return `rb:tutorial-later:${userId}`;
}

/** Une déconnexion efface ce report, même dans le même onglet. */
export function clearTutorialDeferral(userId: string): void {
  try {
    sessionStorage.removeItem(tutorialDeferralKey(userId));
  } catch {
    // Le stockage peut être désactivé dans le navigateur.
  }
}
