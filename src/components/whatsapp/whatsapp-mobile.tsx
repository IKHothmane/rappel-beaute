"use client";

import Link from "next/link";
import { MessageCircle, Plus } from "lucide-react";
import { whatsappHref } from "@/components/customers/customers-helpers";
import { cn } from "@/lib/utils";
import {
  formatAppointmentWhen,
  formatMad,
  WHATSAPP_OUTCOME_LABEL,
  WHATSAPP_TASK_TYPE_LABEL,
} from "@/modules/whatsapp/service";
import type {
  WhatsAppKpis,
  WhatsAppStaffOutcome,
  WhatsAppTaskItem,
  WhatsAppTaskType,
  WhatsAppTemplateItem,
} from "@/types/whatsapp";

type Props = {
  orgName: string;
  canSend: boolean;
  canEditTemplates: boolean;
  tabs: string[];
  tab: string;
  onTab: (tab: string) => void;
  kpis: WhatsAppKpis | null;
  loading: boolean;
  loadError: boolean;
  onRetry: () => void;
  tasks: WhatsAppTaskItem[];
  view: "pending" | "sent";
  templates: WhatsAppTemplateItem[];
  submitting: boolean;
  onMarkSent: (task: WhatsAppTaskItem) => void;
  onSkip: (taskId: string) => void;
  onOutcome: (taskId: string, outcome: WhatsAppStaffOutcome) => void;
  onPreview: (task: WhatsAppTaskItem) => void;
  onCreateTemplate: () => void;
  onEditTemplate: (template: WhatsAppTemplateItem) => void;
};

function typeChipClass(type: WhatsAppTaskType) {
  if (type.includes("REMINDER") || type.includes("CONFIRMATION")) return "bg-red-50 text-red-700";
  if (type === "REVIEW_REQUEST") return "bg-violet-50 text-violet-700";
  if (type === "REACTIVATION" || type === "BIRTHDAY") return "bg-amber-50 text-amber-800";
  return "bg-stone-100 text-stone-700";
}

const OUTCOMES: [WhatsAppStaffOutcome, string][] = [
  ["CUSTOMER_CONFIRMED", "Confirmée"],
  ["CUSTOMER_CANCELLED", "Annulée"],
  ["NEEDS_FOLLOWUP", "Relance"],
];

