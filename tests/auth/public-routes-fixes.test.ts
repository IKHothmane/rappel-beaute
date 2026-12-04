import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Régressions : A-2 (inscription publique sans oracle de comptes), Z-1 (loyalty-join sans récupération de fiche),
 * A-9 (/api/public/[slug] sans identifiant du propriétaire, avec limite de débit). Aucune base.
 */
const m = vi.hoisted(() => {
  class PublicSignupError extends Error {
    constructor(public code: string, message: string) {
      super(message);
    }
  }
  return {
    PublicSignupError,
    consume: vi.fn(),
    createPublicSignup: vi.fn(),
    sendEmail: vi.fn(),
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    resolveOrg: vi.fn(),
    previewJoinQr: vi.fn(),
    enrollFromJoinQr: vi.fn(),
    completePlaceholderProfile: vi.fn(),
    createSession: vi.fn(),
    applySession: vi.fn(),
    resolveJoinSession: vi.fn(),
  };
});

vi.mock("@/lib/http/route-scope", () => ({ publicRoute: <T,>(h: T) => h, tenantRoute: <T,>(h: T) => h }));
vi.mock("@/lib/logger", () => ({ logger: m.logger }));
vi.mock("@/lib/rate-limit", async (original) => ({
  ...(await original<typeof import("@/lib/rate-limit")>()),
  consumeDimensions: (...args: unknown[]) => m.consume(...args),
}));
vi.mock("@/lib/db/public-signup", () => ({ createPublicSignup: m.createPublicSignup, PublicSignupError: m.PublicSignupError }));
vi.mock("@/lib/email/send", () => ({ isEmailConfigured: () => true, sendTransactionalEmail: m.sendEmail }));
vi.mock("@/lib/db/organization", () => ({ setOrganizationLogoUrl: vi.fn() }));
vi.mock("@/lib/storage", () => ({ getStorageService: vi.fn() }));
vi.mock("@/lib/db/public-booking", () => ({ resolveOrganizationBySlug: m.resolveOrg }));
vi.mock("@/lib/db/tenant-context", () => ({ bindPublicInstitute: vi.fn() }));
vi.mock("@/lib/loyalty/join-qr", () => ({
  previewJoinQr: m.previewJoinQr,
  enrollFromJoinQr: m.enrollFromJoinQr,
  completePlaceholderProfile: m.completePlaceholderProfile,
  isPlaceholderPhone: (phone: string | null | undefined) => !phone || phone.startsWith("WL"),
  JOIN_FORM_IP_LIMIT_PER_HOUR: 20,
  joinCreationRateLimits: () => [{ key: "loyalty:join:ip:x", limit: 20, windowMs: 1000, sensitivity: "sensitive" }],
}));
vi.mock("@/lib/loyalty/customer-session", () => ({
  applyLoyaltySession: m.applySession,
  applyLoyaltyVerificationRequest: vi.fn(),
  createLoyaltyCustomerSession: m.createSession,
  readLoyaltyVerificationRequest: vi.fn(),
  resolveLoyaltyJoinSession: m.resolveJoinSession,
  revokeLoyaltySessionsExcept: vi.fn(),
}));
vi.mock("@/lib/loyalty/customer-verification", () => ({ claimVerificationRequest: vi.fn(), createVerificationRequest: vi.fn() }));

import { POST as signup } from "@/app/api/public/signup/route";
import { POST as join } from "@/app/api/public/loyalty-join/route";
import { GET as orgGet } from "@/app/api/public/[slug]/route";

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  m.consume.mockResolvedValue({ allowed: true });
  m.sendEmail.mockResolvedValue({ messageId: "id" });
  m.resolveJoinSession.mockResolvedValue(null);
});

