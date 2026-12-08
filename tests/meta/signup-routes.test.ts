import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/** CompleteRegistration et StartTrial : seulement après une création réelle (téléphone, Google, e-mail). */
const m = vi.hoisted(() => {
  class SignupError extends Error {
    constructor(public code: string, message: string) {
      super(message);
    }
  }
  return {
    SignupError,
    capi: vi.fn(),
    context: vi.fn(),
    createPublicSignup: vi.fn(),
    getGooglePendingState: vi.fn(),
    completeGoogleSignup: vi.fn(),
    getEmailPendingState: vi.fn(),
    completeEmailSignup: vi.fn(),
    session: vi.fn(),
  };
});
vi.mock("@/lib/meta/conversions", () => ({
  flushMetaConversions: m.capi,
  metaSignupContext: m.context,
  registrationEventId: (id: string) => `cr-${id}`,
  trialEventId: (id: string) => `st-${id}`,
}));
vi.mock("@/lib/http/route-scope", () => ({ publicRoute: <T,>(h: T) => h }));
vi.mock("@/lib/rate-limit", async (original) => ({
  ...(await original<typeof import("@/lib/rate-limit")>()),
  consumeDimensions: async () => ({ allowed: true }),
}));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/db/pool", () => ({ pool: { query: vi.fn(), connect: vi.fn() } }));
vi.mock("@/lib/db/institute-create", () => ({ PublicSignupError: m.SignupError }));
vi.mock("@/lib/db/public-signup", () => ({ PublicSignupError: m.SignupError, createPublicSignup: m.createPublicSignup }));
vi.mock("@/lib/email/send", () => ({ isEmailConfigured: () => false, sendTransactionalEmail: vi.fn() }));
vi.mock("@/lib/db/auth-identities", () => ({
  getGooglePendingState: m.getGooglePendingState,
  completeGoogleSignup: m.completeGoogleSignup,
  loadAppSessionForUser: m.session,
  loginWithGoogleIdentity: m.session,
}));
vi.mock("@/lib/db/email-signup", () => ({ getEmailPendingState: m.getEmailPendingState, completeEmailSignup: m.completeEmailSignup }));
vi.mock("@/lib/db/users", () => ({ MAX_PASSWORD_LENGTH: 200 }));
vi.mock("@/lib/auth/auth-hosts", () => ({ authHostMismatch: () => null, wrongHostResponse: vi.fn() }));
vi.mock("@/lib/storage", () => ({ getStorageService: vi.fn() }));
vi.mock("@/lib/db/organization", () => ({ setOrganizationLogoUrl: vi.fn() }));

import { POST as google } from "@/app/api/auth/google/signup/route";
import { POST as email } from "@/app/api/auth/signup/email/complete/route";
import { POST as phone } from "@/app/api/public/signup/route";
import { pendingCookieName } from "@/lib/auth/google-http";

const ORIGIN = "http://localhost:3000";
const FIELDS = { institut: "Institut Ada", ville: "Casablanca", phone: "0612345678", no_website: "1" };
const SESSION = {
  id: "u_1", email: "ada@example.test", firstName: "Ada", lastName: "Owner", role: "OWNER", organizationId: "org_1",
  orgName: "Institut", orgSlug: "institut", orgLogoUrl: null, scope: "app", accountType: "ORGANIZATION",
  mustChangePassword: false, sessionVersion: 0,
};
const created = { kind: "created", organizationId: "org_1", userId: "u_1", email: "ada@example.test", institut: "Institut Ada", sub: "s", trialStarted: true };

const json = (path: string) =>
  new NextRequest(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { origin: ORIGIN, "sec-fetch-site": "same-origin", "content-type": "application/json", cookie: `${pendingCookieName()}=t` },
    body: JSON.stringify({ ...FIELDS, password: "mot-de-passe-test", adConsent: true }),
  });
