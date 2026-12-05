import { isProspectId } from "@/lib/prospects/validation";
import { SITE } from "@/lib/site";

/** Destinataires par envoi : Resend limite le débit, et l'équipe relit toujours la sélection avant d'envoyer. */
export const PROSPECT_EMAIL_MAX_RECIPIENTS = 100;
export const PROSPECT_EMAIL_SUBJECT_MAX = 150;
export const PROSPECT_EMAIL_MESSAGE_MAX = 5000;

/** Modèles prêts à l'emploi (sans rédaction) ; sans modèle, objet et message libres. */
export const PROSPECT_EMAIL_TEMPLATES = ["commercial", "simple"] as const;
export type ProspectEmailTemplate = (typeof PROSPECT_EMAIL_TEMPLATES)[number];
export type ProspectEmailRequest = { ids: string[]; template: ProspectEmailTemplate | null; subject: string; message: string };

export type ProspectEmailParse = { ok: true; value: ProspectEmailRequest } | { ok: false; error: string };

/** Corps de POST /api/admin/prospects/send-email : { ids, subject, message }. */
export function parseProspectEmailRequest(body: Record<string, unknown>): ProspectEmailParse {
  if (!Array.isArray(body.ids)) return { ok: false, error: "Sélectionnez au moins un prospect." };
  const ids = Array.from(new Set(body.ids));
  if (ids.length === 0) return { ok: false, error: "Sélectionnez au moins un prospect." };
  if (ids.length > PROSPECT_EMAIL_MAX_RECIPIENTS) {
    return { ok: false, error: `Maximum ${PROSPECT_EMAIL_MAX_RECIPIENTS} destinataires par envoi.` };
  }
  if (!ids.every(isProspectId)) return { ok: false, error: "Sélection invalide." };
  if (body.template !== undefined && body.template !== null) {
    const template = PROSPECT_EMAIL_TEMPLATES.find((t) => t === body.template);
    if (!template) return { ok: false, error: "Modèle inconnu." };
    return { ok: true, value: { ids: ids as string[], template, subject: "", message: "" } };
  }

  const subject = typeof body.subject === "string" ? body.subject.replace(/[\r\n]+/g, " ").trim() : "";
  if (!subject) return { ok: false, error: "L'objet est obligatoire." };
  if (subject.length > PROSPECT_EMAIL_SUBJECT_MAX) {
    return { ok: false, error: `L'objet dépasse ${PROSPECT_EMAIL_SUBJECT_MAX} caractères.` };
  }
  const message = typeof body.message === "string" ? body.message.replace(/\r\n?/g, "\n").trim() : "";
  if (!message) return { ok: false, error: "Le message est obligatoire." };
  if (message.length > PROSPECT_EMAIL_MESSAGE_MAX) {
    return { ok: false, error: `Le message dépasse ${PROSPECT_EMAIL_MESSAGE_MAX} caractères.` };
  }
  return { ok: true, value: { ids: ids as string[], template: null, subject, message } };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** `{nom}` devient le nom du prospect, dans l'objet comme dans le message. */
export function personalize(template: string, name: string): string {
  return template.replace(/\{\s*nom\s*\}/gi, () => name);
}

const OPT_OUT = "Vous recevez ce message car votre établissement figure dans notre annuaire professionnel. Pour ne plus être contacté, répondez simplement « STOP ».";

export function renderProspectEmail(opts: { subject: string; message: string; name: string; unsubscribeUrl?: string }): {
  subject: string;
  html: string;
  text: string;
} {
  // Objet sans saut de ligne, même après personnalisation (nom importé = donnée non fiable).
  const subject = personalize(opts.subject, opts.name).replace(/[\r\n]+/g, " ").trim();
  const message = personalize(opts.message, opts.name);
  const html = `<!DOCTYPE html>
<html lang="fr">
  <body style="margin:0;padding:24px;background:#f7f4f1;font-family:Georgia,serif;color:#1f1a17;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;padding:28px;">
      <tr>
        <td>
          <p style="margin:0 0 16px;font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:#b0894d;">${escapeHtml(SITE.name)}</p>
          <div style="font-size:15px;line-height:1.6;">${escapeHtml(message).replace(/\n/g, "<br>")}</div>
          <p style="margin:16px 0 0;font-size:13px;line-height:1.5;color:#1f1a17;">${escapeHtml(SITE.name)}<br>${escapeHtml(SITE.email)}<br>${escapeHtml(SITE.phone)}</p>
          <p style="margin:24px 0 0;border-top:1px solid #eee;padding-top:14px;font-size:12px;line-height:1.5;color:#6b635e;">${escapeHtml(OPT_OUT)}${opts.unsubscribeUrl ? ` <a href="${escapeHtml(opts.unsubscribeUrl)}" style="color:#6b635e;text-decoration:underline;">Se désinscrire</a>` : ""}</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;
  const text = `${message}\n\n${SITE.name}\n${SITE.email}\n${SITE.phone}\n\n--\n${OPT_OUT}${opts.unsubscribeUrl ? `\nSe désinscrire : ${opts.unsubscribeUrl}` : ""}`;
  return { subject, html, text };
}
