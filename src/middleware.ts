import { parseSessionTokenEdge } from "@/lib/auth/session-edge";
import { SESSION_COOKIE, SESSION_MAX_AGE_SEC } from "@/lib/auth/types";
import {
  COOKIE_HOST,
  HEADER_DOMAIN,
  QUERY_HOST,
  isLoopbackHost,
  parseDomainParam,
  resolveDomainFromHostname,
  resolvePublicHostname,
  trustedPublicHostname,
  type RappelDomain,
} from "@/lib/domain";
import { csrfWriteAllowed } from "@/lib/http/json-same-origin";
import { originAccessAllowed } from "@/lib/http/origin-guard";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

type Domain = RappelDomain;

function isAppOrAdminHostname(hostname: string): boolean {
  return hostname.startsWith("app.") || hostname.startsWith("admin.");
}

/** Pages vitrine : le cookie admin/app ne doit pas les détourner. */
function isMarketingPath(path: string): boolean {
  if (path === "/" || path === "") return true;
  const prefixes = [
    "/fonctionnalites",
    "/creation-site-web",
    "/tarifs",
    "/instituts",
    "/a-propos",
    "/professionnel",
    "/assistant",
    "/connexion",
    "/contact",
    "/gestion-rendez-vous",
    "/gestion-clientes",
    "/gestion-stock",
    "/caisse",
    "/reservation-en-ligne",
    "/fidelite",
    "/carte",
    "/demo",
    "/essai", // Ancienne page : redirection vers /professionnel/.
    "/faq",
    "/whatsapp",
    "/blog",
    "/ressources",
    "/solutions",
    "/confidentialite",
    "/mentions-legales",
    "/avis-essai", // Lien de l'e-mail de fin d'essai : ouvert sans session.
  ];
  return prefixes.some((p) => path === p || path.startsWith(`${p}/`));
}

/**
 * Premiers segments servis par l'application et le Super Admin (dossiers de src/app/domains/app et admin),
 * plus les préfixes internes "domains" (ré-entrée du middleware après rewrite) et "admin".
 * Toute nouvelle page doit y figurer : tests/stabilization/unknown-paths-404.test.ts le vérifie.
 */
const WORKSPACE_SEGMENTS: ReadonlySet<string> = new Set(
  (
    "admin domains " +
    "403 activate agenda ai analytics audit billing book cash-register cash-register-demo " +
    "changer-mot-de-passe commissions content customers dashboard expenses forgot-password gift-cards " +
    "inventory login loyalty marketing messages-whatsapp more notifications onboarding organizations " +
    "payments planning post-visit products profile promotions prospects purchases reactivation " +
    "reset-password resources reviews salon-3d security services settings staff stock subscriptions " +
    "suppliers support system users verify-email"
  ).split(" "),
);

/** Un premier segment encodé (%XX) reste soumis à la connexion : il pourrait désigner un écran protégé. */
function isWorkspacePath(path: string): boolean {
  const segment = path.split("/")[1] ?? "";
  return segment.includes("%") || WORKSPACE_SEGMENTS.has(segment);
}

