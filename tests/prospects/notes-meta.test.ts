import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProspectContactLinks } from "@/components/admin/prospects/prospect-contact";
import type { Prospect } from "@/lib/admin/prospects-client";
import { districtLabel, parseProspectNotes } from "@/lib/prospects/notes-meta";

/** Notes d'import fictives, dans l'ordre écrit par la préparation des fichiers. */
const IMPORTED = [
  "[RB-VILLETEST:overture:00000000-0000-0000-0000-000000000000]",
  "Catégorie source : Barbier / coiffure hommes",
  "Tri : Retenu",
  "Quartier : Quartier Exemple",
  "WhatsApp : https://wa.me/212600000000",
  "Instagram : http://Www.instagram.com/salon.exemple/",
  "Facebook : https://www.facebook.com/000000000000000",
  "TikTok : https://www.tiktok.com/@salon.exemple",
  "Horaires : Mo-Su 09:00-21:00",
  "Services : nails;spa",
  "Source : https://example.invalid/source | https://example.invalid/autre",
  "Attribution : © OpenStreetMap contributors — ODbL | Overture Maps Foundation — Apache-2.0 / CDLA-Permissive-2.0",
  "GPS : 0.5, 0.5",
  "Google Maps : https://www.google.com/maps/search/?api=1&query=Salon+Exemple",
  "Téléphone source : +212600000000; +212600000001",
  "Téléphone source partagé : +212600000000",
].join("\n");

const MARKER = "[RB-VILLETEST:node/1]";

