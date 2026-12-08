import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { registrationEventId, sendCompleteRegistration } from "@/lib/meta/conversions";
import { isPixelExcludedUrl } from "@/lib/meta/pixel";

const fetchMock = vi.fn();
const request = () =>
  new NextRequest("http://localhost:3000/api/public/signup/", {
    headers: { "user-agent": "vitest", cookie: "_fbp=fb.1.123.456" },
  });
const input = { adConsent: true, organizationId: "org_1", email: " Ada@Example.test ", phone: "0612345678" };

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response("{}"));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("NEXT_PUBLIC_META_PIXEL_ID", "123456789012345");
  vi.stubEnv("META_CAPI_ACCESS_TOKEN", "jeton-de-test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Conversions API", () => {
  it("envoie un événement dédupliquable, haché, sans donnée en clair ni jeton dans l'URL", () => {
    sendCompleteRegistration(request(), input);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).not.toContain("jeton-de-test");
    const body = String(init.body);
    expect(body).not.toMatch(/ada@example|0612345678|212612345678|jeton-de-test/i);
    const event = JSON.parse(body).data[0];
    expect(event.event_id).toBe(registrationEventId("org_1"));
    expect(event.event_name).toBe("CompleteRegistration");
    expect(event.user_data.fbp).toBe("fb.1.123.456");
    expect(event.user_data.em[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([false, undefined, "", "true"])("sans accord publicitaire (%s) : rien", (adConsent) => {
    sendCompleteRegistration(request(), { ...input, adConsent });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sans token ou sans identifiant : rien", () => {
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "");
    sendCompleteRegistration(request(), input);
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "x");
    vi.stubEnv("NEXT_PUBLIC_META_PIXEL_ID", "");
    sendCompleteRegistration(request(), input);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("une panne Meta ne lève rien", async () => {
    fetchMock.mockRejectedValue(new Error("réseau"));
    expect(() => sendCompleteRegistration(request(), input)).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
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
});
