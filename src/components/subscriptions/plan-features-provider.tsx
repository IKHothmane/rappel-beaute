"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { PlanFeatureKey, PlanFeatures } from "@/types/subscription";
import { isNavKeyOpenWhenInactive, isSubscriptionOperational } from "@/lib/subscriptions/access";
import { isPlanFeatureEnabled } from "@/lib/subscriptions/nav-features";
import { isAppSession } from "@/lib/auth/types";
import { useSession } from "@/components/auth/session-provider";

type PlanFeaturesContextValue = {
  features: PlanFeatures | null;
  planName: string | null;
  planCode: string | null;
  /** Données d'abonnement utiles à l'affichage (essai en cours ou terminé). */
  subscription: { status: string; startedAt: string | null; trialEndsAt: string | null } | null;
  loading: boolean;
  refresh: () => Promise<void>;
  isEnabled: (key: PlanFeatureKey | string) => boolean;
  isNavEnabled: (navKey: string) => boolean;
  /** Compte suspendu, essai ou abonnement terminé. */
  inactive: boolean;
  /** Entrée cadenassée et non cliquable parce que l'essai ou l'abonnement est terminé. */
  isNavBlocked: (navKey: string) => boolean;
};

const PlanFeaturesContext = createContext<PlanFeaturesContextValue | null>(null);

export function PlanFeaturesProvider({ children }: { children: ReactNode }) {
  const { user, loading: sessionLoading } = useSession();
  const [features, setFeatures] = useState<PlanFeatures | null>(null);
  const [planName, setPlanName] = useState<string | null>(null);
  const [planCode, setPlanCode] = useState<string | null>(null);
  const [subscription, setSubscription] = useState<PlanFeaturesContextValue["subscription"]>(null);
  const [loading, setLoading] = useState(true);
  const [suspended, setSuspended] = useState(false);

  const orgId = user && isAppSession(user) ? user.organizationId : undefined;

  const refresh = useCallback(async () => {
    if (!orgId) {
      setFeatures(null);
      setPlanName(null);
      setPlanCode(null);
      setSubscription(null);
      setSuspended(false);
      setLoading(false);
      return;
    }
    try {
      const [subRes, featRes] = await Promise.all([
        fetch("/api/subscription/", { credentials: "include" }),
        fetch("/api/subscription/features/", { credentials: "include" }),
      ]);
      if (subRes.ok) {
        const subData = (await subRes.json()) as {
          subscription?: {
            planName: string;
            planCode: string;
            features: PlanFeatures;
            status: string;
            startedAt?: string | null;
            trialEndsAt?: string | null;
          };
          suspended?: boolean;
        };
        setSuspended(subData.suspended === true);
        if (subData.subscription) {
          setPlanName(subData.subscription.planName);
          setPlanCode(subData.subscription.planCode);
          setFeatures(subData.subscription.features);
          setSubscription({
            status: subData.subscription.status,
            startedAt: subData.subscription.startedAt ?? null,
            trialEndsAt: subData.subscription.trialEndsAt ?? null,
          });
          setLoading(false);
          return;
        }
      }
      if (featRes.ok) {
        const featData = (await featRes.json()) as {
          features?: { key: PlanFeatureKey; enabled: boolean }[];
        };
        const map = {} as PlanFeatures;
        for (const f of featData.features ?? []) {
          map[f.key] = f.enabled;
        }
        setFeatures(map);
      }
    } catch {
      setFeatures(null);
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    if (sessionLoading) return;
    setLoading(true);
    refresh();
  }, [sessionLoading, refresh]);

  const inactive = suspended || (subscription !== null && !isSubscriptionOperational(subscription));

  const value = useMemo<PlanFeaturesContextValue>(
    () => ({
      features,
      planName,
      planCode,
      subscription,
      loading: sessionLoading || loading,
      refresh,
      isEnabled: (key) => {
        if (!features) return true;
        return features[key as PlanFeatureKey] === true;
      },
      isNavEnabled: (navKey) => isPlanFeatureEnabled(features ?? undefined, navKey),
      inactive,
      isNavBlocked: (navKey) => inactive && !isNavKeyOpenWhenInactive(navKey),
    }),
    [features, planName, planCode, subscription, sessionLoading, loading, refresh, inactive],
  );

  return (
    <PlanFeaturesContext.Provider value={value}>{children}</PlanFeaturesContext.Provider>
  );
}

export function usePlanFeatures() {
  const ctx = useContext(PlanFeaturesContext);
  if (!ctx) throw new Error("usePlanFeatures must be used within PlanFeaturesProvider");
  return ctx;
}
