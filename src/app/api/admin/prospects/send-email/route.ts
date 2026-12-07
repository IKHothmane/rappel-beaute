import type { NextRequest } from "next/server";
import { adminError, adminJson, requireSuperAdmin } from "@/lib/admin/api-helpers";
import { readJsonObject } from "@/lib/auth/auth-route-utils";
import { checkJsonSameOrigin } from "@/lib/auth/google-http";
import { listSuppressedEmails } from "@/lib/db/prospect-campaigns";
import { listProspectEmailTargets, markProspectsContacted, recordProspectEmailBatch } from "@/lib/db/prospects";
import { EmailSendError, isEmailConfigured, sendTransactionalEmail } from "@/lib/email/send";
import { platformRoute } from "@/lib/http/route-scope";
import { unsubscribeHeaders } from "@/lib/prospects/campaigns/send";
import { unsubscribeUrlFor } from "@/lib/prospects/campaigns/token";
import { logger } from "@/lib/logger";
import { checkRateLimit } from "@/lib/rate-limit";
import { buildProspectionEmail, buildSimpleProspectionEmail } from "@/lib/email/prospection";
import { parseProspectEmailRequest, renderProspectEmail } from "@/lib/prospects/email";
import { MIGRATION_MISSING_MESSAGE, isMissingTableError } from "@/lib/prospects/campaigns/http";
import { logProspectFailure, SMALL_BODY_MAX_BYTES } from "@/lib/prospects/http";
import { normalizeEmail } from "@/lib/prospects/validation";
import { SITE } from "@/lib/site";

export const runtime = "nodejs";
/** Jusqu'à 100 envois espacés pour respecter le débit du fournisseur. */
export const maxDuration = 300;

/** Pause entre deux envois : Resend accepte 2 requêtes par seconde par défaut. */
const SEND_GAP_MS = 600;
/** Trois échecs d'affilée = problème de configuration ou de domaine : inutile d'insister sur toute la liste. */
const MAX_CONSECUTIVE_FAILURES = 3;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Skipped = { id: string; name: string; reason: "no_email" | "invalid_email" | "duplicate_email" | "not_found" | "unsubscribed" };

/**
 * Envoi groupé { ids, subject, message } → { requested, sent, failed, skipped, stopped }.
 * Un e-mail par fiche, `{nom}` remplacé par le nom du prospect. Une adresse partagée par plusieurs fiches ne reçoit
 * qu'un message. Super administrateur uniquement ; le journal d'audit ne garde que les effectifs.
 */