describe("parseProspectNotes", () => {
  it("masque le bloc importé et en extrait quartier, réseaux sociaux et carte (liens passés en https)", () => {
    expect(parseProspectNotes(IMPORTED)).toEqual({
      teamNotes: "",
      triage: null,
      district: "Quartier Exemple",
      socials: [
        { network: "instagram", label: "Instagram", href: "https://www.instagram.com/salon.exemple/" },
        { network: "facebook", label: "Facebook", href: "https://www.facebook.com/000000000000000" },
        { network: "tiktok", label: "TikTok", href: "https://www.tiktok.com/@salon.exemple" },
      ],
      unlinkedSocials: [],
      mapsHref: "https://www.google.com/maps/search/?api=1&query=Salon+Exemple",
    });
  });

  it("ne reconnaît rien sans marqueur [RB-…] : la note humaine reste entière", () => {
    const note = "Source : bouche à oreille\nTri : Écarté lors du tri initial\nInstagram : https://www.instagram.com/salon.exemple";
    expect(parseProspectNotes(note)).toEqual({
      teamNotes: note,
      triage: null,
      district: null,
      socials: [],
      unlinkedSocials: [],
      mapsHref: null,
    });
    expect(parseProspectNotes("[RB-VILLETEST:node/1] rappeler\nTri : Retenu").teamNotes).toContain("Tri : Retenu");
    expect(parseProspectNotes(null).teamNotes).toBe("");
    expect(parseProspectNotes("").teamNotes).toBe("");
  });

  it("garde le texte de l'équipe avant, dans et après le bloc, y compris un libellé inconnu", () => {
    const note = `Rappeler mardi\n\n${IMPORTED}\nGérante : Mme Exemple\nIntéressée par les rappels\nSource : bouche à oreille\nServices : demande une démo`;
    const meta = parseProspectNotes(note);
    expect(meta.teamNotes).toBe(
      "Rappeler mardi\n\nGérante : Mme Exemple\nIntéressée par les rappels\nSource : bouche à oreille\nServices : demande une démo",
    );
    expect(meta.socials).toHaveLength(3);
    expect(parseProspectNotes(`${MARKER}\nTri : Retenu\nPas de réponse\nSource : https://example.invalid/`).teamNotes).toBe("Pas de réponse");
  });

  it("badge de tri : à vérifier, les deux libellés « Écarté », rien sinon", () => {
    const triage = (value: string) => parseProspectNotes(`${MARKER}\nTri : ${value}`);
    expect(triage("Activité à vérifier").triage).toBe("review");
    expect(triage("Écarté lors du tri initial").triage).toBe("excluded");
    expect(triage("Écarté lors du tri initial, conservé dans la liste complète").triage).toBe("excluded");
    expect(triage("Retenu")).toMatchObject({ triage: null, teamNotes: "" });
    // Valeur inconnue : pas de badge et la ligne reste visible.
    expect(triage("à revoir avec l'équipe")).toMatchObject({ triage: null, teamNotes: "Tri : à revoir avec l'équipe" });
  });

  it("accepte les fins de ligne Windows, des accents décomposés et le pluriel « Téléphones source »", () => {
    const note = `${MARKER}\r\nCatégorie source : Spa\r\nTri : Activité à vérifier\r\nTéléphones source : +212600000000; +212600000001\r\n`;
    expect(parseProspectNotes(note.normalize("NFD"))).toMatchObject({ triage: "review", teamNotes: "" });
  });

  it("en cas de doute (texte ajouté au bout d'une ligne importée), la ligne reste visible", () => {
    const doubtful = [
      "Catégorie source : Spa, fermé le lundi",
      "Tri : Activité à vérifier, appelé : c'est un salon",
      "Tri : Retenu - à rappeler",
      "WhatsApp : https://wa.me/212600000000 ne répond pas",
      "WhatsApp : rappeler",
      "Instagram : https://www.instagram.com/salon.exemple Rappeler mardi",
      "Facebook : salon.exemple rappeler",
      "TikTok : https://www.tiktok.com/@salon.exemple (ancien compte)",
      "Horaires : Mo-Su 09:00-21:00 sauf le vendredi",
      "Horaires : Mo-Su 09:00-21:00 0600000000",
      "Services : nails;spa rappeler",
      "Services : rappeler",
      "Services : nails;rappeler",
      "GPS : 99.5, 0.5",
      "Téléphone source : +33600000000",
      "Téléphone source : +212600000000;+212600000001",
      "Téléphone source : +2126000000001234",
      "Source : https://example.invalid/source bouche à oreille",
      "Source : bouche à oreille",
      "Attribution : © OpenStreetMap contributors — ODbL à confirmer",
      "GPS : 0.5, 0.5 entrée par la cour",
      "Google Maps : https://www.google.com/maps/search/?api=1&query=Salon+Exemple Rappeler mardi",
      "Téléphone source : +212600000000 rappeler",
      "Téléphones source : +212600000000; +212600000001 (gérante)",
      "Téléphone source partagé : +212600000000 le soir",
    ];
    for (const line of doubtful) {
      expect(parseProspectNotes(`${MARKER}\n${line}`), line).toEqual({
        teamNotes: line,
        triage: null,
        district: null,
        socials: [],
        unlinkedSocials: [],
        mapsHref: null,
      });
    }
  });

  it("de longs horaires invalides restent visibles sans bloquer la lecture", () => {
    const line = `Horaires : 9:00-9:00${", 9:00-9:00".repeat(30)} x`;
    expect(parseProspectNotes(`${MARKER}\n${line}`).teamNotes).toBe(line);
  }, 1000);

  it("un texte ajouté au bout d'une ligne ne masque pas les métadonnées suivantes", () => {
    const meta = parseProspectNotes(IMPORTED.replace("Tri : Retenu", "Tri : Retenu, vu sur place"));
    expect(meta.teamNotes).toBe("Tri : Retenu, vu sur place");
    expect(meta.socials).toHaveLength(3);
    expect(meta.mapsHref).not.toBeNull();
  });

  it("accepte les formats écrits par l'import", () => {
    for (const line of [
      "Horaires : Mo 14:00-19:00; Tu-Fr 10:00-13:00,14:30-19:00; Sa 10:00-19:00",
      "Horaires : Mo-Su 10:00-14:00, 16:00-22:15",
      "Horaires : 09:00-12:00,14:00-20:00",
      "WhatsApp : http://wa.me/212600000000",
      "WhatsApp : https://wa.me/message/EXEMPLE",
      "WhatsApp : https://chat.whatsapp.com/EXEMPLE",
      "GPS : 34.0147324, -6.8307385",
    ]) {
      expect(parseProspectNotes(`${MARKER}\n${line}`).teamNotes, line).toBe("");
    }
  });

  it("réseau social refusé : une adresse ou un identifiant seul reste du texte, hors des notes et sans lien", () => {
    const rejected: [string, string][] = [
      ["Instagram", "https://instagram.com.evil.example.invalid/salon"],
      ["Instagram", "https://evil.example.invalid/instagram.com/salon"],
      ["Instagram", "https://instagram.com@evil.example.invalid/salon"],
      ["Instagram", "https://sous-domaine.instagram.com/salon"],
      ["Instagram", "salon.exemple"],
      ["Facebook", "https://user@facebook.com/salon"],
      ["Facebook", "https://facebook.com:8443/salon"],
      ["Facebook", "https://www.facebook.com/"],
      ["TikTok", "https://www.instagram.com/salon"],
    ];
    for (const [label, value] of rejected) {
      const meta = parseProspectNotes(`${MARKER}\n${label} : ${value}`);
      expect(meta, value).toMatchObject({ teamNotes: "", socials: [], unlinkedSocials: [{ label, value }] });
    }
    expect(parseProspectNotes(`${MARKER}\nFacebook : http://www.fb.com/salon`).socials[0]?.href).toBe("https://www.fb.com/salon");
  });

  it("ne lie jamais les chemins de redirection des réseaux", () => {
    const redirects: [string, string][] = [
      ["Facebook", "https://www.facebook.com/l.php?u=https%3A%2F%2Fevil.example.invalid"],
      ["Facebook", "https://facebook.com//L.PHP?u=x"],
      ["Facebook", "https://m.facebook.com/%6C.php?u=x"],
      ["Facebook", "https://www.facebook.com/flx/warn/?u=x"],
      ["Facebook", "https://fb.com/l.php?u=x"],
      ["Facebook", "https://www.facebook.com/login.php?next=x"],
      ["Instagram", "https://www.instagram.com/linkshim/?u=x"],
      ["Instagram", "https://www.instagram.com/accounts/login/?next=x"],
      ["TikTok", "https://www.tiktok.com/link/v2?target=x"],
    ];
    for (const [label, value] of redirects) {
      const meta = parseProspectNotes(`${MARKER}\n${label} : ${value}`);
      expect(meta, value).toMatchObject({ teamNotes: "", socials: [], unlinkedSocials: [{ label, value }] });
    }
  });

  it("autre protocole ou forme inconnue : la ligne reste dans les notes, sans lien", () => {
    for (const line of [
      "Facebook : javascript:alert(1)",
      "Facebook : //facebook.com/salon",
      "TikTok : data:text/html,tiktok.com",
    ]) {
      expect(parseProspectNotes(`${MARKER}\n${line}`), line).toMatchObject({ teamNotes: line, socials: [], unlinkedSocials: [] });
    }
  });

  it("une carte qui n'est pas une adresse Google Maps attendue n'est pas liée et reste visible", () => {
    for (const value of [
      "https://maps.google.example.invalid/maps/search/?api=1",
      "https://www.google.com/url?q=https://evil.example.invalid",
      "https://www.google.com/maps/../url?q=x",
      "javascript:alert(1)",
    ]) {
      const line = `Google Maps : ${value}`;
      expect(parseProspectNotes(`${MARKER}\n${line}`), value).toMatchObject({ teamNotes: line, mapsHref: null });
    }
  });

  it("rendu : une adresse refusée apparaît en texte, jamais dans un href", () => {
    const prospect = {
      name: "Salon Exemple",
      phone: null,
      email: null,
      website: null,
      notes: `${MARKER}\nFacebook : https://www.facebook.com/l.php?u=x`,
    } as Prospect;
    const html = renderToStaticMarkup(createElement(ProspectContactLinks, { prospect, variant: "table" }));
    expect(html).toContain("https://www.facebook.com/l.php?u=x");
    expect(html).toContain('title="Lien non valide"');
    expect(html).not.toContain("href=");
  });

  it("ne modifie jamais la note d'origine (lecture seule) et reste stable", () => {
    const note = `${IMPORTED}\n  Rappeler  `;
    const copy = `${note}`;
    const first = parseProspectNotes(note);
    expect(note).toBe(copy);
    expect(first.teamNotes).toBe("Rappeler");
    expect(parseProspectNotes(note)).toEqual(first);
  });
});

describe("districtLabel", () => {
  it("n'affiche pas un quartier qui répète la ville", () => {
    expect(districtLabel("Fès", "fes")).toBeNull();
    expect(districtLabel("Agdal", "Rabat")).toBe("Agdal");
    expect(districtLabel("المدينة", "Rabat")).toBe("المدينة");
    expect(districtLabel("Agdal", null)).toBe("Agdal");
    expect(districtLabel(null, "Rabat")).toBeNull();
  });
});
