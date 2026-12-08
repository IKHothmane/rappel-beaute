/**
 * Meta Pixel côté navigateur. Rien n'est chargé ni envoyé sans identifiant (NEXT_PUBLIC_META_PIXEL_ID) ET sans
 * accord publicitaire explicite, distinct de l'accord de mesure d'audience.
 */
export const ADS_CONSENT_KEY = "rb:ads-consent:v1";
export const ADS_CONSENT_EVENT = "rb:ads-consent-change";

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  loaded?: boolean;
  version?: string;
  push?: unknown;
  disablePushState?: boolean;
};
type PixelWindow = Window & { fbq?: Fbq; _fbq?: Fbq };

export function metaPixelId(): string | null {
  const id = process.env.NEXT_PUBLIC_META_PIXEL_ID?.trim() ?? "";
  return /^\d{5,20}$/.test(id) ? id : null;
}

export function hasAdsConsent(): boolean {
  try {
    return localStorage.getItem(ADS_CONSENT_KEY) === "granted";
  } catch {
    return false;
  }
}

/** Adresses portant un jeton ou une donnée personnelle : jamais transmises à Meta. */
export function isPixelExcludedUrl(pathname: string, search = ""): boolean {
  if (/^\/(avis-essai|carte|assistant)(\/|$)/.test(pathname)) return true;
  // Liste blanche : tout autre paramètre (identifier, token…) peut porter une donnée personnelle.
  return Array.from(new URLSearchParams(search)).some(
    ([key, value]) => !(/^(utm_[a-z]+|fbclid|gclid)$/.test(key) || (/^(google|email)$/.test(key) && value === "1")),
  );
}

/** Le script Meta transmet aussi l'adresse précédente (referrer) : elle doit être aussi sûre que la page. */
function isReferrerExcluded(): boolean {
  if (!document.referrer) return false;
  try {
    const url = new URL(document.referrer);
    return url.origin === window.location.origin && isPixelExcludedUrl(url.pathname, url.search);
  } catch {
    return true;
  }
}

function loadPixel(id: string): Fbq {
  const w = window as PixelWindow;
  if (w.fbq) return w.fbq;
  const fbq = function (...args: unknown[]) {
    if (fbq.callMethod) fbq.callMethod(...args);
    else fbq.queue.push(args);
  } as Fbq;
  fbq.queue = [];
  fbq.loaded = true;
  fbq.version = "2.0";
  fbq.push = fbq;
  // Les PageView de navigation sont envoyés par <MetaPixel> : sans cela le script Meta en ajouterait un second.
  fbq.disablePushState = true;
  w.fbq = fbq;
  w._fbq = fbq;
  // Pas de collecte automatique des boutons, formulaires ou métadonnées de page.
  fbq("set", "autoConfig", false, id);
  fbq("init", id);
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://connect.facebook.net/en_US/fbevents.js";
  script.dataset.rbPixel = "meta";
  document.head.appendChild(script);
  return fbq;
}

/** Retrait de l'accord (y compris depuis un autre onglet) : le script déjà chargé cesse d'envoyer. */
export function syncMetaConsent(): void {
  (window as PixelWindow).fbq?.("consent", hasAdsConsent() ? "grant" : "revoke");
}

export function trackMeta(event: "PageView" | "ViewContent" | "CompleteRegistration" | "StartTrial", eventId?: string): void {
  const id = metaPixelId();
  if (!id || !hasAdsConsent() || isPixelExcludedUrl(window.location.pathname, window.location.search) || isReferrerExcluded()) return;
  const fbq = loadPixel(id);
  if (eventId) fbq("track", event, {}, { eventID: eventId });
  else fbq("track", event);
}