export const POST = platformRoute(async (request: NextRequest) => {
  const refused = checkJsonSameOrigin(request);
  if (refused) return refused;
  const auth = await requireSuperAdmin(request);
  if (!auth.ok) return auth.response;

  const body = await readJsonObject(request, SMALL_BODY_MAX_BYTES);
  if (!body) return adminError("Corps JSON invalide.", 400);
  const parsed = parseProspectEmailRequest(body);
  if (!parsed.ok) return adminError(parsed.error, 400);
  if (!isEmailConfigured()) {
    return adminError("L'envoi d'e-mails n'est pas configuré sur le serveur (RESEND_API_KEY manquante).", 503);
  }

  try {
    const { ids, template, subject, message } = parsed.value;
    const targets = await listProspectEmailTargets(ids);
    const byId = new Map(targets.map((t) => [t.id, t]));
    const skipped: Skipped[] = [];
    const queue: { id: string; name: string; email: string }[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      const target = byId.get(id);
      if (!target) {
        skipped.push({ id, name: "Fiche supprimée", reason: "not_found" });
        continue;
      }
      if (!target.email) {
        skipped.push({ id, name: target.name, reason: "no_email" });
        continue;
      }
      const email = normalizeEmail(target.email);
      if (!email) {
        skipped.push({ id, name: target.name, reason: "invalid_email" });
        continue;
      }
      if (seen.has(email)) {
        skipped.push({ id, name: target.name, reason: "duplicate_email" });
        continue;
      }
      seen.add(email);
      queue.push({ id, name: target.name, email });
    }

    // Adresses désinscrites (lien « STOP » des campagnes) : jamais recontactées, même par un envoi manuel.
    const suppressed = await listSuppressedEmails(queue.map((q) => q.email));
    if (suppressed.size) {
      for (let i = queue.length - 1; i >= 0; i -= 1) {
        if (suppressed.has(queue[i].email)) {
          skipped.push({ id: queue[i].id, name: queue[i].name, reason: "unsubscribed" });
          queue.splice(i, 1);
        }
      }
    }

    // Limites consommées seulement une fois la liste prête : une erreur de préparation (base, migration) ou une liste
    // sans destinataire valide ne brûle pas le quota.
    if (queue.length > 0) {
      const limit = await checkRateLimit({
        key: `admin:prospects-email:${auth.session.id}`,
        limit: 10,
        windowMs: 60 * 60 * 1000,
        sensitivity: "sensitive",
      });
      if (!limit.allowed) {
        return adminError("Trop d'envois groupés. Patientez avant de recommencer.", 429);
      }

      // Anti double-clic : un seul envoi groupé à la fois par administrateur (30 s), en plus de la limite horaire.
      const lock = await checkRateLimit({ key: `admin:prospects-email-lock:${auth.session.id}`, limit: 1, windowMs: 30_000, sensitivity: "sensitive" });
      if (!lock.allowed) return adminError("Un envoi vient de partir. Patientez 30 secondes avant de recommencer.", 429);
    }

    const sent: string[] = [];
    const failed: { id: string; name: string }[] = [];
    let consecutive = 0;
    let stopped: string | null = null;
    for (let i = 0; i < queue.length; i += 1) {
      const item = queue[i];
      if (consecutive >= MAX_CONSECUTIVE_FAILURES) {
        stopped = "Envoi interrompu après plusieurs échecs consécutifs : vérifiez la configuration e-mail (domaine Resend).";
        break;
      }
      if (i > 0) await sleep(SEND_GAP_MS);
      try {
        const unsubscribeUrl = unsubscribeUrlFor(item.email);
        const mail =
          template === "simple"
            ? buildSimpleProspectionEmail({ institut: item.name, unsubscribeUrl, origin: SITE.url })
            : template === "commercial"
            ? buildProspectionEmail({
                institut: item.name,
                unsubscribeUrl,
                origin: SITE.url,
                ctaUrl: `${SITE.url}/professionnel/?utm_source=email&utm_medium=prospection&utm_campaign=envoi-direct`,
              })
            : renderProspectEmail({ subject, message, name: item.name, unsubscribeUrl });
        await sendTransactionalEmail({ to: item.email, ...mail, headers: unsubscribeHeaders(unsubscribeUrl), redactSubject: true });
        sent.push(item.id);
        consecutive = 0;
      } catch (error) {
        consecutive += 1;
        failed.push({ id: item.id, name: item.name });
        if (!(error instanceof EmailSendError)) logProspectFailure("POST /api/admin/prospects/send-email", error);
      }
    }
    const notAttempted = queue.length - sent.length - failed.length;

    // Statut automatique : « À contacter » → « Contacté » pour chaque fiche jointe. Un échec ici ne doit pas masquer l'envoi.
    let contactedIds: string[] = [];
    try {
      contactedIds = await markProspectsContacted(auth.session, sent);
    } catch (error) {
      logger.error("prospection : statut « Contacté » non enregistré", { route: "send-email", errorName: (error as Error)?.name });
    }

    try {
      await recordProspectEmailBatch(auth.session, {
        requested: ids.length,
        sent: sent.length,
        failed: failed.length + notAttempted,
        skipped: skipped.length,
      });
    } catch (error) {
      // Les e-mails sont déjà partis : un journal manquant ne doit pas masquer le résultat à l'équipe.
      logger.error("prospection : audit d'envoi groupé non écrit", { route: "send-email", errorName: (error as Error)?.name });
    }

    return adminJson({ requested: ids.length, sent: sent.length, sentIds: sent, contactedIds, failed, skipped, notAttempted, stopped });
  } catch (error) {
    // La liste d'exclusion (désinscriptions) vit dans la migration des campagnes : sans elle, aucun envoi n'est fait.
    if (isMissingTableError(error)) return adminError(MIGRATION_MISSING_MESSAGE, 503);
    logProspectFailure("POST /api/admin/prospects/send-email", error);
    return adminError("Envoi impossible.", 500);
  }
});
