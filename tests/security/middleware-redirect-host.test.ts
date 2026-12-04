import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import { isTrustedPublicHost, trustedPublicHostname } from "@/lib/domain";

/**
 * A-11 : publicRedirect et la redirection HTTPS 308 construisaient l'hôte depuis x-rappel-public-host /
 * x-forwarded-host / host (forgeables). Seuls les hôtes de la liste blanche (apex de SITE.url et variantes, hôte
 * de NEXT_PUBLIC_APP_URL / APP_URL / APP_BASE_URL, boucle locale hors production) peuvent apparaître dans Location ;
 * un hôte inconnu donne une Location relative (publicRedirect) ou aucune redirection (HTTPS). La 308 porte no-store.
 */
beforeEach(() => {
  vi.stubEnv("ORIGIN_SECRET", "");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  vi.stubEnv("APP_URL", "");
  vi.stubEnv("APP_BASE_URL", "");
});
afterEach(() => vi.unstubAllEnvs());

function get(url: string, headers: Record<string, string> = {}) {
  return middleware(new NextRequest(url, { headers: { host: new URL(url).host, ...headers } }));
}

describe("liste blanche d'hôtes", () => {
  it("domaines du site, variantes www / app / admin, hôte configuré", () => {
    for (const host of ["rappelbeauty.com", "www.rappelbeauty.com", "app.rappelbeauty.com", "admin.rappelbeauty.com", "APP.RappelBeauty.com:443"]) {
      expect(isTrustedPublicHost(host)).toBe(true);
    }
    for (const host of ["evil.example", "rappelbeauty.com.evil.example", "blog.rappelbeauty.com", "", "evilrappelbeauty.com"]) {
      expect(isTrustedPublicHost(host)).toBe(false);
    }
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://staging-rappel.up.railway.app");
    expect(isTrustedPublicHost("staging-rappel.up.railway.app")).toBe(true);
    expect(isTrustedPublicHost("autre.up.railway.app")).toBe(false);
  });

  it("boucle locale admise hors production seulement", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(isTrustedPublicHost("localhost:3000")).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    expect(isTrustedPublicHost("localhost:3000")).toBe(false);
  });

  it("le premier hôte autorisé gagne ; un hôte forgé est ignoré au profit d'un hôte légitime", () => {
    expect(trustedPublicHostname("app.rappelbeauty.com", "evil.example", null)).toBe("app.rappelbeauty.com");
    expect(trustedPublicHostname("evil.example", "evil.example", "evil.example")).toBeNull();
    expect(trustedPublicHostname("x.internal", "admin.rappelbeauty.com", "app.rappelbeauty.com")).toBe("app.rappelbeauty.com");
  });
});

describe("publicRedirect (redirection vers la connexion)", () => {
  it("hôte légitime : Location absolue sur cet hôte", async () => {
    const res = await get("https://app.rappelbeauty.com/customers/");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://app.rappelbeauty.com/login/?next=%2Fcustomers%2F");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("x-forwarded-host forgé : jamais reflété, l'hôte légitime est utilisé", async () => {
    const res = await get("https://app.rappelbeauty.com/customers/", { "x-forwarded-host": "evil.example" });
    const location = res.headers.get("location") as string;
    expect(location).not.toContain("evil");
    expect(new URL(location).host).toBe("app.rappelbeauty.com");
  });

  it("x-rappel-public-host forgé : jamais reflété", async () => {
    const res = await get("https://app.rappelbeauty.com/customers/", { "x-rappel-public-host": "evil.example" });
    expect(res.headers.get("location") as string).not.toContain("evil");
  });

  it("hôte entièrement inconnu : Location relative, sans hôte", async () => {
    const res = await get("https://evil.example/customers/", {
      "x-forwarded-host": "evil.example",
      "x-rappel-public-host": "evil.example",
    });
    expect(res.status).toBe(307);
    const location = res.headers.get("location") as string;
    expect(location.startsWith("/")).toBe(true);
    expect(location).not.toContain("evil");
    expect(location).not.toContain("//");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });

  it("hôte configuré (staging Railway) : admis", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://staging-rappel.up.railway.app");
    const res = await get("https://staging-rappel.up.railway.app/customers/");
    expect(new URL(res.headers.get("location") as string).host).toBe("staging-rappel.up.railway.app");
  });

  it("boucle locale : redirection sur l'adresse de la requête, avec son port", async () => {
    const res = await get("http://127.0.0.1:3000/customers/?__host=app");
    // Next normalise 127.0.0.1 en localhost dans nextUrl (comportement inchangé) ; le port est conservé.
    expect(new URL(res.headers.get("location") as string).host).toMatch(/^(localhost|127\.0\.0\.1):3000$/);
  });
});

describe("redirection HTTPS (308)", () => {
  beforeEach(() => vi.stubEnv("NODE_ENV", "production"));

  it("hôte légitime : 308 vers HTTPS, no-store, requête conservée", async () => {
    const res = await get("http://app.rappelbeauty.com/login/?next=%2Fa", { "x-forwarded-proto": "http" });
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("https://app.rappelbeauty.com/login/?next=%2Fa");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
  });

  it("x-forwarded-host / x-rappel-public-host forgés : l'hôte forgé n'apparaît pas dans Location", async () => {
    for (const forged of [{ "x-forwarded-host": "evil.example" }, { "x-rappel-public-host": "evil.example" }]) {
      const res = await get("http://app.rappelbeauty.com/login/", { "x-forwarded-proto": "http", ...forged });
      expect(res.status).toBe(308);
      expect(res.headers.get("location")).toBe("https://app.rappelbeauty.com/login/");
    }
  });

  it("hôte inconnu : aucune redirection vers cet hôte", async () => {
    const res = await get("http://evil.example/login/", {
      "x-forwarded-proto": "http",
      "x-forwarded-host": "evil.example",
      "x-rappel-public-host": "evil.example",
    });
    expect(res.status).not.toBe(308);
    expect(res.headers.get("location") ?? "").not.toContain("evil");
  });

  it("boucle locale : pas de redirection HTTPS (E2E CI sur 127.0.0.1)", async () => {
    const res = await get("http://127.0.0.1:3000/api/health/", { "x-forwarded-proto": "http" });
    expect(res.status).not.toBe(308);
  });
});
