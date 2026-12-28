"use client";

import { useState } from "react";
import Link from "next/link";
import { Bug, Plus, Search, Send } from "lucide-react";
import {
  SUPPORT_CATEGORY_LABEL,
  SUPPORT_PRIORITY_LABEL,
  SUPPORT_STATUS_LABEL,
  TICKET_FILTERS,
  formatClock,
  priorityTone,
  relativeTime,
  statusTone,
  ticketRef,
  type SupportViewModel,
  type TicketFilter,
} from "@/components/support/support-helpers";
import { PremiumSidePanel } from "@/components/ui/premium-side-panel";
import { cn } from "@/lib/utils";

export function SupportMobile({ vm }: { vm: SupportViewModel }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = openId && vm.selectedId === openId ? (vm.items.find((t) => t.id === openId) ?? null) : null;
  const messages = vm.messages.filter((m) => m.ticketId === openId);
  const failed = Boolean(vm.loadError) && !vm.loading && !vm.items.length;
  const pending = vm.loading && !vm.items.length;
  const stat = (n: number) => (pending ? "…" : failed ? "—" : n);
  const counts: Record<TicketFilter, number> = {
    all: vm.counters.total,
    active: vm.counters.active,
    urgent: vm.items.filter((t) => t.priority === "URGENT").length,
    open: vm.counters.open,
    waiting: vm.counters.waiting,
    resolved: vm.counters.resolved,
  };

  function open(id: string) {
    // Un brouillon ne doit pas partir dans un autre dossier que celui où il a été tapé.
    if (vm.selectedId !== id) vm.onReplyChange("");
    setOpenId(id);
    vm.onSelect(id);
  }

  function close() {
    setOpenId(null);
    vm.onSelect("");
  }

  return (
    <div className="rb-mobile-module flex flex-col gap-3 pb-4 text-[#321d29] lg:hidden">
      <header className="min-w-0">
        <h1 className="font-semibold">Aide &amp; Support</h1>
        <p className="mt-1 text-sm text-[#725d68] [overflow-wrap:anywhere]">
          {vm.orgName}
          {!vm.canWrite && " · Lecture seule"}
        </p>
        {vm.canWrite && (
          <button type="button" onClick={() => vm.onOpenModal("ticket")} aria-haspopup="dialog" className="rb-mobile-fab">
            <Plus size={18} aria-hidden />
            <span className="sr-only">Nouveau ticket</span>
          </button>
        )}
      </header>

      <section className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md">
        <p className="px-1">
          <span className="block text-[11px] font-medium">Tickets ouverts</span>
          <strong className="block text-2xl tabular-nums">{stat(vm.counters.open)}</strong>
        </p>
        <dl className="mt-2 grid grid-cols-3 gap-1 text-center">
          {(
            [
              ["En attente", vm.counters.waiting],
              ["Résolus", vm.counters.resolved],
              ["Total", vm.counters.total],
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
              Urgents ouverts · <strong>{stat(vm.counters.urgentOpen)}</strong>
            </p>
            <p>
              Créés ce mois · <strong>{stat(vm.counters.thisMonth)}</strong>
            </p>
          </div>
        </details>
      </section>

      {vm.canWrite && (
        <button type="button" onClick={() => vm.onOpenModal("bug")} aria-haspopup="dialog" className={cn(action, "rb-btn-accent w-full flex-none")}>
          <Bug size={16} aria-hidden />
          Signaler un bug
        </button>
      )}

      <label className="relative block">
        <Search size={18} className="absolute left-3 top-3.5 text-[#795c6c]" aria-hidden />
        <input
          type="search"
          value={vm.search}
          onChange={(e) => vm.onSearch(e.target.value)}
          aria-label="Rechercher un ticket"
          placeholder="N° #RB, sujet, mot-clé"
          className="h-11 w-full rounded-xl bg-white pl-9 pr-2 text-base"
        />
      </label>

      <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Filtrer les tickets">
        {TICKET_FILTERS.map((f) => {
          const active = vm.filter === f.value;
          return (
            <button
              key={f.value}
              type="button"
              aria-pressed={active}
              onClick={() => vm.onFilter(f.value)}
              className={cn(
                "min-h-11 rounded-xl px-1 text-[13px] font-semibold",
                active ? "bg-[#641331] text-white" : "bg-white text-[#765E6B]",
              )}
            >
              {f.label}
              {!pending && !failed && <span className="tabular-nums"> ({counts[f.value]})</span>}
            </button>
          );
        })}
      </div>

      {failed ? (
        <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm">
          <p>Impossible de charger les demandes.</p>
          <button type="button" onClick={vm.onRefresh} className={cn(action, "mt-3 flex-none px-4")}>
            Réessayer
          </button>
        </div>
      ) : pending ? (
        <p role="status">Chargement…</p>
      ) : (
        <>
          <h2 className="text-lg font-bold" aria-live="polite">
            Dossiers <span className="text-sm font-medium text-[#725d68]">({vm.filtered.length})</span>
          </h2>
          {!vm.filtered.length ? (
            <p className="rounded-2xl bg-white p-5 text-center text-sm">
              {vm.items.length ? "Aucun ticket pour ce filtre." : "Aucun ticket."}
            </p>
          ) : (
            vm.filtered.map((t) => (
              <article key={t.id} className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]">
                <p className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                  <span>{ticketRef(t)}</span>
                  <span className={cn("rounded-full px-2 py-0.5", priorityTone(t.priority))}>
                    {SUPPORT_PRIORITY_LABEL[t.priority] ?? t.priority}
                  </span>
                  <span className={cn("rounded-full px-2 py-0.5", statusTone(t.status))}>{SUPPORT_STATUS_LABEL[t.status]}</span>
                  <span className="ml-auto font-medium text-[#725d68]">{relativeTime(t.lastMessageAt ?? t.updatedAt)}</span>
                </p>
                <h3 className="mt-1.5 text-base font-semibold leading-snug">{t.subject}</h3>
                {t.lastMessagePreview ? <p className="mt-1 line-clamp-2 text-[13px] text-[#725d68]">{t.lastMessagePreview}</p> : null}
                <p className="mt-1 text-[11px] text-[#725d68]">
                  {SUPPORT_CATEGORY_LABEL[t.category]}
                  {t.lastSenderType === "PLATFORM" && t.status !== "CLOSED" && t.status !== "RESOLVED" && (
                    <strong className="text-[#981C52]"> · Réponse du support</strong>
                  )}
                </p>
                <div className="mt-3 flex gap-2 [overflow-wrap:normal]">
                  <button type="button" onClick={() => open(t.id)} aria-haspopup="dialog" className={action}>
                    Conversation
                  </button>
                  <Link href={`/support/${t.id}/`} className={action}>
                    Voir le dossier
                  </Link>
                </div>
              </article>
            ))
          )}
        </>
      )}

      <PremiumSidePanel
        open={Boolean(opened)}
        onClose={close}
        title={opened ? `Dossier ${ticketRef(opened)}` : "Dossier"}
        description={opened?.subject}
        footer={
          opened && vm.canWrite && opened.status !== "CLOSED" ? (
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                vm.onSendReply();
              }}
            >
              <textarea
                value={vm.reply}
                onChange={(e) => vm.onReplyChange(e.target.value)}
                rows={2}
                maxLength={5000}
                aria-label="Réponse au support"
                placeholder="Écrire une réponse…"
                className="min-w-0 flex-1 resize-none rounded-xl border border-[#efdee6] bg-white p-2 text-base"
              />
              <button
                type="submit"
                disabled={vm.sending || !vm.reply.trim()}
                aria-label="Envoyer"
                className="rb-btn-accent grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#641331] text-white disabled:opacity-40"
              >
                <Send size={18} aria-hidden />
              </button>
            </form>
          ) : undefined
        }
      >
        {opened ? (
          <div className="space-y-3 text-[#321d29]">
            <p className="text-[13px] text-[#725d68]">
              {SUPPORT_STATUS_LABEL[opened.status]} · {SUPPORT_PRIORITY_LABEL[opened.priority] ?? opened.priority} ·{" "}
              {SUPPORT_CATEGORY_LABEL[opened.category]} · ouvert le {new Date(opened.createdAt).toLocaleDateString("fr-MA")}
            </p>
            {vm.messagesLoading ? (
              <p role="status" className="text-sm">
                Chargement des messages…
              </p>
            ) : !messages.length ? (
              <p className="text-sm">Conversation indisponible. Fermez puis rouvrez ce dossier.</p>
            ) : (
              messages.map((m) => {
                const mine = m.senderType === "INSTITUT";
                return (
                  <div key={m.id} className={cn("rounded-2xl p-3 [overflow-wrap:anywhere]", mine ? "bg-[#FFF7FB]" : "ml-4 bg-[#f8ebf1]")}>
                    <p className="flex justify-between gap-2 text-[11px] font-bold">
                      <span>{m.senderName ?? (mine ? "Vous" : "Support")}</span>
                      <span className="shrink-0 font-medium text-[#725d68]">
                        {new Date(m.createdAt).toLocaleDateString("fr-MA")} {formatClock(m.createdAt)}
                      </span>
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm">{m.message}</p>
                  </div>
                );
              })
            )}
            {opened.status === "CLOSED" && <p className="text-center text-sm text-[#725d68]">Cette demande est clôturée.</p>}
            <Link href={`/support/${opened.id}/`} className={cn(action, "w-full flex-none")}>
              Voir le dossier
            </Link>
          </div>
        ) : null}
      </PremiumSidePanel>
    </div>
  );
}

const action =
  "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#f8ebf1] px-1 text-center text-[13px] font-semibold text-[#641331]";
