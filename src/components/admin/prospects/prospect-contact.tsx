import { useRef, useState } from "react";
import { AtSign, ExternalLink, Globe, Mail, MapPinned, MessageCircle, Phone } from "lucide-react";
import {
  CATEGORY_LABEL,
  STATUS_LABEL,
  formatProspectPhone,
  mailtoHref,
  osmMapHref,
  safeWebsiteHref,
  telHref,
  websiteLabel,
  whatsappHref,
  PROSPECT_WHATSAPP_MESSAGE,
  type Prospect,
  type ProspectCategory,
  type ProspectStatus,
} from "@/lib/admin/prospects-client";
import { parseProspectNotes, type ProspectTriage } from "@/lib/prospects/notes-meta";
import { cn } from "@/lib/utils";

const EXTERNAL = { target: "_blank", rel: "noopener noreferrer" } as const;

export const STATUS_TONE: Record<ProspectStatus, string> = {
  TO_CONTACT: "bg-slate-100 text-slate-700 ring-slate-200",
  CONTACTED: "bg-amber-50 text-amber-800 ring-amber-200",
  CUSTOMER: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  DECLINED: "bg-rose-50 text-rose-800 ring-rose-200",
};

export function CategoryBadge({ category }: { category: ProspectCategory }) {
  return (
    <span className="inline-flex shrink-0 rounded-md bg-[#3B63D6]/10 px-2 py-0.5 text-[11px] font-semibold text-[#2F52B8]">
      {CATEGORY_LABEL[category] ?? CATEGORY_LABEL.other}
    </span>
  );
}

export function StatusText({ status }: { status: ProspectStatus }) {
  return (
    <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1", STATUS_TONE[status])}>
      {STATUS_LABEL[status]}
    </span>
  );
}

const TRIAGE: Record<ProspectTriage, { label: string; hint: string; tone: string }> = {
  review: { label: "À vérifier", hint: "Tri de l'import : activité à vérifier", tone: "bg-amber-50 text-amber-800 ring-amber-200" },
  excluded: {
    label: "Écarté au tri",
    hint: "Écarté lors du tri initial de l'import, conservé dans la liste",
    tone: "bg-slate-100 text-slate-600 ring-slate-300",
  },
};

/** Avis du tri initial d'une fiche importée (rien pour une fiche retenue). */
export function ProspectTriageBadge({ triage }: { triage: ProspectTriage | null }) {
  if (!triage) return null;
  const { label, hint, tone } = TRIAGE[triage];
  return (
    <span title={hint} className={cn("inline-flex shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset", tone)}>
      {label}
    </span>
  );
}

/**
 * Lien carte : OpenStreetMap si la fiche a des coordonnées numériques valides, sinon la recherche
 * Google Maps trouvée dans les notes d'import.
 */
export function ProspectMapLink({ prospect, className }: { prospect: Prospect; className?: string }) {
  const osm = osmMapHref(prospect.latitude, prospect.longitude);
  const href = osm ?? parseProspectNotes(prospect.notes).mapsHref;
  if (!href) return null;
  return (
    <a
      href={href}
      {...EXTERNAL}
      aria-label={
        osm
          ? `Voir ${prospect.name} sur la carte OpenStreetMap (nouvel onglet)`
          : `Rechercher ${prospect.name} sur Google Maps (nouvel onglet)`
      }
      className={cn(
        "inline-flex items-center gap-1 text-xs font-semibold text-[#2F52B8] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3B63D6]",
        className,
      )}
    >
      <MapPinned className="h-3.5 w-3.5" aria-hidden />
      {osm ? "Voir sur la carte" : "Google Maps"}
    </a>
  );
}

const linkCls =
  "rounded-sm text-slate-800 hover:text-[#2F52B8] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3B63D6]";

const whatsappCls = (compact: boolean) =>
  cn(
    "inline-flex shrink-0 items-center justify-center gap-1 rounded-lg bg-emerald-50 font-semibold text-emerald-800 ring-1 ring-emerald-200 transition hover:bg-emerald-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:opacity-60",
    compact ? "h-7 px-2 text-[11px]" : "h-11 px-3 text-sm",
  );

/**
 * Premier contact en un clic : envoie immédiatement le modèle approuvé via Kapso. Choix du propriétaire, qui
 * atteste l'accord des prospects contactés. `onSent` n'est appelé que si Kapso accepte l'envoi.
 */
function WhatsAppSendButton({ prospect, compact, onSent }: { prospect: Prospect; compact: boolean; onSent: () => void }) {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
  const busy = useRef(false);

  async function send() {
    if (busy.current) return;
    busy.current = true;
    setState("sending");
    setError("");
    try {
      const response = await fetch("/api/admin/prospects/whatsapp/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prospectId: prospect.id,
          expectedPhone: prospect.phone,
          templateName: "prospect_decouvrir_rappel_beauty",
          confirmedConsent: true,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Envoi WhatsApp impossible.");
      setState("sent");
      onSent();
    } catch (cause) {
      setState("idle");
      setError(cause instanceof Error ? cause.message : "Envoi WhatsApp impossible.");
    } finally {
      busy.current = false;
    }
  }

  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => void send()}
        disabled={state !== "idle"}
        aria-label={`Envoyer le message WhatsApp de découverte à ${prospect.name}`}
        title="Envoie immédiatement le message via Kapso"
        className={whatsappCls(compact)}
      >
        <MessageCircle className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} aria-hidden />
        {state === "sending" ? "Envoi…" : state === "sent" ? "Envoyé" : "WhatsApp"}
      </button>
      {error ? <span role="alert" className="max-w-[16rem] text-right text-[11px] text-rose-700">{error}</span> : null}
    </span>
  );
}

