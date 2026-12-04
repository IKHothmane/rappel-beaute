import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { isLoopbackHost, isTrustedPublicHost } from "@/lib/domain";

/**
 * Contrôles d'origine (CSRF) partagés par le middleware et les routes d'authentification. Edge-safe : aucun accès
 * à la base ni à Node.
 *
 * MATRICE DE DÉCISION pour une écriture (hors GET/HEAD/OPTIONS) :
 *
 *  | Sec-Fetch-Site | Origin                      | Middleware /api (csrfWriteAllowed)           | checkAuthPostOrigin |
 *  |----------------|-----------------------------|----------------------------------------------|---------------------|
 *  | same-origin    | quelconque                  | accepté                                      | accepté             |
 *  | none           | quelconque                  | accepté (action de l'utilisateur, non forgeable) | refusé          |
 *  | same-site      | origine de l'application    | accepté                                      | refusé              |
 *  | same-site      | autre sous-domaine / absent | REFUSÉ (un sous-domaine voisin n'est pas fiable) | refusé          |
 *  | cross-site     | quelconque                  | refusé (sauf préfixes exemptés)              | refusé              |
 *  | absent         | origine de l'application    | accepté                                      | accepté             |
 *  | absent         | autre origine ou « null »   | refusé                                       | refusé              |
 *  | absent         | absent, cookie de session   | REFUSÉ (un navigateur envoie toujours l'un des deux en-têtes) | accepté |
 *  | absent         | absent, sans cookie         | accepté (client non navigateur : cURL, tests) | accepté            |
 *
 * « Origine de l'application » : l'origine de la requête elle-même (schéma, hôte et port reconstruits depuis
 * x-forwarded-proto, host, x-forwarded-host, x-rappel-public-host, qu'une page tierce ne peut pas forger sans
 * préalable CORS) ou un hôte de la liste blanche (`trustedPublicHosts`, en HTTPS sans port).
 * checkAuthPostOrigin reste volontairement plus strict sur Sec-Fetch-Site (login, logout, mot de passe : une seule
 * origine) et tolérant sur l'absence totale d'en-têtes ; le middleware ferme ce dernier cas pour les requêtes qui
 * portent le cookie de session.
 */
const firstValue = (value: string | null) => (value ?? "").split(",")[0].trim().toLowerCase();

function forbidden() {
  return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
}

function requestUrl(request: NextRequest | Request): URL {
  return "nextUrl" in request && request.nextUrl ? request.nextUrl : new URL(request.url);
}

/** Origines de la requête elle-même, reconstruites derrière le proxy (Cloudflare, Railway). */
function ownOrigins(request: NextRequest | Request): Set<string> {
  const url = requestUrl(request);
  const forwardedProto = firstValue(request.headers.get("x-forwarded-proto"));
  const proto =
    forwardedProto === "http" || forwardedProto === "https" ? forwardedProto : url.protocol.replace(/:$/, "");
  const hosts = new Set<string>(
    [
      firstValue(request.headers.get("x-rappel-public-host")),
      firstValue(request.headers.get("x-forwarded-host")),
      firstValue(request.headers.get("host")),
      url.host.toLowerCase(),
    ].filter(Boolean),
  );
  const origins = new Set<string>([url.origin.toLowerCase()]);
  for (const host of hosts) origins.add(`${proto}://${host}`);
  return origins;
}

/** Origine d'un en-tête Origin, ou null s'il est absent, « null » ou illisible. */
function parseOrigin(origin: string | null): URL | null {
  if (!origin) return null;
  try {
    const parsed = new URL(origin);
    return parsed.origin === "null" ? null : parsed;
  } catch {
    return null;
  }
}

/**
 * Vrai si l'en-tête Origin désigne l'application : sa propre origine, ou un hôte de la liste blanche en HTTPS sur
 * le port par défaut (www., app., admin. et l'hôte public configuré). Un autre sous-domaine du même site
 * (blog.rappelbeauty.com, evil.rappelbeauty.com) n'en fait pas partie.
 */
export function isTrustedAppOrigin(request: NextRequest | Request, origin: string | null): boolean {
  const parsed = parseOrigin(origin);
  if (!parsed) return false;
  if (ownOrigins(request).has(parsed.origin.toLowerCase())) return true;
  if (parsed.protocol === "https:" && parsed.port === "") return isTrustedPublicHost(parsed.hostname);
  return (
    parsed.protocol === "http:" &&
    process.env.NODE_ENV !== "production" &&
    isLoopbackHost(parsed.hostname)
  );
}

/**
 * Décision CSRF du middleware pour une écriture sur /api (voir la matrice). `cookieAuthenticated` : la requête
 * porte le cookie de session.
 */
export function csrfWriteAllowed(
  request: NextRequest | Request,
  options: { cookieAuthenticated: boolean },
): boolean {
  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase() ?? "";
  const origin = request.headers.get("origin");
  if (fetchSite === "same-origin" || fetchSite === "none") return true;
  if (fetchSite) {
    // same-site : seule une origine de l'application est admise. cross-site ou valeur inconnue : refus.
    return fetchSite === "same-site" && isTrustedAppOrigin(request, origin);
  }
  if (origin) return isTrustedAppOrigin(request, origin);
  return !options.cookieAuthenticated;
}

/**
 * Contrôle CSRF des POST d'authentification (login, logout, mot de passe oublié, activation…).
 *
 * Variante tolérante de `checkJsonSameOrigin` (google-http.ts) : un navigateur envoie toujours `Origin` ou
 * `Sec-Fetch-Site` sur un POST inter-sites, alors qu'un client non navigateur (tests d'intégration, Playwright
 * `request`, cURL) n'en envoie aucun et ne peut pas être détourné par une page tierce. Règle :
 *  - `Sec-Fetch-Site` présent : il décide. `same-origin` passe (quelle que soit la valeur d'`Origin`, ce qui évite
 *    tout faux refus lié à la reconstruction du schéma ou de l'hôte derrière Cloudflare / Railway) ; toute autre
 *    valeur, `same-site` compris, est refusée. Une page tierce ne peut pas forger cet en-tête (« forbidden header
 *    name »).
 *  - sinon `Origin` présent (navigateurs anciens) : doit désigner exactement l'origine de la requête ;
 *  - les deux absents : accepté (client non navigateur). Le middleware refuse ce cas quand le cookie de session
 *    est présent (voir la matrice ci-dessus).
 */
export function checkAuthPostOrigin(
  request: NextRequest | Request,
  options: { requireJson?: boolean } = {},
): NextResponse | null {
  const requireJson = options.requireJson !== false;
  if (requireJson && !/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) {
    return NextResponse.json({ error: "Requête invalide." }, { status: 415 });
  }

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite) return fetchSite === "same-origin" ? null : forbidden();

  const origin = request.headers.get("origin");
  if (!origin) return null;

  const parsed = parseOrigin(origin);
  if (!parsed) return forbidden();
  return ownOrigins(request).has(parsed.origin.toLowerCase()) ? null : forbidden();
}
