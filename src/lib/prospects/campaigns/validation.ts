import {
  DEFAULT_PROSPECTION_CONTENT,
  PROSPECTION_LIMITS,
  type ProspectionContent,
} from "@/lib/email/prospection";
import { PROSPECT_CATEGORIES } from "@/lib/prospects/types";
import { CAMPAIGN_LIMITS, type CampaignInput } from "./types";

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const oneLine = (v: unknown) => (typeof v === "string" ? v.replace(/[\r\n]+/g, " ").trim() : "");
const multiLine = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "");

function stringList(value: unknown, max: number, maxLength: number): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > max) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const clean = item.trim();
    if (!clean || clean.length > maxLength) return null;
    if (!out.some((x) => x.toLowerCase() === clean.toLowerCase())) out.push(clean);
  }
  return out;
}

/** Corps d'une création ou d'une modification de brouillon. */
export function parseCampaignInput(body: Record<string, unknown>): Parsed<CampaignInput> {
  const name = oneLine(body.name);
  if (!name) return { ok: false, error: "Donnez un nom à la campagne." };
  if (name.length > CAMPAIGN_LIMITS.name) return { ok: false, error: `Le nom dépasse ${CAMPAIGN_LIMITS.name} caractères.` };
  const subject = oneLine(body.subject);
  if (!subject) return { ok: false, error: "L'objet est obligatoire." };
  if (subject.length > CAMPAIGN_LIMITS.subject) return { ok: false, error: `L'objet dépasse ${CAMPAIGN_LIMITS.subject} caractères.` };

  const raw = body.content && typeof body.content === "object" && !Array.isArray(body.content) ? (body.content as Record<string, unknown>) : {};
  const content: ProspectionContent = {
    headline: oneLine(raw.headline) || DEFAULT_PROSPECTION_CONTENT.headline,
    intro: oneLine(raw.intro) || DEFAULT_PROSPECTION_CONTENT.intro,
    message: multiLine(raw.message),
    ctaLabel: oneLine(raw.ctaLabel) || DEFAULT_PROSPECTION_CONTENT.ctaLabel,
  };
  for (const [field, max] of Object.entries(PROSPECTION_LIMITS) as [keyof ProspectionContent, number][]) {
    if (content[field].length > max) return { ok: false, error: `Le champ « ${field} » dépasse ${max} caractères.` };
  }

  const cities = stringList(body.cities, 50, 120);
  if (!cities) return { ok: false, error: "Villes invalides." };
  const categories = stringList(body.categories, 20, 40);
  if (!categories || !categories.every((c) => (PROSPECT_CATEGORIES as readonly string[]).includes(c))) {
    return { ok: false, error: "Catégories invalides." };
  }

  const perRun = body.perRun === undefined ? CAMPAIGN_LIMITS.perRunDefault : Number(body.perRun);
  if (!Number.isInteger(perRun) || perRun < CAMPAIGN_LIMITS.perRunMin || perRun > CAMPAIGN_LIMITS.perRunMax) {
    return { ok: false, error: `La cadence doit être comprise entre ${CAMPAIGN_LIMITS.perRunMin} et ${CAMPAIGN_LIMITS.perRunMax} e-mails par passage.` };
  }
  return { ok: true, value: { name, subject, content, cities, categories, perRun } };
}

/** `scheduledFor` : date ISO future (ou absente = maintenant). */
export function parseScheduledFor(value: unknown, now = new Date()): Parsed<Date> {
  if (value === undefined || value === null || value === "") return { ok: true, value: now };
  if (typeof value !== "string") return { ok: false, error: "Date de programmation invalide." };
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { ok: false, error: "Date de programmation invalide." };
  if (date.getTime() < now.getTime() - 60_000) return { ok: false, error: "La date de programmation est dans le passé." };
  if (date.getTime() > now.getTime() + 90 * 86_400_000) return { ok: false, error: "Programmation limitée à 90 jours." };
  return { ok: true, value: date };
}

export function parseTestRecipient(value: unknown): string | null {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/.test(email) && email.length <= 254 ? email : null;
}