const phoneRequest = () => {
  const form = new FormData();
  for (const [k, v] of Object.entries({ ...FIELDS, name: "Ada Owner", ad_consent: "1" })) form.set(k, v);
  return new NextRequest(`${ORIGIN}/api/public/signup/`, { method: "POST", body: form });
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AUTH_GOOGLE_ENABLED", "true");
  vi.stubEnv("GOOGLE_AUTH_CLIENT_ID", "client.apps.googleusercontent.com");
  vi.stubEnv("GOOGLE_AUTH_CLIENT_SECRET", "secret-de-test");
  vi.stubEnv("GOOGLE_AUTH_REDIRECT_URI", `${ORIGIN}/api/auth/google/callback/`);
  vi.stubEnv("COOKIE_SECURE", "false");
  vi.stubEnv("SESSION_SECRET", "secret-de-session-de-test-assez-long-0123456789");
  m.session.mockResolvedValue(SESSION);
  m.context.mockImplementation((_request: unknown, consent: unknown) => (consent === true || consent === "1" ? { ip: "203.0.113.1" } : null));
  m.getGooglePendingState.mockResolvedValue({ consumed: false, expired: false, sub: "s" });
  m.getEmailPendingState.mockResolvedValue({ consumed: false, expired: false });
});

describe.each([
  ["google", google, m.completeGoogleSignup, "/api/auth/google/signup/"],
  ["e-mail", email, m.completeEmailSignup, "/api/auth/signup/email/complete/"],
] as const)("inscription %s", (_name, route, complete, path) => {
  it("nouvelle création : un envoi et l'identifiant de déduplication", async () => {
    complete.mockResolvedValue(created);
    const body = await (await route(json(path))).json();
    expect(body.registrationId).toBe("cr-org_1");
    expect(m.capi).toHaveBeenCalledTimes(1);
    expect(body.trialEventId).toBe("st-org_1");
    expect(m.capi).toHaveBeenCalledWith("org_1", { ip: "203.0.113.1" });
    expect(complete.mock.calls[0][0]).toMatchObject({ meta: { ip: "203.0.113.1" } });
  });

  it("essai non activé : pas de StartTrial", async () => {
    complete.mockResolvedValue({ ...created, trialStarted: false });
    expect((await (await route(json(path))).json()).trialEventId).toBeUndefined();
  });

  it("session impossible après création : l'envoi est quand même déclenché", async () => {
    complete.mockResolvedValue(created);
    m.session.mockResolvedValue(null);
    expect((await route(json(path))).status).toBe(409);
    expect(m.capi).toHaveBeenCalledTimes(1);
  });

  it("rejeu : session réémise, aucun envoi", async () => {
    complete.mockResolvedValue({ ...created, kind: "replay" });
    const response = await route(json(path));
    expect(response.status).toBe(200);
    expect((await response.json()).registrationId).toBeUndefined();
    expect(m.capi).not.toHaveBeenCalled();
  });

  it("échec : aucun envoi", async () => {
    complete.mockResolvedValue({ kind: "invalid" });
    expect((await route(json(path))).status).toBe(400);
    complete.mockRejectedValue(new Error("db"));
    expect((await route(json(path))).status).toBe(500);
    expect(m.capi).not.toHaveBeenCalled();
  });
});

describe("inscription par téléphone", () => {
  const ok = { organizationId: "org_1", email: null, phone: "0612345678", institut: "Institut Ada", temporaryPassword: "123456" };

  it("compte existant : aucun envoi et réponse de même forme qu'une création", async () => {
    m.createPublicSignup.mockResolvedValueOnce(ok);
    const real = await (await phone(phoneRequest())).json();
    expect(m.capi).toHaveBeenCalledTimes(1);
    expect(m.createPublicSignup.mock.calls[0][0]).toMatchObject({ meta: { ip: "203.0.113.1" } });
    m.capi.mockClear();
    m.createPublicSignup.mockRejectedValueOnce(new m.SignupError("PHONE_TAKEN", "pris"));
    const fake = await (await phone(phoneRequest())).json();
    expect(m.capi).not.toHaveBeenCalled();
    expect(Object.keys(fake)).toEqual(Object.keys(real));
    expect(Object.keys(fake.credentials)).toEqual(Object.keys(real.credentials));
  });
});
