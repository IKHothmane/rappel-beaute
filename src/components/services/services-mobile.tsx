"use client";
import { useState, type ReactNode, type RefObject } from "react";
import { PremiumSidePanel } from "@/components/ui/premium-side-panel";
import {
  Clock,
  MoreHorizontal,
  Plus,
  Pencil,
  Power,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  Users,
} from "lucide-react";
import { categoryIcon } from "@/components/services/services-helpers";
import { ServiceResponsiveImage } from "@/components/services/service-responsive-image";
import { cn } from "@/lib/utils";
import { formatMad, formatPct } from "@/modules/analytics/service";
import { formatDuration, formatPrice } from "@/modules/services/service";
import type { AnalyticsOverview, ServiceAnalyticsRow } from "@/types/analytics";
import type { ServiceListItem } from "@/types/service";

type ActiveFilter = "all" | "active" | "inactive";

type ServicesMobileProps = {
  orgName: string;
  catalogCount: number;
  activeCount: number;
  inactiveCount: number;
  canWrite: boolean;
  financeHidden: boolean;
  overview: AnalyticsOverview | null;
  insight: string;
  searchInput: string;
  onSearchChange: (value: string) => void;
  searchRef: RefObject<HTMLInputElement>;
  activeFilter: ActiveFilter;
  onActiveFilterChange: (filter: ActiveFilter) => void;
  filtered: ServiceListItem[];
  statsById: Map<string, ServiceAnalyticsRow>;
  loading: boolean;
  loadError: boolean;
  onRetry: () => void;
  busy?: boolean;
  topByAppointments: ServiceAnalyticsRow | null;
  menuId: string | null;
  onMenu: (id: string | null) => void;
  onCreate: () => void;
  onEdit: (id: string) => void;
  onToggle: (service: ServiceListItem) => void;
  onDelete: (service: ServiceListItem) => void;
  /** Bouton « Tutoriel » affiché sous l'en-tête. */
  guide?: ReactNode;
};

