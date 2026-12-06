import { PUBLIC_OFFER, SITE, formatPrice } from "@/lib/site";

/**
 * E-mail commercial envoyé aux prospects (instituts et salons de beauté). Module pur (aucun accès base) : il sert à
 * l'envoi côté serveur et à l'aperçu côté navigateur. Mise en page en tableaux de 600 px, styles en ligne, une
 * seule colonne sur téléphone, comme les autres e-mails de l'application.
 */

export type ProspectionContent = {
  /** Titre principal sous le logo. */
  headline: string;
  /** Phrase d'accroche sous le titre. */
  intro: string;
  /** Paragraphe libre facultatif (ex. une précision locale). */
  message: string;
  /** Texte du bouton principal. */
  ctaLabel: string;
};

export const PROSPECTION_LIMITS = { headline: 140, intro: 300, message: 1200, ctaLabel: 60 } as const;

export const DEFAULT_PROSPECTION_SUBJECT = `${PUBLIC_OFFER.trialDays} jours gratuits pour gérer {nom} avec Rappel Beauty`;

export const DEFAULT_PROSPECTION_CONTENT: ProspectionContent = {
  headline: "Votre talent mérite une gestion à sa hauteur.",
  intro: "Le logiciel de gestion des professionnels de la beauté au Maroc.",
  message: "",
  ctaLabel: `Profiter de mes ${PUBLIC_OFFER.trialDays} jours gratuits`,
};

const GUIDE_PATH = "/marketing/guide/guide-rappel-beauty.pdf";
const IMAGE_DIR = "/email/rappel-beauty";
/** 10 rendez-vous à 250 DH : simulation indicative affichée dans l'e-mail. */
const SIMULATION = { appointments: 10, price: 250 } as const;

const COLORS = { ink: "#1f1a17", muted: "#6b635e", gold: "#b0894d", cream: "#f7f4f1", card: "#ffffff", line: "#ece6df" };

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** `{nom}` devient le nom du prospect (le nom importé est une donnée non fiable : jamais de HTML ni de saut de ligne). */
export function personalize(template: string, name: string): string {
  const safe = name.replace(/[\r\n]+/g, " ").trim();
  return template.replace(/\{\s*nom\s*\}/gi, () => safe);
}

const money = (amount: number) => `${formatPrice(amount)} DH`;

/** Objet du modèle « texte simple » (court, sans promesse commerciale ni prix). */
export const SIMPLE_PROSPECTION_SUBJECT = "Rappel Beauty pour {nom} ?";

/**
 * Modèle « texte simple » : un court message de présentation, sans image ni bouton, signé avec l'e-mail et le
 * téléphone de Rappel Beauty. Il ressemble à un message écrit à la main, ce qui le fait moins souvent classer
 * dans l'onglet « Promotions » des messageries. Français et darija (écriture latine), avec le lien du site. Le lien de
 * désinscription reste obligatoire.
 */
