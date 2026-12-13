import { canOrganizationSignIn, isWriteAllowedWhenSuspended } from "@/lib/subscriptions/access";
import { getOrganizationSubscription } from "@/lib/subscriptions/subscription-service";
import { isFeatureEnabled } from "@/lib/subscriptions/features";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getSessionFromRequest } from "@/lib/auth/session";
import {
  isAppSession,
  isPlatformSession,
  type AppSessionUser,
  type PlatformSessionUser,
  type SessionUser,
} from "@/lib/auth/types";
import {
  canReadFeature,
  canWriteFeature,
  canWriteFeatureLimited,
  type AppFeature,
} from "@/lib/rbac";
import { canUseFeature } from "@/lib/subscriptions/limits";
import { planFeatureForAppFeature } from "@/lib/subscriptions/features";
import type { PlanFeatureKey } from "@/types/subscription";
import { getUserSessionState } from "@/lib/db/users";
import { getPlatformUserById } from "@/lib/db/platform-users";
import { bindOrganization } from "@/lib/db/tenant-context";

export type AuthResult =
  | { ok: true; session: SessionUser }
  | { ok: false; response: NextResponse };

export type AppAuthResult =
  | { ok: true; session: AppSessionUser }
  | { ok: false; response: NextResponse };

const MUST_CHANGE_PASSWORD_ALLOWLIST = [
  "/api/auth/change-password",
  "/api/auth/logout",
  "/api/auth/session",
];

function isMustChangePasswordAllowed(pathname: string): boolean {
  const path = pathname.endsWith("/") && pathname.length > 1 ? pathname.slice(0, -1) : pathname;
  return MUST_CHANGE_PASSWORD_ALLOWLIST.some(
    (p) => path === p || path.startsWith(`${p}/`),
  );
}

const SESSION_REVOKED_BODY = { error: "Session invalidée. Reconnectez-vous.", code: "SESSION_REVOKED" } as const;

/**
 * Session déconnectée (jti inscrit en base). Seuls les jetons porteurs d'un `jti` sont concernés ; les anciens
 * jetons expirent naturellement. Import différé : aucun accès base pour un jeton sans `jti`.
 */
export async function isSessionTokenRevoked(session: { jti?: string }): Promise<boolean> {
  if (!session.jti) return false;
  const { isSessionRevoked } = await import("@/lib/db/session-revocation");
  return isSessionRevoked(session.jti);
}

export function requireSession(request: NextRequest): AuthResult {
  const session = getSessionFromRequest(request);
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Non authentifié." }, { status: 401 }),
    };
  }
  return { ok: true, session };
}

/**
 * Session institut validée contre la DB (sessionVersion + mustChangePassword).
 */
export async function requireAppSession(request: NextRequest): Promise<AppAuthResult> {
  const auth = requireSession(request);
  if (!auth.ok) return auth;
  if (!isAppSession(auth.session)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Accès réservé aux instituts." }, { status: 403 }),
    };
  }

  // Avant toute lecture en base : l'institut vient du jeton signé.
  bindOrganization(auth.session.organizationId);

  if (await isSessionTokenRevoked(auth.session)) {
    return { ok: false, response: NextResponse.json(SESSION_REVOKED_BODY, { status: 401 }) };
  }

  // L'institut du jeton doit être celui du compte en base ; sinon aucune ligne : session invalide.
  const state = await getUserSessionState(auth.session.id, auth.session.organizationId ?? "");
  if (!state || state.status !== "ACTIVE") {
    return {
      ok: false,
      response: NextResponse.json({ error: "Session expirée." }, { status: 401 }),
    };
  }

  // Institut suspendu : consultation seule (plus support et compte). Archivé : tout est refusé.
  const readOnly = request.method === "GET" || request.method === "HEAD";
  if (
    state.orgStatus &&
    state.orgStatus !== "ACTIVE" &&
    !(canOrganizationSignIn(state.orgStatus) && (readOnly || isWriteAllowedWhenSuspended(request.nextUrl.pathname)))
  ) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Institut suspendu.", code: "ORGANIZATION_INACTIVE" },
        { status: 403 },
      ),
    };
  }

  const jwtVersion = auth.session.sessionVersion ?? 0;
  if (jwtVersion !== state.sessionVersion) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Session invalidée. Reconnectez-vous.", code: "SESSION_REVOKED" },
        { status: 401 },
      ),
    };
  }

  // Le rôle appliqué est celui de la base : une rétrogradation prend effet immédiatement.
  const session: AppSessionUser = {
    ...auth.session,
    role: state.role ?? auth.session.role,
    mustChangePassword: state.mustChangePassword,
    sessionVersion: state.sessionVersion,
  };

  if (state.mustChangePassword && !isMustChangePasswordAllowed(request.nextUrl.pathname)) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "Vous devez changer votre mot de passe avant de continuer.",
          code: "MUST_CHANGE_PASSWORD",
        },
        { status: 403 },
      ),
    };
  }

  return { ok: true, session };
}

/**
 * Session back-office relue en base : un administrateur désactivé ou supprimé perd l'accès immédiatement
 * (le jeton signé reste valable 7 jours), et le rôle appliqué est celui de la base, pas celui du jeton.
 */
