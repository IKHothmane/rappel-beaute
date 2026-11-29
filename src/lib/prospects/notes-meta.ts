/**
 * Lecture, pour l'affichage seulement, des métadonnées techniques écrites dans les notes par l'import
 * des prospects : une ligne marqueur « [RB-VILLE:identifiant] » suivie de lignes « Libellé : valeur ».
 * La note enregistrée n'est jamais réécrite : le panneau de détails continue de l'éditer en entier.
 * Module pur, utilisable côté navigateur. Les valeurs viennent de sources externes (non fiables).
 */

export type ProspectTriage = "review" | "excluded";
export type ProspectSocialNetwork = "instagram" | "facebook" | "tiktok";
export type ProspectSocialLink = { network: ProspectSocialNetwork; label: string; href: string };
/** Adresse ou identifiant d'un réseau social refusé comme lien : affiché en texte brut. */
export type ProspectUnlinkedSocial = { network: ProspectSocialNetwork; label: string; value: string };

export type ProspectNotesMeta = {
  /** Texte écrit par l'équipe : toute ligne qui n'est pas une métadonnée reconnue. */
  teamNotes: string;
  /** « Retenu » et fiches sans marqueur : null. */
  triage: ProspectTriage | null;
  district: string | null;
  socials: ProspectSocialLink[];
  unlinkedSocials: ProspectUnlinkedSocial[];
  /** Recherche Google Maps préparée par l'import (https://www.google.com/maps/… uniquement). */
  mapsHref: string | null;
};

const MARKER = /^\[RB-[A-Z0-9]+:[^\]\s]+\]$/;
const SEPARATOR = " : ";

/**
 * Rang de chaque libellé dans l'ordre écrit par l'import. Une ligne n'est une métadonnée que si son rang
 * dépasse celui de la précédente : « Source : bouche à oreille » ajouté sous le bloc importé reste visible.
 */
const LABEL_RANK = new Map<string, number>(
  [
    ["Catégorie source"],
    ["Tri"],
    ["Quartier"],
    ["WhatsApp"],
    ["Instagram"],
    ["Facebook"],
    ["TikTok"],
    ["Horaires"],
    ["Services"],
    ["Source"],
    ["Attribution"],
    ["GPS"],
    ["Google Maps"],
    ["Téléphone source", "Téléphones source"],
    ["Téléphone source partagé", "Téléphones source partagé"],
  ].flatMap((labels, rank) => labels.map((label): [string, number] => [label, rank])),
);

type SocialRule = {
  network: ProspectSocialNetwork;
  label: string;
  hosts: readonly string[];
  /** Premiers segments de chemin qui renvoient vers une autre adresse : jamais liés. */
  redirects: readonly string[];
};

const SOCIAL_NETWORKS = new Map<string, SocialRule>(
  [
    {
      network: "instagram" as const,
      label: "Instagram",
      hosts: ["instagram.com", "www.instagram.com"],
      redirects: ["linkshim", "accounts"],
    },
    {
      network: "facebook" as const,
      label: "Facebook",
      hosts: ["facebook.com", "www.facebook.com", "m.facebook.com", "web.facebook.com", "fb.com", "www.fb.com"],
      redirects: ["l.php", "flx", "login", "login.php", "dialog"],
    },
    {
      network: "tiktok" as const,
      label: "TikTok",
      hosts: ["tiktok.com", "www.tiktok.com"],
      redirects: ["link", "redirect", "login"],
    },
  ].map((rule): [string, SocialRule] => [rule.label, rule]),
);

const WHATSAPP_HOSTS = ["wa.me", "api.whatsapp.com", "chat.whatsapp.com", "www.whatsapp.com"];

/** Valeurs exactes écrites par la préparation de l'import (la seconde « Écarté » vient de lots plus anciens). */
const TRIAGE_VALUES = new Map<string, ProspectTriage | null>([
  ["Retenu", null],
  ["Activité à vérifier", "review"],
  ["Écarté lors du tri initial, conservé dans la liste complète", "excluded"],
  ["Écarté lors du tri initial", "excluded"],
]);

