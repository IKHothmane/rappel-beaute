"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ArrowUpRight, ChevronRight, Plus, Receipt, Search, SlidersHorizontal } from "lucide-react";
import { ExpenseFilters } from "@/components/expenses/expense-toolbar";
import {
  type ExpensePeriod,
  type ExpenseTab,
  categoryBarClass,
  categoryChipClass,
  expenseShortId,
  expenseStatusChip,
  formatExpenseDate,
  formatExpenseTime,
  periodLabel,
} from "@/components/expenses/expense-helpers";
import { PremiumSidePanel } from "@/components/ui/premium-side-panel";
import { cn } from "@/lib/utils";
import { EXPENSE_CATEGORY_LABEL, formatMad } from "@/modules/expenses/service";
import type { ExpenseKpis, ExpenseListItem } from "@/types/expense";
import { PAYMENT_METHOD_LABEL, type PaymentMethod } from "@/types/finance";

type Props = {
  orgName: string;
  kpis: ExpenseKpis | null;
  search: string;
  onSearch: (v: string) => void;
  tab: ExpenseTab;
  onTab: (t: ExpenseTab) => void;
  tabCounts: { recorded: number; voided: number };
  period: ExpensePeriod;
  onPeriod: (p: ExpensePeriod) => void;
  category: string;
  onCategory: (c: string) => void;
  method: PaymentMethod | "";
  onMethod: (m: PaymentMethod | "") => void;
  canCreate: boolean;
  canCash: boolean;
  canPurchases: boolean;
  loading: boolean;
  loadError: boolean;
  onRetry: () => void;
  /** Vrai s'il reste des écritures à charger : les compteurs sont alors des minimums. */
  hasMore: boolean;
  loadingMore: boolean;
  onMore: () => void;
  onReset: () => void;
  rows: ExpenseListItem[];
  onNew: () => void;
  onEdit: (e: ExpenseListItem) => void;
  onVoid: (e: ExpenseListItem) => void;
  canEdit: boolean;
  canArchive: boolean;
  categories: { value: string; label: string }[];
};

