import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * En-têtes de référence posés par next.config.mjs sur toutes les réponses (pages, API, fichiers statiques) :
 * HSTS (production : 2 ans, includeSubDomains, sans preload imposé), nosniff, Referrer-Policy,
 * Permissions-Policy sans caméra (le middleware la rouvre pour l'espace institut), pas de X-Powered-By.
 * La CSP et X-Frame-Options viennent du middleware (middleware-headers.test.ts).
 */
afterEach(() => vi.unstubAllEnvs());

async function loadConfig(nodeEnv: string) {
  vi.stubEnv("NODE_ENV", nodeEnv);
  vi.resetModules();
  const mod = (await import("../../next.config.mjs")) as { default: unknown };
  const resolved = typeof mod.default === "function" ? await (mod.default as () => unknown)() : mod.default;
  return resolved as {
    poweredByHeader?: boolean;
    headers: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>>;
  };
}

async function globalHeaders(nodeEnv: string) {
  const config = await loadConfig(nodeEnv);
  const rules = await config.headers();
  const rule = rules.find((r) => r.source === "/:path*");
  expect(rule).toBeDefined();
  return { config, map: new Map(rule!.headers.map((h) => [h.key.toLowerCase(), h.value])) };
}

describe("en-têtes de next.config.mjs", () => {
  it("production : HSTS 2 ans avec sous-domaines, sans preload", async () => {
    const { map } = await globalHeaders("production");
    const hsts = map.get("strict-transport-security") ?? "";
    expect(hsts).toContain("includeSubDomains");
    expect(hsts).not.toContain("preload");
    const maxAge = Number(/max-age=(\d+)/.exec(hsts)?.[1]);
    expect(maxAge).toBeGreaterThanOrEqual(31536000);
  });

  it("développement : pas de HSTS (http local)", async () => {
    const { map } = await globalHeaders("development");
    expect(map.has("strict-transport-security")).toBe(false);
  });

  it("nosniff, Referrer-Policy, Permissions-Policy sans caméra", async () => {
    const { map } = await globalHeaders("production");
    expect(map.get("x-content-type-options")).toBe("nosniff");
    expect(map.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    const permissions = map.get("permissions-policy") ?? "";
    expect(permissions).toContain("camera=()");
    expect(permissions).not.toContain("camera=(self)");
    for (const feature of ["microphone=()", "geolocation=()", "payment=()"]) expect(permissions).toContain(feature);
  });

  it("pas de X-Powered-By et pas de CSP dupliquée ici", async () => {
    const { config, map } = await globalHeaders("production");
    expect(config.poweredByHeader).toBe(false);
    expect(map.has("content-security-policy")).toBe(false);
  });
});
