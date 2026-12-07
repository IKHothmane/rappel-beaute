import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/admin/prospects/whatsapp/route";

const mock = vi.hoisted(() => ({
  auth: vi.fn(),
  lookup: vi.fn(),
  rate: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("@/lib/auth/api-guard", () => ({ requirePlatformSession: mock.auth }));
vi.mock("@/lib/http/route-scope", () => ({ platformRoute: <T,>(handler: T) => handler }));
vi.mock("@/lib/db/pool", () => ({ pool: { query: mock.lookup } }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mock.rate }));

const route = "http://localhost/api/admin/prospects/whatsapp/";
const prospectId = "prsp_aaaaaaaa01";
const templateName = "prospect_premier_contact";

function post(confirmedConsent = true, expectedPhone = "0600000000") {
  return new NextRequest(route, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: "http://localhost" },
    body: JSON.stringify({ prospectId, templateName, confirmedConsent, expectedPhone, to: "212000000000" }),
  });
}

function prepareKapso(status = "APPROVED") {
  mock.fetch
    .mockResolvedValueOnce(Response.json({
      data: { business_account_id: "456", status: "CONNECTED", display_phone_number_normalized: "212500001234" },
    }))
    .mockResolvedValueOnce(Response.json({
      data: [{
        name: templateName,
        status,
        language: "fr",
        category: "MARKETING",
        parameter_format: "POSITIONAL",
        components: [{ type: "BODY", text: "Bonjour {{1}}, je suis {{2}}." }],
      }],
    }));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("KAPSO_API_KEY", "test-key");
  vi.stubEnv("KAPSO_PROSPECT_PHONE_NUMBER_ID", "123");
  vi.stubGlobal("fetch", mock.fetch);
  mock.auth.mockResolvedValue({ ok: true, session: { id: "admin", role: "SUPER_ADMIN", firstName: "Sara" } });
  mock.lookup.mockResolvedValue({ rows: [{ phone: "0600000000", name: "Institut Test", status: "TO_CONTACT" }] });
  mock.rate.mockResolvedValue({ allowed: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("refuse les administrateurs sans le rôle super administrateur", async () => {
  mock.auth.mockResolvedValue({ ok: true, session: { role: "SUPPORT" } });
  expect((await GET(new NextRequest(route))).status).toBe(403);
  expect((await POST(post())).status).toBe(403);
  expect(mock.fetch).not.toHaveBeenCalled();
});

it("refuse un envoi sans accord confirmé ou à un prospect ayant décliné", async () => {
  expect((await POST(post(false))).status).toBe(400);
  expect(mock.lookup).not.toHaveBeenCalled();
  mock.lookup.mockResolvedValue({ rows: [{ status: "DECLINED" }] });
  expect((await POST(post())).status).toBe(409);
  expect(mock.fetch).not.toHaveBeenCalled();
});

it("masque les modèles en attente et bloque leur envoi", async () => {
  prepareKapso("PENDING");
  const listing = await GET(new NextRequest(route));
  expect(await listing.json()).toEqual({ templates: [], senderLastFour: "1234", senderName: "Sara" });
  prepareKapso("PENDING");
  expect((await POST(post())).status).toBe(409);
  expect(mock.fetch.mock.calls.map(([, init]) => init.method)).toEqual(["GET", "GET", "GET", "GET"]);
});

it("bloque l’envoi si le destinataire affiché a changé", async () => {
  expect((await POST(post(true, "0600000001"))).status).toBe(409);
  expect(mock.fetch).not.toHaveBeenCalled();
});

it("transmet le modèle approuvé au numéro stocké et personnalise les paramètres", async () => {
  prepareKapso();
  mock.fetch.mockResolvedValueOnce(Response.json({ messages: [{ id: "wamid.test" }] }));
  const response = await POST(post());
  expect(await response.json()).toEqual({ accepted: true });
  const [url, init] = mock.fetch.mock.calls[2];
  expect(url).toBe("https://api.kapso.ai/meta/whatsapp/v24.0/123/messages");
  expect(init.method).toBe("POST");
  expect(JSON.parse(init.body)).toEqual({
    messaging_product: "whatsapp",
    to: "212600000000",
    type: "template",
    template: {
      name: templateName,
      language: { code: "fr" },
      components: [{ type: "body", parameters: [{ type: "text", text: "Institut Test" }, { type: "text", text: "Sara" }] }],
    },
  });
});