/** Vocabulaire fermé des collecteurs OpenStreetMap et Overture. */
const SOURCE_CATEGORIES = new Set([
  "Barbier / coiffure hommes",
  "Bien-être",
  "Bronzage",
  "Centre médico-esthétique",
  "Cils et sourcils",
  "Hammam / bain public / sauna",
  "Institut de beauté / esthétique",
  "Manucure et pédicure",
  "Maquillage",
  "Massage",
  "Salon de coiffure",
  "Soins capillaires",
  "Soins du visage / maquillage",
  "Spa",
  "Épilation",
]);

const SINGLE_URL = /^https?:\/\/\S+$/i;
const HANDLE = /^@?[\p{L}\p{N}._-]+$/u;
const ATTRIBUTION = /^(© OpenStreetMap contributors — ODbL|Overture Maps Foundation — [A-Za-z0-9.-]+( \/ [A-Za-z0-9.-]+)*)$/;
const PHONES = /^\+212\d{9}(; \+212\d{9})*$/;
const COORDINATES = /^(-?\d{1,2}(?:\.\d+)?), (-?\d{1,3}(?:\.\d+)?)$/;
/** Valeurs rencontrées dans les exports : une valeur nouvelle reste visible dans les notes. */
const SERVICES = new Set("barber cosmetics hair hair_removal hammam massage nails skin_care spa waxing".split(" "));

/** Sous-ensemble d'opening_hours : jours facultatifs puis plages horaires, ou « off ». */
const DAY = "(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)";
const DAYS = `${DAY}(?:-${DAY})?(?:,${DAY}(?:-${DAY})?)*`;
const RANGE = "\\d{1,2}:\\d{2}-\\d{1,2}:\\d{2}\\+?";
const RULE = `(?:24/7|(?:${DAYS} )?(?:${RANGE}(?:, ?${RANGE})*|off|closed))`;
// Après « , », une plage sans jour appartient à la liste de RULE : une seule lecture, sinon temps exponentiel.
const OPENING_HOURS = new RegExp(`^${RULE}(?:(?:; ?|, (?!\\d{1,2}:))${RULE})*$`);

const every = (value: string, separator: string, pattern: RegExp) => value.split(separator).every((part) => pattern.test(part));

export type ProspectPosition = { latitude: number; longitude: number };

/** « lat, lon » dans les bornes, sinon null. */
function readCoordinates(value: string): ProspectPosition | null {
  const match = COORDINATES.exec(value);
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}

/** Libellés sans lien ni badge : la ligne n'est masquée que si la valeur entière a la forme attendue. */
const VALID_VALUE: Record<string, (value: string) => boolean> = {
  "Catégorie source": (value) => SOURCE_CATEGORIES.has(value),
  WhatsApp: (value) => allowedHttpsHref(value, WHATSAPP_HOSTS) !== null,
  Horaires: (value) => OPENING_HOURS.test(value),
  Services: (value) => value.split(";").every((service) => SERVICES.has(service)),
  // Les sources rapprochées sont jointes par « | ».
  Source: (value) => every(value, " | ", SINGLE_URL),
  Attribution: (value) => every(value, " | ", ATTRIBUTION),
  GPS: (value) => readCoordinates(value) !== null,
  "Téléphone source": (value) => PHONES.test(value),
  "Téléphones source": (value) => PHONES.test(value),
  "Téléphone source partagé": (value) => PHONES.test(value),
  "Téléphones source partagé": (value) => PHONES.test(value),
};

function firstSegment(pathname: string): string {
  const segment = pathname.split("/").find(Boolean) ?? "";
  try {
    return decodeURIComponent(segment).toLowerCase();
  } catch {
    return segment.toLowerCase();
  }
}

/**
 * Lien externe limité à des hôtes exacts : ni identifiants, ni port, ni autre protocole que http(s).
 * Le résultat est toujours en https (les sources contiennent des adresses en http://).
 */
