"use client";

import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  Minus,
  Plus,
  Search,
  ShoppingCart,
  SlidersHorizontal,
} from "lucide-react";
import { ProductFocusPanel } from "@/components/inventory/product-focus-panel";
import {
  alertBarClass,
  alertChipClass,
  formatMovementTime,
  STOCK_ALERT_LABEL,
  stockFillPercent,
  usageLabel,
} from "@/components/inventory/product-helpers";
import { movementTone } from "@/components/inventory/stock-helpers";
import { PremiumSidePanel } from "@/components/ui/premium-side-panel";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { formatMad, formatQty, listMovements, MOVEMENT_TYPE_LABEL } from "@/modules/inventory/service";
import type {
  InventoryMovementItem,
  MovementType,
  ProductCategory,
  ProductListItem,
  StockAlertLevel,
  StockKpis,
} from "@/types/inventory";
import { PRODUCT_CATEGORY_LABEL } from "@/types/inventory";

export type StockTab = "niveaux" | "alertes" | "mouvements" | "inventaire";
export type UsageFilter = "all" | "sellable" | "consumable";

const PAGE = 30;
const ALERTS: StockAlertLevel[] = ["OUT", "LOW", "EXPIRING", "EXPIRED"];
const MOVEMENT_TILES: [MovementType | "", string][] = [
  ["", "Tous"],
  ["PURCHASE", "Achats"],
  ["SALE", "Ventes"],
  ["SERVICE_CONSUMPTION", "Soins"],
];

type InventoryMobileProps = {
  tab: StockTab;
  loading: boolean;
  loadError: boolean;
  onRetry: () => void;
  canWrite: boolean;
  financeHidden: boolean;
  showPurchases: boolean;
  kpis: StockKpis | null;
  products: ProductListItem[];
  movementTotal: number;
  latestByProduct: Map<string, InventoryMovementItem>;
  search: string;
  onSearch: (value: string) => void;
  category: ProductCategory | "";
  onCategory: (c: ProductCategory | "") => void;
  alert: StockAlertLevel | "";
  onAlert: (a: StockAlertLevel | "") => void;
  usage: UsageFilter;
  onUsage: (u: UsageFilter) => void;
  onIn: (id: string) => void;
  onOut: (id: string) => void;
  /** Inventaire : lignes dont la saisie diffère du stock, écarts chiffrés et formulaire de comptage. */
  changed: Set<string>;
  gaps: { count: number; up: number; down: number };
  renderCount: (visible: Set<string>) => ReactNode;
};

export function InventoryMobile(props: InventoryMobileProps) {
  if (props.tab === "mouvements") return <MovementsMobile />;
  if (props.tab === "inventaire") return <CountMobile {...props} />;
  return <LevelsMobile {...props} />;
}

function matches(p: ProductListItem, search: string, category: ProductCategory | "", usage: UsageFilter) {
  if (category && p.category !== category) return false;
  if (usage === "sellable" && !p.sellable) return false;
  if (usage === "consumable" && !p.consumable) return false;
  const q = search.trim().toLowerCase();
  if (!q) return true;
  return [p.name, p.sku, p.brand, p.supplierName].some((value) => (value ?? "").toLowerCase().includes(q));
}

/* Stock et alertes ----------------------------------------------------------------------------- */

