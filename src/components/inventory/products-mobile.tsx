"use client";
import { PremiumSidePanel } from "@/components/ui/premium-side-panel";

import Link from "next/link";
import { type RefObject, useState } from "react";
import {
  MoreHorizontal,
  Search,
  SlidersHorizontal,
  Plus,
  Minus,
  Package,
  Pencil,
  Power,
  Trash2,
} from "lucide-react";
import { ProductFocusPanel } from "@/components/inventory/product-focus-panel";
import {
  alertChipClass,
  isLowMargin,
  productMargin,
  STOCK_ALERT_LABEL,
  usageLabel,
} from "@/components/inventory/product-helpers";
import { cn } from "@/lib/utils";
import { formatMad, formatQty } from "@/modules/inventory/service";
import type { ProductCategory, ProductListItem, StockAlertLevel, StockKpis } from "@/types/inventory";
import { PRODUCT_CATEGORY_LABEL } from "@/types/inventory";

type UsageFilter = "all" | "sellable" | "consumable" | "hybrid";

type ProductsMobileProps = {
  orgName: string;
  catalogCount: number;
  kpis: StockKpis | null;
  optimalCount: number;
  openOrders: number;
  /** Comptés sur les mêmes lignes que la liste (inactifs compris). */
  lowCount: number;
  outCount: number;
  loadError: boolean;
  onRetry: () => void;
  supplierCount: number;
  supplier?: string;
  suppliers?: string[];
  onSupplier?: (name: string) => void;
  showPurchases?: boolean;
  showSuppliers?: boolean;
  lowMarginCount: number;
  canWrite: boolean;
  financeHidden: boolean;
  posRevenue: number | null;
  posMargin: number | null;
  insight: string;
  searchInput: string;
  onSearchChange: (value: string) => void;
  searchRef: RefObject<HTMLInputElement>;
  category: ProductCategory | "";
  onCategory: (c: ProductCategory | "") => void;
  alert: StockAlertLevel | "";
  onAlert: (a: StockAlertLevel | "") => void;
  usage: UsageFilter;
  onUsage: (u: UsageFilter) => void;
  categoryCounts: [ProductCategory, number][];
  filtered: ProductListItem[];
  loading: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  selected: ProductListItem | null;
  onEdit: (id: string) => void;
  onToggle: (row: ProductListItem) => void;
  onDelete: (row: ProductListItem) => void;
  onAdjustIn: (id: string) => void;
  onAdjustOut: (id: string) => void;
  onStepIn?: (id: string) => void;
  onStepOut?: (id: string) => void;
  stockBusy?: boolean;
};

