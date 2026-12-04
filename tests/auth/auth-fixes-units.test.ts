import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Régressions unitaires : A-4 (cookie), A-3 (IP client), A-15 (révocation), A-16 (repli mémoire, Redis), A-8 (journal). */
const m = vi.hoisted(() => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  query: vi.fn(),
  getRedis: vi.fn(),
}));
vi.mock("@/lib/logger", () => ({ logger: m.logger }));
vi.mock("@/lib/db/pool", () => ({ pool: { query: m.query, connect: vi.fn() } }));
vi.mock("@/lib/redis/client", () => ({ getRedis: m.getRedis }));

import { verifyJwt, signSessionJwt } from "@/lib/auth/crypto";
import * as cryptoModule from "@/lib/auth/crypto";
import { carriedSessionMeta, createSessionCookie, parseSessionToken } from "@/lib/auth/session";
import { toPublicSession, type AppSessionUser } from "@/lib/auth/types";
import { getClientIp, proxyIpHeadersTrusted, resetClientIpWarningForTests } from "@/lib/http/client-ip";
import { clearSessionRevocationCache, isSessionRevoked } from "@/lib/db/session-revocation";
import {
  checkRateLimit,
  claimIdempotency,
  MEMORY_MAX_KEYS,
  memoryRateLimitSize,
  resetRateLimitsForTests,
} from "@/lib/rate-limit";

const ROOT = "s".repeat(48);
const user: AppSessionUser = {
  id: "u_1", email: "u@t.test", firstName: "S", lastName: "A", role: "OWNER", organizationId: "org_a",
  orgName: "A", orgSlug: "a", orgLogoUrl: null, scope: "app", accountType: "ORGANIZATION",
  mustChangePassword: false, sessionVersion: 3,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SESSION_SECRET", ROOT);
  vi.stubEnv("AUTH_KEY_SEPARATION", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("A-4 : claim remember", () => {
  const payload = (cookie: { value: string }) => verifyJwt<Record<string, unknown>>(cookie.value, ROOT, { allowLegacy: true })!;

  it("remember:false voyage dans le jeton et le cookie n'a pas de maxAge, au login comme au renouvellement", () => {
    const first = createSessionCookie(user, null);
    expect(first.maxAge).toBeUndefined();
    expect(payload(first).remember).toBe(false);
    const parsed = parseSessionToken(first.value)!;
    expect(parsed.remember).toBe(false);
    const renewed = createSessionCookie({ ...parsed, sessionVersion: 4 });
    expect(renewed.maxAge).toBeUndefined();
    expect(payload(renewed)).toMatchObject({ remember: false, jti: parsed.jti, authAt: parsed.authAt, sessionVersion: 4 });
  });

  it("session persistante : aucune claim, cookie de 30 jours ; plateforme plafonnée à 7 jours", () => {
    const persistent = createSessionCookie(user);
    expect(persistent.maxAge).toBeGreaterThan(29 * 86_400);
    expect(payload(persistent)).not.toHaveProperty("remember");
    const platform = createSessionCookie({ id: "p", email: "p@t.test", firstName: "P", lastName: "T", role: "SUPER_ADMIN", scope: "platform", accountType: "PLATFORM", sessionVersion: 0 } as never, null);
    expect(platform.maxAge).toBeUndefined();
  });

  it("une valeur de claim autre que false est ignorée ; le profil public n'expose pas remember ; carriedSessionMeta", () => {
    const parsed = parseSessionToken(signSessionJwt({ ...user, remember: true }, 600))!;
    expect(parsed.remember).toBeUndefined();
    const browser = parseSessionToken(createSessionCookie(user, null).value)!;
    expect(toPublicSession(browser)).not.toHaveProperty("remember");
    expect(carriedSessionMeta(browser)).toEqual({ jti: browser.jti, authAt: browser.authAt, remember: false });
    expect(carriedSessionMeta({})).toEqual({});
  });
});

describe("A-3 : IP client en production publique", () => {
  const get = (headers: Record<string, string>) => new Request("http://localhost/api/x", { headers });
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ORIGIN_SECRET", "");
    vi.stubEnv("TRUST_PROXY_IP_HEADERS", "");
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    resetClientIpWarningForTests();
  });

  it("sans ORIGIN_SECRET : cf-connecting-ip, true-client-ip, x-real-ip ignorés, dernier saut de x-forwarded-for, sans erreur", () => {
    const forged = get({ "cf-connecting-ip": "1.1.1.1", "true-client-ip": "2.2.2.2", "x-real-ip": "3.3.3.3", "x-forwarded-for": "9.9.9.9, 10.0.0.1" });
    expect(proxyIpHeadersTrusted(forged.headers)).toBe(false);
    expect(getClientIp(forged)).toBe("10.0.0.1");
    expect(getClientIp(get({ "cf-connecting-ip": "1.1.1.1" }))).toBe("unknown");
  });

  it("avertissement journalisé une seule fois", () => {
    getClientIp(get({}));
    getClientIp(get({}));
    getClientIp(get({}));
    expect(m.logger.warn).toHaveBeenCalledTimes(1);
  });

  it("avec ORIGIN_SECRET : cru seulement avec la preuve x-rappel-origin valide", () => {
    vi.stubEnv("ORIGIN_SECRET", "secret-origine-0123456789");
    expect(getClientIp(get({ "cf-connecting-ip": "1.1.1.1" }))).toBe("unknown");
    expect(getClientIp(get({ "cf-connecting-ip": "1.1.1.1", "x-rappel-origin": "secret-origine-0123456789" }))).toBe("1.1.1.1");
  });

  it("production non publique (ni Railway ni URL https) : comportement historique conservé", () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "");
    vi.stubEnv("APP_URL", "");
    expect(getClientIp(get({ "cf-connecting-ip": "1.1.1.1" }))).toBe("1.1.1.1");
  });
});