function resolveDomain(
  request: NextRequest,
  session: { scope?: string } | null,
): Domain {
  const path = request.nextUrl.pathname;

  // Vitrine /connexion etc. restent www même avec un ?__host=app résiduel
  // (évite de traiter /connexion comme route protégée de l’espace app).
  if (isMarketingPath(path) && path !== "/book" && !path.startsWith("/book/")) {
    const fromHost = resolveDomainFromHostname(
      request.headers.get("host"),
      request.headers.get("x-forwarded-host") ??
        request.headers.get("x-rappel-public-host"),
    );
    if (fromHost === "app" || fromHost === "admin") return fromHost;
    return "www";
  }

  // Chemins internes : ils portent leur domaine. Ni ?__host= ni l'en-tête x-rappel-domain (forgeables) ne
  // doivent les faire passer pour la vitrine, qui est servie sans contrôle de session.
  if (path === "/domains/admin" || path.startsWith("/domains/admin/")) return "admin";
  if (path === "/domains/app" || path.startsWith("/domains/app/")) return "app";

  // 1) Query localhost / apex (?__host=admin)
  const explicit = parseDomainParam(request.nextUrl.searchParams.get(QUERY_HOST));
  if (explicit) return explicit;

  // 2) Header posé par le Cloudflare Worker
  const fromWorker = parseDomainParam(request.headers.get(HEADER_DOMAIN));
  if (fromWorker) return fromWorker;

  // 3) Vrais sous-domaines app.* / admin.* (prioritaires sur le cookie)
  const fromHost = resolveDomainFromHostname(
    request.headers.get("host"),
    request.headers.get("x-forwarded-host") ??
      request.headers.get("x-rappel-public-host"),
  );
  if (fromHost === "app" || fromHost === "admin") return fromHost;

  if (path === "/book" || path.startsWith("/book/")) return "app";

  // 4) Espace institut sur le domaine public. Le cookie admin ne doit pas
  //    envoyer le SaaS vers /login/?__host=admin. L'admin reste explicite
  //    (?__host=admin ou sous-domaine admin.*).
  if (!isMarketingPath(path)) {
    if (session?.scope === "platform") return "admin";
    if (session?.scope === "app") return "app";
    // Adresse inconnue sans session : la vitrine répond 404 au lieu d'envoyer vers la connexion.
    return isWorkspacePath(path) ? "app" : "www";
  }

  return fromHost;
}

const APP_PUBLIC_PATHS = [
  "/login",
  "/forgot-password",
  "/reset-password",
  "/activate",
  // Lien de vérification d'e-mail (inscription ou changement d'adresse) : ouvert sans session, y compris depuis
  // un autre appareil. Les API /api/auth/** ne passent pas par cette liste (voir le traitement de /api/ ci-dessus).
  "/verify-email",
];
const ADMIN_PUBLIC_PATHS = ["/login", "/403"];
const CHANGE_PASSWORD_PATH = "/changer-mot-de-passe";

function isChangePasswordPath(path: string): boolean {
  return path === CHANGE_PASSWORD_PATH || path.startsWith(`${CHANGE_PASSWORD_PATH}/`);
}

/** /domains/app/login/ → /login/ — pour les checks publics après rewrite. */
function stripDomainPrefix(path: string, domain: "app" | "admin"): string {
  const prefix = domain === "app" ? "/domains/app" : "/domains/admin";
  if (path === prefix || path === `${prefix}/`) return "/";
  if (path.startsWith(`${prefix}/`)) {
    const rest = path.slice(prefix.length);
    return rest.startsWith("/") ? rest : `/${rest}`;
  }
  return path;
}

function isPublicPath(domain: Domain, path: string): boolean {
  const list = domain === "admin" ? ADMIN_PUBLIC_PATHS : APP_PUBLIC_PATHS;
  return list.some((p) => path === p || path.startsWith(`${p}/`));
}

function preserveHostParam(url: URL, domain: Domain, hostname: string) {
  if (domain !== "www" && !isAppOrAdminHostname(hostname)) {
    url.searchParams.set(QUERY_HOST, domain);
  }
}

function publicRedirect(
  request: NextRequest,
  pathname: string,
  domain: Domain,
  hostname: string,
  /** 307 : jamais 308 pour l’auth — les navigateurs mettent les 308 en cache et bouclent. */
  status: 307 | 308 = 307,
  extraSearch?: Record<string, string>,
) {
  const proto =
    request.headers.get("x-forwarded-proto") === "http" ? "http" : "https";

  // Hôte de la redirection : seulement un hôte de la liste blanche (x-rappel-public-host, x-forwarded-host et
  // host sont forgeables par un client non navigateur ; un hôte reflété dans Location, mis en cache par un
  // intermédiaire, redirigerait d'autres visiteurs vers un site tiers). Boucle locale : adresse de la requête,
  // avec son port. Hôte inconnu : Location relative, qui ne contient aucun hôte.
  const trusted = trustedPublicHostname(
    request.headers.get("host"),
    request.headers.get("x-forwarded-host"),
    request.headers.get("x-rappel-public-host"),
  );
  const mode: "public" | "local" | "relative" =
    trusted && !isLoopbackHostname(trusted)
      ? "public"
      : isLoopbackHostname(request.headers.get("host") ?? "")
        ? "local"
        : "relative";

  let url: URL;
  if (mode === "public") {
    url = new URL(`${proto}://${trusted}${pathname}`);
  } else if (mode === "local") {
    const u = request.nextUrl.clone();
    u.pathname = pathname;
    u.search = "";
    url = u;
  } else {
    url = new URL(pathname, "https://relative.invalid");
  }

  url.searchParams.delete(QUERY_HOST);
  if (extraSearch) {
    for (const [key, value] of Object.entries(extraSearch)) {
      url.searchParams.set(key, value);
    }
  }
  preserveHostParam(url, domain, hostname);
  const res = withFrameDeny(
    mode === "relative"
      ? new NextResponse(null, { status, headers: { Location: `${url.pathname}${url.search}` } })
      : NextResponse.redirect(url, status),
  );
  // Empêche le navigateur de rejouer d’anciens 308 (ERR_TOO_MANY_REDIRECTS).
  res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  res.headers.set("Pragma", "no-cache");
  return res;
}

