"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import {
  CalendarDays,
  Eye,
  Pencil,
  Plus,
  Power,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Wrench,
} from "lucide-react";
import {
  formatTime,
  isSameLocalDay,
  liveChipClass,
  liveStatus,
  LIVE_STATUS_LABEL,
  remainingMinutes,
  resourceTypeIcon,
  todayISO,
} from "@/components/resources/resource-helpers";
import { ServiceResponsiveImage } from "@/components/services/service-responsive-image";
import { PremiumSidePanel } from "@/components/ui/premium-side-panel";
import { cn } from "@/lib/utils";
import { formatMad } from "@/modules/analytics/service";
import { getResource, getResourceAvailability } from "@/modules/resources/service";
import type { AnalyticsOverview } from "@/types/analytics";
import type { Appointment } from "@/types/appointment";
import type {
  MaintenanceType,
  ResourceAvailability,
  ResourceAvailabilitySlot,
  ResourceDetail,
  ResourceListItem,
  ResourceType,
} from "@/types/resource";
import {
  isBlockingMaintenance,
  MAINTENANCE_STATUS_LABEL,
  MAINTENANCE_TYPE_LABEL,
  RESOURCE_TYPE_LABEL,
} from "@/types/resource";

type StatusFilter = "all" | "free" | "busy" | "maintenance";
type AppointmentsState = "loading" | "ready" | "failed";

type ResourcesMobileProps = {
  orgName: string;
  catalogCount: number;
  activeCount: number;
  availableCount: number;
  occupiedCount: number;
  maintenanceCount: number;
  canWrite: boolean;
  financeHidden: boolean;
  overview: AnalyticsOverview | null;
  /** Phrase sur les rendez-vous du jour ; vide tant qu'ils ne sont pas connus. */
  insight: string;
  searchInput: string;
  onSearchChange: (value: string) => void;
  typeFilter: ResourceType | "";
  onTypeFilter: (type: ResourceType | "") => void;
  typeCounts: [ResourceType, number][];
  filtered: ResourceListItem[];
  loading: boolean;
  loadError?: boolean;
  onRetry?: () => void;
  /** Sans les rendez-vous, ni « Disponible » ni « 0 RDV » ne peuvent être affirmés. */
  appointmentsState?: AppointmentsState;
  onRetryAppointments?: () => void;
  /** Rend `true` quand la sélection est acceptée (jamais pendant la visite guidée). */
  onSelect: (id: string) => true | void;
  currentOf: (id: string) => Appointment | undefined;
  nextOf: (id: string) => Appointment | undefined;
  todayCountOf: (id: string) => number;
  onCreate: () => void;
  onEdit: (id: string) => void;
  onToggle: (row: ResourceListItem) => void;
  onDelete: (row: ResourceListItem) => void;
  onMaintenance: (row: ResourceListItem) => void;
  /** Bouton « Tutoriel » affiché dans l'en-tête. */
  guide?: ReactNode;
};

