import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";

/**
 * Protection CSRF commune du middleware : une écriture sur /api/** doit venir de l'application elle-même.
 * - Sec-Fetch-Site: same-origin passe ; none passe (action de l'utilisateur) ;
 * - same-site n'est plus fiable en soi : il faut en plus un Origin de l'application (un sous-domaine voisin non
 *   listé est same-site) ;
 * - cross-site et valeurs inconnues sont refusés ;
 * - sans Sec-Fetch-Site : Origin de l'application requis s'il est présent ; sans aucun des deux, refus si la
 *   requête porte le cookie de session, acceptation sinon (cURL, intégrations sans cookie) ;
 * - exemptions documentées : widget assistant, webhooks WhatsApp / Telegram, cron, Apple Wallet.
 * Les lectures (GET/HEAD/OPTIONS) ne sont jamais touchées.
 */
beforeEach(() => vi.stubEnv("ORIGIN_SECRET", ""));
afterEach(() => vi.unstubAllEnvs());

const HOST = "app.rappelbeauty.com";
const COOKIE = { cookie: "rappel_session=jeton-quelconque" };

function call(method: string, path: string, fetchSite?: string, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { host: HOST, "content-type": "application/json", ...extra };
  if (fetchSite !== undefined) headers["sec-fetch-site"] = fetchSite;
  return middleware(
    new NextRequest(`https://${HOST}${path}`, {
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : "{}",
    }),
  );
}

const passes = (res: Response) => res.headers.get("x-middleware-next") === "1" && res.status === 200;

async function expectRefused(res: Response) {
  expect(res.status).toBe(403);
  expect(res.headers.get("content-type")).toContain("application/json");
  expect(await res.json()).toEqual({ error: "Requête refusée : origine externe." });
  expect(res.headers.get("cache-control")).toBe("no-store");
}

describe("écritures inter-sites sur l'API", () => {
  it.each(["POST", "PUT", "PATCH", "DELETE"])("%s cross-site sur une route métier : 403 JSON", async (method) => {
    await expectRefused(await call(method, "/api/customers/", "cross-site"));
  });

  it("cross-site refusé même avec un Origin de l'application ou le cookie de session", async () => {
    await expectRefused(await call("POST", "/api/customers/", "cross-site", { origin: `https://${HOST}` }));
    await expectRefused(await call("POST", "/api/customers/", "cross-site", COOKIE));
  });

  it("la valeur de l'en-tête est comparée sans tenir compte de la casse", async () => {
    expect((await call("POST", "/api/users/", " Cross-Site ")).status).toBe(403);
  });

  it("une valeur inconnue de Sec-Fetch-Site n'est pas fiable", async () => {
    expect((await call("POST", "/api/customers/", "cross-origin")).status).toBe(403);
  });

  it("la réservation publique n'est pas une exception : elle est appelée par la page /book du même site", async () => {
    expect((await call("POST", "/api/public/institut-royal/bookings/", "cross-site")).status).toBe(403);
  });
});

describe("Sec-Fetch-Site: same-site (www / app / admin / sous-domaine voisin)", () => {
  it("sans Origin : refusé, avec ou sans cookie", async () => {
    await expectRefused(await call("POST", "/api/customers/", "same-site"));
    await expectRefused(await call("POST", "/api/customers/", "same-site", COOKIE));
  });

  it("depuis un sous-domaine non listé : refusé", async () => {
    for (const origin of ["https://evil.rappelbeauty.com", "https://blog.rappelbeauty.com", "https://rappelbeauty.com.evil.example"]) {
      await expectRefused(await call("POST", "/api/customers/", "same-site", { origin, ...COOKIE }));
    }
  });

  it("depuis un hôte de l'application (www, apex, admin, app) : accepté", async () => {
    for (const origin of [
      "https://www.rappelbeauty.com",
      "https://rappelbeauty.com",
      "https://admin.rappelbeauty.com",
      "https://app.rappelbeauty.com",
    ]) {
      expect(passes(await call("POST", "/api/customers/", "same-site", { origin, ...COOKIE }))).toBe(true);
    }
  });

  it("port ou schéma inattendus sur un hôte de l'application : refusé", async () => {
    for (const origin of ["https://www.rappelbeauty.com:8443", "http://www.rappelbeauty.com"]) {
      await expectRefused(await call("POST", "/api/customers/", "same-site", { origin, ...COOKIE }));
    }
  });
});

