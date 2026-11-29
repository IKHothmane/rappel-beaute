/**
 * Éléments de la carte des prospects. Les noms, villes et téléphones viennent de sources externes (non fiables) :
 * la fiche d'un point est construite en nœuds DOM avec textContent, jamais à partir d'une chaîne HTML.
 */
import {
  CATEGORY_LABEL,
  STATUS_LABEL,
  formatProspectPhone,
  telHref,
  whatsappHref,
  type ProspectMapPoint,
  type ProspectMapResponse,
  type ProspectStatus,
} from "@/lib/admin/prospects-client";

/** Couleur des points par statut (légende et marqueurs). */
export const MAP_STATUS_COLOR: Record<ProspectStatus, string> = {
  TO_CONTACT: "#3B63D6",
  CONTACTED: "#D97706",
  CUSTOMER: "#059669",
  DECLINED: "#E11D48",
};

const nf = new Intl.NumberFormat("fr-FR");
const plural = (count: number, word: string) => `${nf.format(count)} ${word}${count > 1 ? "s" : ""}`;

/** « N points · M fiches sans position » ; résultat tronqué : toutes les fiches n'ont pas été lues, M est un minimum. */
export function mapSummary(data: Pick<ProspectMapResponse, "points" | "withoutPosition" | "truncated">): string {
  const missing = `${data.truncated ? "au moins " : ""}${plural(data.withoutPosition, "fiche")} sans position`;
  return `${plural(data.points.length, "point")} · ${missing}`;
}

const linkCls =
  "inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold ring-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3B63D6]";

export function buildMapPopup(point: ProspectMapPoint, doc: Document = document): HTMLElement {
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) => {
    const el = doc.createElement(tag);
    el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  };

  const root = node("div", "min-w-[200px] space-y-1.5 font-sans text-slate-900");
  root.appendChild(node("div", "pr-4 text-sm font-bold [overflow-wrap:anywhere]", point.name));
  const category = CATEGORY_LABEL[point.category] ?? CATEGORY_LABEL.other;
  root.appendChild(node("div", "text-xs text-slate-600", `${category} · ${point.city || "Ville inconnue"}`));

  const status = node("div", "flex items-center gap-1.5 text-xs font-semibold");
  const dot = node("span", "h-2.5 w-2.5 shrink-0 rounded-full");
  dot.setAttribute("aria-hidden", "true");
  dot.style.backgroundColor = MAP_STATUS_COLOR[point.status] ?? MAP_STATUS_COLOR.TO_CONTACT;
  status.appendChild(dot);
  status.appendChild(node("span", "", STATUS_LABEL[point.status] ?? point.status));
  root.appendChild(status);

  if (!point.phone) return root;
  const tel = telHref(point.phone);
  if (!tel) {
    root.appendChild(node("div", "font-mono text-[13px] text-slate-600", point.phone));
    return root;
  }
  const actions = node("div", "flex flex-wrap gap-2 pt-1");
  // « ! » : la feuille de style Leaflet recolore tous les liens de la carte.
  const call = node("a", `${linkCls} font-mono !text-slate-800 ring-slate-200 hover:bg-slate-50`, formatProspectPhone(point.phone));
  call.setAttribute("href", tel);
  call.setAttribute("aria-label", `Appeler ${point.name} au ${formatProspectPhone(point.phone)}`);
  actions.appendChild(call);
  const whatsapp = whatsappHref(point.phone);
  if (whatsapp) {
    const chat = node("a", `${linkCls} bg-emerald-50 !text-emerald-800 ring-emerald-200 hover:bg-emerald-100`, "WhatsApp");
    chat.setAttribute("href", whatsapp);
    chat.setAttribute("target", "_blank");
    chat.setAttribute("rel", "noopener noreferrer");
    chat.setAttribute("aria-label", `Ouvrir la conversation WhatsApp avec ${point.name} (nouvel onglet)`);
    actions.appendChild(chat);
  }
  root.appendChild(actions);
  return root;
}
