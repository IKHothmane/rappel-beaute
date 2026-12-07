import type { NextRequest } from "next/server";
import { adminError, adminJson, requireSuperAdmin } from "@/lib/admin/api-helpers";
import { readJsonObject } from "@/lib/auth/auth-route-utils";
import { checkJsonSameOrigin } from "@/lib/auth/google-http";
import { pool } from "@/lib/db/pool";
import { platformRoute } from "@/lib/http/route-scope";
import { isProspectId, logProspectFailure, SMALL_BODY_MAX_BYTES } from "@/lib/prospects/http";
import { normalizeMoroccanPhone } from "@/lib/prospects/phone";
import { checkRateLimit } from "@/lib/rate-limit";

const KAPSO_ORIGIN = "https://api.kapso.ai";
const META_PATH = "/meta/whatsapp/v24.0";
// Ligne professionnelle Rappel Beauty à laquelle sont rattachés les modèles Prospects.
const DEFAULT_PROSPECT_PHONE_ID = "1394266210439257";
const PROSPECT_TEMPLATES = new Map([
  ["prospect_decouvrir_rappel_beauty", 1],
  ["prospect_reduire_rdv_oublies", 1],
  ["prospect_faire_revenir_clientes", 1],
  ["prospect_info_reservation", 1],
  ["prospect_relance_apres_demo", 1],
  ["prospect_proposition_demo", 1],
  ["prospect_premier_contact", 2],
]);

type KapsoTemplate = {
  name: string;
  language: string;
  status: string;
  category: string;
  parameter_format: string;
  components: {
    type: string;
    text?: string;
    buttons?: { text: string }[];
  }[];
};