export function ResourcesMobile({
  orgName,
  catalogCount,
  activeCount,
  availableCount,
  occupiedCount,
  maintenanceCount,
  canWrite,
  financeHidden,
  overview,
  insight,
  searchInput,
  onSearchChange,
  typeFilter,
  onTypeFilter,
  typeCounts,
  filtered,
  loading,
  loadError = false,
  onRetry,
  appointmentsState = "ready",
  onRetryAppointments,
  onSelect,
  currentOf,
  nextOf,
  todayCountOf,
  onCreate,
  onEdit,
  onToggle,
  onDelete,
  onMaintenance,
  guide,
}: ResourcesMobileProps) {
  const [showFilters, setShowFilters] = useState(false);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const open = filtered.find((r) => r.id === openId) ?? null;
  const known = appointmentsState === "ready";
  const unavailable = loadError && !catalogCount;
  // « Libres » et « En soin » n'ont pas de sens sans les rendez-vous.
  const activeStatus = !known && (status === "free" || status === "busy") ? "all" : status;
  const shown = filtered.filter((r) => matchesStatus(activeStatus, r, Boolean(currentOf(r.id))));
  // Le type filtré reste proposé même s'il ne reste aucune ressource de ce type.
  const typeOptions: [ResourceType, number][] =
    typeFilter && !typeCounts.some(([t]) => t === typeFilter) ? [...typeCounts, [typeFilter, 0]] : typeCounts;
  const filteredView = Boolean(searchInput || typeFilter) || activeStatus !== "all";

  useEffect(() => {
    if (openId && !open) setOpenId(null);
  }, [openId, open]);

  function show(id: string) {
    if (onSelect(id) === true) setOpenId(id);
  }

  function reset() {
    onSearchChange("");
    onTypeFilter("");
    setStatus("all");
  }

  const tiles = [
    ["all", "Toutes", catalogCount, true],
    ["free", "Libres", availableCount, known],
    ["busy", "En soin", occupiedCount, known],
    ["maintenance", "Maintenance", maintenanceCount, true],
  ] as const;

  return (
    <div className="rb-mobile-module flex flex-col gap-3 text-[#321d29] lg:hidden">
      <header data-resources-tour="res-intro" className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1>Ressources</h1>
          <p className="mt-1 text-xs text-[#735b68]">
            {orgName || "Votre institut"}
            {!canWrite && " · Lecture seule"}
          </p>
          <p data-resources-tour="res-collision" className="mt-1 flex items-start gap-1.5 text-xs text-[#735b68]">
            <ShieldCheck size={14} className="mt-px shrink-0 text-emerald-700" aria-hidden />
            Doubles réservations et maintenances bloquées dans l’agenda.
          </p>
        </div>
        {guide}
        {canWrite && (
          <button
            type="button"
            onClick={onCreate}
            data-tour="resources-add"
            data-resources-tour="res-add"
            aria-haspopup="dialog"
            className="rb-mobile-fab"
          >
            <Plus aria-hidden />
            <span className="sr-only">Ajouter une ressource</span>
          </button>
        )}
      </header>

      <section
        data-resources-tour="res-metrics"
        className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md"
      >
        <div className="grid grid-cols-4 gap-1" role="group" aria-label="Filtrer par disponibilité">
          {tiles.map(([id, label, count, usable]) => (
            <button
              key={id}
              type="button"
              aria-pressed={activeStatus === id}
              disabled={!usable}
              onClick={() => setStatus(id)}
              className="min-h-11 min-w-0 rounded-xl py-2 text-center aria-pressed:bg-white/15 aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-white/30"
            >
              <strong className="block text-xl tabular-nums">
                {loading || (!usable && appointmentsState === "loading") ? "…" : unavailable || !usable ? "—" : count}
              </strong>
              <span className="block truncate text-[11px] font-medium max-[339px]:text-[10px]">{label}</span>
            </button>
          ))}
        </div>
        <details className="mt-2 border-t border-white/20 text-sm">
          <summary className="min-h-11 cursor-pointer pt-3 font-semibold">Bilan</summary>
          <div className="space-y-1 pb-2 text-rose-50">
            {!loading && !unavailable && insight && <p className="leading-relaxed">{insight}</p>}
            {!loading && !unavailable && (
              <p>
                {activeCount} {activeCount > 1 ? "ressources actives" : "ressource active"} sur {catalogCount}
              </p>
            )}
            {!financeHidden && (
              <p>
                Chiffre d’affaires du mois (institut) ·{" "}
                <strong>{overview ? formatMad(overview.revenue.value) : "—"}</strong>
              </p>
            )}
          </div>
        </details>
      </section>

      {appointmentsState === "failed" && !loading && !unavailable && (
        <div role="alert" className="flex items-center gap-3 rounded-2xl bg-amber-50 px-3 py-1 text-xs text-amber-900">
          <p className="min-w-0 flex-1">Rendez-vous indisponibles : la disponibilité en direct n’est pas affichée.</p>
          <button type="button" onClick={onRetryAppointments} className="min-h-11 shrink-0 font-semibold underline">
            Réessayer
          </button>
        </div>
      )}

      <div className="flex gap-2" data-resources-tour="res-search">
        <label className="relative min-w-0 flex-1">
          <Search size={18} className="absolute left-3 top-3.5 text-[#795c6c]" aria-hidden />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => onSearchChange(e.target.value)}
            aria-label="Rechercher une ressource, un emplacement ou une prestation"
            placeholder="Nom, lieu, prestation"
            className="h-11 w-full rounded-xl bg-white pl-9 pr-2 text-base"
          />
        </label>
        <button
          type="button"
          data-resources-tour="res-filters"
          aria-expanded={showFilters}
          aria-controls="resource-mobile-filters"
          aria-label="Filtrer par type"
          onClick={() => setShowFilters(!showFilters)}
          className="flex h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-[#eadde4] bg-white px-3 text-sm font-semibold text-[#641331] aria-expanded:bg-[#641331] aria-expanded:text-white"
        >
          <SlidersHorizontal size={17} aria-hidden />
          <span className="hidden min-[375px]:inline">Filtres</span>
        </button>
      </div>

      <div
        hidden={!showFilters}
        id="resource-mobile-filters"
        className="space-y-3 rounded-2xl bg-white p-3 text-sm font-medium shadow-sm"
      >
        <label className="block">
          Type de ressource
          <select
            value={typeFilter}
            onChange={(e) => onTypeFilter(e.target.value as ResourceType | "")}
            className="mt-1 h-11 w-full rounded-xl border border-[#eadde4] bg-white px-2 text-base"
          >
            <option value="">Tous les types ({catalogCount})</option>
            {typeOptions.map(([type, count]) => (
              <option key={type} value={type}>
                {RESOURCE_TYPE_LABEL[type]} ({count})
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => setShowFilters(false)}
          className="rb-btn-accent min-h-11 w-full rounded-xl bg-[#641331] font-semibold text-white"
        >
          Voir les résultats ({shown.length})
        </button>
      </div>

      <div className="flex min-h-9 items-center justify-between gap-2">
        <h2 className="text-lg font-bold" aria-live="polite">
          {typeFilter ? RESOURCE_TYPE_LABEL[typeFilter] : "Liste"}{" "}
          <span className="text-sm font-medium text-[#725d68]">({shown.length})</span>
        </h2>
        {filteredView && (
          <button type="button" onClick={reset} className="min-h-11 text-sm font-semibold text-[#641331] underline">
            Réinitialiser
          </button>
        )}
      </div>

      <section className="space-y-3" data-resources-tour={!loading && shown.length ? "res-list" : undefined}>
        {loading ? (
          <p role="status">Chargement…</p>
        ) : unavailable ? (
          <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm">
            <p>Impossible de charger les ressources.</p>
            <button type="button" onClick={onRetry} className={cn(action, "mt-3 px-4")}>
              Réessayer
            </button>
          </div>
        ) : !shown.length ? (
          <p className="rounded-2xl bg-white p-5 text-center text-sm">
            {catalogCount
              ? "Aucune ressource ne correspond à ces filtres."
              : canWrite
                ? "Aucune ressource pour le moment. Ajoutez une cabine ou un équipement avec le bouton +."
                : "Aucune ressource pour le moment."}
          </p>
        ) : (
          shown.map((r, index) => {
            const tour = (target: string) => (index === 0 ? target : undefined);
            const current = currentOf(r.id);
            const next = nextOf(r.id);
            const chip = statusChip(r, current, next, known);
            return (
              <article
                key={r.id}
                data-resources-tour={tour("res-card")}
                className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]"
              >
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => show(r.id)}
                  className="flex w-full items-start gap-3 text-left"
                >
                  <Thumb resource={r} />
                  <span className="min-w-0 flex-1">
                    <span
                      data-resources-tour={tour("res-card-status")}
                      className={cn("inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold", chip.className)}
                    >
                      {chip.label}
                    </span>
                    <strong className="mt-1 block text-base leading-snug">{r.name}</strong>
                    <span className="block text-xs text-[#725d68]">
                      {RESOURCE_TYPE_LABEL[r.type]}
                      {r.location ? ` · ${r.location}` : ""}
                    </span>
                    <span className="mt-1 block text-xs text-[#725d68]">
                      {todayLabel(todayCountOf(r.id), appointmentsState)} · capacité {r.capacity}
                    </span>
                  </span>
                </button>
                <Live current={current} next={next} />
                <div
                  className={cn(
                    "mt-3 grid gap-2",
                    // Colonnes inégales : « Maintenance » ne tient pas dans un tiers de carte.
                    canWrite ? "grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_minmax(0,.8fr)]" : "grid-cols-2",
                  )}
                >
                  {canWrite ? (
                    <>
                      <button
                        type="button"
                        data-resources-tour={tour("res-card-edit")}
                        onClick={() => onEdit(r.id)}
                        className={cn(action, "rb-btn-accent")}
                      >
                        <Pencil size={15} className={actionIcon} aria-hidden />
                        Modifier
                      </button>
                      <button
                        type="button"
                        data-resources-tour={tour("res-maintenance")}
                        aria-haspopup="dialog"
                        onClick={() => onMaintenance(r)}
                        className={cn(action, "rb-btn-accent")}
                      >
                        <Wrench size={15} className={actionIcon} aria-hidden />
                        Maintenance
                      </button>
                    </>
                  ) : (
                    <Link href="/staff/?tab=planning" className={action}>
                      <CalendarDays size={15} className={actionIcon} aria-hidden />
                      Planning équipe
                    </Link>
                  )}
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    onClick={() => show(r.id)}
                    className={cn(action, "border border-[#eadde4] bg-white")}
                  >
                    <Eye size={15} className={actionIcon} aria-hidden />
                    Fiche
                  </button>
                </div>
              </article>
            );
          })
        )}
      </section>

      <PremiumSidePanel open={!!open} onClose={() => setOpenId(null)} title="Fiche ressource">
        {open && (
          <ResourceSheet
            resource={open}
            current={currentOf(open.id)}
            next={nextOf(open.id)}
            todayCount={todayCountOf(open.id)}
            appointmentsState={appointmentsState}
            canWrite={canWrite}
            onClose={() => setOpenId(null)}
            onEdit={() => {
              setOpenId(null);
              onEdit(open.id);
            }}
            onMaintenance={() => {
              setOpenId(null);
              onMaintenance(open);
            }}
            onToggle={() => onToggle(open)}
            onDelete={() => onDelete(open)}
          />
        )}
      </PremiumSidePanel>
    </div>
  );
}

