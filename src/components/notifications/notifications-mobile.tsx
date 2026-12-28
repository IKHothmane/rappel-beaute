"use client";

import { CheckCheck, RefreshCw, Search } from "lucide-react";
import {
  STATUS_FILTERS,
  formatClock,
  iconTone,
  primaryActionLabel,
  typeIcon,
  type NotificationsViewModel,
} from "@/components/notifications/notifications-helpers";
import { formatRelativeTime } from "@/modules/notifications/service";
import { NOTIFICATION_TYPE_LABEL } from "@/types/notifications";
import { cn } from "@/lib/utils";

export function NotificationsMobile({ vm }: { vm: NotificationsViewModel }) {
  const failed = Boolean(vm.loadError) && !vm.loading && !vm.items.length;
  // « … » seulement au premier chargement : un changement de filtre recharge sans effacer les compteurs
  const pending = vm.loading && !vm.counters.total;
  const stat = (n: number) => (pending ? "…" : failed ? "—" : n);
  const filtered = Boolean(vm.search.trim()) || vm.status !== "all" || Boolean(vm.category);
  const listed = vm.groups.reduce((total, group) => total + group.items.length, 0);

  function reset() {
    vm.onSearch("");
    vm.onCategory(null);
    vm.onStatus("all");
  }

  return (
    <div className="rb-mobile-module rb-notifications-mobile flex flex-col gap-3 pb-4 text-[#321d29] lg:hidden">
      <section className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md">
        <p className="px-1">
          <span className="block text-[11px] font-medium">Non lues</span>
          <strong className="block text-2xl tabular-nums">{stat(vm.counters.unread)}</strong>
        </p>
        <dl className="mt-2 grid grid-cols-3 gap-1 text-center">
          {(
            [
              ["Urgentes", vm.counters.urgent],
              ["Importantes", vm.counters.important],
              ["Infos", vm.counters.info],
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
              Traitées aujourd’hui · <strong>{stat(vm.counters.resolvedToday)}</strong>
            </p>
            <p className="text-xs text-rose-100">Urgentes, importantes et infos : non lues parmi les 100 dernières alertes.</p>
          </div>
        </details>
      </section>

      <label className="relative block">
        <Search size={18} className="absolute left-3 top-3.5 text-[#795c6c]" aria-hidden />
        <input
          type="search"
          value={vm.search}
          onChange={(e) => vm.onSearch(e.target.value)}
          aria-label="Rechercher une alerte"
          placeholder="Stock, paiement, avis, cliente"
          className="h-11 w-full rounded-xl bg-white pl-9 pr-2 text-base"
        />
      </label>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrer les notifications">
        {STATUS_FILTERS.map((f) => {
          const active = vm.status === f.value && !vm.category;
          return (
            <button
              key={f.value}
              type="button"
              aria-pressed={active}
              onClick={() => {
                vm.onCategory(null);
                vm.onStatus(f.value);
              }}
              className={cn(
                "min-h-11 flex-auto rounded-xl px-3 text-[13px] font-semibold",
                active ? "bg-[#641331] text-white" : "bg-white text-[#765E6B]",
              )}
            >
              {f.label}
              {!pending && !failed && <span className="tabular-nums"> ({vm.statusCounts[f.value]})</span>}
            </button>
          );
        })}
      </div>

      <div className="flex gap-2">
        <button type="button" onClick={vm.onReadAll} disabled={vm.counters.unread === 0} className={cn(action, "disabled:opacity-50")}>
          <CheckCheck size={16} aria-hidden />
          Tout marquer comme lu
        </button>
        <button type="button" onClick={vm.onRefresh} className={cn(action, "flex-none px-3")}>
          <RefreshCw size={16} aria-hidden />
          <span className="sr-only">Actualiser</span>
        </button>
      </div>

      {failed ? (
        <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm">
          <p>Impossible de charger les notifications.</p>
          <button type="button" onClick={vm.onRefresh} className={cn(action, "mt-3 flex-none px-4")}>
            Réessayer
          </button>
        </div>
      ) : (
        <>
          {!vm.search.trim() && vm.urgentItems.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-lg font-bold">
                Urgences <span className="text-sm font-medium text-[#725d68]">({vm.counters.urgent})</span>
              </h2>
              {vm.counters.urgent > vm.urgentItems.length && (
                <p className="text-xs text-[#725d68]">
                  Les {vm.urgentItems.length} plus récentes sont affichées ; « Urgentes » montre les autres.
                </p>
              )}
              {vm.urgentItems.map((item) => {
                const Icon = typeIcon(item.type);
                return (
                  <article key={item.id} className="rounded-2xl border border-[#e8b4c6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]">
                    <p className="flex flex-wrap items-center justify-between gap-x-2 text-[11px] font-bold">
                      <span className="uppercase tracking-wide text-[#981C52]">{NOTIFICATION_TYPE_LABEL[item.type]}</span>
                      <span className="font-medium text-[#725d68]">{formatRelativeTime(item.createdAt)}</span>
                    </p>
                    <h3 className="mt-1 flex items-start gap-2 text-base font-semibold leading-snug">
                      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-[#981C52]" aria-hidden />
                      <span className="min-w-0">{item.title}</span>
                    </h3>
                    <p className="mt-1 text-[13px] text-[#725d68]">{item.message}</p>
                    <div className="mt-3 flex gap-2 [overflow-wrap:normal]">
                      <button type="button" onClick={() => vm.onOpen(item)} className={cn(action, "rb-btn-accent bg-[#641331] text-white")}>
                        {primaryActionLabel(item)}
                      </button>
                      <button type="button" onClick={() => vm.onMarkRead(item)} className={action}>
                        Marquer lu
                      </button>
                    </div>
                  </article>
                );
              })}
            </section>
          )}

          <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
            <h2 className="text-lg font-bold" aria-live="polite">
              Toutes les alertes {!vm.loading && <span className="text-sm font-medium text-[#725d68]">({listed})</span>}
            </h2>
            {filtered && (
              <button type="button" onClick={reset} className="min-h-11 text-sm font-semibold text-[#641331] underline">
                Réinitialiser
              </button>
            )}
          </div>

          {vm.loading ? (
            <p role="status">Chargement…</p>
          ) : !vm.groups.length ? (
            <p className="rounded-2xl bg-white p-5 text-center text-sm">
              {filtered ? "Aucune notification pour ce filtre." : "Aucune notification."}
            </p>
          ) : (
            vm.groups.map((group) => (
              <section key={group.key} className="space-y-2">
                <h3 className="flex items-center justify-between font-bold">
                  <span className="first-letter:uppercase">{group.label}</span>
                  <span className="text-[11px] font-semibold text-[#725d68]">
                    {group.items.length} alerte{group.items.length > 1 ? "s" : ""}
                  </span>
                </h3>
                {group.items.map((item) => {
                  const Icon = typeIcon(item.type);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => vm.onOpen(item)}
                      className={cn(
                        "flex w-full items-start gap-3 rounded-2xl border bg-white p-3 text-left shadow-sm [overflow-wrap:anywhere]",
                        item.readAt ? "border-[#efdee6] opacity-80" : "border-[#d99ab3]",
                      )}
                    >
                      <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-full", iconTone(item.severity))}>
                        <Icon className="h-5 w-5" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-2">
                          <strong className="min-w-0 text-sm leading-snug">{item.title}</strong>
                          <span className="shrink-0 text-[11px] text-[#725d68]">{formatClock(item.createdAt)}</span>
                        </span>
                        <span className="line-clamp-2 block text-[13px] text-[#725d68]">{item.message}</span>
                        {!item.readAt && <span className="mt-0.5 block text-[11px] font-bold text-[#981C52]">Non lue</span>}
                      </span>
                    </button>
                  );
                })}
              </section>
            ))
          )}
        </>
      )}
    </div>
  );
}

const action =
  "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#f8ebf1] px-1 text-center text-[13px] font-semibold text-[#641331]";
