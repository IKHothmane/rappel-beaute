"use client";

import { useRef, useState } from "react";
import { formatProspectPhone, type Prospect } from "@/lib/admin/prospects-client";
import { btnPrimary, btnSecondary, fieldCls } from "./prospect-styles";

type Template = {
  name: string;
  body: string;
  header: string | null;
  buttons: string[];
};

type TemplateCatalog = {
  templates: Template[];
  senderLastFour: string | null;
  senderName: string;
};

const endpoint = "/api/admin/prospects/whatsapp/";

export function ProspectWhatsAppTemplates({ prospect }: { prospect: Prospect }) {
  const [catalog, setCatalog] = useState<TemplateCatalog | null>(null);
  const [selected, setSelected] = useState("");
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [accepted, setAccepted] = useState(false);
  const busy = useRef(false);
  const template = catalog?.templates.find(({ name }) => name === selected);
  const preview = template?.body.replace(/\{\{([12])\}\}/g, (slot, number) =>
    number === "1" ? prospect.name : (catalog?.senderName ?? slot),
  );

  async function request(send: boolean) {
    if (busy.current || (send && (!template || !consent || accepted))) return;
    busy.current = true;
    setPending(true);
    setFeedback("");
    try {
      const response = await fetch(endpoint, send ? {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prospectId: prospect.id,
          expectedPhone: prospect.phone,
          templateName: selected,
          confirmedConsent: true,
        }),
      } : { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Action WhatsApp indisponible.");
      if (send) {
        setAccepted(true);
        setFeedback("Envoi accepté par Kapso. La livraison reste à confirmer.");
      } else {
        setCatalog(body);
        const preferred = (body as TemplateCatalog).templates.find(({ name }) => name === "prospect_decouvrir_rappel_beauty");
        setSelected(preferred?.name ?? body.templates[0]?.name ?? "");
      }
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Action WhatsApp indisponible.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  if (!prospect.phone || prospect.status === "DECLINED") return null;

  return (
    <section aria-label="Modèles WhatsApp Kapso" className="space-y-3 rounded-2xl border border-slate-200 p-4 text-sm">
      <h3 className="font-semibold text-slate-900">Modèles WhatsApp Kapso</h3>
      {!catalog ? (
        <button type="button" onClick={() => void request(false)} disabled={pending} className={btnSecondary}>
          {pending ? "Chargement…" : "Voir les modèles approuvés"}
        </button>
      ) : catalog.templates.length ? (
        <>
          <p className="text-slate-600">
            {catalog.senderLastFour ? `Ligne Kapso •••• ${catalog.senderLastFour} · ` : ""}
            Destinataire {formatProspectPhone(prospect.phone)}
          </p>
          <label className="block space-y-1">
            <span>Modèle approuvé</span>
            <select
              className={fieldCls}
              value={selected}
              disabled={pending || accepted}
              onChange={(event) => {
                setSelected(event.target.value);
                setConsent(false);
              }}
            >
              {catalog.templates.map(({ name }) => (
                <option key={name} value={name}>
                  {name.replace(/^prospect_/, "").replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
          {template ? (
            <div className="space-y-2 rounded-xl bg-slate-50 p-3 text-slate-800">
              {template.header ? <p className="font-semibold">{template.header}</p> : null}
              <p className="whitespace-pre-wrap">{preview}</p>
              {template.buttons.length ? <p className="text-xs font-medium">{template.buttons.join(" · ")}</p> : null}
            </div>
          ) : null}
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={consent} disabled={pending || accepted} onChange={(event) => setConsent(event.target.checked)} />
            <span>Je confirme que ce prospect a accepté de recevoir nos messages marketing sur WhatsApp.</span>
          </label>
          <button type="button" onClick={() => void request(true)} disabled={!consent || !template || pending || accepted} className={btnPrimary}>
            {pending ? "Envoi en cours…" : "Envoyer via Kapso"}
          </button>
        </>
      ) : <p>Aucun modèle approuvé disponible pour cette ligne.</p>}
      {feedback ? <p role="status" className="text-slate-800">{feedback}</p> : null}
    </section>
  );
}
