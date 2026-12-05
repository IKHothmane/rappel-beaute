"use client";

import { ArrowLeft, Loader2, Mail, Pencil, Plus, RefreshCw, Send, Trash2, XCircle } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { campaignAction, deleteCampaign, fetchCampaigns } from "@/lib/admin/prospect-campaigns-client";
import { EMPTY_PROSPECT_FILTERS, fetchProspects, formatDateTime } from "@/lib/admin/prospects-client";
import { CAMPAIGN_STATUS_LABEL, type CampaignDto, type CampaignStatus } from "@/lib/prospects/campaigns/types";
import { cn } from "@/lib/utils";
import { CampaignEditor } from "./campaign-editor";
import { btnPrimary, btnSecondary } from "./prospect-styles";

const nf = new Intl.NumberFormat("fr-FR");
type Notice = { tone: "success" | "error"; text: string };

const TONE: Record<CampaignStatus, string> = {
  DRAFT: "bg-slate-100 text-slate-700 ring-slate-200",
  SCHEDULED: "bg-sky-50 text-sky-800 ring-sky-200",
  SENDING: "bg-amber-50 text-amber-800 ring-amber-200",
  COMPLETED: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  CANCELLED: "bg-rose-50 text-rose-800 ring-rose-200",
};

const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)} %` : "—");

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2" title={hint}>
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className="text-base font-bold tabular-nums text-slate-900">{value}</dd>
    </div>
  );
}

/** Campagnes e-mail de prospection : historique, statistiques et actions (SUPER_ADMIN). */
export function AdminProspectCampaignsView() {
  const [items, setItems] = useState<CampaignDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [cities, setCities] = useState<{ city: string; count: number }[]>([]);
  const [editor, setEditor] = useState<{ campaign: CampaignDto | null } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const busyRef = useRef(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetchCampaigns(signal);
      setItems(res.items);
      setError(null);
    } catch (e) {
      if (signal?.aborted) return;
      setError(e instanceof Error ? e.message : "Chargement impossible.");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    // Villes disponibles pour le ciblage (même liste que la page Prospects).
    fetchProspects(EMPTY_PROSPECT_FILTERS, 1, controller.signal)
      .then((res) => setCities(res.cities))
      .catch(() => undefined);
    return () => controller.abort();
  }, [load]);

  function replace(item: CampaignDto) {
    setItems((prev) => (prev ? (prev.some((c) => c.id === item.id) ? prev.map((c) => (c.id === item.id ? item : c)) : [item, ...prev]) : [item]));
  }

  async function act(id: string, task: () => Promise<string | void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyId(id);
    setNotice(null);
    try {
      const text = await task();
      if (text) setNotice({ tone: "success", text });
    } catch (e) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : "Opération impossible." });
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  }

  function confirmLabel(text: string) {
    return window.confirm(text);
  }

  return (
    <>
      <div className="mx-auto max-w-[1400px] space-y-5">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <Link href="/prospects/" className="mb-2 inline-flex items-center gap-1.5 text-sm font-semibold text-[#2F52B8] hover:underline">
              <ArrowLeft className="h-4 w-4" aria-hidden />
              Prospects
            </Link>
            <h1 className="text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">Campagnes e-mail</h1>
            <p className="mt-1.5 max-w-xl text-sm text-slate-500">
              Présentez Rappel Beauty aux instituts de votre liste, par lots, avec désinscription et suivi. Importez d&apos;abord vos prospects (CSV ou Excel) depuis la page Prospects.
            </p>
          </div>
          <div className="flex gap-2">
            <button type="button" className={btnSecondary} onClick={() => void load()}>
              <RefreshCw className="h-4 w-4 text-[#3B63D6]" aria-hidden />
              Actualiser
            </button>
            <button type="button" className={btnPrimary} onClick={() => setEditor({ campaign: null })}>
              <Plus className="h-4 w-4" aria-hidden />
              Nouvelle campagne
            </button>
          </div>
        </header>

        <div aria-live="polite" className="empty:hidden">
          {notice ? (
            <div
              role={notice.tone === "error" ? "alert" : "status"}
              className={cn("flex items-start justify-between gap-3 rounded-2xl p-3 text-sm ring-1", notice.tone === "error" ? "bg-red-50 text-red-800 ring-red-100" : "bg-emerald-50 text-emerald-800 ring-emerald-100")}
            >
              <span>{notice.text}</span>
              <button type="button" onClick={() => setNotice(null)} className="shrink-0 rounded-md px-2 text-xs font-semibold underline-offset-2 hover:underline">
                Masquer
              </button>
            </div>
          ) : null}
        </div>

        {error ? (
          <p role="alert" className="rounded-2xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-100">
            {error}
          </p>
        ) : null}

        {items === null && !error ? (
          <p className="flex items-center gap-2 text-sm text-slate-600">
            <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
            Chargement…
          </p>
        ) : null}

        {items && items.length === 0 ? (
          <div className="rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-100">
            <Mail className="mx-auto h-8 w-8 text-[#3B63D6]" aria-hidden />
            <h2 className="mt-3 text-lg font-bold text-slate-900">Aucune campagne pour l&apos;instant</h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">Créez une campagne, envoyez-vous un e-mail de test, puis lancez-la par lots.</p>
          </div>
        ) : null}

        <ul className="space-y-3">
          {(items ?? []).map((c) => {
            const busy = busyId === c.id;
            const s = c.stats;
            return (
              <li key={c.id} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-slate-900 [overflow-wrap:anywhere]">{c.name}</h2>
                      <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1", TONE[c.status])}>{CAMPAIGN_STATUS_LABEL[c.status]}</span>
                    </div>
                    <p className="mt-1 text-sm text-slate-600 [overflow-wrap:anywhere]">Objet : {c.subject}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Créée le {formatDateTime(c.createdAt)}
                      {c.createdByName ? ` par ${c.createdByName}` : ""}
                      {c.scheduledFor ? ` · début ${formatDateTime(c.scheduledFor)}` : ""}
                      {c.completedAt ? ` · terminée ${formatDateTime(c.completedAt)}` : ""}
                      {` · ${c.perRun} par passage`}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Ciblage : {c.cities.length ? c.cities.join(", ") : "toutes les villes"} · {c.categories.length ? c.categories.join(", ") : "toutes les catégories"}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {c.status === "DRAFT" ? (
                      <>
                        <button type="button" className={btnSecondary} onClick={() => setEditor({ campaign: c })}>
                          <Pencil className="h-4 w-4 text-[#3B63D6]" aria-hidden />
                          Modifier
                        </button>
                        <button
                          type="button"
                          className={btnSecondary}
                          disabled={busy}
                          onClick={() =>
                            confirmLabel(`Supprimer le brouillon « ${c.name} » ?`) &&
                            void act(c.id, async () => {
                              await deleteCampaign(c.id);
                              setItems((prev) => prev?.filter((x) => x.id !== c.id) ?? prev);
                              return "Brouillon supprimé.";
                            })
                          }
                        >
                          <Trash2 className="h-4 w-4 text-rose-600" aria-hidden />
                          Supprimer
                        </button>
                      </>
                    ) : null}
                    {c.status === "SCHEDULED" || c.status === "SENDING" ? (
                      <>
                        <button
                          type="button"
                          className={btnPrimary}
                          disabled={busy}
                          onClick={() =>
                            confirmLabel(`Envoyer maintenant un lot d'au plus ${c.perRun} e-mails ? Ils partent réellement.`) &&
                            void act(c.id, async () => {
                              const { item, batch } = await campaignAction(c.id, { action: "send-batch" });
                              replace(item);
                              if (!batch) return;
                              const parts = [`${nf.format(batch.sent)} envoyé(s)`, batch.failed ? `${nf.format(batch.failed)} échec(s)` : "", batch.skipped ? `${nf.format(batch.skipped)} ignoré(s)` : ""].filter(Boolean);
                              if (batch.stopped) throw new Error(`${parts.join(", ")}. ${batch.stopped}`);
                              if (item.status === "SCHEDULED") throw new Error("Cette campagne est programmée pour plus tard : aucun e-mail n'est parti.");
                              return `Lot traité : ${parts.join(", ")}${batch.completed ? ". Campagne terminée." : "."}`;
                            })
                          }
                        >
                          {busy ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
                          Envoyer un lot
                        </button>
                        <button
                          type="button"
                          className={btnSecondary}
                          disabled={busy}
                          onClick={() =>
                            confirmLabel(`Annuler « ${c.name} » ? Les e-mails non encore envoyés ne partiront pas.`) &&
                            void act(c.id, async () => {
                              const { item } = await campaignAction(c.id, { action: "cancel" });
                              replace(item);
                              return "Campagne annulée.";
                            })
                          }
                        >
                          <XCircle className="h-4 w-4 text-rose-600" aria-hidden />
                          Annuler
                        </button>
                      </>
                    ) : null}
                    {(c.status === "SENDING" || c.status === "COMPLETED") && s.failed > 0 ? (
                      <button
                        type="button"
                        className={btnSecondary}
                        disabled={busy}
                        onClick={() =>
                          void act(c.id, async () => {
                            const { item } = await campaignAction(c.id, { action: "retry" });
                            replace(item);
                            return `${nf.format(s.failed)} envoi(s) remis en file.`;
                          })
                        }
                      >
                        <RefreshCw className="h-4 w-4 text-[#3B63D6]" aria-hidden />
                        Réessayer les échecs
                      </button>
                    ) : null}
                  </div>
                </div>

                {c.status !== "DRAFT" ? (
                  <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
                    <Stat label="Destinataires" value={nf.format(c.totalRecipients)} />
                    <Stat label="Envoyés" value={`${nf.format(s.sent)}`} hint={`${pct(s.sent, c.totalRecipients)} de la liste`} />
                    <Stat label="En attente" value={nf.format(s.pending + s.sending)} />
                    <Stat label="Échecs" value={nf.format(s.failed)} />
                    <Stat label="Livrés" value={`${nf.format(s.delivered)} · ${pct(s.delivered, s.sent)}`} hint="Nécessite le webhook Resend" />
                    <Stat label="Ouverts" value={`${nf.format(s.opened)} · ${pct(s.opened, s.sent)}`} hint="Estimation : les clients mail bloquent souvent le pixel" />
                    <Stat label="Clics" value={`${nf.format(s.clicked)} · ${pct(s.clicked, s.sent)}`} hint="Nécessite le suivi des clics chez Resend" />
                    <Stat label="Rebonds" value={nf.format(s.bounced)} />
                  </dl>
                ) : null}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-slate-500">
          Livraison, ouvertures et clics n&apos;apparaissent que si le webhook Resend est configuré (variable RESEND_WEBHOOK_SECRET). Les adresses désinscrites ou en rebond ne sont plus jamais contactées.
        </p>
      </div>

      {editor ? (
        <CampaignEditor
          campaign={editor.campaign}
          cities={cities}
          onClose={() => setEditor(null)}
          onSaved={(item) => replace(item)}
          onLaunched={(item) => {
            replace(item);
            setEditor(null);
            setNotice({
              tone: "success",
              text: `Campagne programmée : ${nf.format(item.totalRecipients)} destinataires. Le premier lot de ${item.perRun} partira au prochain passage automatique, ou tout de suite avec « Envoyer un lot ».`,
            });
          }}
        />
      ) : null}
    </>
  );
}