describe("A-15 : table SessionRevocation absente", () => {
  const missing = () => Object.assign(new Error("relation does not exist"), { code: "42P01" });
  beforeEach(() => {
    clearSessionRevocationCache();
    m.query.mockRejectedValue(missing());
  });

  it("production publique : la session est refusée (échec fermé), erreur journalisée une fois", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    expect(await isSessionRevoked("a".repeat(32))).toBe(true);
    expect(await isSessionRevoked("b".repeat(32))).toBe(true);
    expect(m.logger.error).toHaveBeenCalledTimes(1);
  });

  it("SESSION_REVOCATION_FAIL_OPEN=true rétablit la tolérance ; hors production : toléré", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    vi.stubEnv("SESSION_REVOCATION_FAIL_OPEN", "true");
    expect(await isSessionRevoked("c".repeat(32))).toBe(false);
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("SESSION_REVOCATION_FAIL_OPEN", "");
    expect(await isSessionRevoked("d".repeat(32))).toBe(false);
  });
});

describe("A-16 : repli mémoire borné, Redis indisponible", () => {
  beforeEach(() => {
    resetRateLimitsForTests();
    m.getRedis.mockResolvedValue(null);
  });
  afterEach(() => resetRateLimitsForTests());

  it("le nombre de clés ne dépasse jamais le plafond (éviction des plus anciennes)", async () => {
    for (let i = 0; i < MEMORY_MAX_KEYS + 500; i += 1) {
      await checkRateLimit({ key: `flood:${i}`, limit: 5, windowMs: 3_600_000 });
    }
    expect(memoryRateLimitSize().buckets).toBeLessThanOrEqual(MEMORY_MAX_KEYS);
    // une clé récente garde son compteur
    const recent = `flood:${MEMORY_MAX_KEYS + 499}`;
    for (let i = 0; i < 4; i += 1) await checkRateLimit({ key: recent, limit: 5, windowMs: 3_600_000 });
    expect((await checkRateLimit({ key: recent, limit: 5, windowMs: 3_600_000 })).allowed).toBe(false);
    for (let i = 0; i < MEMORY_MAX_KEYS + 500; i += 1) await claimIdempotency(`idem:${i}`, 3600);
    expect(memoryRateLimitSize().idempotency).toBeLessThanOrEqual(MEMORY_MAX_KEYS);
  }, 60_000);

  it("Redis en panne : repli sensible (tiers de la limite), 429 avec Retry-After calculable, un seul avertissement par minute", async () => {
    m.getRedis.mockRejectedValue(new Error("down"));
    const config = { key: "auth:login:ip:1.2.3.4", limit: 9, windowMs: 60_000, sensitivity: "sensitive" as const };
    const results = [] as Array<{ allowed: boolean; retryAfterSec?: number }>;
    for (let i = 0; i < 5; i += 1) results.push(await checkRateLimit(config));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false, false]);
    expect(results[3].retryAfterSec).toBeGreaterThan(0);
    const fallbackWarnings = m.logger.warn.mock.calls.filter((c) => String(c[0]).includes("fallback sensible"));
    expect(fallbackWarnings).toHaveLength(1);
  });
});

describe("A-8 : journal de démarrage AUTH_KEY_SEPARATION", () => {
  it("avertit une fois, sans valeur, quand la séparation est inactive en production", async () => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    const fresh = await import("@/lib/auth/crypto");
    fresh.logAuthKeySeparationStatus();
    fresh.logAuthKeySeparationStatus();
    const calls = m.logger.warn.mock.calls.filter((c) => String(c[0]).includes("AUTH_KEY_SEPARATION inactive"));
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls)).not.toContain(ROOT);
  });

  it("silencieux quand elle est active", async () => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_KEY_SEPARATION", "on");
    const fresh = await import("@/lib/auth/crypto");
    fresh.logAuthKeySeparationStatus();
    expect(m.logger.warn.mock.calls.filter((c) => String(c[0]).includes("AUTH_KEY_SEPARATION"))).toHaveLength(0);
  });
});

describe("A-12 : politique et hachage asynchrone des nouveaux mots de passe", () => {
  it("changeOwnPassword applique la politique (10 caractères, mots courants) avant toute lecture en base", async () => {
    const { changeOwnPassword } = await import("@/lib/db/users");
    const base = { userId: "u_1", organizationId: "org_a", currentPassword: "x" };
    await expect(changeOwnPassword({ ...base, newPassword: "Abcd1234" })).rejects.toThrow("PASSWORD_TOO_SHORT");
    await expect(changeOwnPassword({ ...base, newPassword: "motdepasse123" })).rejects.toThrow("PASSWORD_TOO_COMMON");
    await expect(changeOwnPassword({ ...base, newPassword: "x".repeat(201) })).rejects.toThrow("PASSWORD_TOO_LONG");
    expect(m.query).not.toHaveBeenCalled();
  });

  it("public-signup et admin-users hachent en asynchrone (file bornée, coût courant), plus de hashPassword synchrone", async () => {
    const fs = await import("node:fs");
    for (const file of ["src/lib/db/public-signup.ts", "src/lib/db/admin-users.ts", "src/lib/db/users.ts"]) {
      const source = fs.readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/\bhashPassword\(/);
      expect(source, file).toMatch(/hashPasswordAsync\(/);
    }
  });
});

void cryptoModule;