function LevelsMobile({
  tab,
  loading,
  loadError,
  onRetry,
  canWrite,
  financeHidden,
  showPurchases,
  kpis,
  products,
  movementTotal,
  latestByProduct,
  search,
  onSearch,
  category,
  onCategory,
  alert,
  onAlert,
  usage,
  onUsage,
  onIn,
  onOut,
}: InventoryMobileProps) {
  const alertsTab = tab === "alertes";
  const [shown, setShown] = useState(PAGE);
  // La fiche garde la ligne ouverte même si un filtre la retire de la liste.
  const [opened, setOpened] = useState<ProductListItem | null>(null);
  const open = opened ? (products.find((p) => p.id === opened.id) ?? opened) : null;

  useEffect(() => setShown(PAGE), [search, category, usage, alert]);

  // Les tuiles comptent sur le même état que les cartes, pour annoncer ce qu'elles affichent.
  const base = alertsTab ? products.filter((p) => ALERTS.includes(p.alert)) : products;
  const rows = base.filter((p) => (!alert || p.alert === alert) && matches(p, search, category, usage));
  const count = (level: StockAlertLevel) => products.filter((p) => p.alert === level).length;
  const value = (n: number) => (loading ? "…" : loadError ? "—" : n);
  const filtered = Boolean(search || category || alert || usage !== "all");
  const ready = !loading && !loadError;

  function reset() {
    onSearch("");
    onCategory("");
    onAlert("");
    onUsage("all");
  }

  const tiles: Tile[] = alertsTab
    ? ALERTS.map((level) => [level, STOCK_ALERT_LABEL[level], value(count(level))])
    : [
        ["", "Tous", value(products.length)],
        ["LOW", "Stock bas", value(count("LOW"))],
        ["OUT", "Rupture", value(count("OUT"))],
      ];

  return (
    <div className={shell}>
      <Band
        label={alertsTab ? "Filtrer par alerte" : "Filtrer par niveau"}
        cols={alertsTab ? "grid-cols-2" : "grid-cols-3"}
        tiles={tiles}
        pressed={alert}
        onPick={(id) => onAlert(id === alert ? "" : (id as StockAlertLevel | ""))}
      >
        {alertsTab ? (
          <>
            <p>
              Toutes les alertes · <strong>{value(base.length)}</strong>
            </p>
            <p>
              Références actives · <strong>{kpis?.activeCount ?? "—"}</strong>
            </p>
          </>
        ) : (
          <>
            {!financeHidden && (
              <p>
                Valeur du stock · <strong>{kpis ? formatMad(kpis.totalStockValue) : "—"}</strong>
              </p>
            )}
            <p>
              En stock · <strong>{value(count("OK"))}</strong>
            </p>
            <p>
              Expire bientôt · <strong>{value(count("EXPIRING"))}</strong> · Expiré ·{" "}
              <strong>{value(count("EXPIRED"))}</strong>
            </p>
            <p>
              Mouvements enregistrés · <strong>{value(movementTotal)}</strong>
            </p>
          </>
        )}
      </Band>

      <SearchFilters
        value={search}
        onChange={onSearch}
        label="Rechercher un produit, une référence, une marque ou un fournisseur"
        placeholder="Produit, SKU, marque"
        active={[category, alert, usage !== "all"].filter(Boolean).length}
        results={rows.length}
      >
        <CategorySelect value={category} onChange={onCategory} />
        <div className="grid grid-cols-2 gap-2">
          <UsageSelect value={usage} onChange={onUsage} />
          <label>
            État
            <select className={field} value={alert} onChange={(e) => onAlert(e.target.value as StockAlertLevel | "")}>
              <option value="">Tous</option>
              {(alertsTab ? ALERTS : (["OK", ...ALERTS] as StockAlertLevel[])).map((level) => (
                <option key={level} value={level}>
                  {STOCK_ALERT_LABEL[level]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </SearchFilters>

      <Heading
        title={alertsTab ? "Alertes" : "Stock"}
        count={ready ? rows.length : null}
        onReset={filtered ? reset : undefined}
        href="/products/?tab=mouvements"
        link="Mouvements"
      />
      {ready && kpis && products.length < kpis.activeCount && (
        <p className="text-xs text-[#735b68]">
          {products.length} références chargées sur {kpis.activeCount}.
        </p>
      )}

      <section className="space-y-3">
        {loading ? (
          <p role="status">Chargement…</p>
        ) : loadError ? (
          <Failed text="Impossible de charger le stock." onRetry={onRetry} />
        ) : !rows.length ? (
          <p className={empty}>
            {filtered
              ? "Aucune référence ne correspond à ces filtres."
              : alertsTab
                ? "Aucune alerte de stock."
                : canWrite
                  ? "Aucun produit en stock. Ajoutez le premier avec le bouton +."
                  : "Aucun produit en stock."}
          </p>
        ) : (
          rows.slice(0, shown).map((p) => {
            const last = latestByProduct.get(p.id);
            return (
              <article key={p.id} className={card}>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setOpened(p)}
                  className="flex w-full items-start gap-2 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", alertChipClass(p.alert))}>
                        {STOCK_ALERT_LABEL[p.alert]}
                      </span>
                      <strong className="text-sm tabular-nums">{formatQty(p.stock, p.unit)}</strong>
                    </span>
                    <strong className="mt-1 block text-base leading-snug">{p.name}</strong>
                    <span className="block text-xs text-[#725d68]">
                      {p.sku} · {PRODUCT_CATEGORY_LABEL[p.category]} · {usageLabel(p)}
                    </span>
                  </span>
                  <ChevronRight size={18} className="mt-1 shrink-0 text-[#a98b99]" aria-hidden />
                </button>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#F0DDE9]">
                  <div className={cn("h-full rounded-full", alertBarClass(p.alert))} style={{ width: `${stockFillPercent(p)}%` }} />
                </div>
                <p className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-[#725d68]">
                  <span>
                    Min {p.minStock}
                    {p.maxStock != null ? ` · Max ${p.maxStock}` : ""}
                  </span>
                  {!financeHidden ? (
                    <span>
                      Valeur <strong className="text-sm text-[#641331]">{formatMad(p.stockValue)}</strong>
                    </span>
                  ) : last ? (
                    <span>Dernier mouvement {formatMovementTime(last.createdAt)}</span>
                  ) : null}
                </p>
                {canWrite && (
                  <div className="mt-3 flex gap-2 [overflow-wrap:normal]">
                    {p.stock > 0 && (
                      <button type="button" onClick={() => onOut(p.id)} className={cn(action, "rb-btn-accent")}>
                        <Minus size={16} aria-hidden />
                        Sortie
                      </button>
                    )}
                    <button type="button" onClick={() => onIn(p.id)} className={cn(action, "rb-btn-accent")}>
                      <Plus size={16} aria-hidden />
                      Entrée
                    </button>
                    {p.stock <= 0 && showPurchases && (
                      <Link href="/purchases/" className={cn(action, "rb-btn-accent bg-[#641331] text-white")}>
                        <ShoppingCart size={15} className="shrink-0 max-[359px]:hidden" aria-hidden />
                        Commander
                      </Link>
                    )}
                  </div>
                )}
              </article>
            );
          })
        )}
        {ready && rows.length > shown && (
          <button type="button" onClick={() => setShown((n) => n + PAGE)} className={more}>
            Afficher plus ({shown} sur {rows.length})
          </button>
        )}
      </section>

      <PremiumSidePanel open={!!open} onClose={() => setOpened(null)} title="Fiche stock" className="rb-product-actions">
        {open && (
          <ProductFocusPanel
            key={`${open.id}:${open.stock}`}
            bare
            productId={open.id}
            fallback={open}
            canWrite={canWrite}
            financeHidden={financeHidden}
            showPurchases={showPurchases}
            onIn={() => {
              setOpened(null);
              onIn(open.id);
            }}
            onOut={() => {
              setOpened(null);
              onOut(open.id);
            }}
          />
        )}
      </PremiumSidePanel>
    </div>
  );
}

/* Inventaire ----------------------------------------------------------------------------------- */

function CountMobile({
  loading,
  loadError,
  onRetry,
  canWrite,
  kpis,
  products,
  search,
  onSearch,
  category,
  onCategory,
  usage,
  onUsage,
  changed,
  gaps,
  renderCount,
}: InventoryMobileProps) {
  const [onlyGaps, setOnlyGaps] = useState(false);
  // Recherche et filtres ne font que masquer : la validation porte toujours sur toutes les lignes chargées.
  const rows = products.filter((p) => matches(p, search, category, usage) && (!onlyGaps || changed.has(p.id)));
  const value = (n: number) => (loading ? "…" : loadError ? "—" : n);
  const filtered = Boolean(search || category || usage !== "all" || onlyGaps);
  const ready = !loading && !loadError;

  function reset() {
    onSearch("");
    onCategory("");
    onUsage("all");
    setOnlyGaps(false);
  }

  if (!canWrite) {
    return (
      <div className={shell}>
        <div className={empty}>
          <p>Inventaire en lecture seule. Les quantités sont dans l’onglet Stock.</p>
          <Link href="/products/?tab=stock" className={cn(action, "mt-3 flex-none px-4")}>
            Voir le stock
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className={shell}>
      <Band
        label="Filtrer le comptage"
        cols="grid-cols-2"
        tiles={[
          ["all", "Références", value(products.length)],
          ["gaps", "Avec écart", value(gaps.count)],
        ]}
        pressed={onlyGaps ? "gaps" : "all"}
        onPick={(id) => setOnlyGaps(id === "gaps" && !onlyGaps)}
      >
        <p>
          Écarts en plus · <strong>{value(gaps.up)}</strong>
        </p>
        <p>
          Écarts en moins · <strong>{value(gaps.down)}</strong>
        </p>
        <p className="text-xs text-rose-100">
          Chaque écart validé crée un mouvement d’ajustement ; l’historique reste intact.
        </p>
      </Band>

      <SearchFilters
        value={search}
        onChange={onSearch}
        label="Rechercher un produit à compter"
        placeholder="Produit, SKU, marque"
        active={[category, usage !== "all"].filter(Boolean).length}
        results={rows.length}
      >
        <CategorySelect value={category} onChange={onCategory} />
        <UsageSelect value={usage} onChange={onUsage} />
      </SearchFilters>

      <Heading
        title="Comptage"
        count={ready ? rows.length : null}
        onReset={filtered ? reset : undefined}
        href="/products/?tab=stock"
        link="Stock"
      />
      {ready && kpis && products.length < kpis.activeCount && (
        <p className="text-xs text-[#735b68]">
          Comptage limité aux {products.length} premières références sur {kpis.activeCount}.
        </p>
      )}

      {loading ? (
        <p role="status">Chargement…</p>
      ) : loadError ? (
        <Failed text="Impossible de charger le stock." onRetry={onRetry} />
      ) : !products.length ? (
        <p className={empty}>Aucun produit actif à compter.</p>
      ) : (
        <div className={card}>{renderCount(new Set(rows.map((p) => p.id)))}</div>
      )}
    </div>
  );
}

/* Mouvements ----------------------------------------------------------------------------------- */

const TONE = {
  in: "bg-emerald-50 text-emerald-700",
  out: "bg-[#FCE9F4] text-[#641331]",
  sale: "bg-amber-50 text-amber-800",
  loss: "bg-red-50 text-red-700",
  care: "bg-[#FFF0F4] text-[#a30f45]",
};

function MovementsMobile() {
  const { toast } = useToast();
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [type, setType] = useState<MovementType | "">("");
  const [list, setList] = useState<{ items: InventoryMovementItem[]; total: number; page: number }>({
    items: [],
    total: 0,
    page: 1,
  });
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [loadingMore, setLoadingMore] = useState(false);
  const [counts, setCounts] = useState<(number | null)[]>([]);
  const latest = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setSearch(input.trim()), 250);
    return () => clearTimeout(t);
  }, [input]);

  const fetchPage = useCallback(
    (page: number) => listMovements({ page, limit: PAGE, search: search || undefined, type: type || undefined }),
    [search, type],
  );

  const load = useCallback(() => {
    const run = ++latest.current;
    setStatus("loading");
    fetchPage(1)
      .then((res) => {
        if (run !== latest.current) return;
        setList({ items: res.data, total: res.pagination.total, page: 1 });
        setStatus("ready");
      })
      .catch(() => {
        if (run === latest.current) setStatus("error");
      });
  }, [fetchPage]);

  // Totaux exacts de chaque tuile, sur tout le journal.
  const loadCounts = useCallback(() => {
    void Promise.all(
      MOVEMENT_TILES.map(([id]) =>
        listMovements({ limit: 1, type: id || undefined }).then(
          (res) => res.pagination.total,
          () => null,
        ),
      ),
    ).then(setCounts);
  }, []);

  useEffect(() => load(), [load]);
  useEffect(() => loadCounts(), [loadCounts]);

  async function loadMore() {
    const run = latest.current;
    setLoadingMore(true);
    try {
      const res = await fetchPage(list.page + 1);
      if (run !== latest.current) return;
      setList((current) => ({
        items: Array.from(new Map([...current.items, ...res.data].map((m) => [m.id, m])).values()),
        total: res.pagination.total,
        page: current.page + 1,
      }));
    } catch {
      toast("Impossible de charger la suite.", "error");
    } finally {
      setLoadingMore(false);
    }
  }

  function reset() {
    setInput("");
    setSearch("");
    setType("");
  }

  return (
    <div className={shell}>
      <Band
        label="Filtrer par type"
        cols="grid-cols-4"
        tiles={MOVEMENT_TILES.map(([id, label], index) => [
          id,
          label,
          counts.length ? (counts[index] ?? "—") : "…",
        ])}
        pressed={type}
        onPick={(id) => setType(id === type ? "" : (id as MovementType | ""))}
      />

      <SearchFilters
        value={input}
        onChange={setInput}
        label="Rechercher un mouvement par produit, référence ou motif"
        placeholder="Produit, SKU, motif"
        active={type ? 1 : 0}
        results={list.total}
      >
        <label className="block">
          Type de mouvement
          <select className={field} value={type} onChange={(e) => setType(e.target.value as MovementType | "")}>
            <option value="">Tous les types</option>
            {Object.entries(MOVEMENT_TYPE_LABEL).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </SearchFilters>

      <Heading
        title="Mouvements"
        count={status === "ready" ? list.total : null}
        onReset={input || type ? reset : undefined}
        href="/products/?tab=stock"
        link="Stock"
      />

      <section className="space-y-3">
        {status === "loading" ? (
          <p role="status">Chargement…</p>
        ) : status === "error" ? (
          <Failed
            text="Impossible de charger les mouvements."
            onRetry={() => {
              load();
              loadCounts();
            }}
          />
        ) : !list.items.length ? (
          <p className={empty}>
            {search || type ? "Aucun mouvement ne correspond à cette recherche." : "Aucun mouvement enregistré."}
          </p>
        ) : (
          list.items.map((m) => {
            const tone = movementTone(m.type);
            return (
              <article key={m.id} className="rounded-2xl border border-[#efdee6] bg-white shadow-sm [overflow-wrap:anywhere]">
                <Link href={`/products/${m.productId}/`} className="flex items-start gap-3 p-3">
                  <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl", TONE[tone])}>
                    {tone === "in" ? <ArrowDownRight size={18} aria-hidden /> : <ArrowUpRight size={18} aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <span className="text-xs font-semibold text-[#725d68]">{MOVEMENT_TYPE_LABEL[m.type]}</span>
                      <strong className={cn("text-sm tabular-nums", m.quantity < 0 ? "text-[#a30f45]" : "text-emerald-700")}>
                        {m.quantity > 0 ? "+" : ""}
                        {formatQty(m.quantity, m.unit)}
                      </strong>
                    </span>
                    <strong className="mt-0.5 block text-sm leading-snug">{m.productName}</strong>
                    <span className="block text-xs text-[#725d68]">
                      {[formatMovementTime(m.createdAt), m.userName, m.reason].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <ChevronRight size={18} className="mt-1 shrink-0 text-[#a98b99]" aria-hidden />
                </Link>
              </article>
            );
          })
        )}
        {status === "ready" && list.items.length < list.total && (
          <button type="button" disabled={loadingMore} onClick={() => void loadMore()} className={more}>
            {loadingMore ? "Chargement…" : `Afficher plus (${list.items.length} sur ${list.total})`}
          </button>
        )}
      </section>
    </div>
  );
}

/* Éléments communs ----------------------------------------------------------------------------- */

type Tile = [string, string, ReactNode];

function Band({
  label,
  tiles,
  cols,
  pressed,
  onPick,
  children,
}: {
  label: string;
  tiles: Tile[];
  cols: string;
  pressed: string;
  onPick: (id: string) => void;
  children?: ReactNode;
}) {
  return (
    <section className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md">
      <div className={cn("grid gap-1", cols)} role="group" aria-label={label}>
        {tiles.map(([id, name, count]) => (
          <button
            key={id || "all"}
            type="button"
            aria-pressed={pressed === id}
            onClick={() => onPick(id)}
            className="min-h-11 min-w-0 rounded-xl px-0.5 py-2 text-center aria-pressed:bg-white/15 aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-white/30"
          >
            <strong className="block text-xl tabular-nums">{count}</strong>
            <span className="block text-[11px] font-medium">{name}</span>
          </button>
        ))}
      </div>
      {children && (
        <details className="mt-2 border-t border-white/20 text-sm">
          <summary className="min-h-11 cursor-pointer pt-3 font-semibold">Bilan</summary>
          <div className="space-y-1 pb-2 text-rose-50">{children}</div>
        </details>
      )}
    </section>
  );
}

function SearchFilters({
  value,
  onChange,
  label,
  placeholder,
  active,
  results,
  children,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  active: number;
  results: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="flex gap-2">
        <label className="relative min-w-0 flex-1">
          <Search size={17} className="absolute left-3 top-3.5 text-[#795c6c]" aria-hidden />
          <input
            type="search"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            aria-label={label}
            placeholder={placeholder}
            className="h-11 w-full rounded-xl bg-white pl-9 pr-2 text-base"
          />
        </label>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="stock-filters"
          onClick={() => setOpen(!open)}
          className="flex h-11 items-center gap-1 rounded-xl border border-[#e8d6de] bg-white px-3 text-sm font-semibold text-[#641331] aria-expanded:bg-[#641331] aria-expanded:text-white"
        >
          <SlidersHorizontal size={17} aria-hidden />
          Filtres{active ? ` (${active})` : ""}
        </button>
      </div>
      <div hidden={!open} id="stock-filters" className="space-y-3 rounded-2xl bg-white p-3 text-sm shadow-sm">
        {children}
        <button
          type="button"
          className="rb-btn-accent min-h-11 w-full rounded-xl bg-[#641331] font-semibold text-white"
          onClick={() => setOpen(false)}
        >
          Voir les résultats ({results})
        </button>
      </div>
    </>
  );
}

function CategorySelect({ value, onChange }: { value: ProductCategory | ""; onChange: (c: ProductCategory | "") => void }) {
  return (
    <label className="block">
      Catégorie
      <select className={field} value={value} onChange={(e) => onChange(e.target.value as ProductCategory | "")}>
        <option value="">Toutes les catégories</option>
        {Object.entries(PRODUCT_CATEGORY_LABEL).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

function UsageSelect({ value, onChange }: { value: UsageFilter; onChange: (u: UsageFilter) => void }) {
  return (
    <label className="block">
      Usage
      <select className={field} value={value} onChange={(e) => onChange(e.target.value as UsageFilter)}>
        <option value="all">Tous</option>
        <option value="sellable">Revente</option>
        <option value="consumable">Cabine</option>
      </select>
    </label>
  );
}

function Heading({
  title,
  count,
  onReset,
  href,
  link,
}: {
  title: string;
  count: number | null;
  onReset?: () => void;
  href: string;
  link: string;
}) {
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
      <h2 className="text-lg font-bold" aria-live="polite">
        {title} {count !== null && <span className="text-sm font-medium text-[#725d68]">({count})</span>}
      </h2>
      <div className="flex items-center gap-3">
        {onReset && (
          <button type="button" onClick={onReset} className="min-h-11 text-sm font-semibold text-[#641331] underline">
            Réinitialiser
          </button>
        )}
        <Link href={href} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[#641331]">
          {link}
          <ArrowUpRight size={15} aria-hidden />
        </Link>
      </div>
    </div>
  );
}

function Failed({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div role="alert" className={empty}>
      <p>{text}</p>
      <button type="button" onClick={onRetry} className={cn(action, "mt-3 flex-none px-4")}>
        Réessayer
      </button>
    </div>
  );
}

const shell = "rb-mobile-module flex flex-col gap-3 text-[#321d29] lg:hidden";
const card = "rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]";
const empty = "rounded-2xl bg-white p-5 text-center text-sm";
const field = "mt-1 h-11 w-full rounded-xl border border-[#eadde4] bg-white px-2 text-base";
const action =
  "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl bg-[#f8ebf1] px-1 text-[13px] font-semibold text-[#641331]";
const more = "min-h-11 w-full rounded-xl border border-[#e8d6de] bg-white text-sm font-semibold text-[#641331] disabled:opacity-60";