export function ServicesMobile({
  orgName,
  catalogCount,
  activeCount,
  inactiveCount,
  canWrite,
  financeHidden,
  overview,
  insight,
  searchInput,
  onSearchChange,
  searchRef,
  activeFilter,
  onActiveFilterChange,
  filtered,
  statsById,
  loading,
  loadError,
  onRetry,
  busy,
  topByAppointments,
  menuId,
  onMenu,
  onCreate,
  onEdit,
  onToggle,
  onDelete,
  guide,
}: ServicesMobileProps) {
  const [showFilters, setShowFilters] = useState(false);
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState("default");
  const categories = [...new Set(filtered.map((s) => s.category).filter((c): c is string => !!c))];
  if (category && !categories.includes(category)) categories.push(category);
  const rows = filtered.filter((s) => !category || s.category === category);
  if (sort === "duration") rows.sort((a, b) => a.durationMin - b.durationMin);
  if (sort === "price") rows.sort((a, b) => a.price - b.price);
  if (sort === "name") rows.sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const selected = rows.find((s) => s.id === menuId);
  const stats = selected ? statsById.get(selected.id) : null;
  const filteredView = !!searchInput || !!category || activeFilter !== "all" || sort !== "default";
  function reset() {
    onSearchChange("");
    onActiveFilterChange("all");
    setCategory("");
    setSort("default");
  }
  return (
    <div className="rb-mobile-module flex flex-col gap-3 text-[#321d29] lg:hidden">
      <header data-services-tour="svc-intro" className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1>Services</h1>
          <p className="mt-1 text-xs text-[#735b68]">
            {orgName || "Votre institut"}
            {!canWrite && " · Lecture seule"}
          </p>
        </div>
        {guide}
        {canWrite && (
          <button
            type="button"
            onClick={onCreate}
            disabled={busy}
            data-tour="services-add"
            data-services-tour="svc-add"
            aria-haspopup="dialog"
            className="rb-mobile-fab"
          >
            <Plus aria-hidden />
            <span className="sr-only">Nouveau service</span>
          </button>
        )}
      </header>
      <section
        data-services-tour="svc-metrics"
        className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md"
      >
        <div
          className="grid grid-cols-3 gap-1"
          data-services-tour="svc-status"
          role="group"
          aria-label="Statut des services"
        >
          {(
            [
              ["all", "Tous", catalogCount],
              ["active", "Actifs", activeCount],
              ["inactive", "Inactifs", inactiveCount],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              aria-pressed={activeFilter === id}
              onClick={() => onActiveFilterChange(id)}
              className="rounded-xl p-2 text-center aria-pressed:bg-white/15 aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-white/30"
            >
              <strong className="block text-xl tabular-nums">{loading ? "…" : count}</strong>
              <span className="text-xs font-medium">{label}</span>
            </button>
          ))}
        </div>
        <details className="mt-2 border-t border-white/20 text-sm">
          <summary className="min-h-11 cursor-pointer pt-3 font-semibold">
            Bilan du mois{" "}
            {overview && <span className="float-right text-rose-100">{overview.appointments.value} RDV</span>}
          </summary>
          <div className="space-y-2 pb-2 text-rose-50">
            {overview?.appointments.changePercent != null && (
              <p>Évolution des réservations · {formatPct(overview.appointments.changePercent)}</p>
            )}
            {!financeHidden && overview && (
              <dl className="grid grid-cols-2 gap-2">
                <div>
                  <dt className="text-xs">Chiffre d’affaires</dt>
                  <dd className="font-bold">{formatMad(overview.revenue.value)}</dd>
                </div>
                <div>
                  <dt className="text-xs">Panier moyen</dt>
                  <dd className="font-bold">{formatMad(overview.averageTicket.value)}</dd>
                </div>
              </dl>
            )}
            <p className="text-xs leading-relaxed">{insight}</p>
          </div>
        </details>
      </section>
      <div className="flex gap-2" data-services-tour="svc-search">
        <label className="relative min-w-0 flex-1">
          <Search size={18} className="absolute left-3 top-3.5 text-[#795c6c]" />
          <input
            ref={searchRef}
            type="search"
            value={searchInput}
            onChange={(e) => onSearchChange(e.target.value)}
            aria-label="Rechercher un soin ou une employée"
            placeholder="Soin ou employée"
            className="h-11 w-full rounded-xl bg-white pl-9 pr-2 text-base"
          />
        </label>
        <button
          type="button"
          aria-expanded={showFilters}
          aria-controls="service-filters"
          aria-label="Filtres et tri"
          onClick={() => setShowFilters(!showFilters)}
          className="flex h-11 items-center gap-2 rounded-xl border border-[#eadde4] bg-white px-3 text-sm font-semibold text-[#641331] aria-expanded:bg-[#641331] aria-expanded:text-white"
        >
          <SlidersHorizontal size={17} />
          <span className="hidden min-[375px]:inline">Filtres</span>
        </button>
      </div>
      <div
        hidden={!showFilters}
        id="service-filters"
        className="space-y-3 rounded-2xl bg-white p-3 text-sm font-medium shadow-sm"
      >
        <label className="block">
          Catégorie
          <select className={field} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Toutes les catégories</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="block">
          Trier par
          <select className={field} value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="default">Ordre du catalogue</option>
            <option value="name">Nom de A à Z</option>
            <option value="price">Prix croissant</option>
            <option value="duration">Durée croissante</option>
          </select>
        </label>
        <button
          type="button"
          className="rb-btn-accent min-h-11 w-full rounded-xl bg-[#641331] font-semibold text-white"
          onClick={() => setShowFilters(false)}
        >
          Voir les résultats ({rows.length})
        </button>
      </div>
      <div className="flex min-h-9 items-center justify-between gap-2">
        <h2 className="text-lg font-bold" aria-live="polite">
          Catalogue <span className="text-sm font-medium text-[#725d68]">({rows.length})</span>
        </h2>
        {filteredView && (
          <button
            type="button"
            onClick={reset}
            className="min-h-11 text-sm font-semibold text-[#641331] underline"
          >
            Réinitialiser
          </button>
        )}
      </div>
      <section className="space-y-3" data-services-tour={!loading && rows.length ? "svc-list" : undefined}>
        {loading ? (
          <p role="status">Chargement…</p>
        ) : loadError && !catalogCount ? (
          <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm">
            <p>Impossible de charger les services.</p>
            <button type="button" onClick={onRetry} className={cn(action, "mt-3 px-4")}>
              Réessayer
            </button>
          </div>
        ) : !rows.length ? (
          <p className="rounded-2xl bg-white p-5 text-center text-sm">
            {catalogCount ? "Aucun service ne correspond à ces filtres." : "Aucun service dans le catalogue."}
          </p>
        ) : (
          rows.map((s, index) => {
            const tour = (id: string) => (index === 0 ? id : undefined);
            const Icon = categoryIcon(s.category);
            const best = topByAppointments?.serviceId === s.id && topByAppointments.appointments > 0;
            return (
              <article
                key={s.id}
                data-services-tour={tour("svc-card")}
                className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]"
              >
                <button
                  type="button"
                  aria-haspopup="dialog"
                  className="flex w-full items-start gap-3 text-left"
                  onClick={() => onMenu(s.id)}
                >
                  {s.imageUrl ? (
                    <ServiceResponsiveImage
                      imageUrl={s.imageUrl}
                      alt=""
                      variant="thumb"
                      className="h-16 w-16 shrink-0 rounded-xl bg-[#fff5f9] object-contain"
                    />
                  ) : (
                    <span className="grid h-16 w-16 shrink-0 place-items-center rounded-xl bg-[#f9ecf2] text-[#781842]">
                      <Icon size={27} />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                      <span
                        data-services-tour={tour("svc-card-status")}
                        className={cn(
                          "rounded-full px-2 py-0.5",
                          s.active ? "bg-emerald-50 text-emerald-900" : "bg-stone-100 text-stone-700",
                        )}
                      >
                        {s.active ? "Actif" : "Inactif"}
                      </span>
                      {best ? (
                        <span className="inline-flex items-center gap-1 text-amber-900">
                          <Star size={12} />
                          Le plus demandé
                        </span>
                      ) : (
                        s.category
                      )}
                    </span>
                    <strong className="mt-1 block text-base leading-snug">{s.name}</strong>
                    <span
                      className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1"
                      data-services-tour={tour("svc-card-meta")}
                    >
                      <strong className="text-[#781842]">{formatPrice(s.price)}</strong>
                      <span className="inline-flex items-center gap-1 text-xs text-[#725d68]">
                        <Clock size={14} />
                        {formatDuration(s.durationMin)}
                      </span>
                    </span>
                  </span>
                </button>
                <p
                  data-services-tour={tour("svc-card-staff")}
                  className="my-3 flex items-center gap-2 text-xs text-[#725d68]"
                >
                  <Users size={15} className="shrink-0" />
                  {s.staffNames.length
                    ? s.staffNames.slice(0, 2).join(", ") +
                      (s.staffNames.length > 2 ? " +" + (s.staffNames.length - 2) : "")
                    : "Aucune employée affectée"}
                </p>
                <div className="flex gap-2">
                  {canWrite && (
                    <button
                      type="button"
                      data-services-tour={tour("svc-card-edit")}
                      disabled={busy}
                      onClick={() => onEdit(s.id)}
                      className={cn(action, "rb-btn-accent")}
                    >
                      <Pencil size={16} />
                      Modifier
                    </button>
                  )}
                  <button
                    type="button"
                    data-services-tour={canWrite ? tour("svc-card-menu") : undefined}
                    onClick={() => onMenu(s.id)}
                    aria-haspopup="dialog"
                    className={cn(action, "border border-[#eadde4] bg-white")}
                  >
                    <MoreHorizontal size={17} />
                    {canWrite ? "Options" : "Détails"}
                  </button>
                </div>
              </article>
            );
          })
        )}
      </section>
      <PremiumSidePanel
        open={!!selected}
        onClose={() => onMenu(null)}
        title="Détails du service"
        className="rb-service-sheet"
      >
        {selected && (
          <div className="space-y-4 [overflow-wrap:anywhere]">
            <div className="rounded-2xl bg-[#641331] p-4 text-white">
              <p className="text-xs text-rose-100">
                {selected.category} {selected.active ? "· Actif" : "· Inactif"}
              </p>
              <h3 className="my-1 text-lg font-bold">{selected.name}</h3>
              <p>
                {formatPrice(selected.price)} · {formatDuration(selected.durationMin)}
              </p>
            </div>
            {selected.description && <p className="whitespace-pre-line text-sm">{selected.description}</p>}
            <div className="space-y-2 text-sm">
              <p>
                <strong>Équipe</strong> · {selected.staffNames.join(", ") || "Aucune employée affectée"}
              </p>
              <p>Produits associés · {selected.productCount}</p>
              {stats && (
                <p>
                  Ce mois · {stats.appointments} RDV{!financeHidden && " · " + formatMad(stats.revenue)}
                </p>
              )}
            </div>
            {canWrite && (
              <div className="grid gap-2">
                <button type="button" disabled={busy} onClick={() => onEdit(selected.id)} className={cn(action, "rb-btn-accent")}>
                  <Pencil size={16} />
                  Modifier
                </button>
                <button type="button" disabled={busy} onClick={() => onToggle(selected)} className={action}>
                  <Power size={16} />
                  {selected.active ? "Désactiver" : "Réactiver"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onDelete(selected)}
                  className={cn(action, "bg-red-50 text-red-800")}
                >
                  <Trash2 size={16} />
                  Supprimer
                </button>
              </div>
            )}
          </div>
        )}
      </PremiumSidePanel>
    </div>
  );
}
const action =
  "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-[#f8ebf1] text-sm font-semibold text-[#641331] disabled:opacity-50";
const field = "mt-1 h-11 w-full rounded-xl border border-[#eadde4] bg-white px-2 text-base";
