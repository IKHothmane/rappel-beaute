"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, ChevronRight, PackageCheck, Plus, Search, SlidersHorizontal } from "lucide-react";
import { PurchaseDetailView } from "@/components/procurement/purchase-detail-view";
import { PurchaseFilters } from "@/components/procurement/purchase-filters";
import {
  canReceiveStatus,
  formatPurchaseDate,
  purchaseStatusChip,
  purchaseSummaryLine,
} from "@/components/procurement/purchase-helpers";
import { PremiumSidePanel } from "@/components/ui/premium-side-panel";
import { cn } from "@/lib/utils";
import { formatMad, PURCHASE_STATUS_LABEL } from "@/modules/procurement/service";
import type { PurchaseKpis, PurchaseListItem, PurchaseStatus } from "@/types/procurement";

export type PurchasesTab = "orders" | "receipts";

type Props = {
  orgName: string;
  kpis: PurchaseKpis | null;
  canWrite: boolean;
  financeHidden: boolean;
  showSuppliers: boolean;
  insight: string;
  searchInput: string;
  onSearchChange: (value: string) => void;
  tab: PurchasesTab;
  onTab: (t: PurchasesTab) => void;
  status: PurchaseStatus | "";
  onStatus: (s: PurchaseStatus | "") => void;
  supplierId: string;
  onSupplier: (id: string) => void;
  suppliers: { id: string; name: string }[];
  rows: PurchaseListItem[];
  total: number;
  loading: boolean;
  loadError: boolean;
  onRetry: () => void;
  hasMore: boolean;
  loadingMore: boolean;
  onMore: () => void;
  onCreate: () => void;
  onChanged: () => void;
};

