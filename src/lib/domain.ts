import { SITE } from "@/lib/site";

export type RappelDomain = "www" | "app" | "admin";

export const QUERY_HOST = "__host";
export const COOKIE_HOST = "__rappel_host";
export const HEADER_DOMAIN = "x-rappel-domain";

export function parseDomainParam(
  value: string | null | undefined,
): RappelDomain | null {
  if (value === "www" || value === "app" || value === "admin") {
    return value;
  }

  return null;
}

export function resolveDomainFromHostname(
  hostHeader: string | null,
  forwardedHostHeader?: string | null,
): RappelDomain {
  // Cloudflare Worker → X-Forwarded-Host prioritaire
  const forwardedHost = (forwardedHostHeader ?? "")
    .split(",")[0]
    .trim()
    .split(":")[0]
    .toLowerCase();

  // Host de secours
  const host = (hostHeader ?? "")
    .split(",")[0]
    .trim()
    .split(":")[0]
    .toLowerCase();

  // Priorité à X-Forwarded-Host
  const hostname = forwardedHost || host;

  if (hostname === "app.rappelbeauty.com" || hostname.startsWith("app.")) {
    return "app";
  }

  if (
    hostname === "admin.rappelbeauty.com" ||
    hostname.startsWith("admin.")
  ) {
    return "admin";
  }

  return "www";
}

/** Premier hôte d'une valeur d'en-tête, sans port, en minuscules. */
function bareHost(value: string | null | undefined): string {
  return (value ?? "").split(",")[0].trim().split(":")[0].toLowerCase();
}

/** Hôte (sans port) d'une URL de configuration ; chaîne vide si l'URL est absente ou invalide. */
function hostOfUrl(raw: string | undefined): string {
  const value = (raw ?? "").trim();
  if (!value) return "";
  try {
    return new URL(value.includes("://") ? value : `https://${value}`).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function isLoopbackHost(hostname: string): boolean {
  const raw = (hostname ?? "").split(",")[0].trim().toLowerCase();
  if (raw.startsWith("[") || raw === "::1") return raw === "::1" || raw.startsWith("[::1]");
  const host = bareHost(raw);
  return host === "localhost" || host.endsWith(".localhost") || /^127\.\d+\.\d+\.\d+$/.test(host);
}

/** apex, www., app. et admin. d'un domaine déjà préfixé ou non. */
function addSiteHosts(into: Set<string>, host: string) {
  if (!host) return;
  const apex = host.replace(/^(?:www|app|admin)\./, "");
  into.add(apex);
  into.add(`www.${apex}`);
  into.add(`app.${apex}`);
  into.add(`admin.${apex}`);
}

let hostsMemoKey = "";
let hostsMemo: ReadonlySet<string> = new Set();

/**
 * Liste blanche des hôtes publics de l'application. Elle sert à tout ce qui reconstruit une adresse absolue à
 * partir d'en-têtes (x-rappel-public-host, x-forwarded-host, host), forgeables par un client non navigateur :
 * redirections du middleware, comparaison des en-têtes Origin. Contenu :
 *  - l'apex de `SITE.url` et ses variantes www., app. et admin. (production) ;
 *  - l'hôte de NEXT_PUBLIC_APP_URL / APP_URL / APP_BASE_URL (staging Railway, domaine alternatif) ; si cet hôte
 *    porte le préfixe www., app. ou admin., ses variantes sont aussi admises ;
 *  - hors production, les hôtes de boucle locale.
 * Calcul mémoïsé selon les variables lues (les tests les remplacent à la volée).
 */
export function trustedPublicHosts(): ReadonlySet<string> {
  const configured = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_URL,
    process.env.APP_BASE_URL,
  ].map((value) => (value ?? "").trim());
  const key = `${process.env.NODE_ENV ?? ""}|${configured.join("|")}`;
  if (key === hostsMemoKey) return hostsMemo;

  const hosts = new Set<string>();
  addSiteHosts(hosts, hostOfUrl(SITE.url));
  addSiteHosts(hosts, hostOfUrl(SITE.appUrl));
  for (const raw of configured) {
    const host = hostOfUrl(raw);
    if (!host) continue;
    if (/^(?:www|app|admin)\./.test(host)) addSiteHosts(hosts, host);
    else hosts.add(host);
  }
  hostsMemoKey = key;
  hostsMemo = hosts;
  return hosts;
}

/** Vrai si `hostname` (port ignoré) appartient à la liste blanche, ou est une boucle locale hors production. */
export function isTrustedPublicHost(hostname: string | null | undefined): boolean {
  const host = bareHost(hostname);
  if (!host) return false;
  if (trustedPublicHosts().has(host)) return true;
  return process.env.NODE_ENV !== "production" && isLoopbackHost(host);
}

/**
 * Hôte à utiliser dans une adresse absolue (Location) : le premier, dans l'ordre x-rappel-public-host,
 * x-forwarded-host, host, qui figure dans la liste blanche. null si aucun : l'appelant n'émet alors pas d'adresse
 * absolue (redirection relative ou absence de redirection) au lieu de refléter un hôte forgé.
 */
export function trustedPublicHostname(
  hostHeader: string | null,
  forwardedHostHeader?: string | null,
  rappelPublicHost?: string | null,
): string | null {
  for (const candidate of [rappelPublicHost, forwardedHostHeader, hostHeader]) {
    const host = bareHost(candidate);
    if (host && isTrustedPublicHost(host)) return host;
  }
  return null;
}

/** Hostname public pour redirects (jamais *.up.railway.app si un forward existe). */
export function resolvePublicHostname(
  hostHeader: string | null,
  forwardedHostHeader?: string | null,
  rappelPublicHost?: string | null,
): string {
  const explicit = (rappelPublicHost ?? "")
    .split(",")[0]
    .trim()
    .split(":")[0]
    .toLowerCase();
  const forwarded = (forwardedHostHeader ?? "")
    .split(",")[0]
    .trim()
    .split(":")[0]
    .toLowerCase();
  const host = (hostHeader ?? "")
    .split(",")[0]
    .trim()
    .split(":")[0]
    .toLowerCase();

  return explicit || forwarded || host;
}