describe("A-2 : POST /api/public/signup sans oracle de comptes", () => {
  const form = (extra: Record<string, string> = {}) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ name: "Sara Amrani", institut: "Institut Sara", phone: "0612345678", ville: "Casablanca", no_website: "1", email: "sara@example.test", ...extra })) f.set(k, v);
    return f;
  };
  const call = (headers: Record<string, string> = {}) =>
    signup(new NextRequest("http://localhost:3000/api/public/signup/", { method: "POST", body: form(), headers }));
  const created = { organizationId: "org", email: "sara@example.test", phone: "0612345678", firstName: "Sara", institut: "Institut Sara", temporaryPassword: "482913" };

  it.each(["EMAIL_TAKEN", "PHONE_TAKEN"])("%s : même réponse 200, même forme, mêmes en-têtes qu'une création, sans e-mail ni 409", async (code) => {
    m.createPublicSignup.mockResolvedValueOnce(created);
    const ok = await call();
    m.createPublicSignup.mockRejectedValueOnce(new m.PublicSignupError(code, "Cet e-mail a déjà un compte."));
    m.sendEmail.mockClear();
    const taken = await call();

    expect(taken.status).toBe(200);
    expect(ok.status).toBe(200);
    const a = await ok.json();
    const b = await taken.json();
    expect(Object.keys(b).sort()).toEqual(Object.keys(a).sort());
    expect(Object.keys(b.credentials).sort()).toEqual(Object.keys(a.credentials).sort());
    expect(b.credentials.identifier).toBe("0612345678");
    expect(b.credentials.temporaryPassword).toMatch(/^\d{6}$/);
    expect(b.credentials.temporaryPassword).not.toBe("482913"); // jamais le mot de passe réel
    expect(taken.headers.get("cache-control")).toBe(ok.headers.get("cache-control"));
    expect(JSON.stringify(b)).not.toMatch(/déjà|possède|existe|EMAIL_TAKEN|PHONE_TAKEN/i);
    expect(m.sendEmail).not.toHaveBeenCalled(); // rien envoyé à un tiers ni à l'équipe pour un compte existant
  });

  it("garde d'origine : requête inter-sites refusée (403) avant toute lecture ; same-origin et clients sans en-tête acceptés", async () => {
    expect((await call({ "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await call({ origin: "https://evil.example" })).status).toBe(403);
    expect(m.createPublicSignup).not.toHaveBeenCalled();
    m.createPublicSignup.mockResolvedValue(created);
    expect((await call({ "sec-fetch-site": "same-origin" })).status).toBe(200);
  });

  it("file de hachage pleine : 429 + Retry-After", async () => {
    m.createPublicSignup.mockRejectedValueOnce(Object.assign(new Error("busy"), { code: "AUTH_BUSY" }));
    const res = await call();
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("5");
  });
});

describe("Z-1 : loyalty-join enroll avec le numéro d'une cliente existante", () => {
  const post = (body: Record<string, unknown>) =>
    join(new NextRequest("http://localhost/api/public/loyalty-join/", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "RBJOIN_ABCDEFGH2345", action: "enroll", firstName: "Sara", lastName: "Amrani", phone: "0612345678", marketingWhatsappConsent: false, ...body }),
    }));
  beforeEach(() => {
    m.previewJoinQr.mockResolvedValue({ organizationId: "org_a", active: true, organizationName: "A", programName: "P", visitsPerReward: 10, rewardLabel: "R" });
  });

  it("numéro déjà connu : 409 générique, aucun cookie, aucune session carte, aucune fiche récupérée ni renommée", async () => {
    m.enrollFromJoinQr.mockRejectedValueOnce(new Error("PHONE_ALREADY_KNOWN"));
    const res = await post({});
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("PHONE_ALREADY_KNOWN");
    expect(body.error).toMatch(/Retrouver ma carte|équipe/);
    expect(body).not.toHaveProperty("cardPath");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(m.createSession).not.toHaveBeenCalled();
    expect(m.applySession).not.toHaveBeenCalled();
  });

  it("le module n'expose plus aucune récupération par numéro", async () => {
    const source = await import("node:fs").then((fs) => fs.readFileSync("src/lib/loyalty/join-qr.ts", "utf8"));
    expect(source).not.toMatch(/recoverCardByPhone/);
    expect(source).not.toMatch(/UPDATE "Customer" SET "firstName"/);
  });

  it("nouvelle cliente : inscription intacte (201, carte et session créées)", async () => {
    m.enrollFromJoinQr.mockResolvedValueOnce({ cardToken: "RBLOY_ABCDEFGH2345", customerId: "c1", organizationId: "org_a", phone: "0612345678" });
    m.createSession.mockResolvedValueOnce({ token: "t" });
    const res = await post({});
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ cardPath: "/carte/RBLOY_ABCDEFGH2345/" });
    expect(m.createSession).toHaveBeenCalledTimes(1);
    expect(m.applySession).toHaveBeenCalledTimes(1);
  });

  it("la limite par numéro (autre oracle 429) n'est plus consommée", async () => {
    m.enrollFromJoinQr.mockRejectedValueOnce(new Error("PHONE_ALREADY_KNOWN"));
    await post({});
    const keys = m.consume.mock.calls.flatMap((c) => (c[0] as Array<{ key: string }>).map((d) => d.key));
    expect(keys.some((k) => k.startsWith("loyalty:join:phone:"))).toBe(false);
  });
});

describe("A-9 : GET /api/public/[slug]", () => {
  const get = (ip = "203.0.113.5") =>
    orgGet(new NextRequest("http://localhost/api/public/inst-a/", { headers: { "x-forwarded-for": ip } }), { params: Promise.resolve({ slug: "inst-a" }) });
  const org = { id: "org_a", slug: "inst-a", name: "Institut A", address: "1 rue X", city: "Casablanca", phone: "0612345678", email: "owner@example.test" };

  it("ne renvoie ni le téléphone ni l'e-mail (identifiant de connexion du propriétaire) mais garde le reste", async () => {
    m.resolveOrg.mockResolvedValueOnce(org);
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ id: "org_a", slug: "inst-a", name: "Institut A", city: "Casablanca", address: "1 rue X", phone: null, email: null });
    expect(JSON.stringify(body)).not.toMatch(/0612345678|owner@example/);
  });

  it("limite de débit : 429 avec Retry-After, base non interrogée", async () => {
    m.consume.mockResolvedValueOnce({ allowed: false, retryAfterSec: 42 });
    const res = await get();
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect(m.resolveOrg).not.toHaveBeenCalled();
    expect((m.consume.mock.calls[0][0] as Array<{ key: string }>)[0].key).toMatch(/^public:org:/);
  });

  it("institut inconnu : 404", async () => {
    m.resolveOrg.mockResolvedValueOnce(null);
    expect((await get()).status).toBe(404);
  });
});