/**
 * Politique de sécurité du contenu, posée ici seulement (next.config.mjs n'en définit plus : l'en-tête du
 * middleware l'écrasait). Elle couvre les pages et les API, en développement comme en production. Les fichiers
 * statiques (hors matcher) n'en reçoivent pas.
 *
 * 'unsafe-inline' RESTE dans script-src : Next 14 sans nonce (avis GHSA-ffhc-5mcf-pf4q) rend des scripts en
 * ligne (flux RSC, bootstrap), Critters ajoute des attributs onload (scripts/inline-critical-css.mjs) et GTM
 * injecte des balises HTML personnalisées. Plan de sortie (nonce ou hachages avec Next 15, impact sur le cache) :
 * docs/security-migrations/csp-nonce-plan.md.
 *
 * Production : 'unsafe-eval' est remplacé par 'wasm-unsafe-eval', seul mot-clé dont le lecteur de QR
 * (barcode-detector / zxing-wasm, WebAssembly) a besoin. Conséquences : Safari <= 15 et les navigateurs plus
 * anciens que Chrome 97 / Firefox 102 ne compilent plus ce WebAssembly (le lecteur natif BarcodeDetector, utilisé
 * en premier, n'est pas concerné) ; les variables « JavaScript personnalisé » de Google Tag Manager exigent
 * eval et cesseraient de fonctionner (à vérifier dans le conteneur GTM). Développement : 'unsafe-eval' reste
 * (rechargement à chaud de Next).
 *
 * connect-src (production) ne liste que les destinations appelées par le navigateur : l'application, Google
 * Analytics / Tag Manager, la balise Cloudflare Web Analytics, l'hôte d'envoi Sentry (lu dans
 * NEXT_PUBLIC_SENTRY_DSN, pas de tunnel) et fastly.jsdelivr.net (fichier .wasm de zxing). Les appels à WhatsApp,
 * Resend, OpenAI, Google OAuth / Calendar / Wallet, Telegram partent du serveur. img-src garde https: (logos et
 * photos de stockage externe, vignettes OpenStreetMap, Unsplash). frame-src : 'self' (aperçu de l'assistant,
 * /salon-3d/) et le cadre GTM. frame-ancestors reste 'none' sauf pour le cadre de l'assistant public, qui
 * l'obtient de sa route (domaines déclarés du widget).
 */
const GOOGLE_TAG_CONNECT =
  "https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://*.g.doubleclick.net https://www.google.com";

/** Meta Pixel (chargé seulement après accord publicitaire) : script sur connect.facebook.net, envois vers ces hôtes. */
const META_PIXEL_CONNECT = ["https://www.facebook.com", "https://connect.facebook.net"];

/** Hôte d'envoi Sentry déduit du DSN public (« https://clé@oXXX.ingest.sentry.io/ID »), sinon chaîne vide. */
function sentryIngestSource(): string {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return "";
  try {
    const url = new URL(dsn);
    return url.protocol === "https:" ? `https://${url.host}` : "";
  } catch {
    return "";
  }
}

