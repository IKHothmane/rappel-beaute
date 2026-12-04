import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { randomBytes } from "crypto";
import { getSessionSecret, signSessionJwt, verifyJwt } from "@/lib/auth/crypto";
import { legacySessionKeyAccepted } from "@/lib/auth/env";
import { payloadToSession } from "@/lib/auth/session-payload";
import { PLATFORM_SESSION_MAX_AGE_SEC, SESSION_COOKIE, SESSION_MAX_AGE_SEC, type AppSessionUser, type PlatformSessionUser, type SessionPayload, type SessionUser } from "@/lib/auth/types";

function buildToken(user: SessionUser, maxAgeSec: number): string {
  return signSessionJwt(user, maxAgeSec);
}

export function parseSessionToken(token: string): SessionUser | null {
  // Double clé : les jetons signés avec la clé historique restent valables jusqu'à leur expiration.
  const payload = verifyJwt<SessionPayload>(token, getSessionSecret(), {
    allowLegacy: legacySessionKeyAccepted(),
  });
  if (!payload) return null;
  return payloadToSession(payload);
}

export function getSessionFromRequest(request: NextRequest): SessionUser | null {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return parseSessionToken(token);
}

export async function getSession(): Promise<SessionUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return parseSessionToken(token);
}

/** Production publique : serveur en production derrière Railway ou servi par une URL https déclarée. */
export function isPublicProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV !== "production") return false;
  if (env.RAILWAY_ENVIRONMENT_NAME || env.RAILWAY_ENVIRONMENT) return true;
  return [env.APP_URL, env.APP_BASE_URL, env.NEXT_PUBLIC_APP_URL].some((url) => /^https:\/\//i.test(url?.trim() ?? ""));
}

export function cookieSecure(): boolean {
  // COOKIE_SECURE=false : seulement pour un serveur local ou de test en HTTP (E2E, `next start`), où Secure
  // empêcherait le navigateur d'envoyer le cookie. Ignoré en production publique.
  if (process.env.COOKIE_SECURE === "false") return isPublicProduction();
  if (process.env.COOKIE_SECURE === "true") return true;
  return process.env.NODE_ENV === "production";
}

function sessionCookieOptions(token: string, maxAgeSec: number | null = SESSION_MAX_AGE_SEC) {
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: cookieSecure(),
    path: "/",
    ...(maxAgeSec == null ? {} : { maxAge: maxAgeSec }),
  };
}

/**
 * maxAgeSec null = cookie de session navigateur (perdu à la fermeture). Le choix voyage dans le jeton (claim
 * `remember: false`) : un renouvellement (`createSessionCookie(user)` sans durée) reste un cookie de session
 * navigateur au lieu de devenir un cookie de 30 jours. Un jeton sans cette claim reste persistant.
 * Une session plateforme ne dépasse jamais PLATFORM_SESSION_MAX_AGE_SEC, quel que soit l'appelant.
 */
export function createSessionCookie(user: SessionUser, maxAgeSec: number | null = SESSION_MAX_AGE_SEC) {
  const ceiling = user.scope === "platform" ? PLATFORM_SESSION_MAX_AGE_SEC : SESSION_MAX_AGE_SEC;
  const now = Math.floor(Date.now() / 1000);
  // `jti` et `authAt` traversent les renouvellements : la session garde son identifiant et son échéance absolue.
  const authAt = user.authAt ?? now;
  const jti = user.jti ?? randomBytes(16).toString("hex");
  const remaining = Math.max(60, authAt + ceiling - now);
  const browserSession = maxAgeSec == null || user.remember === false;
  const effective = browserSession ? null : Math.min(maxAgeSec, ceiling, remaining);
  const { remember: _remember, ...claims } = user;
  const token = buildToken(
    { ...claims, jti, authAt, ...(browserSession ? { remember: false as const } : {}) },
    Math.min(effective ?? ceiling, remaining),
  );
  return sessionCookieOptions(token, effective);
}

/** Métadonnées qui doivent traverser un renouvellement de cookie (identifiant, échéance absolue, mode navigateur). */
export function carriedSessionMeta(previous: Pick<SessionUser, "jti" | "authAt" | "remember">) {
  return {
    ...(previous.jti ? { jti: previous.jti } : {}),
    ...(previous.authAt ? { authAt: previous.authAt } : {}),
    ...(previous.remember === false ? { remember: false as const } : {}),
  };
}

/** Échéance absolue (au plus tard) d'une session : sert d'expiration à son enregistrement de révocation. */
export function sessionAbsoluteExpiry(user: Pick<SessionUser, "scope" | "authAt">): Date {
  const ceiling = user.scope === "platform" ? PLATFORM_SESSION_MAX_AGE_SEC : SESSION_MAX_AGE_SEC;
  const authAt = user.authAt ?? Math.floor(Date.now() / 1000);
  return new Date((authAt + ceiling) * 1000);
}

export function clearSessionCookie() {
  return {
    name: SESSION_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: cookieSecure(),
    path: "/",
    maxAge: 0,
  };
}

export type { AppSessionUser, PlatformSessionUser };