describe("requêtes légitimes", () => {
  it.each(["same-origin", "none"])("POST %s : la requête atteint la route (avec cookie aussi)", async (site) => {
    expect(passes(await call("POST", "/api/customers/", site))).toBe(true);
    expect(passes(await call("POST", "/api/customers/", site, COOKIE))).toBe(true);
  });

  it("same-origin passe même si Origin diffère (reconstruction derrière le proxy)", async () => {
    expect(passes(await call("POST", "/api/customers/", "same-origin", { origin: "https://autre.example", ...COOKIE }))).toBe(true);
  });

  it("Origin de la requête sans Sec-Fetch-Site (navigateur ancien) : accepté, avec cookie aussi", async () => {
    expect(passes(await call("POST", "/api/customers/", undefined, { origin: `https://${HOST}`, ...COOKIE }))).toBe(true);
  });

  it("hôte public derrière un proxy : l'origine publique (x-rappel-public-host) est celle de l'application", async () => {
    const res = await middleware(
      new NextRequest("http://10.0.0.5:8080/api/customers/", {
        method: "POST",
        headers: {
          host: "10.0.0.5:8080",
          "x-rappel-public-host": HOST,
          "x-forwarded-proto": "https",
          origin: `https://${HOST}`,
          "content-type": "application/json",
          ...COOKIE,
        },
        body: "{}",
      }),
    );
    expect(passes(res)).toBe(true);
  });
});

describe("requêtes sans Sec-Fetch-Site", () => {
  it("ni Origin ni cookie (client hors navigateur) : la requête atteint la route", async () => {
    expect(passes(await call("POST", "/api/customers/"))).toBe(true);
  });

  it("ni Origin ni Sec-Fetch-Site mais le cookie de session : refusé", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      await expectRefused(await call(method, "/api/customers/", undefined, COOKIE));
    }
  });

  it("Origin étranger ou « null » : refusé", async () => {
    await expectRefused(await call("POST", "/api/customers/", undefined, { origin: "https://evil.example" }));
    await expectRefused(await call("POST", "/api/customers/", undefined, { origin: "null", ...COOKIE }));
  });
});

describe("lectures et pages", () => {
  it.each(["GET", "HEAD", "OPTIONS"])("%s cross-site : lecture non bloquée", async (method) => {
    expect(passes(await call(method, "/api/customers/", "cross-site"))).toBe(true);
  });

  it.each(["GET", "HEAD", "OPTIONS"])("%s same-site, cookie, sans Origin : lecture non bloquée", async (method) => {
    expect(passes(await call(method, "/api/customers/", "same-site", COOKIE))).toBe(true);
    expect(passes(await call(method, "/api/customers/", undefined, COOKIE))).toBe(true);
  });

  it("une page (hors /api) n'est pas concernée", async () => {
    const res = await call("POST", "/connexion/", "cross-site");
    expect(res.status).not.toBe(403);
  });
});

describe("routes appelées par des tiers : exclues", () => {
  const external = [
    "/api/public/assistant/session/",
    "/api/public/assistant/messages/",
    "/api/public/assistant/appointments/confirm/",
    "/api/whatsapp/webhook/",
    "/api/whatsapp/webhook",
    "/api/monitoring/telegram/",
    "/api/cron/appointment-reminders/",
    "/api/apple-wallet/v1/log",
  ];

  it.each(external)("POST cross-site %s : la requête atteint la route", async (path) => {
    expect(passes(await call("POST", path, "cross-site"))).toBe(true);
  });

  it.each(external)("POST same-site sans Origin ni cookie, ou avec cookie sans en-têtes, %s : atteint la route", async (path) => {
    expect(passes(await call("POST", path, "same-site"))).toBe(true);
    expect(passes(await call("POST", path, undefined, COOKIE))).toBe(true);
  });

  it.each(["/api/public/assistantx/session/", "/api/cronjobs/", "/api/whatsapp/send/", "/api/whatsapp/webhooks-test/"])(
    "un préfixe voisin %s n'hérite pas de l'exception",
    async (path) => {
      expect((await call("POST", path, "cross-site")).status).toBe(403);
      expect((await call("POST", path, undefined, COOKIE)).status).toBe(403);
    },
  );
});
