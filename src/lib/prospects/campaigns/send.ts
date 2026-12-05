import { buildProspectionEmail, type ProspectionContent } from "@/lib/email/prospection";
import {
  claimRecipients,
  completeCampaignIfDone,
  isCampaignSending,
  isSuppressed,
  listDueCampaignIds,
  markRecipientFailed,
  markRecipientSent,
  markRecipientSkipped,
  releaseRecipients,
  skipRecipients,
  startCampaignIfDue,
} from "@/lib/db/prospect-campaigns";
import { EmailSendError, isEmailConfigured, sendTransactionalEmail } from "@/lib/email/send";
import { logger } from "@/lib/logger";
import { SITE } from "@/lib/site";
import { unsubscribeUrlFor } from "./token";

/** Pause entre deux envois : Resend accepte 2 requêtes par seconde par défaut. */
export const SEND_GAP_MS = 600;
/** Trois échecs d'affilée : problème de configuration ou de domaine, inutile d'insister. */
const MAX_CONSECUTIVE_FAILURES = 3;
/** Budget d'un passage du cron (la route accepte 300 s). */
const RUN_BUDGET_MS = 240_000;
const RUN_MAX_EMAILS = 100;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** En-têtes de désinscription en un clic (RFC 8058), reconnus par Gmail et Yahoo. */
export function unsubscribeHeaders(url: string): Record<string, string> {
  return {
    "List-Unsubscribe": `<${url}>, <mailto:${SITE.email}?subject=STOP>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

export type BatchResult = {
  campaignId: string;
  sent: number;
  failed: number;
  skipped: number;
  completed: boolean;
  stopped: string | null;
};

type CampaignDefinition = { id: string; subject: string; content: ProspectionContent; perRun: number };

export async function sendCampaignBatch(
  campaignId: string,
  opts: { now?: Date; limit?: number; sleepMs?: number; budgetMs?: number } = {},
): Promise<BatchResult> {
  const now = opts.now ?? new Date();
  const result: BatchResult = { campaignId, sent: 0, failed: 0, skipped: 0, completed: false, stopped: null };
  if (!isEmailConfigured()) {
    result.stopped = "L'envoi d'e-mails n'est pas configuré sur le serveur (RESEND_API_KEY manquante).";
    return result;
  }
  const campaign: CampaignDefinition | null = await startCampaignIfDue(campaignId, now);
  if (!campaign) return result;

  const deadline = Date.now() + (opts.budgetMs ?? RUN_BUDGET_MS);
  const batch = await claimRecipients(campaign.id, Math.min(opts.limit ?? campaign.perRun, campaign.perRun));
  let consecutive = 0;
  for (let i = 0; i < batch.length; i += 1) {
    const recipient = batch[i];
    if (consecutive >= MAX_CONSECUTIVE_FAILURES || Date.now() > deadline) {
      // Pas tentés : on les remet en file plutôt que de les laisser bloqués.
      result.stopped =
        consecutive >= MAX_CONSECUTIVE_FAILURES
          ? "Envoi interrompu après plusieurs échecs consécutifs : vérifiez le domaine d'envoi chez Resend."
          : "Temps imparti du lot atteint : le reste partira au prochain passage.";
      await releaseRecipients(batch.slice(i).map((r) => r.id));
      break;
    }
    // Annulation arrivée pendant le lot : les destinataires déjà réservés ne partent pas.
    if (!(await isCampaignSending(campaign.id))) {
      await skipRecipients(batch.slice(i).map((r) => r.id), "cancelled");
      result.stopped = "Campagne annulée pendant l'envoi : le reste du lot n'est pas parti.";
      break;
    }
    if (await isSuppressed(recipient.email)) {
      await markRecipientSkipped(recipient.id, "suppressed");
      result.skipped += 1;
      continue;
    }
    if (i > 0) await sleep(opts.sleepMs ?? SEND_GAP_MS);
    let delivered = false;
    try {
      const unsubscribeUrl = unsubscribeUrlFor(recipient.email);
      const mail = buildProspectionEmail({
        institut: recipient.name,
        unsubscribeUrl,
        subject: campaign.subject,
        content: campaign.content,
        origin: SITE.url,
        ctaUrl: `${SITE.url}/professionnel/?utm_source=email&utm_medium=prospection&utm_campaign=${encodeURIComponent(campaign.id)}`,
      });
      const { messageId } = await sendTransactionalEmail({ to: recipient.email, ...mail, headers: unsubscribeHeaders(unsubscribeUrl), redactSubject: true });
      delivered = true;
      result.sent += 1;
      consecutive = 0;
      try {
        await markRecipientSent(recipient.id, messageId);
      } catch {
        // L'e-mail est parti : on ne le marque jamais « échoué » (« Réessayer » le renverrait). Il reste « en cours ».
        logger.error("campagne prospection : envoi réussi mais statut non enregistré", { route: "prospect-campaigns" });
      }
    } catch (error) {
      if (delivered) continue;
      consecutive += 1;
      result.failed += 1;
      await markRecipientFailed(recipient.id);
      if (!(error instanceof EmailSendError)) {
        logger.error("campagne prospection : échec d'envoi", { route: "prospect-campaigns", errorName: (error as Error)?.name });
      }
    }
  }
  result.completed = await completeCampaignIfDone(campaign.id);
  return result;
}

/** Passage du cron : traite les campagnes à envoyer, dans la limite du budget de temps et de volume. */
export async function processDueCampaigns(opts: { now?: Date; dryRun?: boolean } = {}) {
  const now = opts.now ?? new Date();
  const due = await listDueCampaignIds(now);
  if (opts.dryRun) return { dryRun: true, due: due.length, results: [] as BatchResult[] };
  const started = Date.now();
  const results: BatchResult[] = [];
  let emails = 0;
  for (const id of due) {
    if (emails >= RUN_MAX_EMAILS || Date.now() - started > RUN_BUDGET_MS) break;
    const result = await sendCampaignBatch(id, { now, limit: RUN_MAX_EMAILS - emails, budgetMs: RUN_BUDGET_MS - (Date.now() - started) });
    results.push(result);
    emails += result.sent + result.failed + result.skipped;
    if (result.stopped?.startsWith("L'envoi d'e-mails n'est pas configuré")) break;
  }
  return { dryRun: false, due: due.length, results };
}

/** E-mail de test : même rendu que l'envoi réel, vers une seule adresse, objet préfixé « [TEST] ». */
export async function sendCampaignTest(opts: {
  to: string;
  subject: string;
  content: ProspectionContent;
}): Promise<void> {
  const url = unsubscribeUrlFor(opts.to);
  const mail = buildProspectionEmail({
    institut: "Institut Exemple",
    unsubscribeUrl: url,
    subject: opts.subject,
    content: opts.content,
    origin: SITE.url,
  });
  await sendTransactionalEmail({ to: opts.to, ...mail, subject: `[TEST] ${mail.subject}`, headers: unsubscribeHeaders(url), redactSubject: true });
}
