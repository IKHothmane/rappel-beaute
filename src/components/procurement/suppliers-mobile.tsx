"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, ChevronRight, MessageCircle, Phone, Plus, Search, ShoppingCart } from "lucide-react";
import { BreakableEmail, SupplierFocusPanel } from "@/components/procurement/supplier-focus-panel";
import {
  supplierInitials,
  supplierWhatsappMessage,
  telHref,
  whatsappHref,
} from "@/components/procurement/supplier-helpers";
import { PremiumSidePanel } from "@/components/ui/premium-side-panel";
import { cn } from "@/lib/utils";
import { formatMad } from "@/modules/procurement/service";
import type { ProductListItem } from "@/types/inventory";
import type { SupplierKpis, SupplierListItem } from "@/types/procurement";

export type StatusFilter = "all" | "active" | "inactive";

type Props = {
  orgName: string;
  kpis: SupplierKpis | null;
  inactiveCount: number;
  canWrite: boolean;
  financeHidden: boolean;
  showPurchases: boolean;
  searchInput: string;
  onSearchChange: (value: string) => void;
  status: StatusFilter;
  onStatus: (s: StatusFilter) => void;
  rows: SupplierListItem[];
  total: number;
  loading: boolean;
  loadError: boolean;
  onRetry: () => void;
  catalog: ProductListItem[];
  onCreate: () => void;
  onEdit: (id: string) => void;
};

