"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Lock } from "lucide-react";
import { usePathname } from "next/navigation";
import {
  NAV_PLAN_FEATURE,
  pathnameToNavKey,
} from "@/lib/subscriptions/nav-features";
import { FeatureLockedPanel } from "@/components/subscriptions/FeatureLockedPanel";
import { usePlanFeatures } from "@/components/subscriptions/plan-features-provider";

const BYPASS_PREFIXES = [
  "/login",
  "/connexion",
  "/forgot-password",
  "/reset-password",
  "/book",
  "/settings/subscription",
  "/profile",
  "/security",
];

export function PlanFeatureRouteGuard({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { loading, isNavEnabled, isNavBlocked } = usePlanFeatures();

  const path = pathname.replace(/^\/domains\/app/, "") || "/";
  if (BYPASS_PREFIXES.some((p) => path.startsWith(p))) {
    return <>{children}</>;
  }

  const navKey = pathnameToNavKey(pathname);

  if (navKey && isNavBlocked(navKey)) {
    return (
      <div className="surface mx-auto mt-8 max-w-md p-8 text-center">
        <Lock size={28} className="mx-auto text-primary" aria-hidden />
        <h1 className="mt-3 font-display text-lg font-semibold">Accès limité</h1>
        <p className="mt-2 text-sm text-ink/60">
          Compte suspendu, essai ou abonnement terminé : cette page est verrouillée. Le tableau de bord, les paramètres et le support restent accessibles.
        </p>
        <Link href="/settings/subscription/" className="mt-4 inline-block text-sm font-semibold text-primary underline">
          Voir mon abonnement
        </Link>
      </div>
    );
  }
  const moneyPage = path === "/payments" || path.startsWith("/payments/") || path === "/expenses" || path.startsWith("/expenses/");
  if (moneyPage) {
    if (loading || isNavEnabled("payments") || isNavEnabled("expenses")) {
      return <>{children}</>;
    }
    return <FeatureLockedPanel feature="cashRegister" navKey="payments" />;
  }

  const teamPage = path.startsWith("/staff") || path.startsWith("/planning");
  if (teamPage) {
    if (loading || isNavEnabled("staff") || isNavEnabled("planning")) {
      return <>{children}</>;
    }
    return <FeatureLockedPanel feature="staff" navKey="staff" />;
  }

  const required = navKey ? NAV_PLAN_FEATURE[navKey] : null;

  if (loading || !required || isNavEnabled(navKey!)) {
    return <>{children}</>;
  }

  return <FeatureLockedPanel feature={required} navKey={navKey ?? undefined} />;
}