export async function requirePlatformSession(
  request: NextRequest,
): Promise<AuthResult & { session?: PlatformSessionUser }> {
  const auth = requireSession(request);
  if (!auth.ok) return auth;
  if (!isPlatformSession(auth.session)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Accès réservé à la plateforme." }, { status: 403 }),
    };
  }
  if (await isSessionTokenRevoked(auth.session)) {
    return { ok: false, response: NextResponse.json(SESSION_REVOKED_BODY, { status: 401 }) };
  }
  const current = await getPlatformUserById(auth.session.id);
  if (!current) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Session expirée." }, { status: 401 }),
    };
  }
  // Même requête d'état : un jeton émis avant un changement de mot de passe, une désactivation
  // ou une réinitialisation est révoqué. Un ancien jeton sans version vaut 0 (voir session-payload).
  const jwtVersion = auth.session.sessionVersion ?? 0;
  if (jwtVersion !== (current.sessionVersion ?? 0)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Session invalidée. Reconnectez-vous.", code: "SESSION_REVOKED" },
        { status: 401 },
      ),
    };
  }
  // jti et authAt suivent la session : un cookie ré-émis garde son identifiant et son échéance absolue.
  return {
    ok: true,
    session: {
      ...current,
      ...(auth.session.jti ? { jti: auth.session.jti } : {}),
      ...(auth.session.authAt ? { authAt: auth.session.authAt } : {}),
      ...(auth.session.remember === false ? { remember: false as const } : {}),
    },
  };
}

async function enforcePlanForAppFeature(
  organizationId: string,
  feature: AppFeature,
  planOverride?: PlanFeatureKey,
  /** Lecture : un essai ou abonnement terminé laisse consulter les données (le forfait reste appliqué). */
  readRequest?: NextRequest,
): Promise<{ ok: false; response: NextResponse } | null> {
  const planFeature = planOverride ?? planFeatureForAppFeature(feature);
  if (!planFeature) return null;

  const check = await canUseFeature(organizationId, planFeature);
  if (!check.ok) {
    const isRead = readRequest?.method === "GET" || readRequest?.method === "HEAD";
    if (isRead && check.code === "SUBSCRIPTION_INACTIVE") {
      const sub = await getOrganizationSubscription(organizationId);
      if (sub && isFeatureEnabled(sub.features, planFeature)) return null;
    }
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: check.message,
          code: check.code,
          planCode: check.planCode,
          planName: check.planName,
          limit: check.limit,
          used: check.used,
          max: check.max,
        },
        { status: 403 },
      ),
    };
  }
  return null;
}

export async function requireFeatureRead(
  request: NextRequest,
  feature: AppFeature,
  planOverride?: PlanFeatureKey,
): Promise<AppAuthResult> {
  const auth = await requireAppSession(request);
  if (!auth.ok) return auth;
  if (!canReadFeature(auth.session.role, feature)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Accès refusé." }, { status: 403 }),
    };
  }
  const planBlock = await enforcePlanForAppFeature(
    auth.session.organizationId,
    feature,
    planOverride,
    request,
  );
  if (planBlock) return planBlock;
  return auth;
}

export async function requireFeatureWrite(
  request: NextRequest,
  feature: AppFeature,
  planOverride?: PlanFeatureKey,
): Promise<AppAuthResult> {
  const auth = await requireAppSession(request);
  if (!auth.ok) return auth;
  if (!canWriteFeature(auth.session.role, feature)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Accès refusé." }, { status: 403 }),
    };
  }
  const planBlock = await enforcePlanForAppFeature(
    auth.session.organizationId,
    feature,
    planOverride,
  );
  if (planBlock) return planBlock;
  return auth;
}

export async function requireFeatureWriteLimited(
  request: NextRequest,
  feature: AppFeature,
  planOverride?: PlanFeatureKey,
): Promise<AppAuthResult> {
  const auth = await requireAppSession(request);
  if (!auth.ok) return auth;
  if (!canWriteFeatureLimited(auth.session.role, feature)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Accès refusé." }, { status: 403 }),
    };
  }
  const planBlock = await enforcePlanForAppFeature(
    auth.session.organizationId,
    feature,
    planOverride,
  );
  if (planBlock) return planBlock;
  return auth;
}

/**
 * POS Produits (41.23) : RBAC caisse + plan cashRegister + plan inventory.
 */
export async function requirePosRead(request: NextRequest): Promise<AppAuthResult> {
  const auth = await requireFeatureRead(request, "cash-register");
  if (!auth.ok) return auth;
  const inv = await canUseFeature(auth.session.organizationId, "inventory");
  if (!inv.ok) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: inv.message,
          code: inv.code,
          planCode: inv.planCode,
          planName: inv.planName,
        },
        { status: 403 },
      ),
    };
  }
  return auth;
}

export async function requirePosWrite(request: NextRequest): Promise<AppAuthResult> {
  const auth = await requireFeatureWrite(request, "cash-register");
  if (!auth.ok) return auth;
  const inv = await canUseFeature(auth.session.organizationId, "inventory");
  if (!inv.ok) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: inv.message,
          code: inv.code,
          planCode: inv.planCode,
          planName: inv.planName,
        },
        { status: 403 },
      ),
    };
  }
  return auth;
}

export function stripOrganizationId<T extends Record<string, unknown>>(body: T): Omit<T, "organizationId"> {
  const { organizationId: _ignored, ...rest } = body;
  return rest;
}

