import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import { isAudienceExcludedPath } from "@/components/www/AudiencePreferences";
import { createSessionCookie } from "@/lib/auth/session";

/**
 * Sans session sur le domaine public : une adresse inconnue arrive à la vitrine (404), les écrans de
 * l'application exigent toujours la connexion, et le lien d'avis de fin d'essai s'ouvre.
 */
beforeEach(() => vi.stubEnv("ORIGIN_SECRET", ""));
afterEach(() => vi.unstubAllEnvs());

const HOST = "rappelbeauty.com";
const get = (url: string, host = HOST) => middleware(new NextRequest(`https://${host}${url}`, { headers: { host } }));
const domainOf = (res: Response) => res.headers.get("x-middleware-request-x-rappel-domain");

const segments = (dir: string) =>
  fs.readdirSync(path.resolve(dir), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

const getAsInstitute = (url: string) => {
  const session = createSessionCookie({
    id: "u_1", email: "a@example.test", firstName: "A", lastName: "B", role: "OWNER", organizationId: "org_1",
    orgName: "I", orgSlug: "i", orgLogoUrl: null, scope: "app", accountType: "ORGANIZATION", mustChangePassword: false, sessionVersion: 0,
  } as never);
  const headers = { host: HOST, cookie: `${session.name}=${session.value}` };
  return middleware(new NextRequest(`https://${HOST}${url}`, { headers }));
};

const appPages = segments("src/app/domains/app");
const adminPages = segments("src/app/domains/admin");
/** Servis sans session : /book est public, les autres sont les écrans d'accès à l'application. */
const PUBLIC_APP_PAGES = new Set(["activate", "book", "forgot-password", "login", "reset-password", "verify-email"]);

describe("adresses inconnues sur le domaine public", () => {
  it.each(["/page-inexistante/", "/page-inexistante", "/ancienne/page/profonde/", "/dashboard-old/"])(
    "%s : aucune redirection, servi par la vitrine",
    async (url) => {
      const res = await get(url);
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("x-middleware-rewrite")).toBeNull();
      expect(domainOf(res)).toBe("www");
    },
  );

  // Garde-fou : une page ajoutée sans être déclarée dans le middleware répondrait 404 sans session.
  it.each([...new Set([...appPages, ...adminPages])])("la page /%s/ n'est pas prise pour une adresse inconnue", async (segment) => {
    const res = await get(`/${segment}/`);
    expect(domainOf(res)).not.toBe("www");
  });

  it.each(appPages.filter((segment) => !PUBLIC_APP_PAGES.has(segment)))(
    "/%s/ exige toujours une session",
    async (segment) => {
      const res = await get(`/${segment}/`);
      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location") as string).pathname).toBe("/connexion/");
    },
  );

  it.each(["/admin/", "/organizations/"])("%s garde la redirection vers la connexion", async (url) => {
    const res = await get(url);
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location") as string).pathname).toBe("/connexion/");
  });

  it("la ré-entrée après rewrite reste dans l'application", async () => {
    const res = await get("/domains/app/verify-email/");
    expect(res.headers.get("location")).toBeNull();
    expect(domainOf(res)).toBe("app");
  });

  it.each(["/domains/app/dashboard/", "/%64omains/app/dashboard/", "/domains%2Fapp%2Fdashboard/", "/%64ashboard/"])(
    "%s exige toujours une session",
    async (url) => {
      const res = await get(url);
      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location") as string).pathname).toBe("/connexion/");
    },
  );

  // ?__host=www et l'en-tête x-rappel-domain sont forgeables : ils ne doivent pas ouvrir les écrans internes.
  it.each([
    "/domains/admin/organizations/?__host=www",
    "/domains/app/dashboard/?__host=www",
    "/domains/admin/dashboard/?__host=www&__host=app",
  ])("%s exige toujours une session", async (url) => {
    const res = await get(url);
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location") as string).pathname).toMatch(/^\/(connexion|login)\/$/);
  });

  it.each(["/domains/admin/organizations/", "/domains/app/dashboard/"])(
    "%s : l'en-tête x-rappel-domain forgé ne contourne pas la session",
    async (url) => {
      const res = await middleware(
        new NextRequest(`https://${HOST}${url}`, { headers: { host: HOST, "x-rappel-domain": "www" } }),
      );
      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location") as string).pathname).toMatch(/^\/(connexion|login)\/$/);
    },
  );

  it("avec une session institut, une adresse inconnue reste dans l'application", async () => {
    expect(domainOf(await getAsInstitute("/page-inexistante/"))).toBe("app");
  });

  // /connexion redirige un compte connecté vers son tableau de bord ; /assistant est traité avant les domaines.
  it.each(segments("src/app/(marketing)").filter((segment) => segment !== "connexion" && segment !== "assistant"))(
    "la page vitrine /%s/ reste servie par la vitrine, même connecté",
    async (segment) => {
      const res = await getAsInstitute(`/${segment}/`);
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("x-middleware-rewrite")).toBeNull();
      expect(domainOf(res)).toBe("www");
    },
  );

  it("l'hôte app.* n'est pas concerné", async () => {
    const res = await get("/page-inexistante/", "app.rappelbeauty.com");
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location") as string).pathname).toBe("/login/");
  });
});

describe("lien d'avis de fin d'essai", () => {
  it.each(["/avis-essai/?t=abc", "/avis-essai?t=abc"])("%s s'ouvre sans session", async (url) => {
    const res = await get(url);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(domainOf(res)).toBe("www");
  });

  it("l'adresse à jeton est exclue de la mesure d'audience, pas les autres pages", () => {
    expect(isAudienceExcludedPath("/avis-essai/")).toBe(true);
    expect(isAudienceExcludedPath("/avis-essai")).toBe(true);
    expect(isAudienceExcludedPath("/")).toBe(false);
    expect(isAudienceExcludedPath("/blog/avis-google-institut-beaute/")).toBe(false);
  });
});
