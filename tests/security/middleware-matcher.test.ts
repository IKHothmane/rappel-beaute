import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getMiddlewareMatchers } from "next/dist/build/analysis/get-page-static-info";
import { config, middleware } from "@/middleware";

/**
 * A-10 : l'ancien matcher excluait tout chemin contenant un point (`.*\..*`), donc une page dynamique comme
 * /domains/admin/organizations/a.b/ n'avait ni redirection de connexion, ni CSP. Le nouveau matcher exclut
 * explicitement _next/static, _next/image, /.well-known/ et les extensions de fichiers statiques en fin de chemin.
 * Le test compile le matcher avec le compilateur de Next lui-même (même expression régulière qu'à l'exécution).
 */
const matchers = getMiddlewareMatchers(config.matcher, {} as never).map((m) => new RegExp(m.regexp));
const runsMiddleware = (pathname: string) => matchers.some((re) => re.test(pathname));

beforeEach(() => vi.stubEnv("ORIGIN_SECRET", ""));
afterEach(() => vi.unstubAllEnvs());

describe("matcher du middleware", () => {
  it.each([
    "/",
    "/customers/",
    "/connexion/",
    "/domains/admin/organizations/a.b/",
    "/domains/admin/organizations/org.with.dots/",
    "/domains/app/customers/jean.dupont/",
    "/organizations/a.b/",
    "/blog/article-v1.2/",
    "/api/customers/",
    "/api/health",
    "/api/health/",
    "/api/auth/google/callback",
  ])("%s passe par le middleware", (pathname) => {
    expect(runsMiddleware(pathname)).toBe(true);
  });

  it.each([
    "/_next/static/chunks/main-abc123.js",
    "/_next/static/css/app.css",
    "/_next/static/media/font.woff2",
    "/_next/image/",
    "/favicon.ico",
    "/robots.txt",
    "/sitemap.xml",
    "/assistant.js",
    "/sw.js",
    "/manifest.webmanifest",
    "/icon.png",
    "/apple-icon.png",
    "/marketing/hero.webp",
    "/brand/logo.png",
    "/site/photo.jpg",
    "/google5ef0881f6e774181.html",
    "/BingSiteAuth.xml",
    "/llms.txt",
    "/vendor/zxing.wasm",
    "/.well-known/security.txt",
    "/.well-known/apple-app-site-association",
  ])("%s (statique) reste exclu", (pathname) => {
    expect(runsMiddleware(pathname)).toBe(false);
  });
});

describe("page dynamique avec un point dans le chemin", () => {
  const get = (url: string) => middleware(new NextRequest(url, { headers: { host: new URL(url).host } }));

  it("Super Admin sans session : redirection vers la connexion et CSP complète", async () => {
    for (const url of [
      "https://admin.rappelbeauty.com/organizations/a.b/",
      "https://rappelbeauty.com/domains/admin/organizations/a.b/",
    ]) {
      expect(runsMiddleware(new URL(url).pathname)).toBe(true);
      const res = await get(url);
      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location") as string, url).pathname).toBe("/login/");
      expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(res.headers.get("x-frame-options")).toBe("DENY");
    }
  });

  it("espace institut sans session : redirection vers la connexion", async () => {
    const res = await get("https://app.rappelbeauty.com/customers/jean.dupont/");
    expect(res.status).toBe(307);
    expect(res.headers.get("content-security-policy")).toContain("object-src 'none'");
  });
});
