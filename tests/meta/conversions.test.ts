import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/db/pool", () => ({ pool: { query } }));

import { logger } from "@/lib/logger";
import { MAX_ATTEMPTS, enqueueSignupConversions, metaSignupContext, processMetaConversions } from "@/lib/meta/conversions";
import { isPixelExcludedUrl } from "@/lib/meta/pixel";

const TOKEN = "jeton-de-test";
const fetchMock = vi.fn();
const request = () =>
  new NextRequest("http://localhost:3000/api/public/signup/", { headers: { "user-agent": "vitest", cookie: "_fbp=fb.1.123.456" } });

/** Une ligne due, puis plus rien ; renvoie les paramètres de la mise à jour d'état. */
async function deliver(response: Response | Error, attemptCount = 1) {
  let claimed = false;
  const updates: unknown[][] = [];
  query.mockImplementation(async (sql: string, values: unknown[]) => {
    if (sql.includes("RETURNING")) {
      const rows = claimed ? [] : [{ eventId: "cr-org_1", eventName: "CompleteRegistration", userData: { fbp: "fb.1.1.1" }, attemptCount, eventTime: 1_800_000_000 }];
      claimed = true;
      return { rows };
    }
    if (sql.includes('"lastHttpStatus"')) updates.push(values);
    return { rows: [], rowCount: 0 };
  });
  if (response instanceof Error) fetchMock.mockRejectedValue(response);
  else fetchMock.mockResolvedValue(response);
  const run = await processMetaConversions({ organizationId: "org_1" });
  const [, status, httpStatus, error, fbtraceId] = updates[0];
  return { run, status, httpStatus, error, fbtraceId };
}
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("NEXT_PUBLIC_META_PIXEL_ID", "123456789012345");
  vi.stubEnv("META_CAPI_ACCESS_TOKEN", TOKEN);
  vi.stubEnv("META_CAPI_TEST_EVENT_CODE", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("accord publicitaire et mise en file", () => {
  it.each([false, undefined, "", "true"])("sans accord (%s) : aucune donnée collectée ni écrite", async (consent) => {
    const context = metaSignupContext(request(), consent);
    expect(context).toBeNull();
    const client = { query: vi.fn() };
    await enqueueSignupConversions(client, { organizationId: "org_1", context, email: "ada@example.test" });
    expect(client.query).not.toHaveBeenCalled();
  });

  it("hache e-mail et téléphone avant écriture", async () => {
    const client = { query: vi.fn().mockResolvedValue({ rowCount: 1 }) };
    const result = await enqueueSignupConversions(client, {
      organizationId: "org_1", context: metaSignupContext(request(), true), email: " Ada@Example.test ", phone: "0612345678",
    });
    expect(result.trialStarted).toBe(true);
    const written = JSON.stringify(client.query.mock.calls);
    expect(written).not.toMatch(/ada@example|0612345678|212612345678/i);
    expect(written).toContain("cr-org_1");
    expect(written).toContain("st-org_1");
    expect(written).toContain("fb.1.123.456");
  });

  it("une erreur de file est annulée au SAVEPOINT sans faire échouer l'inscription", async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("INSERT")) throw new Error("db");
        return { rowCount: 0 };
      }),
    };
    await expect(enqueueSignupConversions(client, { organizationId: "org_1", context: {} })).resolves.toEqual({ trialStarted: false });
    expect(client.query).toHaveBeenLastCalledWith("ROLLBACK TO SAVEPOINT meta_conversion");
  });
});

describe("envoi", () => {
  it("2xx : SENT, jeton seulement dans l'en-tête, jamais journalisé", async () => {
    const result = await deliver(reply(200, { events_received: 1, fbtrace_id: "Abc123" }));
    expect(result).toMatchObject({ status: "SENT", httpStatus: 200, error: null, fbtraceId: "Abc123" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).not.toContain(TOKEN);
    expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(init.body).not.toContain(TOKEN);
    expect(JSON.parse(init.body).data[0]).toMatchObject({ event_id: "cr-org_1", event_time: 1_800_000_000 });
    expect(JSON.parse(init.body).test_event_code).toBeUndefined();
    expect(logger.info).toHaveBeenCalledWith("meta capi sent", expect.objectContaining({ httpStatus: 200 }));
  });

  it("ajoute le code d'événement de test", async () => {
    vi.stubEnv("META_CAPI_TEST_EVENT_CODE", "TEST123");
    await deliver(reply(200, { events_received: 1 }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).test_event_code).toBe("TEST123");
  });

  it.each([
    [reply(500, {}), "PENDING", 500],
    [reply(200, {}), "PENDING", 200],
    [reply(429, {}), "PENDING", 429],
    [reply(400, { error: { code: 190, message: `jeton ${TOKEN}` } }), "PENDING", 400],
    [reply(400, { error: { code: 100 } }), "DEAD", 400],
    [new Error(`réseau ${TOKEN}`), "PENDING", null],
  ])("échec %# : %s", async (response, status, httpStatus) => {
    const result = await deliver(response);
    expect(result).toMatchObject({ status, httpStatus });
    const traces = JSON.stringify([vi.mocked(logger.warn).mock.calls, vi.mocked(logger.error).mock.calls, query.mock.calls]);
    expect(traces).not.toContain(TOKEN);
  });

  it("abandonne après le dernier essai", async () => {
    expect((await deliver(reply(500, {}), MAX_ATTEMPTS)).status).toBe("DEAD");
  });

  it("sans jeton : rien n'est envoyé, la file reste en attente", async () => {
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "");
    await expect(processMetaConversions({ organizationId: "org_1" })).resolves.toMatchObject({ configured: false, sent: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });
});

it("exclut les adresses à jeton du Pixel", () => {
  expect(isPixelExcludedUrl("/carte/rejoindre/abc/")).toBe(true);
  expect(isPixelExcludedUrl("/avis-essai/")).toBe(true);
  expect(isPixelExcludedUrl("/connexion/", "?token=x")).toBe(true);
  expect(isPixelExcludedUrl("/professionnel/", "?google=1")).toBe(false);
  expect(isPixelExcludedUrl("/professionnel/", "?email=1&utm_source=meta&fbclid=abc")).toBe(false);
  expect(isPixelExcludedUrl("/professionnel/", "?email=ada@example.test")).toBe(true);
  expect(isPixelExcludedUrl("/connexion/", "?identifier=0612345678")).toBe(true);
});