export function ExpensesMobile({
  orgName,
  kpis,
  search,
  onSearch,
  tab,
  onTab,
  tabCounts,
  period,
  onPeriod,
  category,
  onCategory,
  method,
  onMethod,
  canCreate,
  canCash,
  canPurchases,
  loading,
  loadError,
  onRetry,
  hasMore,
  loadingMore,
  onMore,
  onReset,
  rows,
  onNew,
  onEdit,
  onVoid,
  canEdit,
  canArchive,
  categories,
}: Props) {
  const [opened, setOpened] = useState<ExpenseListItem | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const month = kpis?.monthTotal ?? 0;
  const mix = kpis?.byCategory ?? [];
  const filterCount = (period !== "month" ? 1 : 0) + (category ? 1 : 0) + (method ? 1 : 0);
  const filtered = Boolean(search) || filterCount > 0 || tab === "void";
  const count = (n: number) => (loading ? "…" : loadError ? "—" : `${n}${hasMore ? "+" : ""}`);
  const money = (value: number | undefined) => (value === undefined ? "—" : formatMad(value));
  const open = opened ? (rows.find((row) => row.id === opened.id) ?? opened) : null;

  return (
    <div className="rb-mobile-module flex flex-col gap-3 text-[#321d29] lg:hidden">
      <header>
        <h1>Dépenses</h1>
        <p className="mt-1 text-xs text-[#735b68]">
          {orgName || "Votre institut"}
          {!canCreate && " · Lecture seule"}
        </p>
        {canCreate && (
          <button type="button" onClick={onNew} aria-haspopup="dialog" className="rb-mobile-fab">
            <Plus aria-hidden />
            <span className="sr-only">Nouvelle dépense</span>
          </button>
        )}
      </header>

      <section className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md">
        <div className="flex flex-wrap items-end justify-between gap-x-3 px-1">
          <p>
            <span className="block text-[11px] font-medium">Ce mois</span>
            <strong className="block text-2xl tabular-nums">{money(kpis?.monthTotal)}</strong>
          </p>
          {kpis && (
            <p className="pb-1 text-xs text-rose-100">
              {kpis.monthCount} écriture{kpis.monthCount > 1 ? "s" : ""}
            </p>
          )}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1" role="group" aria-label="Filtrer par statut">
          {(
            [
              ["recorded", "Engagées", tabCounts.recorded],
              ["void", "Annulées", tabCounts.voided],
            ] as const
          ).map(([id, label, n]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => onTab(id)}
              className="min-h-11 min-w-0 rounded-xl py-2 text-center aria-pressed:bg-white/15 aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-white/30"
            >
              <strong className="block text-xl tabular-nums">{count(n)}</strong>
              <span className="block text-[11px] font-medium">{label}</span>
            </button>
          ))}
        </div>
        <details className="mt-2 border-t border-white/20 text-sm">
          <summary className="min-h-11 cursor-pointer pt-3 font-semibold">Bilan</summary>
          <div className="space-y-1 pb-2 text-rose-50">
            <p>
              Aujourd’hui · <strong>{money(kpis?.todayTotal)}</strong>
              {kpis ? ` (${kpis.todayCount})` : ""}
            </p>
            {kpis?.todayLabels?.length ? <p className="text-xs text-rose-100">{kpis.todayLabels.join(" · ")}</p> : null}
            <p>
              Mois précédent · <strong>{money(kpis?.prevMonthTotal)}</strong>
            </p>
            <p>
              Évolution ·{" "}
              <strong>
                {kpis?.evolutionPct == null ? "—" : `${kpis.evolutionPct > 0 ? "+" : ""}${kpis.evolutionPct} %`}
              </strong>
            </p>
            <p>
              Annulées ce mois · <strong>{money(kpis?.voidMonthTotal)}</strong>
              {kpis ? ` (${kpis.voidMonthCount})` : ""}
            </p>
            {mix.length > 0 && (
              <div className="space-y-2 pt-2">
                <p className="font-semibold">Catégories du mois</p>
                {mix.map((m) => {
                  const pct = month > 0 ? Math.round((m.amount / month) * 100) : 0;
                  return (
                    <div key={m.category}>
                      <p className="flex flex-wrap justify-between gap-x-3 text-xs">
                        <span>{EXPENSE_CATEGORY_LABEL[m.category]}</span>
                        <strong className="whitespace-nowrap">
                          {pct} % · {formatMad(m.amount)}
                        </strong>
                      </p>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/20">
                        <div className={cn("h-full rounded-full", categoryBarClass(m.category))} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="pt-1 text-xs text-rose-100">
              Une dépense annulée reste au registre. Les dépenses ne changent pas le solde de caisse.
            </p>
          </div>
        </details>
      </section>

      <div className="flex gap-2">
        <label className="relative block min-w-0 flex-1">
          <Search size={18} className="absolute left-3 top-3.5 text-[#795c6c]" aria-hidden />
          <input
            type="search"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            aria-label="Rechercher un motif, un fournisseur ou une référence"
            placeholder="Motif, fournisseur"
            className="h-11 w-full rounded-xl bg-white pl-9 pr-2 text-base"
          />
        </label>
        <button
          type="button"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((value) => !value)}
          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-white px-3 text-sm font-semibold text-[#641331]"
        >
          <SlidersHorizontal size={16} aria-hidden />
          Filtres{filterCount ? ` (${filterCount})` : ""}
        </button>
      </div>

      {filtersOpen && (
        <div className="rounded-2xl bg-white p-3 [&_button]:min-h-11">
          <ExpenseFilters
            period={period}
            onPeriod={onPeriod}
            category={category}
            onCategory={onCategory}
            method={method}
            onMethod={onMethod}
            categories={categories}
          />
        </div>
      )}

      <div>
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
          <h2 className="text-lg font-bold" aria-live="polite">
            Registre {!loading && !loadError && <span className="text-sm font-medium text-[#725d68]">({count(rows.length)})</span>}
          </h2>
          <div className="flex items-center gap-3">
            {filtered && (
              <button type="button" onClick={onReset} className="min-h-11 text-sm font-semibold text-[#641331] underline">
                Réinitialiser
              </button>
            )}
            {canCash && (
              <Link href="/cash-register/" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[#641331]">
                Caisse
                <ArrowUpRight size={15} aria-hidden />
              </Link>
            )}
            {canPurchases && (
              <Link href="/purchases/" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[#641331]">
                Achats
                <ArrowUpRight size={15} aria-hidden />
              </Link>
            )}
          </div>
        </div>
        <p className="text-xs text-[#725d68]">{periodLabel(period)}</p>
      </div>

      <section className="space-y-3">
        {loading ? (
          <p role="status">Chargement…</p>
        ) : loadError ? (
          <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm">
            <p>Impossible de charger les dépenses.</p>
            <button type="button" onClick={onRetry} className={cn(action, "mt-3 flex-none px-4")}>
              Réessayer
            </button>
          </div>
        ) : !rows.length ? (
          <p className="rounded-2xl bg-white p-5 text-center text-sm">
            {hasMore
              ? "Aucune dépense ici dans les écritures chargées. Affichez la suite."
              : filtered
                ? "Aucune dépense ne correspond à ces filtres."
                : canCreate
                  ? "Aucune dépense ce mois. Ajoutez-en une avec le bouton +."
                  : "Aucune dépense ce mois."}
          </p>
        ) : (
          rows.map((e) => {
            const chip = expenseStatusChip(e.status);
            const recorded = e.status === "RECORDED";
            return (
              <article key={e.id} className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]">
                <button type="button" aria-haspopup="dialog" onClick={() => setOpened(e)} className="flex w-full items-start gap-3 text-left">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#f9ecf2] text-[#781842]">
                    <Receipt size={20} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1">
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", categoryChipClass(e.category))}>
                        {EXPENSE_CATEGORY_LABEL[e.category]}
                      </span>
                      {!recorded && (
                        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", chip.className)}>{chip.label}</span>
                      )}
                    </span>
                    <strong className="mt-1 block text-base leading-snug">
                      {e.description ?? EXPENSE_CATEGORY_LABEL[e.category]}
                    </strong>
                    <span className="block text-xs text-[#725d68]">
                      {e.supplierName ? `${e.supplierName} · ` : ""}
                      {PAYMENT_METHOD_LABEL[e.paymentMethod]} · {formatExpenseDate(e.expenseDate)}
                    </span>
                  </span>
                  <ChevronRight size={18} className="mt-1 shrink-0 text-[#a98b99]" aria-hidden />
                </button>
                <p className={cn("mt-2 text-right text-lg font-bold tabular-nums", recorded ? "text-[#641331]" : "text-[#725d68] line-through")}>
                  {formatMad(e.amount)}
                </p>
                <div className="mt-2 flex gap-2 [overflow-wrap:normal]">
                  <button type="button" onClick={() => setOpened(e)} className={action}>
                    Détails
                  </button>
                  {canEdit && recorded && (
                    <button type="button" onClick={() => onEdit(e)} className={cn(action, "rb-btn-accent")}>
                      Modifier
                    </button>
                  )}
                  {canArchive && recorded && (
                    <button type="button" onClick={() => onVoid(e)} className={cn(action, "bg-red-50 text-red-800")}>
                      Annuler
                    </button>
                  )}
                </div>
              </article>
            );
          })
        )}
        {!loading && !loadError && hasMore && (
          <button type="button" onClick={onMore} disabled={loadingMore} className={cn(action, "w-full flex-none disabled:opacity-50")}>
            {loadingMore ? "Chargement…" : "Afficher plus"}
          </button>
        )}
      </section>

      <PremiumSidePanel open={!!open} onClose={() => setOpened(null)} title="Fiche dépense" size="md">
        {open && (
          <div className="space-y-4 text-sm">
            <div>
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-bold text-[#781842]">{expenseShortId(open.id)}</span>
                <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", expenseStatusChip(open.status).className)}>
                  {expenseStatusChip(open.status).label}
                </span>
              </p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-[#641331]">{formatMad(open.amount)}</p>
              <p className="mt-1 font-semibold">{open.description ?? EXPENSE_CATEGORY_LABEL[open.category]}</p>
            </div>
            <dl className="space-y-2 rounded-2xl bg-[#FFF0F6] p-3">
              <Row label="Catégorie" value={EXPENSE_CATEGORY_LABEL[open.category]} />
              <Row label="Fournisseur" value={open.supplierName ?? "—"} />
              <Row label="Règlement" value={PAYMENT_METHOD_LABEL[open.paymentMethod]} />
              <Row label="Date" value={formatExpenseDate(open.expenseDate)} />
              <Row label="Saisie" value={`${formatExpenseDate(open.createdAt)} à ${formatExpenseTime(open.createdAt)}`} />
              <Row label="Auteur" value={open.createdByName ?? "—"} />
            </dl>
            {open.category === "PRODUCT_PURCHASE" && (
              <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
                Les achats de stock passent par Achats, pas par cette charge, pour éviter le double-comptage.
              </p>
            )}
            {open.status === "RECORDED" && (canEdit || canArchive) && (
              <div className="flex gap-2">
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpened(null);
                      onEdit(open);
                    }}
                    className={cn(action, "rb-btn-accent")}
                  >
                    Modifier
                  </button>
                )}
                {canArchive && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpened(null);
                      onVoid(open);
                    }}
                    className={cn(action, "bg-red-50 text-red-800")}
                  >
                    Annuler la dépense
                  </button>
                )}
              </div>
            )}
            <Link href={`/expenses/${open.id}/`} className={cn(action, "w-full flex-none")}>
              Fiche complète
            </Link>
          </div>
        )}
      </PremiumSidePanel>
    </div>
  );
}

const action =
  "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl bg-[#f8ebf1] px-1 text-center text-[13px] font-semibold text-[#641331]";

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-[#725d68]">{label}</dt>
      <dd className="min-w-0 text-right font-semibold">{value}</dd>
    </div>
  );
}