export function SuppliersMobile({
  orgName,
  kpis,
  inactiveCount,
  canWrite,
  financeHidden,
  showPurchases,
  searchInput,
  onSearchChange,
  status,
  onStatus,
  rows,
  total,
  loading,
  loadError,
  onRetry,
  catalog,
  onCreate,
  onEdit,
}: Props) {
  // La fiche garde la ligne ouverte même si une recherche ou un filtre la retire de la liste.
  const [opened, setOpened] = useState<SupplierListItem | null>(null);
  const open = opened ? (rows.find((row) => row.id === opened.id) ?? opened) : null;
  const filtered = Boolean(searchInput) || status !== "all";
  const tiles = [
    ["all", "Tous", kpis?.supplierCount],
    ["active", "Actifs", kpis?.activeCount],
    ["inactive", "Archivés", kpis ? inactiveCount : undefined],
  ] as const;

  function reset() {
    onSearchChange("");
    onStatus("all");
  }

  return (
    <div className="rb-mobile-module flex flex-col gap-3 text-[#321d29] lg:hidden">
      <header>
        <h1>Fournisseurs</h1>
        <p className="mt-1 text-xs text-[#735b68]">
          {orgName || "Votre institut"}
          {!canWrite && " · Lecture seule"}
        </p>
        {canWrite && (
          <button type="button" onClick={onCreate} aria-haspopup="dialog" className="rb-mobile-fab">
            <Plus aria-hidden />
            <span className="sr-only">Nouveau fournisseur</span>
          </button>
        )}
      </header>

      <section className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md">
        <div className="grid grid-cols-3 gap-1" role="group" aria-label="Filtrer par statut">
          {tiles.map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              aria-pressed={status === id}
              onClick={() => onStatus(id)}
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
            <p>
              Commandes en cours · <strong>{kpis?.openOrdersCount ?? "—"}</strong>
            </p>
            {!financeHidden && (
              <p>
                Achats du mois · <strong>{kpis ? formatMad(kpis.monthPurchasesTotal) : "—"}</strong>
              </p>
            )}
          </div>
        </details>
      </section>

      <label className="relative block">
        <Search size={18} className="absolute left-3 top-3.5 text-[#795c6c]" aria-hidden />
        <input
          type="search"
          value={searchInput}
          onChange={(e) => onSearchChange(e.target.value)}
          aria-label="Rechercher un fournisseur, un contact ou un téléphone"
          placeholder="Nom, contact, téléphone"
          className="h-11 w-full rounded-xl bg-white pl-9 pr-2 text-base"
        />
      </label>

      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
        <h2 className="text-lg font-bold" aria-live="polite">
          Répertoire {!loading && !loadError && <span className="text-sm font-medium text-[#725d68]">({total})</span>}
        </h2>
        <div className="flex items-center gap-3">
          {filtered && (
            <button type="button" onClick={reset} className="min-h-11 text-sm font-semibold text-[#641331] underline">
              Réinitialiser
            </button>
          )}
          <Link
            href={showPurchases ? "/purchases/" : "/stock/"}
            className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[#641331]"
          >
            {showPurchases ? "Commandes" : "Stock"}
            <ArrowUpRight size={15} aria-hidden />
          </Link>
        </div>
      </div>

      <section className="space-y-3">
        {loading ? (
          <p role="status">Chargement…</p>
        ) : loadError ? (
          <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm">
            <p>Impossible de charger les fournisseurs.</p>
            <button type="button" onClick={onRetry} className={cn(action, "mt-3 flex-none px-4")}>
              Réessayer
            </button>
          </div>
        ) : !rows.length ? (
          <p className="rounded-2xl bg-white p-5 text-center text-sm">
            {filtered
              ? "Aucun fournisseur ne correspond à cette recherche."
              : canWrite
                ? "Aucun fournisseur pour le moment. Ajoutez le premier avec le bouton +."
                : "Aucun fournisseur pour le moment."}
          </p>
        ) : (
          rows.map((s) => {
            const wa = whatsappHref(
              s.phone,
              supplierWhatsappMessage({ supplierName: s.name, contactName: s.contactName, orgName }),
            );
            const tel = telHref(s.phone);
            return (
              <article
                key={s.id}
                className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]"
              >
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setOpened(s)}
                  className="flex w-full items-start gap-3 text-left"
                >
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#f9ecf2] text-base font-bold text-[#781842]">
                    {supplierInitials(s.name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold",
                        s.active ? "bg-emerald-50 text-emerald-800" : "bg-stone-100 text-stone-700",
                      )}
                    >
                      {s.active ? "Actif" : "Archivé"}
                    </span>
                    <strong className="mt-1 block text-base leading-snug">{s.name}</strong>
                    <span className="block text-xs text-[#725d68]">
                      {s.contactName}
                      {s.contactName && (s.phone || s.email) ? " · " : null}
                      {s.phone ?? (s.email ? <BreakableEmail value={s.email} /> : null)}
                      {!s.contactName && !s.phone && !s.email ? "Sans contact" : null}
                    </span>
                  </span>
                  <ChevronRight size={18} className="mt-1 shrink-0 text-[#a98b99]" aria-hidden />
                </button>
                <p className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-[#725d68]">
                  <span>
                    {s.productCount} réf. · {s.purchaseCount} commande{s.purchaseCount > 1 ? "s" : ""}
                  </span>
                  {!financeHidden && (
                    <span>
                      Achats <strong className="text-sm text-[#641331]">{formatMad(s.totalPurchased)}</strong>
                    </span>
                  )}
                </p>
                {(wa || tel || showPurchases) && (
                  <div className="mt-3 flex gap-2 [overflow-wrap:normal]">
                    {wa && (
                      <a href={wa} target="_blank" rel="noreferrer" className={action}>
                        <MessageCircle size={15} className={actionIcon} aria-hidden />
                        WhatsApp
                      </a>
                    )}
                    {tel && (
                      <a href={tel} className={action}>
                        <Phone size={15} className={actionIcon} aria-hidden />
                        Appeler
                      </a>
                    )}
                    {showPurchases && (
                      <Link href="/purchases/" className={cn(action, "rb-btn-accent bg-[#641331] text-white")}>
                        <ShoppingCart size={15} className={actionIcon} aria-hidden />
                        Commander
                      </Link>
                    )}
                  </div>
                )}
              </article>
            );
          })
        )}
      </section>

      <PremiumSidePanel open={!!open} onClose={() => setOpened(null)} title="Fiche fournisseur">
        {open && (
          <SupplierFocusPanel
            key={open.id}
            bare
            supplierId={open.id}
            fallback={open}
            orgName={orgName}
            canWrite={canWrite}
            financeHidden={financeHidden}
            showPurchases={showPurchases}
            catalog={catalog}
            onEdit={() => {
              setOpened(null);
              onEdit(open.id);
            }}
          />
        )}
      </PremiumSidePanel>
    </div>
  );
}

const action =
  "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl bg-[#f8ebf1] px-1 text-[13px] font-semibold text-[#641331]";
const actionIcon = "shrink-0 max-[359px]:hidden";
