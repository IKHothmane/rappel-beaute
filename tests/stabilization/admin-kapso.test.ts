import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/admin/settings/kapso/route";

const { requirePlatformSession } = vi.hoisted(() => ({
  requirePlatformSession: vi.fn(),
}));

vi.mock("@/lib/auth/api-guard", () => ({ requirePlatformSession }));
vi.mock("@/lib/monitoring/events", () => ({
  observeApi: async () => undefined,
  routeLabel: () => "/api/admin/settings/kapso/",
}));

const request = () =>
  new NextRequest("http://localhost/api/admin/settings/kapso/", { method: "POST" });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  requirePlatformSession.mockReset();
});

describe("Test de connexion Kapso dans l’admin", () => {
  it("refuse un administrateur sans le rôle super admin avant tout appel à Kapso", async () => {
    requirePlatformSession.mockResolvedValue({ ok: true, session: { role: "ADMIN" } });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("KAPSO_API_KEY", "test-key");

    expect((await POST(request())).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("signale une clé absente", async () => {
    requirePlatformSession.mockResolvedValue({ ok: true, session: { role: "SUPER_ADMIN" } });
    vi.stubEnv("KAPSO_API_KEY", "");

    expect((await POST(request())).status).toBe(503);
  });

  it.each([
    { data: [], hasPhoneNumber: false },
    { data: [{ phone_number_id: "test-number" }], hasPhoneNumber: true },
  ])("renvoie uniquement la présence d’un numéro ($hasPhoneNumber)", async ({ data, hasPhoneNumber }) => {
    requirePlatformSession.mockResolvedValue({ ok: true, session: { role: "SUPER_ADMIN" } });
    vi.stubEnv("KAPSO_API_KEY", "test-key");
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ data }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ hasPhoneNumber });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.kapso.ai/platform/v1/whatsapp/phone_numbers?per_page=1",
      expect.objectContaining({ headers: expect.objectContaining({ "X-API-Key": "test-key" }) }),
    );
  });
});
