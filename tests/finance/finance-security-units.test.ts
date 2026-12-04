import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/pool", () => ({ pool: { query: vi.fn(), connect: vi.fn() } }));

import { generateCode } from "@/lib/db/gift-cards";
import {
  canCreateRefund,
  canManageInvoiceAdjustments,
  canSetAppointmentPricing,
  canViewGiftCardCodes,
} from "@/lib/rbac";
import {
  pricingPatchForbidden,
  validateCreateAppointmentBody,
  validateUpdateAppointmentBody,
} from "@/lib/validation/appointment";
import {
  validateCloseCash,
  validateCreatePayments,
  validateManualCashTxn,
  validateOpenCash,
  validateRefund,
} from "@/lib/validation/finance";
import { maskGiftCardCode } from "@/lib/validation/gift-card-code";
import { parseInvoiceListQuery, validateCreateFromAppointment } from "@/lib/validation/invoice";
import { containsPattern, escapeLike } from "@/lib/validation/like-escape";
import { MONEY_MAX, readMoney } from "@/lib/validation/money";
import { GIFT_CARD_MAX_AMOUNT, validateCreateGiftCard, validateCreatePromotion } from "@/lib/validation/promo";

describe("D-19 : échappement des motifs ILIKE", () => {
  it("échappe %, _ et \\ (les antislashs du gabarit ne doivent pas se perdre)", () => {
    expect(escapeLike("a%_\\b")).toBe("a\\%\\_\\\\b");
    expect(escapeLike("100%")).toBe("100\\%");
    expect(escapeLike("sans spécial")).toBe("sans spécial");
    expect(containsPattern("50%_")).toBe("%50\\%\\_%");
  });

  it("le motif échappé ne reconnaît que le texte littéral", () => {
    // Équivalent JavaScript de LIKE avec \ comme échappement.
    const like = (pattern: string, text: string) => {
      let source = "";
      for (let i = 0; i < pattern.length; i++) {
        const c = pattern[i];
        if (c === "\\") source += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        else if (c === "%") source += ".*";
        else if (c === "_") source += ".";
        else source += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      }
      return new RegExp(`^${source}$`, "s").test(text);
    };
    expect(like(containsPattern("%"), "Dupont")).toBe(false);
    expect(like(containsPattern("%"), "50%Promo")).toBe(true);
    expect(like(containsPattern("_"), "AB")).toBe(false);
    expect(like(containsPattern("_"), "A_B")).toBe(true);
    expect(like(containsPattern("\\"), "C\\D")).toBe(true);
  });
});