export function WhatsappMobile({
  orgName,
  canSend,
  canEditTemplates,
  tabs,
  tab,
  onTab,
  kpis,
  loading,
  loadError,
  onRetry,
  tasks,
  view,
  templates,
  submitting,
  onMarkSent,
  onSkip,
  onOutcome,
  onPreview,
  onCreateTemplate,
  onEditTemplate,
}: Props) {
  const stat = (n: number | undefined) => n ?? (loading ? "…" : "—");
  const failed = loadError && !kpis;

  return (
    <div className="rb-mobile-module flex flex-col gap-3 text-[#321d29] lg:hidden">
      <header>
        <h1>WhatsApp</h1>
        <p className="mt-1 text-xs text-[#735b68]">
          {orgName || "Votre institut"}
          {!canSend && " · Lecture seule"}
        </p>
        {canEditTemplates && tab === "Modèles" && (
          <button type="button" onClick={onCreateTemplate} aria-haspopup="dialog" className="rb-mobile-fab">
            <Plus aria-hidden />
            <span className="sr-only">Nouveau modèle</span>
          </button>
        )}
      </header>

      <section className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md">
        <p className="px-1">
          <span className="block text-[11px] font-medium">À envoyer aujourd’hui</span>
          <strong className="block text-2xl tabular-nums">{stat(kpis?.pendingToday)}</strong>
        </p>
        <dl className="mt-2 grid grid-cols-3 gap-1 text-center">
          {(
            [
              ["Envoyés", kpis?.sentToday],
              ["Confirmées", kpis?.confirmationsRecorded],
              ["Annulées", kpis?.cancellationsRecorded],
            ] as const
          ).map(([label, n]) => (
            <div key={label} className="flex min-w-0 flex-col-reverse rounded-xl bg-white/10 py-2">
              <dt className="text-[11px] font-medium">{label}</dt>
              <dd className="text-xl font-bold tabular-nums">{stat(n)}</dd>
            </div>
          ))}
        </dl>
        <details className="mt-2 border-t border-white/20 text-sm">
          <summary className="min-h-11 cursor-pointer pt-3 font-semibold">Bilan</summary>
          <div className="space-y-1 pb-2 text-rose-50">
            <p>
              Relances · <strong>{stat(kpis?.followUpsRecorded)}</strong>
            </p>
            <p className="text-xs text-rose-100">Envois marqués à la main ; réponses saisies par le personnel.</p>
            <p className="text-xs text-rose-100">
              Ouvrez le message préparé dans WhatsApp, puis envoyez-le depuis la conversation.
            </p>
          </div>
        </details>
      </section>

      <div
        className="grid gap-1 rounded-2xl bg-white p-1"
        style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
        role="group"
        aria-label="Sections WhatsApp"
      >
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tab === t}
            onClick={() => onTab(t)}
            className="min-h-11 min-w-0 rounded-xl px-0.5 text-[13px] font-semibold leading-tight text-[#765E6B] aria-pressed:bg-[#641331] aria-pressed:text-white"
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "Générer IA" ? null : loading ? (
        <p role="status">Chargement…</p>
      ) : failed ? (
        <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm">
          <p>Impossible de charger WhatsApp.</p>
          <button type="button" onClick={onRetry} className={cn(action, "mt-3 flex-none px-4")}>
            Réessayer
          </button>
        </div>
      ) : tab === "Modèles" ? (
        <section className="space-y-3">
          {!templates.length && (
            <p className="rounded-2xl bg-white p-5 text-center text-sm">
              Aucun modèle pour le moment. Créez-en un avec le bouton +.
            </p>
          )}
          {templates.map((tpl) => (
            <article key={tpl.id} className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]">
              <span className={cn("inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold", typeChipClass(tpl.type))}>
                {WHATSAPP_TASK_TYPE_LABEL[tpl.type]}
                {tpl.isDefault ? " · défaut" : ""}
              </span>
              <strong className="mt-1 block text-base leading-snug">{tpl.name}</strong>
              <p className="mt-2 whitespace-pre-wrap rounded-xl bg-[#FFF0F6] p-3 text-sm text-[#594650]">{tpl.body}</p>
              <button type="button" onClick={() => onEditTemplate(tpl)} aria-haspopup="dialog" className={cn(action, "rb-btn-accent mt-2 w-full flex-none")}>
                Modifier
              </button>
            </article>
          ))}
        </section>
      ) : (
        <section className="space-y-3">
          {!tasks.length && (
            <p className="rounded-2xl bg-white p-5 text-center text-sm">
              {view === "pending" ? "Aucun message à envoyer pour le moment." : "Aucun message envoyé récemment."}
            </p>
          )}
          {tasks.map((task) => {
            const href = whatsappHref(task.phoneSnapshot, task.customerName, task.messageSnapshot);
            const pending = task.status === "PENDING";
            return (
              <article key={task.id} className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]">
                <p className="flex flex-wrap items-center justify-between gap-2">
                  <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", typeChipClass(task.type))}>
                    {WHATSAPP_TASK_TYPE_LABEL[task.type]}
                    {task.attributionSource === "ai_marketing" ? " · IA" : ""}
                  </span>
                  <span className="text-xs text-[#725d68]">
                    {task.status === "SENT" && task.sentAt
                      ? `Envoyé ${new Date(task.sentAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`
                      : "À envoyer"}
                  </span>
                </p>
                <strong className="mt-2 block text-base leading-snug">{task.customerName}</strong>
                {task.appointmentStartAt && (
                  <p className="text-xs text-[#725d68]">
                    {formatAppointmentWhen(task.appointmentStartAt)}
                    {task.serviceName ? ` · ${task.serviceName}` : ""}
                    {task.serviceName && task.servicePrice != null ? ` — ${formatMad(task.servicePrice)}` : ""}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => onPreview(task)}
                  aria-haspopup="dialog"
                  className="mt-2 block w-full rounded-xl bg-[#FFF0F6] p-3 text-left text-sm text-[#594650]"
                >
                  <span className="line-clamp-3">{task.messageSnapshot}</span>
                  <span className="mt-1 block text-xs font-semibold text-[#641331]">Prévisualiser</span>
                </button>
                {task.staffOutcome && (
                  <p className="mt-2 text-xs text-[#725d68]">Réponse enregistrée : {WHATSAPP_OUTCOME_LABEL[task.staffOutcome]}</p>
                )}
                {canSend && pending && (
                  <>
                    {href && (
                      <a href={href} target="_blank" rel="noreferrer" className={cn(action, "mt-3 w-full flex-none bg-emerald-600 text-white")}>
                        <MessageCircle size={16} aria-hidden />
                        Ouvrir WhatsApp
                      </a>
                    )}
                    <div className="mt-2 flex gap-2 [overflow-wrap:normal]">
                      <button type="button" disabled={submitting} onClick={() => onMarkSent(task)} className={action}>
                        Marquer envoyé
                      </button>
                      <button type="button" disabled={submitting} onClick={() => onSkip(task.id)} className={action}>
                        Ignorer
                      </button>
                    </div>
                  </>
                )}
                {canSend && task.status === "SENT" && !task.staffOutcome && (
                  <div className="mt-3 flex gap-2 [overflow-wrap:normal]" role="group" aria-label="Enregistrer la réponse">
                    {OUTCOMES.map(([outcome, label]) => (
                      <button key={outcome} type="button" disabled={submitting} onClick={() => onOutcome(task.id, outcome)} className={action}>
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                <Link href={`/customers/${task.customerId}`} className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-[#641331] underline">
                  Voir cliente
                </Link>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}

const action =
  "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl bg-[#f8ebf1] px-1 text-center text-[13px] font-semibold text-[#641331] disabled:opacity-50";
