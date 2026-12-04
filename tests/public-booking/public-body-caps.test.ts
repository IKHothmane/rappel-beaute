import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Y-5 : les routes publiques lisent le corps avec un plafond d'octets (413 au-delà), répondent 400 (jamais 500)
 * à un JSON `null` ou à des champs non texte, et bornent les longueurs saisies. Aucune base de données.
 */
const m = vi.hoisted(() => ({
  createBooking: vi.fn(),
  createOrder: vi.fn(),
  resolveOrg: vi.fn(),
  recordEvent: vi.fn(),
  submitReview: vi.fn(),
  reportReview: vi.fn(),
  subscribe: vi.fn(),
  createSignup: vi.fn(),
}));

vi.mock("@/lib/http/route-scope", () => ({ publicRoute: <T,>(h: T) => h, tenantRoute: <T,>(h: T) => h }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/rate-limit", async (original) => ({
  ...(await original<typeof import("@/lib/rate-limit")>()),
  consumeDimensions: vi.fn().mockResolvedValue({ allowed: true }),
  claimIdempotency: vi.fn().mockResolvedValue(true),
  releaseIdempotency: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/db/public-booking", () => ({
  createPublicBooking: m.createBooking,
  resolveOrganizationBySlug: m.resolveOrg,
  resolvePublicServiceRef: vi.fn(),
  resolvePublicStaffRef: vi.fn(),
}));
vi.mock("@/lib/db/public-shop", () => ({ createPublicProductOrder: m.createOrder }));
vi.mock("@/lib/db/public-booking-events", () => ({ recordPublicBookingEvent: m.recordEvent }));
vi.mock("@/lib/reviews/public-review", () => ({
  listPublishedReviews: vi.fn(),
  previewPublicReview: vi.fn(),
  reportPublishedReview: m.reportReview,
  submitPublicReview: m.submitReview,
}));
vi.mock("@/lib/push/customer-push", () => ({ subscribeCustomerPush: m.subscribe }));
vi.mock("@/lib/push/grant", () => ({ grantFromRequest: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/push/guard", () => ({
  limitCustomerPush: vi.fn().mockResolvedValue({ allowed: true }),
  tooMany: () => new Response(null, { status: 429 }),
}));
vi.mock("@/lib/db/public-signup", () => ({ createPublicSignup: m.createSignup, PublicSignupError: class extends Error {} }));
vi.mock("@/lib/db/organization", () => ({ setOrganizationLogoUrl: vi.fn() }));
vi.mock("@/lib/storage", () => ({ getStorageService: vi.fn() }));

import { POST as bookings } from "@/app/api/public/[slug]/bookings/route";
import { POST as productOrders } from "@/app/api/public/[slug]/product-orders/route";
import { POST as events } from "@/app/api/public/[slug]/events/route";
import { POST as reviews } from "@/app/api/public/reviews/route";
import { POST as pushSubscribe } from "@/app/api/public/push/subscribe/route";
import { POST as signup } from "@/app/api/public/signup/route";
import { parsePublicBookingBody, PUBLIC_FIELD_MAX } from "@/lib/public-booking/validation";

const ctx = { params: Promise.resolve({ slug: "institut-royal" }) };
const call = (handler: (r: NextRequest, c: typeof ctx) => Promise<Response>, path: string, raw: string) =>
  handler(
    new NextRequest(`http://localhost:3000${path}`, { method: "POST", body: raw, headers: { "content-type": "application/json" } }),
    ctx,
  );

const routes = [
  ["bookings", bookings, "/api/public/institut-royal/bookings"],
  ["product-orders", productOrders, "/api/public/institut-royal/product-orders"],
  ["events", events, "/api/public/institut-royal/events"],
  ["reviews", reviews, "/api/public/reviews"],
  ["push/subscribe", pushSubscribe, "/api/public/push/subscribe"],
] as const;

beforeEach(() => vi.clearAllMocks());