function allowedHttpsHref(value: string, hosts: readonly string[], pathPrefix = "/"): string | null {
  if (!/^https?:\/\//i.test(value) || /\s/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.port) return null;
    if (!hosts.includes(url.hostname)) return null;
    // Un domaine nu ne désigne aucun établissement.
    if (url.pathname === "/" || !url.pathname.startsWith(pathPrefix)) return null;
    url.protocol = "https:";
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Applique une métadonnée. false en cas de doute (texte ajouté au bout de la ligne, format inattendu) :
 * la ligne reste alors dans les notes affichées.
 */
function readValue(meta: ProspectNotesMeta, label: string, value: string): boolean {
  if (label === "Tri") {
    const triage = TRIAGE_VALUES.get(value);
    if (triage === undefined) return false;
    meta.triage = triage;
    return true;
  }
  // Texte libre, sans validation possible : le quartier reste visible à côté de la ville.
  if (label === "Quartier") {
    meta.district = value;
    return true;
  }
  if (label === "Google Maps") {
    const href = allowedHttpsHref(value, ["www.google.com"], "/maps/");
    if (href) meta.mapsHref = href;
    return href !== null;
  }
  const social = SOCIAL_NETWORKS.get(label);
  if (social) {
    const { network, hosts, redirects } = social;
    const href = allowedHttpsHref(value, hosts);
    if (href && !redirects.includes(firstSegment(new URL(href).pathname))) {
      meta.socials.push({ network, label, href });
      return true;
    }
    // Adresse ou identifiant seul : montré en texte avec les coordonnées. Tout le reste va dans les notes.
    if (!SINGLE_URL.test(value) && !HANDLE.test(value)) return false;
    meta.unlinkedSocials.push({ network, label, value });
    return true;
  }
  return VALID_VALUE[label]?.(value) ?? false;
}

/** Lecture unique des notes : métadonnées affichables et première ligne « GPS » reconnue. */
function scanProspectNotes(notes: string | null | undefined): { meta: ProspectNotesMeta; position: ProspectPosition | null } {
  const meta: ProspectNotesMeta = {
    teamNotes: "",
    triage: null,
    district: null,
    socials: [],
    unlinkedSocials: [],
    mapsHref: null,
  };
  const team: string[] = [];
  let position: ProspectPosition | null = null;
  let imported = false;
  let lastRank = -1;

  for (const line of (notes ?? "").split(/\r\n?|\n/)) {
    const text = line.trim().normalize("NFC");
    if (MARKER.test(text)) {
      imported = true;
      lastRank = -1;
      continue;
    }
    const at = imported ? text.indexOf(SEPARATOR) : -1;
    if (at > 0) {
      const label = text.slice(0, at);
      const rank = LABEL_RANK.get(label);
      const value = text.slice(at + SEPARATOR.length).trim();
      if (rank !== undefined && rank > lastRank && value && readValue(meta, label, value)) {
        lastRank = rank;
        if (label === "GPS") position ??= readCoordinates(value);
        continue;
      }
    }
    team.push(line);
  }

  meta.teamNotes = team.join("\n").replace(/\n\s*\n(\s*\n)+/g, "\n\n").trim();
  return { meta, position };
}

export function parseProspectNotes(notes: string | null | undefined): ProspectNotesMeta {
  return scanProspectNotes(notes).meta;
}

/**
 * Position écrite par l'import (« GPS : lat, lon »), lue avec les mêmes règles que les autres métadonnées :
 * après un marqueur [RB-…], à sa place dans le bloc et dans les bornes. Sinon null.
 */
export function prospectNotesPosition(notes: string | null | undefined): ProspectPosition | null {
  return scanProspectNotes(notes).position;
}

const comparable = (value: string) =>
  value
    .normalize("NFD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/** Quartier à afficher à côté de la ville : null s'il ne fait que la répéter. */
export function districtLabel(district: string | null, city: string | null): string | null {
  if (!district) return null;
  return city && comparable(district) === comparable(city) ? null : district;
}
