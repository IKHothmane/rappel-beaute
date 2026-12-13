"use client";

import { useEffect } from "react";
import { usePlanFeatures } from "@/components/subscriptions/plan-features-provider";
import { pathnameToNavKey } from "@/lib/subscriptions/nav-features";

const LOCKABLE_PATHS = [
  "agenda", "planning", "salon-3d", "customers", "services", "staff", "resources", "products", "stock",
  "inventory", "suppliers", "purchases", "cash-register", "pos", "payments", "invoices", "expenses",
  "commissions", "loyalty", "promotions", "gift-cards", "whatsapp", "messages-whatsapp", "waiting-list",
  "reactivation", "post-visit", "marketing", "reviews", "analytics", "notifications", "ai",
];

const CSS = `${LOCKABLE_PATHS.map((p) => `a[href^="/${p}"]`).join(",")}{opacity:.45;cursor:not-allowed!important}`;

/**
 * Essai ou abonnement terminé : les boutons qui mènent à une page verrouillée restent affichés (grisés) mais ne
 * font rien, à la souris comme au clavier. La capture passe avant la navigation de Next.js.
 */
export function InactiveLinksLock() {
  const { inactive, isNavBlocked } = usePlanFeatures();

  useEffect(() => {
    if (!inactive) return;
    const block = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href]");
      const href = link?.getAttribute("href");
      if (!href?.startsWith("/")) return;
      const navKey = pathnameToNavKey(href.split(/[?#]/)[0]);
      if (!navKey || !isNavBlocked(navKey)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("click", block, true);
    document.addEventListener("auxclick", block, true);
    return () => {
      document.removeEventListener("click", block, true);
      document.removeEventListener("auxclick", block, true);
    };
  }, [inactive, isNavBlocked]);

  return inactive ? <style>{CSS}</style> : null;
}