describe("Y-5 : plafond d'octets et corps invalides sur les routes publiques", () => {
  it.each(routes)("%s : corps de 100 Ko = 413, rien n'est traité", async (_name, handler, path) => {
    const res = await call(handler, path, JSON.stringify({ pad: "x".repeat(100_000) }));
    expect(res.status).toBe(413);
    for (const fn of [m.createBooking, m.createOrder, m.recordEvent, m.submitReview, m.reportReview, m.subscribe]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it.each(routes)("%s : JSON null, tableau ou scalaire = 400 (jamais 500)", async (_name, handler, path) => {
    for (const raw of ["null", "[]", "42", '"texte"', "{pas du json"]) {
      expect((await call(handler, path, raw)).status, raw).toBe(400);
    }
  });

  it("inscription historique : formulaire multipart de plus de 2 Mo = 413 avant tout traitement", async () => {
    const form = new FormData();
    form.set("name", "Sara Amrani");
    form.set("message", "x".repeat(2 * 1024 * 1024 + 200_000));
    const res = await signup(new NextRequest("http://localhost:3000/api/public/signup/", { method: "POST", body: form }));
    expect(res.status).toBe(413);
    expect(m.createSignup).not.toHaveBeenCalled();
  });

  it("réservation : champs non texte ou trop longs = 400", () => {
    const base = {
      serviceId: "s1",
      date: "2099-01-05",
      time: "10:00",
      customer: { firstName: "Sara", lastName: "Amrani", phone: "0612345678" },
    };
    const parse = (patch: { customer?: Record<string, unknown>; [k: string]: unknown }) =>
      parsePublicBookingBody({ ...base, ...patch, customer: { ...base.customer, ...(patch.customer ?? {}) } });
    expect(parse({}).ok).toBe(true);
    expect(parse({ customer: { firstName: "a".repeat(PUBLIC_FIELD_MAX.firstName + 1) } }).ok).toBe(false);
    expect(parse({ customer: { lastName: "a".repeat(PUBLIC_FIELD_MAX.lastName + 1) } }).ok).toBe(false);
    expect(parse({ customer: { email: `${"a".repeat(PUBLIC_FIELD_MAX.email)}@x.fr` } }).ok).toBe(false);
    expect(parse({ notes: "n".repeat(PUBLIC_FIELD_MAX.notes + 1) }).ok).toBe(false);
    expect(parse({ notes: "n".repeat(PUBLIC_FIELD_MAX.notes) }).ok).toBe(true);
    expect(parse({ customer: { firstName: { a: 1 } } }).ok).toBe(false);
    expect(parse({ customer: { phone: { a: 1 } } }).ok).toBe(false);
    expect(parse({ customer: { email: ["x@y.fr"] } }).ok).toBe(false);
    expect(parse({ notes: 12 }).ok).toBe(false);
    expect(parsePublicBookingBody([]).ok).toBe(false);
  });

  it("commande boutique : nom non texte ou trop long = 400, commande valide transmise au service", async () => {
    const order = (customer: Record<string, unknown>) =>
      JSON.stringify({ lines: [{ productId: "p1", quantity: 1 }], customer: { firstName: "Sara", lastName: "Amrani", phone: "0612345678", ...customer } });
    for (const customer of [{ firstName: 123 }, { lastName: { x: 1 } }, { firstName: "a".repeat(81) }, { email: "a".repeat(121) + "@x.fr" }, { phone: null }]) {
      const res = await call(productOrders, "/api/public/institut-royal/product-orders", order(customer));
      expect(res.status, JSON.stringify(customer)).toBe(400);
    }
    expect(m.createOrder).not.toHaveBeenCalled();

    m.createOrder.mockResolvedValueOnce({ orderId: "pord_1" });
    const ok = await call(productOrders, "/api/public/institut-royal/product-orders", order({}));
    expect(ok.status).toBe(200);
    expect(m.createOrder).toHaveBeenCalledTimes(1);
  });
});
