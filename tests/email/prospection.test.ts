import { describe, expect, it } from "vitest";
import { buildProspectionEmail, buildSimpleProspectionEmail, personalize } from "@/lib/email/prospection";

const base = { institut: "Institut Royal", unsubscribeUrl: "https://app.exemple/api/public/prospect-unsubscribe/?t=abc" };

describe("e-mail commercial de prospection", () => {
  it("affiche l'offre : 470 DH/mois, 15 jours d'essai, sans engagement, simulation à 2 030 DH", () => {
    const { html, text } = buildProspectionEmail(base);
    for (const part of ["470 DH", "15 jours d'essai gratuit", "Sans engagement", "Sans carte bancaire", "2 500 DH", "2 030 DH"]) {
      // Les espaces insécables de formatPrice varient selon l'environnement : on les normalise.
      expect(html.replace(/[\u00a0\u202f]/g, " ")).toContain(part);
    }
    expect(text.replace(/[\u00a0\u202f]/g, " ")).toContain("470 DH / mois");
    expect(html).toContain("Simulation indicative, hors charges et coûts des prestations.");
  });

  it("contient les captures réelles, le guide PDF et le lien de désinscription (HTML et texte)", () => {
    const { html, text } = buildProspectionEmail({ ...base, origin: "https://rappelbeauty.com" });
    for (const img of ["dashboard", "agenda", "fidelite"]) expect(html).toContain(`https://rappelbeauty.com/email/rappel-beauty/${img}.jpg`);
    expect(html).toContain("https://rappelbeauty.com/marketing/guide/guide-rappel-beauty.pdf");
    expect(html).toContain("26 pages illustrées");
    expect(html).toContain(base.unsubscribeUrl);
    expect(text).toContain(base.unsubscribeUrl);
    expect(html).toContain("viewport");
    expect(html).toContain('width="600"');
  });

  it("personnalise l'objet et le contenu avec {nom} et neutralise le HTML d'un nom importé", () => {
    const mail = buildProspectionEmail({
      ...base,
      institut: '<img src=x onerror=1>\nSalon "Lina"',
      subject: "Bonjour {nom}",
      content: { message: "Pour {nom}\nà bientôt" },
    });
    expect(mail.subject).toBe('Bonjour <img src=x onerror=1> Salon "Lina"');
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.html).not.toContain("<img src=x onerror=1>");
    expect(mail.html).toContain("&lt;img src=x onerror=1&gt;");
    expect(mail.html).toContain("<br>");
    expect(personalize("a {NOM} b { nom }", "X")).toBe("a X b X");
  });

  it("texte simple : message français/darija, lien du site cliquable, sans image, bouton ni émoji", () => {
    const { html, text } = buildSimpleProspectionEmail({ institut: "Salon <Nour>", unsubscribeUrl: "https://rappelbeauty.com/u?t=1" });
    expect(html).toContain('<a href="https://rappelbeauty.com/professionnel/"');
    expect(html).toContain("<strong>470 DH/mois seulement.</strong>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("Salon <Nour>");
    for (const part of ["Salam, bonjour", "Bghina n3arfoukom b Rappel Beauty", "15 jours d'essai gratuit", "https://rappelbeauty.com/professionnel/", "rappelbeauty@gmail.com", "06 91 56 72 46", "Se désinscrire"]) {
      expect(text).toContain(part);
    }
    expect(text).not.toContain("*");
    expect(`${html}${text}`).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it("affiche l'e-mail et le téléphone de Rappel Beauty en pied de message", () => {
    const { html, text } = buildProspectionEmail(base);
    for (const out of [html, text]) {
      expect(out).toContain("rappelbeauty@gmail.com");
      expect(out).toContain("06 91 56 72 46");
    }
  });

  it("échappe le contenu éditable (titre, accroche, bouton)", () => {
    const { html } = buildProspectionEmail({ ...base, content: { headline: "<script>1</script>", intro: "<b>x</b>", ctaLabel: "<i>go</i>" } });
    expect(html).not.toContain("<script>1</script>");
    expect(html).not.toContain("<b>x</b>");
    expect(html).not.toContain("<i>go</i>");
  });
});