export function PurchasesMobile({
  orgName,
  kpis,
  canWrite,
  financeHidden,
  showSuppliers,
  insight,
  searchInput,
  onSearchChange,
  tab,
  onTab,
  status,
  onStatus,
  supplierId,
  onSupplier,
  suppliers,
  rows,
  total,
  loading,
  loadError,
  onRetry,
  hasMore,
  loadingMore,
  onMore,
  onCreate,
  onChanged,
}: Props) {
  // La fiche reste sur la commande ouverte même si elle quitte la liste (réception, envoi, filtre).
  const [opened, setOpened] = useState<{ id: string; edit: boolean } | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeStatus = tab === "orders" ? status : "";
  const filterCount = (activeStatus ? 1 : 0) + (supplierId ? 1 : 0);
  const filtered = Boolean(searchInput) || Boolean(supplierId) || Boolean(activeStatus) || tab === "receipts";
  const tiles = [
    ["Toutes", kpis?.purchaseCount, tab === "orders" && !status, () => show("orders", "")],
    ["Brouillons", kpis?.draftCount, tab === "orders" && status === "DRAFT", () => show("orders", "DRAFT")],
    ["À recevoir", kpis?.awaitingReceiptCount, tab === "receipts", () => show("receipts", "")],
    ["Reçues", kpis?.receivedCount, tab === "orders" && status === "RECEIVED", () => show("orders", "RECEIVED")],
  ] as const;

  function show(nextTab: PurchasesTab, nextStatus: PurchaseStatus | "") {
    onTab(nextTab);
    onStatus(nextStatus);
  }

  function reset() {
    onSearchChange("");
    onSupplier("");
    show("orders", "");
  }

  return (
    <div className="rb-mobile-module flex flex-col gap-3 text-[#321d29] lg:hidden">
      <header>
        <h1>Achats</h1>
        <p className="mt-1 text-xs text-[#735b68]">
          {orgName || "Votre institut"} · commandes et réceptions
          {!canWrite && " · Lecture seule"}
        </p>
        {canWrite && (
          <button type="button" onClick={onCreate} aria-haspopup="dialog" className="rb-mobile-fab">
            <Plus aria-hidden />
            <span className="sr-only">Nouvelle commande</span>
          </button>
        )}
      </header>

      <section className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md">
        <div className="grid grid-cols-4 gap-1" role="group" aria-label="Filtrer les commandes">
          {tiles.map(([label, count, pressed, select]) => (
            <button
              key={label}
              type="button"
              aria-pressed={pressed}
              onClick={select}
              className="min-h-11 min-w-0 rounded-xl py-2 text-center aria-pressed:bg-white/15 aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-white/30"
            >
              <strong className="block text-xl tabular-nums">{count ?? (loading ? "…" : "—")}</strong>
              <span className="block text-[11px] font-medium">{label}</span>
            </button>
          ))}
        </div>
        <details className="mt-2 border-t border-white/20 text-sm">
          <summary className="min-h-11 cursor-pointer pt-3 font-semibold">Bilan</summary>
          <div className="space-y-1 pb-2 text-rose-50">
            {kpis && (
              <p>
                Commandées, pas encore reçues · <strong>{kpis.orderedCount}</strong>
              </p>
            )}
            {/* La synthèse reprend déjà le total des achats du mois. */}
            {kpis && !financeHidden && <p className="text-[13px] leading-relaxed text-rose-100">{insight}</p>}
          </div>
        </details>
      </section>

      <div className="flex gap-2">
        <label className="relative block min-w-0 flex-1">
          <Search size={18} className="absolute left-3 top-3.5 text-[#795c6c]" aria-hidden />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => onSearchChange(e.target.value)}
            aria-label="Rechercher un numéro de commande ou un fournisseur"
            placeholder="N°, fournisseur"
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
          <PurchaseFilters
            status={status}
            onStatus={onStatus}
            supplierId={supplierId}
            onSupplier={onSupplier}
            suppliers={suppliers}
            showStatus={tab === "orders"}
          />
        </div>
      )}

      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
        <h2 className="text-lg font-bold" aria-live="polite">
          Commandes {!loading && !loadError && <span className="text-sm font-medium text-[#725d68]">({total})</span>}
        </h2>
        <div className="flex items-center gap-3">
          {filtered && (
            <button type="button" onClick={reset} className="min-h-11 text-sm font-semibold text-[#641331] underline">
              Réinitialiser
            </button>
          )}
          {showSuppliers && (
            <Link href="/suppliers/" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[#641331]">
              Fournisseurs
              <ArrowUpRight size={15} aria-hidden />
            </Link>
          )}
          <Link href="/stock/" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[#641331]">
            Stock
            <ArrowUpRight size={15} aria-hidden />
          </Link>
        </div>
      </div>

      <section className="space-y-3">
        {loading ? (
          <p role="status">Chargement…</p>
        ) : loadError ? (
          <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm">
            <p>Impossible de charger les commandes.</p>
            <button type="button" onClick={onRetry} className={cn(action, "mt-3 flex-none px-4")}>
              Réessayer
            </button>
          </div>
        ) : !rows.length ? (
          <p className="rounded-2xl bg-white p-5 text-center text-sm">
            {filtered
              ? "Aucune commande ne correspond à ces filtres."
              : canWrite
                ? "Aucune commande pour le moment. Créez la première avec le bouton +."
                : "Aucune commande pour le moment."}
          </p>
        ) : (
          rows.map((p) => {
            const date = formatPurchaseDate(p.createdAt);
            return (
              <article
                key={p.id}
                className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]"
              >
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setOpened({ id: p.id, edit: false })}
                  className="flex w-full items-start gap-3 text-left"
                >
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#f9ecf2] text-[#781842]">
                    <PackageCheck size={20} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", purchaseStatusChip(p.status))}>
                        {PURCHASE_STATUS_LABEL[p.status]}
                      </span>
                      <span className="font-mono text-[11px] text-[#725d68]">{p.number}</span>
                    </span>
                    <strong className="mt-1 block text-base leading-snug">{p.supplierName}</strong>
                    <span className="block text-xs text-[#725d68]">
                      {purchaseSummaryLine(p)}
                      {date ? ` · ${date}` : ""}
                    </span>
                  </span>
                  <ChevronRight size={18} className="mt-1 shrink-0 text-[#a98b99]" aria-hidden />
                </button>
                {!financeHidden && (
                  <p className="mt-2 text-right text-lg font-bold tabular-nums text-[#641331]">{formatMad(p.total)}</p>
                )}
                <div className="mt-2 flex gap-2 [overflow-wrap:normal]">
                  {canWrite && p.status === "DRAFT" && (
                    <button type="button" onClick={() => setOpened({ id: p.id, edit: true })} className={cn(action, "rb-btn-accent")}>
                      Modifier
                    </button>
                  )}
                  {canWrite && canReceiveStatus(p.status) && (
                    <button type="button" onClick={() => setOpened({ id: p.id, edit: false })} className={cn(action, "rb-btn-accent bg-[#641331] text-white")}>
                      Réceptionner
                    </button>
                  )}
                  <button type="button" onClick={() => setOpened({ id: p.id, edit: false })} className={action}>
                    Détails
                  </button>
                </div>
              </article>
            );
          })
        )}
        {!loading && !loadError && hasMore && (
          <button type="button" onClick={onMore} disabled={loadingMore} className={cn(action, "w-full flex-none disabled:opacity-50")}>
            {loadingMore ? "Chargement…" : `Afficher plus (${rows.length} sur ${total})`}
          </button>
        )}
      </section>

      <PremiumSidePanel open={!!opened} onClose={() => setOpened(null)} title="Commande">
        {opened && (
          <PurchaseDetailView
            key={`${opened.id}-${opened.edit}`}
            purchaseId={opened.id}
            embedded
            startInEdit={opened.edit}
            onChanged={onChanged}
          />
        )}
      </PremiumSidePanel>
    </div>
  );
}

const action =
  "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl bg-[#f8ebf1] px-1 text-[13px] font-semibold text-[#641331]";
