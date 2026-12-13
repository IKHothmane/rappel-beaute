import { describe, expect, it } from "vitest";
import { isNavKeyOpenWhenInactive, isSubscriptionOperational } from "@/lib/subscriptions/access";

describe("essai terminé", () => {
  it("détecte un essai dépassé ou un abonnement arrêté", () => {
    expect(isSubscriptionOperational({ status: "TRIAL", trialEndsAt: "2000-01-01T00:00:00Z" })).toBe(false);
    expect(isSubscriptionOperational({ status: "EXPIRED" })).toBe(false);
    expect(isSubscriptionOperational({ status: "ACTIVE" })).toBe(true);
  });

  it("ne laisse ouvertes que les pages autorisées", () => {
    for (const key of ["dashboard", "settings", "support"]) expect(isNavKeyOpenWhenInactive(key)).toBe(true);
    for (const key of ["agenda", "customers", "cash-register", "analytics"]) {
      expect(isNavKeyOpenWhenInactive(key)).toBe(false);
    }
  });
});
