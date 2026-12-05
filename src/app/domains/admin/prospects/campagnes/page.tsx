import type { Metadata } from "next";
import { AdminProspectCampaignsView } from "@/components/admin/prospects/campaigns-view";

export const metadata: Metadata = { title: "Campagnes e-mail" };

export default function AdminProspectCampaignsPage() {
  return <AdminProspectCampaignsView />;
}
