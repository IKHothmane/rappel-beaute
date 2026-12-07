"use client";

import { FileText, Loader2, Mail, MessageCircle, PenLine, X } from "lucide-react";
import { PROSPECT_EMAIL_MAX_RECIPIENTS, isPlausibleEmail, whatsappHref, type Prospect } from "@/lib/admin/prospects-client";
import { cn } from "@/lib/utils";
import { btnPrimary, btnSecondary } from "./prospect-styles";

const nf = new Intl.NumberFormat("fr-FR");

/** Destinataires réels d'un envoi : fiches choisies dont l'adresse e-mail est exploitable. */
export function emailRecipients(selected: Iterable<Prospect>): Prospect[] {
  return Array.from(selected).filter((p) => p.email && isPlausibleEmail(p.email));
}

/** Plafond d'un envoi WhatsApp groupé : aligné sur la limite horaire du serveur. */
export const WHATSAPP_BATCH_MAX = 20;

/** Seules les fiches « À contacter » avec un numéro exploitable reçoivent le premier message. */
export function whatsappRecipients(selected: Iterable<Prospect>): Prospect[] {
  return Array.from(selected).filter((p) => p.status === "TO_CONTACT" && whatsappHref(p.phone));
}

/** Barre d'actions sur la sélection : visible dès qu'une ligne est cochée (la sélection traverse les pages). */
export function ProspectsSelectionBar({
  selected,
  onSendNow,
  onSendWhatsapp,
  onCompose,
  onClear,
  sending = false,
}: {
  selected: Prospect[];
  /** Envoi direct d'un modèle prêt à l'emploi, sans fenêtre de rédaction. */
  onSendNow: (template: "commercial" | "simple") => void;
  onSendWhatsapp?: () => void;
  /** Ouvre la fenêtre pour écrire un message personnalisé. */
  onCompose: (trigger: HTMLElement) => void;
  onClear: () => void;
  sending?: boolean;
}) {
  if (selected.length === 0) return null;
  const withEmail = emailRecipients(selected).length;
  const tooMany = withEmail > PROSPECT_EMAIL_MAX_RECIPIENTS;
  const withWhatsapp = whatsappRecipients(selected).length;
  return (
    <div
      role="region"
      aria-label="Actions sur la sélection"
      className="sticky top-2 z-20 flex flex-col gap-3 rounded-2xl bg-[#0F172A] p-3 text-white shadow-lg sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="px-1 text-sm" aria-live="polite">
        <span className="font-bold">{nf.format(selected.length)}</span> sélectionné{selected.length > 1 ? "s" : ""}
        <span className="text-slate-300">
          {" "}
          · {nf.format(withEmail)} avec e-mail
          {tooMany ? ` (maximum ${PROSPECT_EMAIL_MAX_RECIPIENTS} par envoi)` : ""}
          {" "}· {nf.format(withWhatsapp)} pour WhatsApp
          {withWhatsapp > WHATSAPP_BATCH_MAX ? ` (maximum ${WHATSAPP_BATCH_MAX} par envoi)` : ""}
        </span>
      </p>
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <button
          type="button"
          className={cn(btnPrimary, "col-span-2 sm:col-span-1")}
          disabled={withEmail === 0 || tooMany || sending}
          aria-busy={sending || undefined}
          onClick={() => onSendNow("commercial")}
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Mail className="h-4 w-4" aria-hidden />}
          {sending ? "Envoi en cours…" : "Envoyer un e-mail"}
        </button>
        <button
          type="button"
          className={btnSecondary}
          disabled={withEmail === 0 || tooMany || sending}
          title="Court message sans image ni bouton, signé avec l'e-mail et le téléphone de Rappel Beauty"
          onClick={() => onSendNow("simple")}
        >
          <FileText className="h-4 w-4" aria-hidden />
          Texte simple
        </button>
        <button type="button" className={btnSecondary} disabled={withEmail === 0 || tooMany || sending} onClick={(e) => onCompose(e.currentTarget)}>
          <PenLine className="h-4 w-4" aria-hidden />
          Message perso
        </button>
        {onSendWhatsapp ? (
          <button
            type="button"
            className={btnSecondary}
            disabled={withWhatsapp === 0 || withWhatsapp > WHATSAPP_BATCH_MAX || sending}
            title="Envoie le message de découverte aux fiches « À contacter » sélectionnées"
            onClick={onSendWhatsapp}
          >
            <MessageCircle className="h-4 w-4" aria-hidden />
            WhatsApp
          </button>
        ) : null}
        <button type="button" className={btnSecondary} onClick={onClear} disabled={sending}>
          <X className="h-4 w-4" aria-hidden />
          Désélectionner
        </button>
      </div>
    </div>
  );
}