export function ProductsMobile({
  orgName,
  catalogCount,
  kpis,
  optimalCount,
  openOrders,
  lowCount,
  outCount,
  loadError,
  onRetry,
  supplierCount,
  supplier = "",
  suppliers = [],
  onSupplier,
  showPurchases,
  showSuppliers,
  lowMarginCount,
  canWrite,
  financeHidden,
  posRevenue,
  posMargin,
  insight,
  searchInput,
  onSearchChange,
  searchRef,
  category,
  onCategory,
  alert,
  onAlert,
  usage,
  onUsage,
  categoryCounts,
  filtered,
  loading,
  onSelect,
  onEdit,
  onToggle,
  onDelete,
  onAdjustIn,
  onAdjustOut,
  stockBusy,
}: ProductsMobileProps) {
  const [filters, setFilters] = useState(false);
  const [panel, setPanel] = useState<{ id: string; mode: "details" | "actions" } | null>(null);
  const product = panel ? filtered.find((row) => row.id === panel.id) : null;
  const activeFilters = [category, alert, supplier, usage !== "all"].filter(Boolean).length;
  const blank = loadError && catalogCount === 0;
  function reset() {
    onCategory("");
    onAlert("");
    onUsage("all");
    onSupplier?.("");
    onSearchChange("");
  }
  function open(id: string, mode: "details" | "actions") {
    onSelect(id);
    setPanel({ id, mode });
  }
  function run(action: () => void) {
    setPanel(null);
    action();
  }
  return (
    <div className="rb-mobile-module flex flex-col gap-3 lg:hidden">
      <section
        data-products-tour="prd-kpis-m"
        className="rounded-[20px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md"
      >
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              ["", "Produits", blank ? undefined : catalogCount],
              ["LOW", "Stock bas", blank ? undefined : lowCount],
              ["OUT", "Rupture", blank ? undefined : outCount],
            ] as const
          ).map(([value, label, count]) => (
            <button
              key={label}
              type="button"
              aria-pressed={alert === value}
              onClick={() => value ? onAlert(alert === value ? "" : value) : reset()}
              className="rounded-xl px-1 py-2 text-center aria-pressed:bg-white/15 aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-white/30"
            >
              <span className="block text-xl font-bold tabular-nums">{loading ? "…" : (count ?? "—")}</span>
              <span className="block text-xs font-medium">{label}</span>
            </button>
          ))}
        </div>
        <details data-products-tour="prd-insight-m" className="mt-2 border-t border-white/20 text-sm">
          <summary className="min-h-11 cursor-pointer pt-3 pb-1 font-semibold">Bilan et raccourcis</summary>
          <div className="space-y-2 py-2">
            <p>
              {orgName} · {optimalCount} en stock
            </p>
            {!financeHidden && (
              <>
                <p>Valeur du stock · {kpis ? formatMad(kpis.totalStockValue) : "—"}</p>
                {posRevenue != null && <p>Ventes du mois · {formatMad(posRevenue)}</p>}
                {posMargin != null && <p>Marge · {formatMad(posMargin)}</p>}
                {lowMarginCount > 0 && <p>Marge sous 25 % · {lowMarginCount}</p>}
              </>
            )}
            <p className="text-xs leading-relaxed text-rose-100">{insight}</p>
            <div data-products-tour="prd-links-m" className="flex flex-wrap gap-2">
              {showPurchases && (
                <Link className={link} href="/purchases/">
                  Achats ({openOrders})
                </Link>
              )}
              {showSuppliers && (
                <Link className={link} href="/suppliers/">
                  Fournisseurs ({supplierCount})
                </Link>
              )}
              <Link className={link} href="/products/?tab=mouvements">
                Mouvements
              </Link>
            </div>
          </div>
        </details>
      </section>
      <div className="flex gap-2" data-products-tour="prd-search">
        <label className="relative min-w-0 flex-1">
          <Search size={17} className="absolute left-3 top-3.5 text-[#80596b]" />
          <input
            ref={searchRef}
            type="search"
            value={searchInput}
            onChange={(e) => onSearchChange(e.target.value)}
            aria-label="Rechercher un produit, une référence, une marque ou un fournisseur"
            placeholder="Produit, SKU, marque"
            className="h-11 w-full bg-white pl-9 pr-2 text-base"
          />
        </label>
        <button
          type="button"
          aria-label="Filtrer"
          aria-expanded={filters}
          aria-controls="catalogue-filters"
          onClick={() => setFilters(!filters)}
          className="flex h-11 items-center gap-1 rounded-xl border border-[#e8d6de] bg-white px-3 text-sm font-semibold text-[#641331] aria-expanded:bg-[#641331] aria-expanded:text-white"
        >
          <SlidersHorizontal size={17} />
          {activeFilters > 0 ? activeFilters : <span className="hidden min-[390px]:inline">Filtres</span>}
        </button>
      </div>
      <div
        hidden={!filters}
        id="catalogue-filters"
        data-products-tour="prd-filters-m"
        className="space-y-3 rounded-2xl bg-white p-3 text-sm shadow-sm"
      >
        <label className="block" data-products-tour="prd-categories-m">
          Catégorie
          <select
            className={field}
            value={category}
            onChange={(e) => onCategory(e.target.value as ProductCategory | "")}
          >
            <option value="">Toutes les catégories</option>
            {categoryCounts.map(([c, n]) => (
              <option key={c} value={c}>
                {PRODUCT_CATEGORY_LABEL[c]} ({n})
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label>
            Usage
            <select className={field} value={usage} onChange={(e) => onUsage(e.target.value as UsageFilter)}>
              <option value="all">Tous</option>
              <option value="sellable">Revente</option>
              <option value="consumable">Cabine</option>
              <option value="hybrid">Hybride</option>
            </select>
          </label>
          <label>
            État du stock
            <select
              className={field}
              value={alert}
              onChange={(e) => onAlert(e.target.value as StockAlertLevel | "")}
            >
              <option value="">Tous</option>
              {Object.entries(STOCK_ALERT_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {onSupplier && suppliers.length > 0 && (
          <label className="block">
            Fournisseur
            <select className={field} value={supplier} onChange={(e) => onSupplier(e.target.value)}>
              <option value="">Tous les fournisseurs</option>
              {suppliers.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          className="rb-btn-accent min-h-11 w-full rounded-xl bg-[#641331] font-semibold text-white"
          onClick={() => setFilters(false)}
        >
          Voir les résultats ({filtered.length})
        </button>
      </div>
      <div className="flex min-h-9 items-center justify-between gap-2" data-products-tour="prd-switch-m">
        <h2 aria-live="polite" className="text-lg font-bold">
          Catalogue {!blank && <span className="text-sm font-medium text-[#725d68]">({filtered.length})</span>}
        </h2>
        {(activeFilters > 0 || searchInput) && (
          <button
            type="button"
            className="min-h-11 text-sm font-semibold text-[#641331] underline"
            onClick={reset}
          >
            Réinitialiser
          </button>
        )}
      </div>
      <div data-products-tour={!loading && filtered.length ? "prd-list" : undefined} className="space-y-3">
        {loading ? (
          <p role="status">Chargement…</p>
        ) : blank ? (
          <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm">
            <p>Impossible de charger les produits.</p>
            <button type="button" onClick={onRetry} className="mt-3 min-h-11 rounded-xl bg-[#f8ebf1] px-4 font-semibold text-[#641331]">
              Réessayer
            </button>
          </div>
        ) : !filtered.length ? (
          <p className="rounded-2xl bg-white p-5 text-center text-sm">
            {catalogCount ? "Aucun produit ne correspond à ces filtres." : "Aucun produit dans le catalogue."}
          </p>
        ) : (
          filtered.map((p, index) => {
            const tour = (name: string) => (index === 0 ? name : undefined);
            const margin = productMargin(p);
            return (
              <article
                key={p.id}
                data-products-tour={tour("prd-card")}
                className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]"
              >
                <div className="flex items-start gap-2">
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => open(p.id, "details")}
                    aria-haspopup="dialog"
                  >
                    <span className="block text-base font-bold leading-snug">{p.name}</span>
                    <span className="mt-1 block text-xs text-[#725d68]">
                      {p.sku} · {PRODUCT_CATEGORY_LABEL[p.category]}
                      {p.brand ? " · " + p.brand : ""}
                    </span>
                  </button>
                  {canWrite && (
                    <button
                      data-products-tour={tour("prd-card-menu")}
                      type="button"
                      onClick={() => open(p.id, "actions")}
                      aria-haspopup="dialog"
                      aria-label={"Actions pour " + p.name}
                      className="order-first grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#fbf1f5] text-[#641331]"
                    >
                      <MoreHorizontal size={20} />
                    </button>
                  )}
                </div>
                <div
                  data-products-tour={tour("prd-card-stock")}
                  className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm"
                >
                  <strong>
                    {formatQty(p.stock, p.unit)}{" "}
                    <span className="text-xs font-normal text-[#725d68]">/ min. {p.minStock}</span>
                  </strong>
                  <span
                    className={cn(
                      "rounded-full px-2 py-1 text-xs font-semibold",
                      p.active ? alertChipClass(p.alert) : "bg-stone-100 text-stone-700",
                    )}
                  >
                    {p.active ? STOCK_ALERT_LABEL[p.alert] : "Inactif"}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-xs text-[#725d68]">
                  <span>{usageLabel(p)}</span>
                  {!financeHidden && (
                    <span data-products-tour={tour("prd-card-prices")}>
                      <strong className="text-sm text-[#641331]">
                        {p.salePrice != null ? formatMad(p.salePrice) : "—"}
                      </strong>
                      {margin && (
                        <span className={isLowMargin(p) ? "text-red-800" : ""}>
                          {" "}
                          · {margin.pct.toFixed(0)} %
                        </span>
                      )}
                    </span>
                  )}
                </div>
                <div data-products-tour={tour("prd-card-moves")} className="mt-3 flex gap-2">
                  {canWrite ? (
                    <>
                      <button
                        type="button"
                        disabled={stockBusy}
                        className={cn(move, "rb-btn-accent")}
                        onClick={() => onAdjustIn(p.id)}
                      >
                        <Plus size={17} />
                        Entrée
                      </button>
                      <button
                        type="button"
                        disabled={stockBusy || p.stock <= 0}
                        className={cn(move, "rb-btn-accent")}
                        onClick={() => onAdjustOut(p.id)}
                      >
                        <Minus size={17} />
                        Sortie
                      </button>
                    </>
                  ) : (
                    <button type="button" className={move} onClick={() => open(p.id, "details")}>
                      Voir la fiche
                    </button>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>
      <PremiumSidePanel
        open={!!product}
        onClose={() => setPanel(null)}
        className="rb-product-actions"
        title={panel?.mode === "actions" ? "Actions du produit" : "Détails du produit"}
      >
        {product &&
          (panel?.mode === "actions" && canWrite ? (
            <div className="space-y-2">
              <h3 className="mb-3 font-bold [overflow-wrap:anywhere]">
                {product.name} · {product.sku}
              </h3>
              <button type="button" className={action} onClick={() => open(product.id, "details")}>
                <Package size={18} />
                Voir la fiche
              </button>
              <button type="button" className={cn(action, "rb-btn-accent")} onClick={() => run(() => onEdit(product.id))}>
                <Pencil size={18} />
                Modifier
              </button>
              <button type="button" className={action} onClick={() => run(() => onToggle(product))}>
                <Power size={18} />
                {product.active ? "Désactiver" : "Réactiver"}
              </button>
              <button
                type="button"
                className={cn(action, "bg-red-50 text-red-800")}
                onClick={() => run(() => onDelete(product))}
              >
                <Trash2 size={18} />
                Supprimer
              </button>
            </div>
          ) : (
            <ProductFocusPanel
              key={product.id}
              productId={product.id}
              fallback={product}
              insight={insight}
              canWrite={canWrite}
              financeHidden={financeHidden}
              bare
              showPurchases={showPurchases}
              onEdit={() => run(() => onEdit(product.id))}
              onIn={() => run(() => onAdjustIn(product.id))}
              onOut={() => run(() => onAdjustOut(product.id))}
              stockBusy={stockBusy}
            />
          ))}
      </PremiumSidePanel>
    </div>
  );
}
const field = "mt-1 h-11 w-full rounded-xl border border-[#eadde4] bg-white px-2 text-base";
const move =
  "inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-xl bg-[#f8ebf1] text-sm font-semibold text-[#641331] disabled:opacity-40";
const action =
  "flex min-h-12 w-full items-center gap-3 rounded-xl bg-[#fbf1f5] px-4 text-sm font-semibold text-[#641331]";
const link = "inline-flex min-h-11 items-center rounded-xl bg-white/10 px-3";