class WhatsAppError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function kapso<T>(path: string, apiKey: string, payload?: object): Promise<T> {
  const sending = payload !== undefined;
  let response: Response;
  try {
    response = await fetch(KAPSO_ORIGIN + path, {
      method: sending ? "POST" : "GET",
      headers: { "X-API-Key": apiKey, "Content-Type": "application/json" },
      body: sending ? JSON.stringify(payload) : undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new WhatsAppError(
      sending
        ? "Résultat de l’envoi inconnu. Vérifiez Kapso avant de renvoyer le message."
        : "Kapso est momentanément inaccessible.",
      502,
    );
  }
  if (response.status === 401 || response.status === 403) {
    throw new WhatsAppError("Kapso a refusé la clé API ou ses permissions.", 502);
  }
  if (response.status === 429) throw new WhatsAppError("Limite Kapso atteinte. Réessayez plus tard.", 503);
  if (!response.ok) {
    throw new WhatsAppError(
      sending && response.status >= 500
        ? "Résultat de l’envoi inconnu. Vérifiez Kapso avant de renvoyer le message."
        : sending ? "Kapso a refusé l’envoi WhatsApp." : "Kapso n’a pas pu charger les modèles WhatsApp.",
      502,
    );
  }
  return await response.json().catch(() => null) as T;
}

async function loadTemplates(templateName?: string) {
  const apiKey = process.env.KAPSO_API_KEY?.trim();
  const phoneId = process.env.KAPSO_PROSPECT_PHONE_NUMBER_ID?.trim() || DEFAULT_PROSPECT_PHONE_ID;
  if (!apiKey || !/^\d+$/.test(phoneId)) {
    throw new WhatsAppError("L’envoi WhatsApp est indisponible. Vérifiez la configuration Kapso.", 503);
  }
  const sender = await kapso<{ data?: {
    status?: string;
    business_account_id?: string;
    display_phone_number_normalized?: string;
  } } | null>(`/platform/v1/whatsapp/phone_numbers/${phoneId}`, apiKey);
  const businessAccountId = sender?.data?.business_account_id;
  if (sender?.data?.status !== "CONNECTED" || !businessAccountId || !/^\d+$/.test(businessAccountId)) {
    throw new WhatsAppError("La ligne WhatsApp de prospection n’est pas connectée dans Kapso.", 503);
  }
  const query = new URLSearchParams({
    fields: "name,status,language,category,components,parameter_format",
    limit: "100",
    ...(templateName ? { name: templateName } : {}),
  });
  const result = await kapso<{ data?: KapsoTemplate[] } | null>(
    `${META_PATH}/${businessAccountId}/message_templates?${query}`, apiKey,
  );
  if (!Array.isArray(result?.data)) throw new WhatsAppError("Réponse inattendue de Kapso.", 502);

  const templates = result.data.flatMap((template) => {
    const parameterCount = PROSPECT_TEMPLATES.get(template.name);
    if (!parameterCount || template.status !== "APPROVED" || template.category !== "MARKETING"
      || template.language !== "fr" || template.parameter_format !== "POSITIONAL"
      || !Array.isArray(template.components)) return [];
    const body = template.components.find(({ type }) => type === "BODY")?.text;
    if (typeof body !== "string") return [];
    const parameters = new Set(Array.from(body.matchAll(/\{\{(\d+)\}\}/g), (match) => Number(match[1])));
    if (parameters.size !== parameterCount
      || Array.from({ length: parameterCount }, (_, index) => index + 1).some((value) => !parameters.has(value))) return [];
    return [{
      name: template.name,
      language: template.language,
      parameterCount,
      body,
      header: template.components.find(({ type }) => type === "HEADER")?.text ?? null,
      buttons: template.components.find(({ type }) => type === "BUTTONS")?.buttons?.map(({ text }) => text) ?? [],
    }];
  });
  return { apiKey, phoneId, templates, senderLastFour: sender.data.display_phone_number_normalized?.slice(-4) ?? null };
}

function routeError(error: unknown) {
  if (error instanceof WhatsAppError) return adminError(error.message, error.status);
  logProspectFailure("/api/admin/prospects/whatsapp", error);
  return adminError("Opération WhatsApp impossible.", 500);
}

export const GET = platformRoute(async (request: NextRequest) => {
  const auth = await requireSuperAdmin(request);
  if (!auth.ok) return auth.response;
  try {
    const { templates, senderLastFour } = await loadTemplates();
    return adminJson({ templates, senderLastFour, senderName: auth.session.firstName });
  } catch (error) {
    return routeError(error);
  }
});

export const POST = platformRoute(async (request: NextRequest) => {
  const refused = checkJsonSameOrigin(request);
  if (refused) return refused;
  const auth = await requireSuperAdmin(request);
  if (!auth.ok) return auth.response;

  const body = await readJsonObject(request, SMALL_BODY_MAX_BYTES);
  if (!body || typeof body.prospectId !== "string" || !isProspectId(body.prospectId)
    || typeof body.templateName !== "string" || !PROSPECT_TEMPLATES.has(body.templateName)
    || body.confirmedConsent !== true) {
    return adminError("Choisissez un prospect et un modèle, puis confirmez son accord WhatsApp.", 400);
  }
  try {
    const { rows: [prospect] } = await pool.query<{ name: string; phone: string | null; status: string }>(
      `SELECT name, phone, status FROM "Prospect" WHERE id = $1`, [body.prospectId],
    );
    if (!prospect) return adminError("Prospect introuvable.", 404);
    if (prospect.status === "DECLINED") return adminError("Ce prospect a décliné le contact.", 409);
    const phone = normalizeMoroccanPhone(prospect.phone);
    if (!phone) return adminError("Le numéro WhatsApp du prospect est invalide.", 400);
    if (normalizeMoroccanPhone(body.expectedPhone) !== phone) {
      return adminError("Le numéro affiché ne correspond plus à la fiche. Rechargez le prospect.", 409);
    }

    const { apiKey, phoneId, templates } = await loadTemplates(body.templateName);
    const template = templates.find(({ name }) => name === body.templateName);
    if (!template) return adminError("Ce modèle n’est plus disponible ou approuvé pour cette ligne.", 409);
    const senderName = auth.session.firstName?.trim();
    if (template.parameterCount === 2 && !senderName) {
      return adminError("Renseignez votre prénom administrateur pour utiliser ce modèle.", 409);
    }

    const limit = await checkRateLimit({
      key: `admin:prospects-whatsapp:${auth.session.id}`, limit: 20, windowMs: 60 * 60 * 1000, sensitivity: "sensitive",
    });
    if (!limit.allowed) return adminError("Trop d’envois WhatsApp. Réessayez plus tard.", 429);
    const lock = await checkRateLimit({
      key: `admin:prospects-whatsapp-lock:${body.prospectId}`, limit: 1, windowMs: 60_000, sensitivity: "sensitive",
    });
    if (!lock.allowed) return adminError("Un envoi a déjà été demandé pour ce prospect. Vérifiez Kapso avant de réessayer.", 429);

    const parameters = [prospect.name, senderName ?? ""].slice(0, template.parameterCount).map((value) => ({
      type: "text",
      text: value.replace(/\s+/g, " ").trim(),
    }));
    const receipt = await kapso<{ messages?: { id?: string }[] } | null>(`${META_PATH}/${phoneId}/messages`, apiKey, {
      messaging_product: "whatsapp",
      to: phone.slice(1),
      type: "template",
      template: {
        name: template.name,
        language: { code: template.language },
        components: [{ type: "body", parameters }],
      },
    });
    if (!receipt?.messages?.[0]?.id) {
      return adminError("Résultat de l’envoi inconnu. Vérifiez Kapso avant de renvoyer le message.", 502);
    }
    return adminJson({ accepted: true });
  } catch (error) {
    return routeError(error);
  }
});