/** Contenu de la fiche : le détail et le planning du jour sont rechargés à chaque ouverture. */
function ResourceSheet({
  resource,
  current,
  next,
  todayCount,
  appointmentsState,
  canWrite,
  onClose,
  onEdit,
  onMaintenance,
  onToggle,
  onDelete,
}: {
  resource: ResourceListItem;
  current?: Appointment;
  next?: Appointment;
  todayCount: number;
  appointmentsState: AppointmentsState;
  canWrite: boolean;
  onClose: () => void;
  onEdit: () => void;
  onMaintenance: () => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  // undefined : en cours de chargement ; null : chargement en échec.
  const [detail, setDetail] = useState<ResourceDetail | null | undefined>(undefined);
  const [day, setDay] = useState<ResourceAvailability | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const chip = statusChip(resource, current, next, appointmentsState === "ready");

  useEffect(() => {
    let cancelled = false;
    setDetail(undefined);
    setDay(undefined);
    getResource(resource.id)
      .then((value) => !cancelled && setDetail(value))
      .catch(() => !cancelled && setDetail(null));
    getResourceAvailability(resource.id, todayISO())
      .then((value) => !cancelled && setDay(value))
      .catch(() => !cancelled && setDay(null));
    return () => {
      cancelled = true;
    };
  }, [resource.id, attempt]);

  const slots = [...(day?.slots ?? [])].sort((a, b) => a.startAt.localeCompare(b.startAt));
  const services = detail
    ? detail.services.map((s) => (s.active ? s.serviceName : `${s.serviceName} (désactivée)`))
    : resource.serviceNames;
  const maintenances = (detail?.maintenances ?? [])
    .filter((m) => isBlockingMaintenance(m.status))
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
  const retry = () => setAttempt((value) => value + 1);

  return (
    <div className="space-y-4 text-sm text-[#321d29] [overflow-wrap:anywhere]">
      <div className="rounded-2xl bg-[#641331] p-4 text-white">
        <p className="text-xs text-rose-100">
          {RESOURCE_TYPE_LABEL[resource.type]}
          {resource.location ? ` · ${resource.location}` : ""}
        </p>
        <h3 className="my-1 text-lg font-bold">{resource.name}</h3>
        <p className="flex flex-wrap items-center gap-2 text-xs">
          <span className={cn("rounded-full px-2 py-0.5 font-semibold", chip.className)}>{chip.label}</span>
          <span>
            {todayLabel(todayCount, appointmentsState)} · capacité {resource.capacity}
          </span>
        </p>
      </div>

      {resource.imageUrl && !imageFailed && (
        <ServiceResponsiveImage
          imageUrl={resource.imageUrl}
          alt={resource.name}
          variant="main"
          onError={() => setImageFailed(true)}
          className="h-40 w-full rounded-2xl bg-[#fff5f9] object-contain"
        />
      )}

      {canWrite && (
        <div className="flex gap-2">
          <button type="button" onClick={onEdit} className={cn(action, "rb-btn-accent")}>
            <Pencil size={16} aria-hidden />
            Modifier
          </button>
          <button type="button" onClick={onMaintenance} className={cn(action, "rb-btn-accent")}>
            <Wrench size={16} aria-hidden />
            Maintenance
          </button>
        </div>
      )}

      <section>
        <h4 className="font-bold">Aujourd’hui</h4>
        <Live current={current} next={next} />
        {day === undefined ? (
          <p role="status" className="mt-1 text-[#725d68]">
            Chargement…
          </p>
        ) : day === null ? (
          <Failed text="Planning du jour indisponible." onRetry={retry} />
        ) : !slots.length ? (
          <p className="mt-1 text-[#725d68]">Aucun créneau occupé aujourd’hui.</p>
        ) : (
          <ul className="mt-1 divide-y divide-[#efdee6]">
            {slots.map((slot) => (
              <li key={`${slot.kind}-${slot.startAt}-${slot.endAt}-${slot.label}`} className="flex gap-3 py-2">
                <span className="w-28 shrink-0 font-semibold tabular-nums">{formatRange(slot.startAt, slot.endAt)}</span>
                <span className="min-w-0">{slotLabel(slot)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h4 className="font-bold">Prestations associées</h4>
        {services.length ? (
          <div className="mt-1 flex flex-wrap gap-1.5">
            {services.map((name, index) => (
              <span key={`${name}-${index}`} className="rounded-full bg-[#f8ebf1] px-2.5 py-1 text-xs">
                {name}
              </span>
            ))}
          </div>
        ) : (
          <p className="mt-1 text-[#725d68]">Aucune prestation liée.</p>
        )}
      </section>

      <section>
        <h4 className="font-bold">Maintenance</h4>
        {detail === undefined ? (
          <p role="status" className="mt-1 text-[#725d68]">
            Chargement…
          </p>
        ) : detail === null ? (
          <Failed text="Détail de la ressource indisponible." onRetry={retry} />
        ) : !maintenances.length ? (
          <p className="mt-1 text-[#725d68]">Aucune maintenance prévue.</p>
        ) : (
          <ul className="mt-1 space-y-2">
            {maintenances.map((item) => (
              <li key={item.id} className="rounded-xl bg-[#fbf0f5] p-3">
                <strong>{MAINTENANCE_TYPE_LABEL[item.type]}</strong> ·{" "}
                {/* Jamais clôturée : la pastille et le compteur ne la comptent plus. */}
                {new Date(item.endAt).getTime() < Date.now() ? "Date passée, à terminer" : MAINTENANCE_STATUS_LABEL[item.status]}
                <span className="block text-xs">{formatRange(item.startAt, item.endAt, true)}</span>
                {item.reason && <span className="block text-xs text-[#725d68]">{item.reason}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {resource.notes && (
        <p>
          <strong>Notes</strong> · {resource.notes}
        </p>
      )}

      <div className="grid gap-2">
        <Link href="/staff/?tab=planning" onClick={onClose} className={action}>
          <CalendarDays size={16} aria-hidden />
          Planning équipe
        </Link>
        {canWrite && (
          <>
            <button type="button" onClick={onToggle} className={action}>
              <Power size={16} aria-hidden />
              {resource.active ? "Désactiver" : "Réactiver"}
            </button>
            <button type="button" onClick={onDelete} className={cn(action, "bg-red-50 text-red-800")}>
              <Trash2 size={16} aria-hidden />
              Supprimer
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function Failed({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div role="alert" className="mt-1 flex items-center justify-between gap-3">
      <p>{text}</p>
      <button type="button" onClick={onRetry} className="min-h-11 shrink-0 font-semibold text-[#641331] underline">
        Réessayer
      </button>
    </div>
  );
}

/** Soin en cours, sinon le prochain rendez-vous, avec son jour quand ce n'est pas aujourd'hui. */
function Live({ current, next }: { current?: Appointment; next?: Appointment }) {
  if (current) {
    return (
      <div className="mt-2 rounded-xl bg-[#fbf0f5] p-2.5 text-xs text-[#725d68]">
        <strong className="block text-[#321d29]">{current.serviceName}</strong>
        {current.staffName} · {current.customerName} · fin {formatTime(current.endAt)} (
        {remainingMinutes(current.endAt)} min)
      </div>
    );
  }
  if (!next) return null;
  return (
    <p className="mt-2 rounded-xl bg-[#fbf0f5] p-2.5 text-xs text-[#725d68]">
      Prochain : {next.serviceName} {whenLabel(next.startAt)}
    </p>
  );
}

function Thumb({ resource }: { resource: ResourceListItem }) {
  const [failed, setFailed] = useState(false);
  const Icon = resourceTypeIcon(resource.type);
  if (resource.imageUrl && !failed) {
    return (
      <ServiceResponsiveImage
        imageUrl={resource.imageUrl}
        alt=""
        variant="thumb"
        onError={() => setFailed(true)}
        className="h-16 w-16 shrink-0 rounded-xl bg-[#fff5f9] object-contain"
      />
    );
  }
  return (
    <span className="grid h-16 w-16 shrink-0 place-items-center rounded-xl bg-[#f9ecf2] text-[#781842]">
      <Icon size={27} aria-hidden />
    </span>
  );
}

/** Mêmes critères que les compteurs de la page, pour que la liste filtrée ait le nombre annoncé. */
function matchesStatus(filter: StatusFilter, resource: ResourceListItem, busy: boolean) {
  if (filter === "free") return resource.active && !resource.upcomingMaintenance && !busy;
  if (filter === "busy") return resource.active && busy;
  if (filter === "maintenance") return resource.upcomingMaintenance;
  return true;
}

function statusChip(
  resource: ResourceListItem,
  current: Appointment | undefined,
  next: Appointment | undefined,
  known: boolean,
) {
  const status = liveStatus(resource, current, next);
  const label =
    // La maintenance signalée peut être planifiée dans plusieurs semaines.
    status === "maintenance"
      ? "Maintenance prévue"
      : status === "available" && !known
        ? "Active"
        : LIVE_STATUS_LABEL[status];
  return { label, className: liveChipClass(status) };
}

function todayLabel(count: number, state: AppointmentsState) {
  if (state === "loading") return "RDV du jour …";
  if (state === "failed") return "RDV du jour —";
  return `${count} RDV aujourd’hui`;
}

function shortDay(iso: string) {
  return new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

function whenLabel(iso: string) {
  if (isSameLocalDay(iso)) return `à ${formatTime(iso)}`;
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (isSameLocalDay(iso, todayISO(tomorrow))) return `demain à ${formatTime(iso)}`;
  return `le ${shortDay(iso)} à ${formatTime(iso)}`;
}

function formatRange(startAt: string, endAt: string, withDay = false) {
  if (!withDay && isSameLocalDay(startAt) && isSameLocalDay(endAt)) {
    return `${formatTime(startAt)} → ${formatTime(endAt)}`;
  }
  return `${shortDay(startAt)} ${formatTime(startAt)} → ${shortDay(endAt)} ${formatTime(endAt)}`;
}

/** L'API nomme les créneaux de maintenance avec le code du type (« Maintenance PREVENTIVE »). */
function slotLabel(slot: ResourceAvailabilitySlot) {
  if (slot.kind !== "maintenance") return slot.label;
  const type = slot.label.replace("Maintenance ", "") as MaintenanceType;
  return `Maintenance ${(MAINTENANCE_TYPE_LABEL[type] ?? "").toLowerCase()}`.trim();
}

const action =
  "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl bg-[#f8ebf1] px-1 text-[13px] font-semibold text-[#641331]";
const actionIcon = "shrink-0 max-[339px]:hidden";