export function buildSimpleProspectionEmail(input: { institut: string; unsubscribeUrl: string; origin?: string }): {
  subject: string;
  html: string;
  text: string;
} {
  const origin = (input.origin ?? SITE.url).replace(/\/$/, "");
  const name = input.institut;
  const subject = personalize(SIMPLE_PROSPECTION_SUBJECT, name).replace(/[\r\n]+/g, " ").trim();
  // Lien direct vers la page professionnelle (essai et inscription).
  const siteUrl = `${origin}/professionnel/`;
  // Message court en français et darija (écriture latine), sans émoji ; `*texte*` = gras.
  const paragraphs = [
    "Salam, bonjour",
    "Bghina n3arfoukom b *Rappel Beauty*, un logiciel de gestion spécialement conçu pour les instituts de beauté et salons de coiffure au Maroc.",
    "Daba t9edrou tssayrou kolchi mn téléphone ou ordinateur : rendez-vous, réservation en ligne, clientes, fidélité, équipe, caisse, stock et chiffre d'affaires.",
    "L'objectif howa treb7ou l'wa9t, tneddmou khdemtkom, tfidélisiw les clientes w tzidou f chiffre d'affaires dyalkom.",
    `*${PUBLIC_OFFER.monthlyPrice} DH/mois seulement.*\n*${PUBLIC_OFFER.trialDays} jours d'essai gratuit.*\nSans engagement et sans carte bancaire.`,
    "Ila bghitou, n9edrou ndiro likom une démonstration gratuite bach tchoufou kifach kaykhdem logiciel.",
    "Mar7ba bikom",
  ];
  const tagline = "*Rappel Beauty — Votre partenaire digital.*";
  const signature = [tagline, SITE.email, SITE.phone];
  const optOut = "Vous recevez ce message car votre établissement figure dans notre annuaire professionnel. Pour ne plus recevoir nos messages, répondez « STOP » ou utilisez le lien de désinscription.";

  const bold = (value: string) => escapeHtml(value).replace(/\*([^*]+)\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>");
  const plain = (value: string) => value.replace(/\*/g, "");
  const p = (value: string) => `<p style="margin:0 0 14px;">${bold(value)}</p>`;
  const html = `<!DOCTYPE html>
<html lang="fr">
  <body style="margin:0;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#222;">
    ${paragraphs.slice(0, 5).map(p).join("\n    ")}
    <p style="margin:0 0 14px;"><a href="${escapeHtml(siteUrl)}" style="color:#1a56c4;">${escapeHtml(siteUrl)}</a></p>
    ${paragraphs.slice(5).map(p).join("\n    ")}
    <p style="margin:0 0 22px;">${signature.map(bold).join("<br>")}</p>
    <p style="margin:0;font-size:12px;line-height:1.5;color:#777;">${escapeHtml(optOut)} <a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#777;">Se désinscrire</a></p>
  </body>
</html>`;
  const text = [
    ...paragraphs.slice(0, 5).flatMap((l) => [plain(l), ""]),
    siteUrl,
    "",
    ...paragraphs.slice(5).flatMap((l) => [plain(l), ""]),
    ...signature.map(plain),
    "",
    "--",
    optOut,
    `Se désinscrire : ${input.unsubscribeUrl}`,
  ].join("\n");
  return { subject, html, text };
}

export type BuildProspectionEmailInput = {
  /** Nom du prospect : remplace `{nom}` partout. */
  institut: string;
  /** Lien de désinscription propre à ce destinataire (obligatoire : jamais d'envoi sans). */
  unsubscribeUrl: string;
  subject?: string;
  content?: Partial<ProspectionContent>;
  /** Origine des liens et des images (défaut : site public). */
  origin?: string;
  /** Lien du bouton principal (défaut : inscription professionnelle, avec suivi de campagne). */
  ctaUrl?: string;
};

export function buildProspectionEmail(input: BuildProspectionEmailInput): { subject: string; html: string; text: string } {
  const origin = (input.origin ?? SITE.url).replace(/\/$/, "");
  const content = { ...DEFAULT_PROSPECTION_CONTENT, ...input.content };
  const name = input.institut;
  const subject = personalize(input.subject?.trim() || DEFAULT_PROSPECTION_SUBJECT, name).replace(/[\r\n]+/g, " ").trim();
  const headline = personalize(content.headline, name);
  const intro = personalize(content.intro, name);
  const message = personalize(content.message, name).trim();
  const ctaLabel = personalize(content.ctaLabel, name);
  const ctaUrl = input.ctaUrl ?? `${origin}/professionnel/`;
  const guideUrl = `${origin}${GUIDE_PATH}`;
  const gross = SIMULATION.appointments * SIMULATION.price;
  const net = gross - PUBLIC_OFFER.monthlyPrice;
  const offerLine = `${PUBLIC_OFFER.trialDays} jours d'essai gratuit`;
  const noStrings = "Sans engagement · Sans carte bancaire";

  const sections = [
    { img: "dashboard", alt: "Tableau de bord Rappel Beauty", title: "Pilotez votre institut en toute simplicité", text: "Chiffre d'affaires, rendez-vous du jour et clientes à relancer : tout est lisible dès l'ouverture, sur ordinateur comme sur téléphone." },
    { img: "agenda", alt: "Agenda Rappel Beauty", title: "Optimisez vos rendez-vous", text: "Un agenda clair par employée et par cabine, sans double réservation, avec des rappels qui réduisent les absences." },
    { img: "fidelite", alt: "Programme de fidélité Rappel Beauty", title: "Fidélisez vos clientes", text: "Carte de fidélité, récompenses et avis clients pour faire revenir vos clientes sans effort." },
  ];
  const finance = {
    title: "Maîtrisez vos finances",
    text: "Gérez votre caisse, vos dépenses, vos produits, votre stock et vos statistiques depuis une seule plateforme.",
  };

  const sectionHtml = sections
    .map(
      (s) => `
          <tr>
            <td style="padding:8px 28px 0;">
              <img src="${origin}${IMAGE_DIR}/${s.img}.jpg" width="544" alt="${escapeHtml(s.alt)}" style="display:block;width:100%;max-width:544px;height:auto;border:1px solid ${COLORS.line};border-radius:10px;">
              <h2 style="margin:14px 0 4px;font-size:18px;line-height:1.3;color:${COLORS.ink};">${escapeHtml(s.title)}</h2>
              <p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:${COLORS.muted};">${escapeHtml(s.text)}</p>
            </td>
          </tr>`,
    )
    .join("");

  const button = (label: string, href: string, dark = true) =>
    `<a href="${escapeHtml(href)}" style="display:inline-block;padding:14px 26px;border-radius:999px;background:${dark ? COLORS.ink : COLORS.card};color:${dark ? "#ffffff" : COLORS.ink};border:1px solid ${COLORS.ink};font-size:15px;font-weight:700;text-decoration:none;">${escapeHtml(label)}</a>`;

  const html = `<!DOCTYPE html>
<html lang="fr">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="x-apple-disable-message-reformatting">
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background:${COLORS.cream};font-family:Georgia,'Times New Roman',serif;color:${COLORS.ink};">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(`${offerLine}, ${PUBLIC_OFFER.noCommitment ? "sans engagement" : ""}. ${money(PUBLIC_OFFER.monthlyPrice)} / mois ensuite.`)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLORS.cream};">
      <tr>
        <td align="center" style="padding:20px 10px;">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:${COLORS.card};border-radius:16px;overflow:hidden;">
            <tr>
              <td style="padding:28px 28px 8px;">
                <p style="margin:0 0 10px;font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:${COLORS.gold};">${escapeHtml(SITE.name)}</p>
                <h1 style="margin:0 0 8px;font-size:26px;line-height:1.25;color:${COLORS.ink};">${escapeHtml(headline)}</h1>
                <p style="margin:0 0 6px;font-size:16px;line-height:1.55;color:${COLORS.muted};">${escapeHtml(intro)}</p>
                ${message ? `<p style="margin:12px 0 0;font-size:15px;line-height:1.6;">${escapeHtml(message).replace(/\n/g, "<br>")}</p>` : ""}
              </td>
            </tr>${sectionHtml}
            <tr>
              <td style="padding:0 28px 6px;">
                <h2 style="margin:6px 0 4px;font-size:18px;line-height:1.3;color:${COLORS.ink};">${escapeHtml(finance.title)}</h2>
                <p style="margin:0 0 18px;font-size:15px;line-height:1.55;color:${COLORS.muted};">${escapeHtml(finance.text)}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:0 28px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLORS.cream};border-radius:12px;">
                  <tr>
                    <td align="center" style="padding:22px 18px;">
                      <p style="margin:0;font-size:30px;font-weight:700;color:${COLORS.ink};">${money(PUBLIC_OFFER.monthlyPrice)} <span style="font-size:16px;font-weight:400;">/ mois</span></p>
                      <p style="margin:6px 0 2px;font-size:16px;font-weight:700;color:${COLORS.gold};">${escapeHtml(offerLine)}</p>
                      <p style="margin:0 0 16px;font-size:13px;color:${COLORS.muted};">${escapeHtml(noStrings)}</p>
                      ${button(ctaLabel, ctaUrl)}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:22px 28px 0;">
                <h2 style="margin:0 0 8px;font-size:18px;color:${COLORS.ink};">Combien pourriez-vous gagner ?</h2>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;line-height:1.5;">
                  <tr><td style="padding:4px 0;color:${COLORS.muted};">${SIMULATION.appointments} rendez-vous à ${money(SIMULATION.price)}</td><td align="right" style="white-space:nowrap;padding:4px 0;font-weight:700;">${money(gross)}</td></tr>
                  <tr><td style="padding:4px 0;color:${COLORS.muted};">Abonnement mensuel</td><td align="right" style="white-space:nowrap;padding:4px 0;font-weight:700;">− ${money(PUBLIC_OFFER.monthlyPrice)}</td></tr>
                  <tr><td style="padding:8px 0 0;border-top:1px solid ${COLORS.line};font-weight:700;">Montant supplémentaire potentiel après abonnement</td><td align="right" style="white-space:nowrap;padding:8px 0 0;border-top:1px solid ${COLORS.line};font-weight:700;color:${COLORS.gold};">${money(net)}/mois</td></tr>
                </table>
                <p style="margin:8px 0 0;font-size:12px;line-height:1.5;color:${COLORS.muted};">Simulation indicative, hors charges et coûts des prestations.</p>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:22px 28px 6px;">
                ${button(ctaLabel, ctaUrl)}
              </td>
            </tr>
            <tr>
              <td style="padding:18px 28px 0;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${COLORS.line};border-radius:12px;">
                  <tr>
                    <td style="padding:16px 18px;">
                      <p style="margin:0 0 4px;font-size:16px;font-weight:700;">Guide d'utilisation complet</p>
                      <p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:${COLORS.muted};">26 pages illustrées pour apprendre à utiliser Rappel Beauty.</p>
                      ${button("Consulter le guide d'utilisation", guideUrl, false)}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:22px 28px 28px;">
                <p style="margin:0;border-top:1px solid ${COLORS.line};padding-top:14px;font-size:12px;line-height:1.6;color:${COLORS.muted};">
                  Vous recevez ce message car votre établissement figure dans notre annuaire professionnel des instituts et salons de beauté au Maroc.
                  Pour ne plus recevoir nos messages, <a href="${escapeHtml(input.unsubscribeUrl)}" style="color:${COLORS.muted};text-decoration:underline;">cliquez ici pour vous désinscrire</a>
                  ou répondez « STOP ».<br>${escapeHtml(SITE.name)} · Maroc · ${escapeHtml(SITE.email)} · ${escapeHtml(SITE.phone)}
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = [
    headline,
    intro,
    ...(message ? ["", message] : []),
    "",
    ...sections.flatMap((s) => [`${s.title}`, s.text, ""]),
    `${finance.title}`,
    finance.text,
    "",
    `${money(PUBLIC_OFFER.monthlyPrice)} / mois · ${offerLine} · ${noStrings}`,
    `${ctaLabel} : ${ctaUrl}`,
    "",
    `Combien pourriez-vous gagner ? ${SIMULATION.appointments} rendez-vous à ${money(SIMULATION.price)} = ${money(gross)}, moins l'abonnement de ${money(PUBLIC_OFFER.monthlyPrice)} : ${money(net)}/mois de plus, en simulation indicative (hors charges et coûts des prestations).`,
    "",
    `Guide d'utilisation (26 pages illustrées) : ${guideUrl}`,
    "",
    "--",
    `${SITE.name} · Maroc · ${SITE.email} · ${SITE.phone}`,
    "Vous recevez ce message car votre établissement figure dans notre annuaire professionnel.",
    `Pour ne plus recevoir nos messages : ${input.unsubscribeUrl} (ou répondez « STOP »).`,
  ].join("\n");

  return { subject, html, text };
}
