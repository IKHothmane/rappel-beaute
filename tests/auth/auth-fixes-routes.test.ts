import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { signJwt, verifyJwt } from "@/lib/auth/crypto";
import { getSessionSecret } from "@/lib/auth/env";
import { getSessionFromRequest } from "@/lib/auth/session";

/**
 * Régressions des correctifs d'authentification (A-4, A-3 clés communes, A-6, A-12, A-15) au niveau des routes.
 * Aucune base ni service externe : tout l'accès aux données est un double.
 */
const m = vi.hoisted(() => ({
  authenticateUser: vi.fn(),
  authenticatePlatformUser: vi.fn(),
  getUserSessionState: vi.fn(),
  getPlatformUserById: vi.fn(),
  changeOwnPassword: vi.fn(),
  verifyEmailChange: vi.fn(),
  alert: vi.fn(),
  isSessionTokenRevoked: vi.fn(),
  isSessionRevoked: vi.fn(),
  consume: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/http/route-scope", () => ({ publicRoute: <T,>(h: T) => h, tenantRoute: <T,>(h: T) => h }));
vi.mock("@/lib/logger", () => ({ logger: m.logger }));
vi.mock("@/lib/db/pool", () => ({ pool: { query: vi.fn(), connect: vi.fn() } }));
vi.mock("@/lib/db/users", () => ({
  authenticateUser: m.authenticateUser,
  getUserSessionState: m.getUserSessionState,
  changeOwnPassword: m.changeOwnPassword,
  MAX_PASSWORD_LENGTH: 200,
}));
vi.mock("@/lib/db/platform-users", () => ({
  authenticatePlatformUser: m.authenticatePlatformUser,
  getPlatformUserById: m.getPlatformUserById,
}));
vi.mock("@/lib/db/audit", () => ({ writeAuditLog: vi.fn(async () => undefined) }));
vi.mock("@/lib/db/platform-audit", () => ({ writePlatformAuditLog: vi.fn(async () => undefined) }));
vi.mock("@/lib/db/organization", () => ({ getOrganizationLogoUrl: vi.fn(async () => null) }));
vi.mock("@/lib/db/account-security", () => ({
  getEmailSetupRequired: vi.fn(async () => undefined),
  verifyEmailChange: m.verifyEmailChange,
}));
vi.mock("@/lib/auth/email-auth-tasks", () => ({ scheduleEmailChangedAlert: m.alert }));
vi.mock("@/lib/auth/api-guard", async () => {
  const { getSessionFromRequest: read } = await import("@/lib/auth/session");
  return {
    stripOrganizationId: <T,>(b: T) => b,
    isSessionTokenRevoked: m.isSessionTokenRevoked,
    requireSession: (request: NextRequest) => {
      const session = read(request);
      return session ? { ok: true, session } : { ok: false, response: new Response(null, { status: 401 }) };
    },
  };
});
vi.mock("@/lib/db/session-revocation", () => ({ isSessionRevoked: m.isSessionRevoked, revokeSession: vi.fn() }));
vi.mock("@/lib/rate-limit", async (original) => ({
  ...(await original<typeof import("@/lib/rate-limit")>()),
  consumeDimensions: (...args: unknown[]) => m.consume(...args),
}));

import { POST as login } from "@/app/api/auth/login/route";
import { POST as platformLogin } from "@/app/api/auth/platform/login/route";
import { GET as sessionGet } from "@/app/api/auth/session/route";
import { POST as changePassword } from "@/app/api/auth/change-password/route";
import { POST as verifyChange } from "@/app/api/auth/email/verify-change/route";

const appSession = {
  id: "u_1", email: "u@t.test", firstName: "S", lastName: "A", role: "OWNER", organizationId: "org_a",
  orgName: "A", orgSlug: "a", orgLogoUrl: null, scope: "app", accountType: "ORGANIZATION",
  mustChangePassword: false, sessionVersion: 2,
};
const platformUser = {
  id: "p_1", email: "root@t.test", firstName: "R", lastName: "T", role: "SUPER_ADMIN", scope: "platform",
  accountType: "PLATFORM", sessionVersion: 1,
};
const JTI = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
const AUTH_AT = Math.floor(Date.now() / 1000) - 3600;

const cookieFor = (extra: Record<string, unknown> = {}, base: Record<string, unknown> = appSession) =>
  `rappel_session=${signJwt({ ...base, jti: JTI, authAt: AUTH_AT, ...extra }, getSessionSecret(), 3600)}`;

function req(url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  let body: string | undefined;
  if (init.body !== undefined) {
    body = JSON.stringify(init.body);
    headers["content-type"] ??= "application/json";
  }
  return new NextRequest(`http://localhost${url}`, { method: init.method ?? "POST", headers, body });
}

beforeEach(() => {
  vi.clearAllMocks();
  m.consume.mockResolvedValue({ allowed: true });
  m.authenticateUser.mockResolvedValue(null);
  m.authenticatePlatformUser.mockResolvedValue(null);
  m.isSessionRevoked.mockResolvedValue(false);
  m.isSessionTokenRevoked.mockResolvedValue(false);
  m.getUserSessionState.mockResolvedValue({ status: "ACTIVE", mustChangePassword: false, sessionVersion: 2, role: "OWNER", orgStatus: "ACTIVE" });
  m.getPlatformUserById.mockResolvedValue(platformUser);
});
afterEach(() => vi.unstubAllEnvs());

describe("A-4 : « se souvenir de moi » décoché reste une session navigateur au renouvellement", () => {
  it("login remember:false puis GET /api/auth/session : le cookie renouvelé n'a ni maxAge ni expiration", async () => {
    m.authenticateUser.mockResolvedValueOnce(appSession);
    const first = await login(req("/api/auth/login", { body: { identifier: "u@t.test", password: "x", remember: false } }));
    const initial = first.cookies.get("rappel_session")!;
    expect(initial.maxAge).toBeUndefined();
    expect(verifyJwt<Record<string, unknown>>(initial.value, getSessionSecret())!.remember).toBe(false);

    const renewed = await sessionGet(req("/api/auth/session", { method: "GET", headers: { cookie: `rappel_session=${initial.value}` } }));
    expect(renewed.status).toBe(200);
    const cookie = renewed.cookies.get("rappel_session")!;
    expect(cookie.maxAge).toBeUndefined();
    expect(cookie.expires).toBeUndefined();
    const payload = verifyJwt<Record<string, unknown>>(cookie.value, getSessionSecret())!;
    expect(payload.remember).toBe(false);
    expect(payload.jti).toBe(verifyJwt<Record<string, unknown>>(initial.value, getSessionSecret())!.jti);
    expect(renewed.cookies.get("__rappel_host")).toMatchObject({ value: "app" });
    expect(renewed.cookies.get("__rappel_host")?.maxAge).toBeUndefined();
    expect(JSON.stringify(await renewed.json())).not.toContain("remember");
  });

  it("jeton existant sans claim (tous les jetons déjà émis) : le renouvellement reste persistant (30 jours)", async () => {
    const res = await sessionGet(req("/api/auth/session", { method: "GET", headers: { cookie: cookieFor() } }));
    const cookie = res.cookies.get("rappel_session")!;
    expect(cookie.maxAge).toBeGreaterThan(29 * 24 * 3600 - 7200);
    expect(verifyJwt<Record<string, unknown>>(cookie.value, getSessionSecret())!.remember).toBeUndefined();
  });

  it("session plateforme remember:false : renouvellement sans maxAge", async () => {
    const res = await sessionGet(req("/api/auth/session", { method: "GET", headers: { cookie: cookieFor({ remember: false }, platformUser) } }));
    expect(res.status).toBe(200);
    expect(res.cookies.get("rappel_session")!.maxAge).toBeUndefined();
  });

  it("change-password conserve le mode navigateur", async () => {
    m.changeOwnPassword.mockResolvedValueOnce({ ...appSession, sessionVersion: 3 });
    const res = await changePassword(
      req("/api/auth/change-password", {
        headers: { cookie: cookieFor({ remember: false }) },
        body: { currentPassword: "ancien-mdp-123", newPassword: "Nouveau-mdp-9271", confirmPassword: "Nouveau-mdp-9271" },
      }),
    );
    expect(res.status).toBe(200);
    const cookie = res.cookies.get("rappel_session")!;
    expect(cookie.maxAge).toBeUndefined();
    const payload = verifyJwt<Record<string, unknown>>(cookie.value, getSessionSecret())!;
    expect(payload).toMatchObject({ remember: false, jti: JTI, authAt: AUTH_AT, sessionVersion: 3 });
  });
});

describe("A-3 : les deux routes de connexion partagent les mêmes clés de limite", () => {
  it("clés IP, IP+compte et compte identiques pour /login et /platform/login", async () => {
    const keysOf = async (route: typeof login, url: string, body: Record<string, unknown>) => {
      m.consume.mockClear();
      await route(req(url, { body, headers: { "x-forwarded-for": "203.0.113.7" } }));
      return m.consume.mock.calls.flatMap((c) => (c[0] as Array<{ key: string }>).map((d) => d.key));
    };
    vi.stubEnv("TRUST_PROXY_IP_HEADERS", "false");
    const a = await keysOf(login, "/api/auth/login", { identifier: "Root@T.test", password: "x" });
    const b = await keysOf(platformLogin, "/api/auth/platform/login", { email: " root@t.test ", password: "x" });
    expect(a).toHaveLength(3);
    expect(b).toEqual(a);
    expect(a.join(" ")).not.toContain("root@t.test");
    expect(a.every((k) => k.startsWith("auth:login:"))).toBe(true);
  });
});

describe("A-6 : file scrypt pleine => 429 + Retry-After (plus de 503)", () => {
  const busy = () => Object.assign(new Error("PASSWORD_CHECK_BUSY"), { code: "AUTH_BUSY" });

  it("login", async () => {
    m.authenticateUser.mockRejectedValueOnce(busy());
    const res = await login(req("/api/auth/login", { body: { identifier: "u@t.test", password: "x" } }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("5");
    expect(await res.json()).toMatchObject({ code: "AUTH_BUSY" });
  });

  it("login plateforme", async () => {
    m.authenticatePlatformUser.mockRejectedValueOnce(busy());
    const res = await platformLogin(req("/api/auth/platform/login", { body: { email: "root@t.test", password: "x" } }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("5");
  });

  it("la limite par IP est consommée AVANT d'entrer dans la file : IP refusée => aucune vérification de mot de passe", async () => {
    m.consume.mockResolvedValueOnce({ allowed: false, retryAfterSec: 90 });
    const res = await login(req("/api/auth/login", { body: { identifier: "u@t.test", password: "x" } }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("90");
    expect(m.authenticateUser).not.toHaveBeenCalled();
  });
});

describe("A-12 : politique de mot de passe sur le changement historique", () => {
  const call = (newPassword: string) =>
    changePassword(
      req("/api/auth/change-password", {
        headers: { cookie: cookieFor() },
        body: { currentPassword: "ancien-mdp-123", newPassword, confirmPassword: newPassword },
      }),
    );

  it.each([
    ["court (8 caractères)", "Abcd1234", "PASSWORD_TOO_SHORT"],
    ["courant", "motdepasse123", "PASSWORD_TOO_COMMON"],
    ["suite triviale", "1234567890", "PASSWORD_TOO_COMMON"],
    ["adresse e-mail", "u@t.test", "PASSWORD_TOO_SHORT"],
  ])("refuse un mot de passe %s sans toucher à la base", async (_label, password, code) => {
    const res = await call(password);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe(code);
    expect(m.changeOwnPassword).not.toHaveBeenCalled();
  });

  it("accepte un mot de passe conforme", async () => {
    m.changeOwnPassword.mockResolvedValueOnce({ ...appSession, sessionVersion: 3 });
    expect((await call("Un-mot-de-passe-9271")).status).toBe(200);
  });

  it("les erreurs de politique levées en base (PASSWORD_TOO_COMMON) restent des 400", async () => {
    m.changeOwnPassword.mockRejectedValueOnce(new Error("PASSWORD_TOO_COMMON"));
    const res = await call("Un-mot-de-passe-9271");
    expect(res.status).toBe(400);
  });
});

describe("A-15 : changement d'adresse e-mail", () => {
  const verified = {
    kind: "verified", email: "new@t.test", changed: true, previousEmail: "old@t.test", userId: "u_1",
    sessionVersionBefore: 2, sessionVersionAfter: 3,
  };
  const call = (cookie?: string) =>
    verifyChange(req("/api/auth/email/verify-change", { body: { token: "t".repeat(20) }, headers: { "sec-fetch-site": "same-origin", ...(cookie ? { cookie } : {}) } }));

  it("alerte l'ancienne adresse et ré-émet la session courante (même jti, nouvelle version)", async () => {
    m.verifyEmailChange.mockResolvedValueOnce(verified);
    const res = await call(cookieFor({ remember: false }));
    expect(res.status).toBe(200);
    expect(m.alert).toHaveBeenCalledWith({ previousEmail: "old@t.test", newEmail: "new@t.test" });
    const cookie = res.cookies.get("rappel_session")!;
    expect(verifyJwt<Record<string, unknown>>(cookie.value, getSessionSecret())).toMatchObject({ sessionVersion: 3, jti: JTI, remember: false });
    expect(cookie.maxAge).toBeUndefined();
  });

  it("sans cookie (lien ouvert sur un autre appareil) : alerte, aucune session créée", async () => {
    m.verifyEmailChange.mockResolvedValueOnce(verified);
    const res = await call();
    expect(res.status).toBe(200);
    expect(m.alert).toHaveBeenCalledTimes(1);
    expect(res.cookies.get("rappel_session")).toBeUndefined();
  });

  it("session périmée, déconnectée ou d'un autre compte : jamais ressuscitée", async () => {
    m.verifyEmailChange.mockResolvedValue(verified);
    expect((await call(cookieFor({ sessionVersion: 1 }))).cookies.get("rappel_session")).toBeUndefined();
    expect((await call(cookieFor({ id: "u_other" }))).cookies.get("rappel_session")).toBeUndefined();
    m.isSessionTokenRevoked.mockResolvedValueOnce(true);
    expect((await call(cookieFor())).cookies.get("rappel_session")).toBeUndefined();
  });

  it("ajout d'une première adresse ou vérification de l'actuelle : ni alerte ni nouvelle session", async () => {
    m.verifyEmailChange.mockResolvedValueOnce({ kind: "verified", email: "new@t.test", changed: true });
    const res = await call(cookieFor());
    expect(res.status).toBe(200);
    expect(m.alert).not.toHaveBeenCalled();
    expect(res.cookies.get("rappel_session")).toBeUndefined();
  });
});

// Garde-fou : l'import de getSessionFromRequest sert au double d'api-guard ci-dessus.
void getSessionFromRequest;