describe("D-16 : code de carte cadeau", () => {
  it("16 symboles d'un alphabet de 32 (80 bits), 4 groupes, sans symbole ambigu", () => {
    for (let i = 0; i < 200; i++) {
      expect(generateCode()).toMatch(/^BEAUTY-[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/);
    }
    expect(new Set(Array.from({ length: 500 }, generateCode)).size).toBe(500);
  });

  it("masque le code pour les rôles limités (4 derniers caractères)", () => {
    expect(maskGiftCardCode("BEAUTY-ABCD-EFGH-JKLM-NPQR")).toMatch(/^\*+NPQR$/);
    expect(maskGiftCardCode("BEAUTY-AB12-CD34")).toMatch(/^\*+CD34$/);
    expect(maskGiftCardCode("AB")).toBe("****");
    expect(maskGiftCardCode("BEAUTY-ABCD-EFGH-JKLM-NPQR")).not.toContain("ABCD");
  });

  it("Z-10 : seuls OWNER et MANAGER voient les codes complets", () => {
    expect(canViewGiftCardCodes("OWNER")).toBe(true);
    expect(canViewGiftCardCodes("MANAGER")).toBe(true);
    for (const role of ["STAFF", "CASHIER", "ACCOUNTANT"] as const) expect(canViewGiftCardCodes(role)).toBe(false);
  });
});

describe("D-07 : seuil caissier cumulé", () => {
  it("cumule les remboursements déjà faits sur le paiement", () => {
    expect(canCreateRefund("CASHIER", 200)).toBe(true);
    expect(canCreateRefund("CASHIER", 200.01)).toBe(false);
    expect(canCreateRefund("CASHIER", 100, 100)).toBe(true);
    expect(canCreateRefund("CASHIER", 100, 100.5)).toBe(false);
    expect(canCreateRefund("CASHIER", 1, 200)).toBe(false);
    expect(canCreateRefund("MANAGER", 5000, 5000)).toBe(true);
    expect(canCreateRefund("OWNER", 5000, 5000)).toBe(true);
    expect(canCreateRefund("STAFF", 1)).toBe(false);
    expect(canCreateRefund("ACCOUNTANT", 1)).toBe(false);
  });
});

describe("D-09 / D-02 : droits de tarification", () => {
  it("réserve prix, remises libres et annulation de facture aux responsables", () => {
    for (const role of ["OWNER", "MANAGER"] as const) {
      expect(canSetAppointmentPricing(role)).toBe(true);
      expect(canManageInvoiceAdjustments(role)).toBe(true);
    }
    for (const role of ["STAFF", "CASHIER", "ACCOUNTANT"] as const) {
      expect(canSetAppointmentPricing(role)).toBe(false);
      expect(canManageInvoiceAdjustments(role)).toBe(false);
    }
  });
});

describe("D-17 : bornes, arrondi et 400 explicite", () => {
  it("readMoney : fini, arrondi à 2 décimales, borné", () => {
    expect(readMoney("12.345")).toBe(12.35);
    expect(readMoney(0.1 + 0.2)).toBe(0.3);
    expect(readMoney(-1)).toBeUndefined();
    expect(readMoney(Infinity)).toBeUndefined();
    expect(readMoney("1e9")).toBeUndefined();
    expect(readMoney(MONEY_MAX + 1)).toBeUndefined();
    expect(readMoney(MONEY_MAX)).toBe(MONEY_MAX);
    expect(readMoney(0, { exclusiveMin: true })).toBeUndefined();
    expect(readMoney(0.004, { exclusiveMin: true })).toBeUndefined(); // arrondi à 0
    expect(readMoney({})).toBeUndefined();
  });

  it("remboursement, paiement, caisse : montants bornés et clé limitée", () => {
    expect(validateRefund({ amount: 10.456, method: "CASH" })).toMatchObject({ ok: true, data: { amount: 10.46 } });
    expect(validateRefund({ amount: 1e12, method: "CASH" }).ok).toBe(false);
    expect(validateRefund({ amount: 5, method: "CASH", idempotencyKey: "k".repeat(129) }).ok).toBe(false);
    expect(validateOpenCash({ openingFloat: -5 }).ok).toBe(false);
    expect(validateCloseCash({ countedAmount: 1e12, reason: "x" }).ok).toBe(false);
    // Comptage aligné : le motif est facultatif (le serveur ne l'exige qu'en cas d'écart).
    expect(validateCloseCash({ countedAmount: 120 })).toMatchObject({ ok: true, data: { countedAmount: 120 } });
    expect(validateCloseCash({ reason: "x" }).ok).toBe(false);
    expect(validateManualCashTxn({ type: "CASH_OUT", amount: 0, reason: "x" }).ok).toBe(false);
    expect(validateCreatePayments({ appointmentId: "a", items: [{ amount: 1e9, method: "CASH" }] }).ok).toBe(false);
    expect(
      validateCreatePayments({ appointmentId: "a", items: Array.from({ length: 21 }, () => ({ amount: 1, method: "CASH" })) }).ok,
    ).toBe(false);
  });

  it("cartes cadeaux et promotions : plafond, pourcentage <= 100, dates valides", () => {
    expect(validateCreateGiftCard({ amount: GIFT_CARD_MAX_AMOUNT + 1 }).ok).toBe(false);
    expect(validateCreateGiftCard({ amount: 99.999 })).toMatchObject({ ok: true, data: { amount: 100 } });
    expect(validateCreateGiftCard({ amount: 50, expiresAt: "pas une date" }).ok).toBe(false);
    const base = { name: "Promo", type: "PERCENTAGE" };
    expect(validateCreatePromotion({ ...base, value: 101 }).ok).toBe(false);
    expect(validateCreatePromotion({ ...base, value: 20 }).ok).toBe(true);
    expect(validateCreatePromotion({ ...base, value: 20, startsAt: "n'importe quoi" }).ok).toBe(false);
    expect(validateCreatePromotion({ ...base, value: 20, startsAt: "2026-02-01", endsAt: "2026-01-01" }).ok).toBe(false);
    expect(validateCreatePromotion({ ...base, value: 20, maxUses: 0 }).ok).toBe(false);
    expect(validateCreatePromotion({ ...base, value: 20, timeStart: "25:00" }).ok).toBe(false);
    expect(validateCreatePromotion({ ...base, value: 20, weekdays: "1,2,9" }).ok).toBe(false);
    expect(validateCreatePromotion({ ...base, value: 20, weekdays: "1,2,3", timeStart: "09:00", timeEnd: "18:30" }).ok).toBe(true);
  });

  it("remise manuelle de facture bornée ; bornes de date illisibles signalées au lieu d'une erreur SQL", () => {
    expect(validateCreateFromAppointment({ appointmentId: "a", discountTotal: -3 }).ok).toBe(false);
    expect(validateCreateFromAppointment({ appointmentId: "a", discountTotal: 1e12 }).ok).toBe(false);
    expect(validateCreateFromAppointment({ appointmentId: "a", discountTotal: "12.5" })).toMatchObject({
      ok: true,
      data: { discountTotal: 12.5 },
    });
    const query = (qs: string) => parseInvoiceListQuery(new URLSearchParams(qs));
    expect(query("from=2026-01-01&to=2026-01-31").invalidDate).toBe(false);
    expect(query("from=2026-01-01T10:00:00Z").invalidDate).toBe(false);
    expect(query("from=hier").invalidDate).toBe(true);
    expect(query("to=2026-13-45").invalidDate).toBe(true);
    expect(query("from='; DROP TABLE x;--").invalidDate).toBe(true);
    expect(query("").invalidDate).toBe(false);
  });
});

describe("D-02 / Z-7 / Z-8 : corps des rendez-vous", () => {
  const body = {
    customerId: "c1",
    serviceId: "s1",
    startAt: "2030-01-01T10:00:00.000Z",
    endAt: "2030-01-01T11:00:00.000Z",
  };

  it("création : types et bornes vérifiés, champs inattendus ignorés, ni statut ni promotion par identifiant", () => {
    const ok = validateCreateAppointmentBody({
      ...body,
      price: 250.456,
      status: "COMPLETED",
      promotionId: "promo_x",
      organizationId: "org_autre",
      isAdmin: true,
    });
    expect(ok).toEqual({ ok: true, data: { ...body, price: 250.46 } });
    expect(validateCreateAppointmentBody({ ...body, price: "abc" }).ok).toBe(false);
    expect(validateCreateAppointmentBody({ ...body, price: -1 }).ok).toBe(false);
    expect(validateCreateAppointmentBody({ ...body, price: 1e12 }).ok).toBe(false);
    expect(validateCreateAppointmentBody({ ...body, customerId: 42 }).ok).toBe(false);
    expect(validateCreateAppointmentBody({ ...body, customerId: "x".repeat(101) }).ok).toBe(false);
    expect(validateCreateAppointmentBody({ ...body, startAt: "demain" }).ok).toBe(false);
    expect(validateCreateAppointmentBody({ ...body, endAt: body.startAt }).ok).toBe(false);
    expect(validateCreateAppointmentBody({ ...body, endAt: "2030-01-03T10:00:00.000Z" }).ok).toBe(false); // > 24 h
    expect(validateCreateAppointmentBody({ ...body, notes: "n".repeat(4001) }).ok).toBe(false);
    expect(validateCreateAppointmentBody({ ...body, source: "HACK" }).ok).toBe(false);
    expect(validateCreateAppointmentBody({ serviceId: "s1" }).ok).toBe(false);
    expect(validateCreateAppointmentBody({ ...body, deposit: "x" }).ok).toBe(false);
  });

  it("mise à jour : champs partiels, null pour retirer employée/ressource, statut dans la liste", () => {
    expect(validateUpdateAppointmentBody({ staffId: null, resourceId: "", status: "CONFIRMED" })).toEqual({
      ok: true,
      data: { staffId: null, resourceId: null, status: "CONFIRMED" },
    });
    expect(validateUpdateAppointmentBody({ status: "SUPERADMIN" }).ok).toBe(false);
    expect(validateUpdateAppointmentBody({ promotionId: "promo_1", unknown: 1 })).toEqual({
      ok: true,
      data: { promotionId: "promo_1" },
    });
    expect(validateUpdateAppointmentBody({ promotionId: 12 }).ok).toBe(false);
    expect(validateUpdateAppointmentBody({})).toEqual({ ok: true, data: {} });
  });

  it("403 seulement si prix, acompte ou promotion changent (prix du catalogue accepté)", () => {
    const existing = { price: 400, deposit: 100, promotionId: "p1" };
    expect(pricingPatchForbidden({}, existing, 400)).toBe(false);
    expect(pricingPatchForbidden({ price: 400, deposit: 100, promotionId: "p1" }, existing, 400)).toBe(false); // inchangé
    expect(pricingPatchForbidden({ price: 1 }, existing, 400)).toBe(true);
    expect(pricingPatchForbidden({ price: 550 }, existing, 550)).toBe(false); // changement de soin : total du catalogue
    expect(pricingPatchForbidden({ price: 550 }, existing, 400)).toBe(true);
    expect(pricingPatchForbidden({ deposit: 0 }, existing, 400)).toBe(true);
    expect(pricingPatchForbidden({ deposit: 100.001 }, existing, 400)).toBe(false);
    expect(pricingPatchForbidden({ promotionId: "p2" }, existing, 400)).toBe(true);
    expect(pricingPatchForbidden({ promotionId: null }, existing, 400)).toBe(true);
    expect(pricingPatchForbidden({ promotionId: null }, { price: 400 }, 400)).toBe(false);
  });
});
