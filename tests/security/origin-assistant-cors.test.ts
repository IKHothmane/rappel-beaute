import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it } from "vitest";
import { OPTIONS as preflight, POST as openSession } from "@/app/api/public/assistant/session/route";
import { ensurePreviewWidget } from "@/lib/db/assistant-session";
import { resetRateLimitsForTests } from "@/lib/rate-limit";

/**
 * CORS de /api/public/assistant/session/ : l'origine n'est autorisée (Access-Control-Allow-Origin) que si elle est
 * enregistrée pour un widget actif ; jamais « * », jamais Access-Control-Allow-Credentials, Vary: Origin sur toute
 * réponse, refus compris (un cache ne doit pas servir l'en-tête d'un autre site).
 * Le widget preview enregistre http://localhost:3000 (ensurePreviewWidget).
 */
const run = process.env.DATABASE_URL ? describe : describe.skip;

const URL_SESSION = "http://localhost:3000/api/public/assistant/session/";
const REGISTERED = "http://localhost:3000";
const UNREGISTERED = "https://autre.example";

const open = (origin: string | null) =>
  openSession(
    new NextRequest(URL_SESSION, {
      method: "POST",
      headers: { ...(origin ? { origin } : {}), "content-type": "application/json" },
      body: JSON.stringify({ publicId: "pub_preview" }),
    }),
  );

const options = (origin: string) =>
  preflight(
    new NextRequest(URL_SESSION, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "content-type" },
    }),
  );

function expectNoUnsafeCors(res: Response) {
  expect(res.headers.get("access-control-allow-origin")).not.toBe("*");
  expect(res.headers.has("access-control-allow-credentials")).toBe(false);
  expect(res.headers.get("vary")).toContain("Origin");
}

run("CORS de la session widget", () => {
  beforeAll(async () => {
    resetRateLimitsForTests();
    await ensurePreviewWidget();
  });

  it("préalable : origine enregistrée reflétée exactement, sans identifiants", async () => {
    const res = await options(REGISTERED);
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(REGISTERED);
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
    expect(res.headers.get("access-control-allow-headers")).toContain("Content-Type");
    expectNoUnsafeCors(res);
  });

  it("préalable : origine non enregistrée, invalide ou absente : aucun Access-Control-Allow-Origin", async () => {
    for (const origin of [UNREGISTERED, "https://rappelbeauty.com.evil.example", "null", "*", "pas une url"]) {
      const res = await options(origin);
      expect(res.headers.has("access-control-allow-origin")).toBe(false);
      expect(res.headers.has("access-control-allow-methods")).toBe(false);
      expectNoUnsafeCors(res);
    }
  });

  it("ouverture de session depuis une origine enregistrée : origine reflétée exactement", async () => {
    const res = await open(REGISTERED);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(REGISTERED);
    expectNoUnsafeCors(res);
  });

  it("origine non enregistrée : 403 illisible par ce site (aucun Access-Control-Allow-Origin)", async () => {
    const res = await open(UNREGISTERED);
    expect(res.status).toBe(403);
    expect(res.headers.has("access-control-allow-origin")).toBe(false);
    expectNoUnsafeCors(res);
  });

  it("sans en-tête Origin : 403 sans en-tête CORS", async () => {
    const res = await open(null);
    expect(res.status).toBe(403);
    expect(res.headers.has("access-control-allow-origin")).toBe(false);
    expectNoUnsafeCors(res);
  });
});