function cspDirectives(isProd: boolean): ReadonlyArray<readonly [string, string]> {
  const scriptEval = isProd ? "'wasm-unsafe-eval'" : "'unsafe-eval'";
  const connect = isProd
    ? ["'self'", GOOGLE_TAG_CONNECT, "https://cloudflareinsights.com", "https://fastly.jsdelivr.net", ...META_PIXEL_CONNECT, sentryIngestSource()]
        .filter(Boolean)
        .join(" ")
    : "'self' https: ws: wss:";
  return [
    ["default-src", "'self'"],
    [
      "script-src",
      `'self' 'unsafe-inline' ${scriptEval} https://static.cloudflareinsights.com https://www.googletagmanager.com https://www.google-analytics.com https://connect.facebook.net`,
    ],
    ["style-src", "'self' 'unsafe-inline'"],
    ["img-src", "'self' data: blob: https:"],
    ["font-src", "'self' data:"],
    ["connect-src", connect],
    ["frame-src", "'self' https://www.googletagmanager.com"],
    ["object-src", "'none'"],
    ["base-uri", "'self'"],
    ["form-action", "'self'"],
  ];
}

const cspCache = new Map<string, string>();

/** Politique construite par appel de variante, mémoïsée selon l'environnement (production, DSN Sentry). */
function buildCsp(frameAncestors: string | null): string {
  const isProd = process.env.NODE_ENV === "production";
  const key = `${isProd}|${isProd ? sentryIngestSource() : ""}|${frameAncestors ?? ""}`;
  const cached = cspCache.get(key);
  if (cached) return cached;
  const base = cspDirectives(isProd);
  const directives = frameAncestors ? [...base, ["frame-ancestors", frameAncestors] as const] : base;
  const value = directives.map(([name, directive]) => `${name} ${directive}`).join("; ");
  cspCache.set(key, value);
  return value;
}

const ASSISTANT_FRAME_PATH = "/api/public/assistant/frame";

function withFrameDeny(response: NextResponse) {
  response.headers.set("X-Frame-Options", "DENY");
  // Pages et API : aucun site ne peut les afficher dans un cadre.
  response.headers.set("Content-Security-Policy", buildCsp("'none'"));
  return response;
}

/**
 * Permissions-Policy est évaluée par document : la caméra (scanner QR de la fidélité, /loyalty/) est donc
 * autorisée sur les documents de l'espace institut (app), où une navigation interne peut y mener, et refusée
 * ailleurs (vitrine, admin, API, cadre de l'assistant : valeur de référence de next.config.mjs).
 */
const APP_PERMISSIONS_POLICY = "camera=(self), microphone=(), geolocation=(), payment=()";

function withAppPermissions(response: NextResponse) {
  response.headers.set("Permissions-Policy", APP_PERMISSIONS_POLICY);
  return response;
}

function matchesPathPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Routes API exclues du contrôle CSRF des écritures (voir `csrfWriteAllowed`, json-same-origin.ts) :
 * - /api/public/assistant : widget intégré sur les sites des instituts (assistant.js) ; CORS par domaine
 *   déclaré, authentification par jeton Bearer, jamais par cookie ;
 * - /api/whatsapp/webhook : webhook Meta (signature HMAC) ;
 * - /api/monitoring/telegram : webhook Telegram (secret d'en-tête) ;
 * - /api/cron : tâches planifiées (secret) ;
 * - /api/apple-wallet : service web Apple Wallet (servi avant tout contrôle, voir le début du middleware).
 * Un appelant serveur n'envoie pas Sec-Fetch-Site : ces exclusions documentent les appels externes attendus.
 * Les retours OAuth (/api/auth/google/callback, /api/integrations/google-calendar/callback) sont des GET, donc
 * hors contrôle ; le départ Google (/api/auth/google/start) est une navigation GET.
 */
const CROSS_SITE_API_PREFIXES = [
  "/api/public/assistant",
  "/api/whatsapp/webhook",
  "/api/monitoring/telegram",
  "/api/cron",
  "/api/apple-wallet",
] as const;

/**
 * Protection CSRF commune aux API : une écriture (hors GET/HEAD/OPTIONS) est refusée sauf si elle vient de
 * l'application elle-même. Sec-Fetch-Site: same-origin passe ; same-site (www/app/admin) n'est plus fiable en soi
 * (un sous-domaine voisin non listé est same-site) et exige un en-tête Origin de l'application ; sans aucun des
 * deux en-têtes, la requête est refusée si elle porte le cookie de session (un navigateur en envoie toujours un)
 * et acceptée sinon (cURL, tests, intégrations sans cookie). Matrice complète : json-same-origin.ts. Les routes
 * sensibles gardent en plus leur propre contrôle (checkAuthPostOrigin, checkJsonSameOrigin). GET/HEAD/OPTIONS ne
 * sont jamais touchés.
 */
function refuseCrossSiteApiWrite(request: NextRequest, path: string): NextResponse | null {
  if (!path.startsWith("/api/")) return null;
  if (SAFE_METHODS.has(request.method.toUpperCase())) return null;
  if (CROSS_SITE_API_PREFIXES.some((prefix) => matchesPathPrefix(path, prefix))) return null;
  if (csrfWriteAllowed(request, { cookieAuthenticated: request.cookies.has(SESSION_COOKIE) })) return null;
  const res = NextResponse.json({ error: "Requête refusée : origine externe." }, { status: 403 });
  res.headers.set("Cache-Control", "no-store");
  return withFrameDeny(res);
}

/** Secure seulement en HTTPS (proxy ou URL) : en HTTP local, le navigateur refuserait le cookie. */
function isHttpsRequest(request: NextRequest): boolean {
  const forwardedProto = (request.headers.get("x-forwarded-proto") ?? "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  return forwardedProto === "https" || request.nextUrl.protocol === "https:";
}

function setHostCookie(
  res: NextResponse,
  request: NextRequest,
  value: Domain,
  persistent: boolean,
) {
  res.cookies.set(COOKIE_HOST, value, {
    path: "/",
    sameSite: "lax",
    secure: isHttpsRequest(request),
    ...(persistent ? { maxAge: SESSION_MAX_AGE_SEC } : {}),
  });
}

/** /admin → /domains/admin/dashboard ; /admin/users → /domains/admin/users */
function adminInternalPath(path: string): string {
  if (path === "/" || path === "") return "/domains/admin/dashboard";
  if (path === "/admin" || path === "/admin/") return "/domains/admin/dashboard";
  if (path.startsWith("/admin/")) {
    const rest = path.slice("/admin".length);
    const joined = `/domains/admin${rest === "/" ? "/dashboard" : rest}`.replace(
      /\/$/,
      "",
    );
    return joined || "/domains/admin/dashboard";
  }
  if (path.startsWith("/domains/admin")) return path;
  return `/domains/admin${path}`.replace(/\/$/, "");
}

async function getSession(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return parseSessionTokenEdge(token);
}

function isLoopbackHostname(hostname: string): boolean {
  return isLoopbackHost(hostname);
}

export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path.startsWith("/api/apple-wallet/")) return NextResponse.next();

  if (
    !originAccessAllowed(
      request.headers.get("x-rappel-origin"),
      process.env.ORIGIN_SECRET,
      request.headers.get("host"),
    )
  ) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  const crossSiteRefusal = refuseCrossSiteApiWrite(request, path);
  if (crossSiteRefusal) return crossSiteRefusal;

  const hostname = resolvePublicHostname(
    request.headers.get("host"),
    request.headers.get("x-forwarded-host"),
    request.headers.get("x-rappel-public-host"),
  );

  // Force HTTPS seulement derrière un vrai host public.
  // Sinon next start local / E2E CI (http://127.0.0.1:3000) boucle en 308
  // vers https://127.0.0.1/api/health/ (sans port) et ne démarre jamais.
  if (
    process.env.NODE_ENV === "production" &&
    request.headers.get("x-forwarded-proto") === "http" &&
    !isLoopbackHostname(hostname)
  ) {
    // Hôte de la liste blanche seulement. Hôte inconnu (en-têtes forgés) : pas de redirection, la requête suit
    // son cours (un 308 vers un hôte reflété pourrait être mis en cache par un intermédiaire).
    const publicHost = trustedPublicHostname(
      request.headers.get("host"),
      request.headers.get("x-forwarded-host"),
      request.headers.get("x-rappel-public-host"),
    );
    if (publicHost) {
      const httpsUrl = new URL(`https://${publicHost}${path}`);
      httpsUrl.search = request.nextUrl.search;
      const res = withFrameDeny(NextResponse.redirect(httpsUrl, 308));
      // Un 308 est mis en cache par défaut : no-store évite de figer la redirection (même règle que publicRedirect).
      res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
      return res;
    }
  }

  if (path === "/api/integrations/google-calendar/callback") {
    const url = request.nextUrl.clone();
    url.pathname = "/api/integrations/google-calendar/callback/";
    return withFrameDeny(NextResponse.rewrite(url));
  }

  // Connexion Google : l'URI enregistrée porte le slash final ; sans lui, trailingSlash répondrait par un 308.
  if (path === "/api/auth/google/callback") {
    const url = request.nextUrl.clone();
    url.pathname = "/api/auth/google/callback/";
    return withFrameDeny(NextResponse.rewrite(url));
  }

  if (path.startsWith("/api/")) {
    if (matchesPathPrefix(path, ASSISTANT_FRAME_PATH)) {
      // Pas de X-Frame-Options : la page s'affiche dans un cadre sur les domaines déclarés du widget.
      const res = NextResponse.next();
      // Même politique que les pages, sans frame-ancestors : la route ajoute le sien (domaines du widget) et le
      // navigateur applique les deux politiques ensemble.
      res.headers.set("Content-Security-Policy", buildCsp(null));
      return res;
    }
    return withFrameDeny(NextResponse.next());
  }

  if (path === "/assistant" || path.startsWith("/assistant/")) {
    return withFrameDeny(NextResponse.next());
  }

  const queryHost = parseDomainParam(request.nextUrl.searchParams.get(QUERY_HOST));
  const session = await getSession(request);

  const isLoginPath =
    path === "/connexion" ||
    path === "/connexion/" ||
    path === "/login" ||
    path === "/login/";
  if (isLoginPath && session?.scope === "app") {
    const mustChange =
      "mustChangePassword" in session && Boolean(session.mustChangePassword);
    // `auth=1` : URL différente des 308 mis en cache (ERR_TOO_MANY_REDIRECTS).
    return publicRedirect(
      request,
      mustChange ? `${CHANGE_PASSWORD_PATH}/` : "/dashboard/",
      "app",
      hostname,
      307,
      mustChange ? undefined : { auth: "1" },
    );
  }
  if (isLoginPath && session?.scope === "platform") {
    return publicRedirect(request, "/dashboard/", "admin", hostname, 307, {
      auth: "1",
    });
  }

  const domain = resolveDomain(request, session);
  const headers = new Headers(request.headers);
  headers.set(HEADER_DOMAIN, domain);

  if (domain === "app") {
    // Après rewrite Next ré-invoque le middleware sur /domains/app/... ;
    // comparer le chemin logique sinon /domains/app/login/ n'est pas « public »
    // → redirect /login/ → rewrite → boucle ERR_TOO_MANY_REDIRECTS.
    const logicalPath = stripDomainPrefix(path, "app");
    if (
      (logicalPath === "/login" || logicalPath === "/login/") &&
      !isAppOrAdminHostname(hostname)
    ) {
      return publicRedirect(request, "/connexion/", "www", hostname);
    }
    const isPublic =
      isPublicPath(domain, logicalPath) ||
      logicalPath === "/book" ||
      logicalPath.startsWith("/book/");
    if (!isPublic) {
      if (!session) {
        const loginPath = isAppOrAdminHostname(hostname) ? "/login/" : "/connexion/";
        return publicRedirect(
          request,
          loginPath,
          loginPath === "/connexion/" ? "www" : domain,
          hostname,
          307,
          logicalPath !== "/" && logicalPath !== ""
            ? { next: logicalPath }
            : undefined,
        );
      }
      if (session.scope === "platform") {
        const loginPath = isAppOrAdminHostname(hostname) ? "/login/" : "/connexion/";
        return publicRedirect(request, loginPath, loginPath === "/connexion/" ? "www" : domain, hostname, 307);
      }
      // Reset admin : accès limité à la page de changement de MDP
      if (
        session.scope === "app" &&
        "mustChangePassword" in session &&
        session.mustChangePassword &&
        !isChangePasswordPath(logicalPath)
      ) {
        return publicRedirect(request, `${CHANGE_PASSWORD_PATH}/`, domain, hostname);
      }
    } else if (
      session?.scope === "app" &&
      "mustChangePassword" in session &&
      session.mustChangePassword &&
      logicalPath.startsWith("/login")
    ) {
      return publicRedirect(request, `${CHANGE_PASSWORD_PATH}/`, domain, hostname);
    }
  }

  if (domain === "admin") {
    const logicalPath = stripDomainPrefix(path, "admin");
    const isPublic = isPublicPath(domain, logicalPath);
    if (!isPublic) {
      if (!session || session.scope !== "platform") {
        return publicRedirect(
          request,
          "/login/",
          domain,
          hostname,
          307,
          logicalPath !== "/" && logicalPath !== ""
            ? { next: logicalPath }
            : undefined,
        );
      }
    } else if (session?.scope === "platform" && logicalPath.startsWith("/login")) {
      return publicRedirect(request, "/dashboard/", domain, hostname);
    }

    // Déjà sous /domains/admin (ré-entrée middleware après rewrite) → next, pas rewrite
    if (path.startsWith("/domains/admin")) {
      const res = withFrameDeny(NextResponse.next({ request: { headers } }));
      setHostCookie(res, request, "admin", true);
      return res;
    }

    // Rewrite interne — /admin → Super Admin (pas la vitrine)
    const url = request.nextUrl.clone();
    url.pathname = adminInternalPath(path);
    const res = withFrameDeny(NextResponse.rewrite(url, { request: { headers } }));
    setHostCookie(res, request, "admin", true);
    return res;
  }

  if (domain === "www") {
    if (path === "/login" || path === "/login/" || path === "/essai" || path === "/essai/") {
      const local = request.nextUrl.clone();
      const retired = path.startsWith("/essai");
      local.pathname = retired ? "/professionnel/" : "/connexion/";
      local.search = "";
      // /essai/ est une page retirée : redirection permanente pour les moteurs.
      return withFrameDeny(NextResponse.redirect(local, retired ? 308 : 307));
    }

    const res = withFrameDeny(NextResponse.next({ request: { headers } }));
    setHostCookie(res, request, queryHost ?? "www", false);
    return res;
  }

  // domain === app → rewrite vers /domains/app/…
  // Si on y est déjà (ré-entrée après rewrite), next() — sinon boucle infinie
  // et Playwright timeout (goto qui ne finit jamais / formulaire jamais monté).
  if (path.startsWith("/domains/app")) {
    const res = withAppPermissions(withFrameDeny(NextResponse.next({ request: { headers } })));
    if (queryHost) setHostCookie(res, request, queryHost, true);
    return res;
  }

  const url = request.nextUrl.clone();
  if (path === "/" || path === "") {
    url.pathname = "/domains/app/dashboard/";
  } else {
    const joined = `/domains/app${path}`;
    url.pathname = joined.endsWith("/") ? joined : `${joined}/`;
  }

  const res = withAppPermissions(withFrameDeny(NextResponse.rewrite(url, { request: { headers } })));
  setHostCookie(res, request, domain, true);
  return res;
}

/**
 * Le matcher doit rester un littéral analysable par Next (pas de constante). Il exclut explicitement :
 * - _next/static et _next/image ;
 * - /.well-known/ (statique, jamais réécrit vers l'espace institut) ;
 * - les fichiers statiques de public/ et les fichiers générés (robots.txt, sitemap.xml, icônes) par EXTENSION
 *   en fin de chemin. Avant, tout chemin contenant un point (`.*\\..*`) échappait au middleware, y compris une page
 *   dynamique comme /domains/admin/organizations/a.b/ (aucune redirection de connexion, aucune CSP). Ces pages
 *   se terminent par « / » (trailingSlash) et passent donc par le middleware.
 */
export const config = {
  matcher: [
    "/api/health",
    "/api/health/",
    "/api/:path*",
    "/((?!_next/static|_next/image|\\.well-known/|.*\\.(?:ico|png|jpe?g|gif|webp|avif|svg|bmp|css|js|mjs|map|json|txt|xml|html|pdf|webmanifest|woff2?|ttf|otf|eot|wasm|mp4|webm|glb|gltf)$).*)",
    "/",
  ],
};