/** WhatsApp : ouvre la conversation avec le message de présentation prérempli ; l'envoi reste manuel. */
export function WhatsAppLink({ prospect, compact = false }: { prospect: Prospect; compact?: boolean }) {
  const href = whatsappHref(prospect.phone, PROSPECT_WHATSAPP_MESSAGE);
  if (!href) return null;
  return (
    <a
      href={href}
      {...EXTERNAL}
      aria-label={`Ouvrir WhatsApp avec ${prospect.name}, message de présentation prérempli (nouvel onglet)`}
      title="Ouvre WhatsApp avec le message de présentation prérempli ; vous appuyez sur Envoyer"
      className={whatsappCls(compact)}
    >
      <MessageCircle className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} aria-hidden />
      WhatsApp
    </a>
  );
}

/**
 * Coordonnées d'un prospect. Données issues d'OSM/CSV : seuls des liens tel:, mailto: et http(s) sûrs sont rendus,
 * le reste s'affiche en texte brut. Les réseaux sociaux viennent des notes d'import (hôtes en liste blanche).
 */
/** `onWhatsappSent` : active l'envoi en un clic des fiches « À contacter » ; appelé après acceptation par Kapso. */
export function ProspectContactLinks({ prospect, variant, onWhatsappSent }: { prospect: Prospect; variant: "table" | "card"; onWhatsappSent?: () => void }) {
  const tel = telHref(prospect.phone);
  const mail = mailtoHref(prospect.email);
  const site = safeWebsiteHref(prospect.website);
  const { socials, unlinkedSocials } = parseProspectNotes(prospect.notes);
  const hasSocials = socials.length > 0 || unlinkedSocials.length > 0;
  const card = variant === "card";
  const row = cn("flex min-w-0 items-center gap-2", card ? "min-h-11" : "min-h-7");
  const icon = "h-4 w-4 shrink-0 text-slate-400";

  if (!prospect.phone && !prospect.email && !prospect.website && !hasSocials) {
    return <p className="text-xs text-slate-400">Aucune coordonnée</p>;
  }

  return (
    <ul className={cn("min-w-0", card ? "divide-y divide-slate-100" : "space-y-0.5")} aria-label={`Coordonnées de ${prospect.name}`}>
      {prospect.phone ? (
        <li className={cn(row, "justify-between")}>
          <span className="flex min-w-0 items-center gap-2">
            <Phone className={icon} aria-hidden />
            {tel ? (
              <a href={tel} className={cn(linkCls, "truncate font-mono text-[13px]")} aria-label={`Appeler ${prospect.name} au ${formatProspectPhone(prospect.phone)}`}>
                {formatProspectPhone(prospect.phone)}
              </a>
            ) : (
              <span className="truncate font-mono text-[13px] text-slate-600">{prospect.phone}</span>
            )}
          </span>
          {onWhatsappSent && prospect.status === "TO_CONTACT" && whatsappHref(prospect.phone) ? (
            <WhatsAppSendButton key={prospect.id} prospect={prospect} compact={!card} onSent={onWhatsappSent} />
          ) : (
            <WhatsAppLink prospect={prospect} compact={!card} />
          )}
        </li>
      ) : null}
      {prospect.email ? (
        <li className={row}>
          <Mail className={icon} aria-hidden />
          {mail ? (
            <a href={mail} className={cn(linkCls, "truncate text-[13px]")} title={prospect.email}>
              {prospect.email}
            </a>
          ) : (
            <span className="truncate text-[13px] text-slate-600" title="Adresse e-mail non valide">
              {prospect.email}
            </span>
          )}
        </li>
      ) : null}
      {prospect.website ? (
        <li className={row}>
          <Globe className={icon} aria-hidden />
          {site ? (
            <a
              href={site}
              {...EXTERNAL}
              className={cn(linkCls, "inline-flex min-w-0 items-center gap-1 text-[13px]")}
              aria-label={`Site de ${prospect.name} : ${websiteLabel(site)} (nouvel onglet)`}
            >
              <span className="truncate">{websiteLabel(site)}</span>
              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
            </a>
          ) : (
            <span className="truncate text-[13px] text-slate-600" title="Lien non valide">
              {prospect.website}
            </span>
          )}
        </li>
      ) : null}
      {hasSocials ? (
        <li className={row}>
          <AtSign className={icon} aria-hidden />
          <span className={cn("flex min-w-0 flex-wrap items-center", card ? "gap-x-4" : "gap-x-3")}>
            {socials.map((social) => (
              <a
                key={social.network}
                href={social.href}
                {...EXTERNAL}
                className={cn(linkCls, "inline-flex items-center text-[13px] font-semibold", card && "min-h-11")}
                aria-label={`${social.label} de ${prospect.name} (nouvel onglet)`}
              >
                {social.label}
              </a>
            ))}
            {unlinkedSocials.map((social) => (
              <span key={social.network} className="min-w-0 max-w-full truncate text-[13px] text-slate-600" title="Lien non valide">
                {social.label} : {social.value}
              </span>
            ))}
          </span>
        </li>
      ) : null}
    </ul>
  );
}
