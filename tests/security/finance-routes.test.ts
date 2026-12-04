import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

/**
 * Routes finance : garde par rôle, validation et contrat avec la couche base (Z-7, Z-8, Z-9, Z-10, D-02,
 * D-07, D-09, D-17). La base est simulée : la partie réelle est dans finance-db-regressions.test.ts.
 */
const state = vi.hoisted(() => ({
  role: "OWNER" as string,
  calls: [] as Array<{ name: string; args: unknown[] }>,
  existing: { id: "apt_1", price: 400, deposit: 100, promotionId: null as string | null, serviceId: "s1", customerId: "c1", status: "CONFIRMED", startAt: "2030-01-01T10:00:00.000Z", endAt: "2030-01-01T11:00:00.000Z", notes: "" },
}));

vi.mock("@/lib/db/pool", () => ({ pool: { query: vi.fn(), connect: vi.fn() } }));
vi.mock("@/lib/auth/api-guard", async () => {
  const session = () => ({ id: "user_1", organizationId: "org_session", role: state.role, firstName: "Sara", lastName: "Alami" });
  const guard = vi.fn(async () => ({ ok: true, session: session() }));
  return {
    stripOrganizationId: (body: Record<string, unknown>) => {
      const { organizationId: _ignored, ...rest } = body;
      return rest;
    },
    requireFeatureRead: guard,
    requireFeatureWrite: guard,
    requirePosWrite: guard,
    requirePosRead: guard,
  };
});
vi.mock("@/lib/subscriptions/guards", () => ({ enforceCreateAppointment: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/db/planning", () => ({ assertAppointmentBookable: vi.fn(async () => undefined) }));
vi.mock("@/lib/db/resources", () => ({ assertResourceBookable: vi.fn(async () => undefined) }));
vi.mock("@/lib/db/appointments", () => {
  const track = <T,>(name: string, value: T) =>
    vi.fn(async (...args: unknown[]) => {
      state.calls.push({ name, args });
      return value;
    });
  return {
    isExclusionViolation: () => false,
    listAppointmentsByOrg: track("listAppointmentsByOrg", []),
    createAppointmentRow: track("createAppointmentRow", { id: "apt_new", price: 400 }),
    getAppointmentById: vi.fn(async () => state.existing),
    updateAppointmentRow: track("updateAppointmentRow", { id: "apt_1", serviceId: "s1" }),
    resolveCatalogPrice: vi.fn(async () => 550),
  };
});
vi.mock("@/lib/db/invoices", () => ({
  getInvoiceById: vi.fn(async () => null),
  listInvoices: vi.fn(async () => ({ items: [], total: 0, kpis: {} })),
  onAppointmentCompleted: vi.fn(async () => undefined),
  issueInvoiceFromAppointment: vi.fn(async (...args: unknown[]) => {
    state.calls.push({ name: "issueInvoiceFromAppointment", args });
    return { invoice: { id: "inv_1" }, created: true };
  }),
  voidInvoice: vi.fn(async (...args: unknown[]) => {
    state.calls.push({ name: "voidInvoice", args });
    return { id: "inv_1", status: "VOID" };
  }),
}));
vi.mock("@/lib/db/gift-cards", () => ({
  listGiftCards: vi.fn(async (...args: unknown[]) => {
    state.calls.push({ name: "listGiftCards", args });
    return {
      items: [{ id: "gc_1", code: "BEAUTY-ABCD-EFGH-JKLM-NPQR" }],
      total: 1,
      kpis: {},
    };
  }),
  listGiftCardJournal: vi.fn(async () => [{ id: "t1", code: "BEAUTY-ABCD-EFGH-JKLM-NPQR" }]),
  getGiftCardByCode: vi.fn(async () => ({ id: "gc_1", code: "BEAUTY-ABCD-EFGH-JKLM-NPQR" })),
  getGiftCardById: vi.fn(async () => ({ id: "gc_1", code: "BEAUTY-ABCD-EFGH-JKLM-NPQR" })),
  issueGiftCard: vi.fn(),
  cancelGiftCard: vi.fn(),
}));
vi.mock("@/lib/db/pos", () => ({
  createPosSale: vi.fn(async (...args: unknown[]) => {
    state.calls.push({ name: "createPosSale", args });
    return { id: "pos_1" };
  }),
  listPosSales: vi.fn(async () => []),
  getPosSalesKpis: vi.fn(async () => ({})),
}));
vi.mock("@/lib/db/finance", () => ({
  refundPayment: vi.fn(async (...args: unknown[]) => {
    state.calls.push({ name: "refundPayment", args });
    return { id: "pay_refund" };
  }),
}));

import { GET as giftCardsGet } from "@/app/api/gift-cards/route";
import { PATCH as appointmentPatch } from "@/app/api/appointments/[id]/route";
import { POST as appointmentPost } from "@/app/api/appointments/route";
import { GET as invoicesGet, POST as invoicesPost } from "@/app/api/invoices/route";
import { PATCH as invoicePatch } from "@/app/api/invoices/[id]/route";
import { POST as posPost } from "@/app/api/pos/sales/route";
import { POST as refundPost } from "@/app/api/payments/[id]/refund/route";

function req(method: string, url: string, body?: unknown): NextRequest {
  return new Request(`http://localhost${url}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  }) as unknown as NextRequest;
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const called = (name: string) => state.calls.filter((c) => c.name === name);

const aptBody = {
  customerId: "c1",
  serviceId: "s1",
  startAt: "2030-01-01T10:00:00.000Z",
  endAt: "2030-01-01T11:00:00.000Z",
};

beforeEach(() => {
  state.role = "OWNER";
  state.calls.length = 0;
  state.existing = { ...state.existing, price: 400, deposit: 100, promotionId: null, notes: "" };
});

describe("D-02 / Z-7 / Z-8 : POST /api/appointments", () => {
  it("corps invalide : 400 sans appel à la couche base", async () => {
    for (const body of [{ ...aptBody, price: "abc" }, { ...aptBody, startAt: "demain" }, "pas du json", [1, 2], null]) {
      const res = await appointmentPost(req("POST", "/api/appointments", body));
      expect(res.status).toBe(400);
    }
    expect(called("createAppointmentRow")).toHaveLength(0);
  });

  it("STAFF : le prix et l'acompte reçus ne sont pas honorés ; champs inattendus (statut, promotion) non transmis", async () => {
    state.role = "STAFF";
    const res = await appointmentPost(
      req("POST", "/api/appointments", { ...aptBody, price: 1, deposit: 0, status: "COMPLETED", promotionId: "p1", isAdmin: true }),
    );
    expect(res.status).toBe(201);
    const [org, input, opts] = called("createAppointmentRow")[0].args as [string, Record<string, unknown>, Record<string, unknown>];
    expect(org).toBe("org_session");
    expect(opts).toMatchObject({ allowCustomPricing: false, actor: { id: "user_1" } });
    expect(input).not.toHaveProperty("status");
    expect(input).not.toHaveProperty("promotionId");
    expect(input).not.toHaveProperty("isAdmin");
  });

  it("OWNER et MANAGER : tarification libre autorisée", async () => {
    for (const role of ["OWNER", "MANAGER"]) {
      state.role = role;
      state.calls.length = 0;
      await appointmentPost(req("POST", "/api/appointments", { ...aptBody, price: 250 }));
      expect(called("createAppointmentRow")[0].args[2]).toMatchObject({ allowCustomPricing: true });
    }
  });
});

describe("D-02 / Z-7 / Z-8 : PATCH /api/appointments/[id]", () => {
  it("STAFF : prix arbitraire, acompte ou promotion modifiés : 403 ; rien n'est écrit", async () => {
    state.role = "STAFF";
    for (const patch of [{ price: 1 }, { deposit: 0 }, { promotionId: "promo_x" }]) {
      const res = await appointmentPatch(req("PATCH", "/api/appointments/apt_1", patch), ctx("apt_1"));
      expect(res.status, JSON.stringify(patch)).toBe(403);
    }
    expect(called("updateAppointmentRow")).toHaveLength(0);
  });

  it("STAFF : valeurs inchangées ou prix du catalogue (changement de soin) : accepté", async () => {
    state.role = "STAFF";
    for (const patch of [{ price: 400, deposit: 100 }, { notes: "RAS" }, { price: 550, serviceId: "s2" }]) {
      const res = await appointmentPatch(req("PATCH", "/api/appointments/apt_1", patch), ctx("apt_1"));
      expect(res.status, JSON.stringify(patch)).toBe(200);
    }
  });

  it("MANAGER : prix, acompte et promotion modifiables ; corps invalide : 400 ; statut hors liste : 400", async () => {
    state.role = "MANAGER";
    expect((await appointmentPatch(req("PATCH", "/api/appointments/apt_1", { price: 1, promotionId: "p1" }), ctx("apt_1"))).status).toBe(200);
    expect((await appointmentPatch(req("PATCH", "/api/appointments/apt_1", { price: "x" }), ctx("apt_1"))).status).toBe(400);
    expect((await appointmentPatch(req("PATCH", "/api/appointments/apt_1", { status: "ROOT" }), ctx("apt_1"))).status).toBe(400);
    expect((await appointmentPatch(req("PATCH", "/api/appointments/apt_1", "{"), ctx("apt_1"))).status).toBe(400);
  });
});

describe("Z-9 / D-09 : factures", () => {
  it("annulation : CASHIER et STAFF reçoivent 403 ; OWNER et MANAGER passent avec l'acteur", async () => {
    for (const role of ["CASHIER", "STAFF", "ACCOUNTANT"]) {
      state.role = role;
      const res = await invoicePatch(req("PATCH", "/api/invoices/inv_1", { action: "void", reason: "Erreur" }), ctx("inv_1"));
      expect(res.status, role).toBe(403);
    }
    expect(called("voidInvoice")).toHaveLength(0);
    state.role = "MANAGER";
    const res = await invoicePatch(req("PATCH", "/api/invoices/inv_1", { action: "void", reason: "Erreur" }), ctx("inv_1"));
    expect(res.status).toBe(200);
    expect(called("voidInvoice")[0].args[3]).toEqual({ id: "user_1", name: "Sara Alami" });
  });

  it("remise manuelle sur facture : réservée à OWNER/MANAGER ; bornes validées", async () => {
    state.role = "CASHIER";
    expect((await invoicesPost(req("POST", "/api/invoices", { appointmentId: "apt_1", discountTotal: 50 }))).status).toBe(403);
    expect((await invoicesPost(req("POST", "/api/invoices", { appointmentId: "apt_1" }))).status).toBe(201);
    state.role = "OWNER";
    expect((await invoicesPost(req("POST", "/api/invoices", { appointmentId: "apt_1", discountTotal: 50 }))).status).toBe(201);
    expect((await invoicesPost(req("POST", "/api/invoices", { appointmentId: "apt_1", discountTotal: -5 }))).status).toBe(400);
    expect((await invoicesPost(req("POST", "/api/invoices", { appointmentId: "apt_1", discountTotal: 1e15 }))).status).toBe(400);
  });

  it("D-17 : borne de date illisible : 400 au lieu d'une erreur SQL", async () => {
    expect((await invoicesGet(req("GET", "/api/invoices?from=hier"))).status).toBe(400);
    expect((await invoicesGet(req("GET", "/api/invoices?from=2026-01-01&to=2026-01-31"))).status).toBe(200);
  });
});

describe("Z-10 : GET /api/gift-cards", () => {
  it("masque les codes (4 derniers caractères) hors OWNER/MANAGER, y compris journal et recherche par code", async () => {
    state.role = "STAFF";
    const res = await giftCardsGet(req("GET", "/api/gift-cards?search=ABCD"));
    const json = (await res.json()) as { data: Array<{ code: string }>; journal: Array<{ code: string }> };
    expect(json.data[0].code).toMatch(/^\*+NPQR$/);
    expect(json.journal[0].code).toMatch(/^\*+NPQR$/);
    expect(JSON.stringify(json)).not.toContain("ABCD");
    expect(called("listGiftCards")[0].args[1]).toMatchObject({ searchByCode: false });

    const byCode = await giftCardsGet(req("GET", "/api/gift-cards?code=BEAUTY-ABCD-EFGH-JKLM-NPQR"));
    expect(JSON.stringify(await byCode.json())).not.toContain("ABCD");
  });

  it("OWNER et MANAGER voient les codes complets", async () => {
    for (const role of ["OWNER", "MANAGER"]) {
      state.role = role;
      state.calls.length = 0;
      const json = (await (await giftCardsGet(req("GET", "/api/gift-cards"))).json()) as { data: Array<{ code: string }> };
      expect(json.data[0].code).toBe("BEAUTY-ABCD-EFGH-JKLM-NPQR");
      expect(called("listGiftCards")[0].args[1]).toMatchObject({ searchByCode: true });
    }
  });
});

describe("D-09 / D-17 : POST /api/pos/sales", () => {
  const sale = { lines: [{ productId: "p1", quantity: 1 }], paymentMethod: "CARD", idempotencyKey: "k1" };

  it("remise invalide (négative, non finie, démesurée) : 400 ; rôle transmis à la couche base", async () => {
    state.role = "CASHIER";
    for (const discountTotal of [-1, "abc", 1e15]) {
      expect((await posPost(req("POST", "/api/pos/sales", { ...sale, discountTotal }))).status, String(discountTotal)).toBe(400);
    }
    expect((await posPost(req("POST", "/api/pos/sales", { ...sale, discountTotal: 10.456 }))).status).toBe(201);
    const [, input, actor] = called("createPosSale")[0].args as [string, { discountTotal: number }, { role: string }];
    expect(input.discountTotal).toBe(10.46);
    expect(actor.role).toBe("CASHIER");
  });
});

describe("D-07 : POST /api/payments/[id]/refund", () => {
  it("transmet le rôle pour le seuil cumulé et refuse d'emblée un montant seul au-dessus du seuil", async () => {
    state.role = "CASHIER";
    expect((await refundPost(req("POST", "/api/payments/pay_1/refund", { amount: 250, method: "CASH" }), ctx("pay_1"))).status).toBe(403);
    expect(called("refundPayment")).toHaveLength(0);
    expect((await refundPost(req("POST", "/api/payments/pay_1/refund", { amount: 100, method: "CASH" }), ctx("pay_1"))).status).toBe(201);
    expect(called("refundPayment")[0].args[4]).toMatchObject({ actorRole: "CASHIER" });
  });
});
