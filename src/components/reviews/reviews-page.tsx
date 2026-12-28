"use client";

import { useCallback, useEffect, useState } from "react";
import {
  PublicReviewsModeration,
  type PublicReviewsInternalStats,
} from "@/components/reviews/public-reviews-moderation";
import { useToast } from "@/components/ui/toast";
import { getReviewsDashboard } from "@/modules/reviews/service";
import { GoogleReviewSettings } from "@/components/reviews/google-review-settings";
import type { ReviewSettings, StaffReviewScore } from "@/types/review";

export function ReviewsPageView() {
  const { toast } = useToast();
  const [internal, setInternal] = useState<PublicReviewsInternalStats>({
    internalCount: 0,
    positiveCount: 0,
    averageScore: null,
    pendingRequests: 0,
  });
  const [staffScores, setStaffScores] = useState<StaffReviewScore[]>([]);
  const [reviewSettings, setReviewSettings] = useState<ReviewSettings | null>(null);
  const [settingsError, setSettingsError] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await getReviewsDashboard({ status: "ALL" });
      setInternal({
        internalCount: res.kpis.recordedCount,
        positiveCount: res.kpis.positiveCount,
        averageScore: res.kpis.averageScore,
        pendingRequests: res.kpis.pendingToSend + res.kpis.awaitingRecord,
      });
      setStaffScores(res.staffScores ?? []);
      setReviewSettings(res.settings);
      setSettingsError(false);
    } catch {
      setSettingsError(true);
      toast("Impossible de charger les indicateurs internes.", "error");
    }
  }, [toast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <PublicReviewsModeration
      internal={internal}
      staffScores={staffScores}
      internalReady={reviewSettings !== null}
      internalFailed={settingsError}
      google={reviewSettings ? <GoogleReviewSettings settings={reviewSettings} /> : <p id="avis-google" role="status" className="rounded-xl bg-white p-4 text-sm text-ink/60 lg:hidden">{settingsError ? "Configuration des avis Google indisponible." : "Chargement de la configuration des avis Google…"}</p>}
    />
  );
}
