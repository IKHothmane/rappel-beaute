/** Types et libellés partagés (serveur et navigateur) des campagnes e-mail de prospection. Aucun accès base ici. */
import type { ProspectionContent } from "@/lib/email/prospection";

export const CAMPAIGN_STATUSES = ["DRAFT", "SCHEDULED", "SENDING", "COMPLETED", "CANCELLED"] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatus, string> = {
  DRAFT: "Brouillon",
  SCHEDULED: "Programmée",
  SENDING: "En cours d'envoi",
  COMPLETED: "Terminée",
  CANCELLED: "Annulée",
};

export const CAMPAIGN_LIMITS = { name: 120, subject: 150, perRunMin: 1, perRunMax: 100, perRunDefault: 50 } as const;

export type CampaignStats = {
  total: number;
  pending: number;
  sending: number;
  sent: number;
  failed: number;
  skipped: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
};

export type CampaignDto = {
  id: string;
  name: string;
  subject: string;
  content: ProspectionContent;
  cities: string[];
  categories: string[];
  status: CampaignStatus;
  scheduledFor: string | null;
  perRun: number;
  totalRecipients: number;
  createdByName: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  stats: CampaignStats;
};

export type AudiencePreview = {
  /** Destinataires réels si la campagne partait maintenant. */
  recipients: number;
  /** Fiches ciblées (statut, ville, catégorie) disposant d'une adresse. */
  withEmail: number;
  excluded: { invalid: number; duplicate: number; unsubscribed: number; alreadyContacted: number };
  sample: { name: string; email: string }[];
};

export type CampaignInput = {
  name: string;
  subject: string;
  content: ProspectionContent;
  cities: string[];
  categories: string[];
  perRun: number;
};
