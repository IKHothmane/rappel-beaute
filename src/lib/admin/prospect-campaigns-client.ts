import { prospectsFetch } from "@/lib/admin/prospects-client";
import type { AudiencePreview, CampaignDto, CampaignInput } from "@/lib/prospects/campaigns/types";

/** Appels navigateur des campagnes e-mail de prospection (SUPER_ADMIN, même origine, jamais en cache). */
const BASE = "/api/admin/prospects/campaigns";

export function fetchCampaigns(signal?: AbortSignal) {
  return prospectsFetch<{ items: CampaignDto[] }>(`${BASE}/`, { signal });
}

export function createCampaignDraft(input: CampaignInput) {
  return prospectsFetch<{ item: CampaignDto }>(`${BASE}/`, { method: "POST", body: input });
}

export function saveCampaignDraft(id: string, input: CampaignInput) {
  return prospectsFetch<{ item: CampaignDto }>(`${BASE}/${encodeURIComponent(id)}/`, { method: "PATCH", body: input });
}

export function deleteCampaign(id: string) {
  return prospectsFetch<{ ok: true }>(`${BASE}/${encodeURIComponent(id)}/`, { method: "DELETE" });
}

export function previewAudience(filters: { cities: string[]; categories: string[] }, signal?: AbortSignal) {
  return prospectsFetch<AudiencePreview>(`${BASE}/audience/`, { method: "POST", body: filters, signal });
}

export function sendCampaignTestEmail(input: { to: string; subject: string; content: CampaignInput["content"] }) {
  return prospectsFetch<{ ok: true; to: string }>(`${BASE}/test/`, { method: "POST", body: input });
}

export type CampaignBatchSummary = { sent: number; failed: number; skipped: number; completed: boolean; stopped: string | null };

export function campaignAction(
  id: string,
  action: { action: "launch"; scheduledFor?: string } | { action: "cancel" } | { action: "retry" } | { action: "send-batch" },
) {
  return prospectsFetch<{ item: CampaignDto; batch?: CampaignBatchSummary }>(`${BASE}/${encodeURIComponent(id)}/`, {
    method: "POST",
    body: action,
  });
}
