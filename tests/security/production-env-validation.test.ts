import { afterEach, describe, expect, it, vi } from "vitest";
import { assertProductionEnv, validateProductionEnv, weakSecretReason } from "@/lib/auth/env-validation";
import { cookieSecure, isPublicProduction } from "@/lib/auth/session";

/** Régressions A-5 (cookie Secure en production publique) et validation centralisée des secrets. */
const strong = (seed: string) => `${seed}-Zk9qW3xTn8Lp2VbR7mYc4HdJ6sFa1GeU`;
const goodEnv = (): NodeJS.ProcessEnv => ({
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://x@db/x",
  SESSION_SECRET: strong("session"),
  ENCRYPTION_KEY: strong("encryption"),
  ORIGIN_SECRET: strong("origin"),
});

describe("validation des secrets en production", () => {
  it("accepte une configuration saine sans erreur", () => {
    expect(validateProductionEnv(goodEnv()).filter((issue) => issue.level === "error")).toEqual([]);
  });

  it("ne valide rien hors production", () => {
    expect(validateProductionEnv({ NODE_ENV: "development" })).toEqual([]);
  });

  it.each([
    ["absent", undefined],
    ["trop court", "court"],
    ["répété", "a".repeat(40)],
    ["démonstration", "change-me-change-me-change-me-change-me"],
    ["faible variété", "abababababababababababababababab"],
  ])("refuse SESSION_SECRET %s", (_label, value) => {
    const env = { ...goodEnv(), SESSION_SECRET: value };
    expect(() => assertProductionEnv(undefined, env)).toThrow(/SESSION_SECRET/);
  });

  it("refuse deux usages avec la même valeur", () => {
    const env = { ...goodEnv(), ENCRYPTION_KEY: strong("session") };
    expect(() => assertProductionEnv(undefined, env)).toThrow(/ENCRYPTION_KEY \(identique à SESSION_SECRET\)/);
  });

  it("signale ORIGIN_SECRET absent sans bloquer et n'écrit jamais de valeur", () => {
    const env = { ...goodEnv(), ORIGIN_SECRET: undefined };
    const logs: string[] = [];
    assertProductionEnv((message) => logs.push(message), env);
    expect(logs.join(" ")).toContain("ORIGIN_SECRET");
    expect(logs.join(" ")).not.toContain(env.SESSION_SECRET as string);
  });

  it("weakSecretReason accepte un secret fort", () => {
    expect(weakSecretReason(strong("x"), 32)).toBeNull();
  });
});

describe("cookie Secure : COOKIE_SECURE=false ignoré en production publique", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("production Railway : Secure reste vrai malgré COOKIE_SECURE=false", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    vi.stubEnv("COOKIE_SECURE", "false");
    expect(isPublicProduction()).toBe(true);
    expect(cookieSecure()).toBe(true);
  });

  it("production avec URL https : Secure reste vrai", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "");
    vi.stubEnv("RAILWAY_ENVIRONMENT", "");
    vi.stubEnv("APP_URL", "https://app.exemple.test");
    vi.stubEnv("COOKIE_SECURE", "false");
    expect(cookieSecure()).toBe(true);
  });

  it("serveur local ou de test en HTTP : l'exception reste possible", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "");
    vi.stubEnv("RAILWAY_ENVIRONMENT", "");
    vi.stubEnv("APP_URL", "http://127.0.0.1:3000");
    vi.stubEnv("APP_BASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    vi.stubEnv("COOKIE_SECURE", "false");
    expect(cookieSecure()).toBe(false);
  });

  it("test unitaire (NODE_ENV=test) : exception conservée", () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("COOKIE_SECURE", "false");
    expect(cookieSecure()).toBe(false);
  });
});
