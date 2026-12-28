"use client";

import Link from "next/link";
import { useState } from "react";
import { CalendarDays, Eye, MessageCircle, Pencil, Phone, Search, SlidersHorizontal } from "lucide-react";
import { whatsappHref } from "@/components/customers/customers-helpers";
import {
  commissionRuleLabel,
  formatHireLabel,
  staffInitials,
  statusChipClass,
} from "@/components/staff/staff-helpers";
import { PremiumSidePanel } from "@/components/ui/premium-side-panel";
import { cn } from "@/lib/utils";
import { formatMad } from "@/modules/analytics/service";
import { STAFF_STATUS_LABEL, type StaffDetail, type StaffListItem } from "@/types/staff";

export type StaffFilter = "all" | "active" | "leave" | "top";

type StaffMobileProps = {
  total: number;
  activeCount: number;
  leaveCount: number;
  canWrite: boolean;
  canCommissions: boolean;
  showFinance: boolean;
  /** Soins honorés du mois ; null tant que l'indicateur n'est pas chargé. */
  appointments: number | null;
  /** Chiffre d’affaires du mois ; null sans donnée mensuelle. */
  teamRevenue: number | null;
  satisfaction: number | null;
  searchInput: string;
  onSearchChange: (value: string) => void;
  filter: StaffFilter;
  onFilterChange: (filter: StaffFilter) => void;
  roles: string[];
  roleFilter: string;
  onRoleChange: (role: string) => void;
  filtered: StaffListItem[];
  topSellerIds: Set<string>;
  loading: boolean;
  loadError: boolean;
  onRetry: () => void;
  /** Fiche complète de l'employée ouverte, si déjà chargée. */
  detail: StaffDetail | null;
  onSelect: (id: string) => void;
  onEdit: (id: string) => void;
};

export function StaffMobile({
  total,
  activeCount,
  leaveCount,
  canWrite,
  canCommissions,
  showFinance,
  appointments,
  teamRevenue,
  satisfaction,
  searchInput,
  onSearchChange,
  filter,
  onFilterChange,
  roles,
  roleFilter,
  onRoleChange,
  filtered,
  topSellerIds,
  loading,
  loadError,
  onRetry,
  detail,
  onSelect,
  onEdit,
}: StaffMobileProps) {
  const [showFilters, setShowFilters] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = filtered.find((s) => s.id === openId) ?? null;
  const current = detail && detail.id === open?.id ? detail : null;
  const person = current ?? open;
  const hire = person ? formatHireLabel(person.hireDate) : null;
  const skills = current
    ? current.services.filter((s) => s.active).map((s) => s.serviceName)
    : (open?.serviceNames ?? []);
  const filteredView = !!searchInput || filter !== "all" || roleFilter !== "all";

  function show(id: string) {
    onSelect(id);
    setOpenId(id);
  }

  return (
    <div className="rb-mobile-module flex flex-col gap-3 text-[#321d29] lg:hidden">
      <section
        data-staff-tour="team-metrics"
        className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md"
      >
        <div className="grid grid-cols-4 gap-1" data-staff-tour="team-status" role="group" aria-label="Filtrer l’équipe">
          {(
            [
              ["all", "Toutes", total],
              ["active", "Actives", activeCount],
              ["leave", "Congé", leaveCount],
              ["top", "Top", topSellerIds.size],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => onFilterChange(id)}
              className="min-h-11 rounded-xl p-2 text-center aria-pressed:bg-white/15 aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-white/30"
            >
              <strong className="block text-xl tabular-nums">{loading ? "…" : count}</strong>
              <span className="text-xs font-medium">{label}</span>
            </button>
          ))}
        </div>
        <details className="mt-2 border-t border-white/20 text-sm">
          <summary className="min-h-11 cursor-pointer pt-3 font-semibold">
            Bilan du mois
            {appointments != null && <span className="float-right text-rose-100">{appointments} RDV</span>}
          </summary>
          <dl className="grid grid-cols-2 gap-2 pb-2 text-rose-50">
            {showFinance && (
              <div>
                <dt className="text-xs">Chiffre d’affaires</dt>
                <dd className="font-bold">{teamRevenue != null ? formatMad(teamRevenue) : "—"}</dd>
              </div>
            )}
            <div>
              <dt className="text-xs">Satisfaction</dt>
              <dd className="font-bold">{satisfaction != null ? `${satisfaction}/5` : "—"}</dd>
            </div>
          </dl>
        </details>
      </section>

      <div className="flex gap-2" data-staff-tour="team-search">
        <label className="relative min-w-0 flex-1">
          <Search size={18} className="absolute left-3 top-3.5 text-[#795c6c]" aria-hidden />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => onSearchChange(e.target.value)}
            aria-label="Rechercher une employée, un poste ou un service"
            placeholder="Nom, poste, service"
            className="h-11 w-full rounded-xl bg-white pl-9 pr-2 text-base"
          />
        </label>
        <button
          type="button"
          data-staff-tour="team-poste"
          aria-expanded={showFilters}
          aria-controls="staff-mobile-filters"
          aria-label="Filtrer par poste"
          onClick={() => setShowFilters(!showFilters)}
          className="flex h-11 items-center gap-2 rounded-xl border border-[#eadde4] bg-white px-3 text-sm font-semibold text-[#641331] aria-expanded:bg-[#641331] aria-expanded:text-white"
        >
          <SlidersHorizontal size={17} aria-hidden />
          <span className="hidden min-[375px]:inline">Filtres</span>
        </button>
      </div>

      <div hidden={!showFilters} id="staff-mobile-filters" className="rounded-2xl bg-white p-3 text-sm font-medium shadow-sm">
        <label className="block">
          Poste
          <select
            value={roleFilter}
            onChange={(e) => onRoleChange(e.target.value)}
            className="mt-1 h-11 w-full rounded-xl border border-[#eadde4] bg-white px-2 text-base"
          >
            <option value="all">Tous les postes</option>
            {roles.map((role) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex min-h-9 items-center justify-between gap-2">
        <h2 className="text-lg font-bold" aria-live="polite">
          Équipe <span className="text-sm font-medium text-[#725d68]">({filtered.length})</span>
        </h2>
        {filteredView && (
          <button
            type="button"
            onClick={() => {
              onSearchChange("");
              onFilterChange("all");
              onRoleChange("all");
            }}
            className="min-h-11 text-sm font-semibold text-[#641331] underline"
          >
            Réinitialiser
          </button>
        )}
      </div>

      <section className="space-y-3">
        {loading ? (
          <p role="status">Chargement…</p>
        ) : loadError && !total ? (
          <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm">
            <p>Impossible de charger les employées.</p>
            <button type="button" onClick={onRetry} className={cn(action, "mt-3 px-4")}>
              Réessayer
            </button>
          </div>
        ) : !filtered.length ? (
          <p data-staff-tour="team-list" className="rounded-2xl bg-white p-5 text-center text-sm">
            {total ? "Aucune employée ne correspond à ces filtres." : "Aucune employée pour le moment."}
          </p>
        ) : (
          filtered.map((s, index) => (
            <article
              key={s.id}
              data-staff-tour={index === 0 ? "team-list" : undefined}
              className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]"
            >
              <button type="button" aria-haspopup="dialog" onClick={() => show(s.id)} className="flex w-full items-start gap-3 text-left">
                <span className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-[#f9ecf2] text-base font-bold text-[#781842]">
                  {staffInitials(s.firstName, s.lastName)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                    <span className={cn("rounded-full px-2 py-0.5", statusChipClass(s.status))}>
                      {STAFF_STATUS_LABEL[s.status]}
                    </span>
                    {topSellerIds.has(s.id) && <span className="text-amber-900">Top vendeuse</span>}
                  </span>
                  <strong className="mt-1 block text-base leading-snug">{s.displayName}</strong>
                  <span className="block text-xs text-[#725d68]">{s.position || "Collaboratrice"}</span>
                  <span className="mt-1 flex flex-wrap gap-x-3 text-xs text-[#725d68]">
                    <span>{s.appointmentCount} RDV</span>
                    {showFinance && <strong className="text-[#781842]">{formatMad(s.revenue)}</strong>}
                  </span>
                </span>
              </button>
              <div className="mt-3 flex gap-2">
                {canWrite && (
                  <button type="button" onClick={() => onEdit(s.id)} className={cn(action, "rb-btn-accent")}>
                    <Pencil size={16} aria-hidden />
                    Modifier
                  </button>
                )}
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => show(s.id)}
                  className={cn(action, "border border-[#eadde4] bg-white")}
                >
                  <Eye size={16} aria-hidden />
                  Fiche
                </button>
              </div>
            </article>
          ))
        )}
      </section>

      <PremiumSidePanel open={!!open} onClose={() => setOpenId(null)} title="Fiche employée">
        {person && open && (
          <div className="space-y-4 text-sm text-[#321d29] [overflow-wrap:anywhere]">
            <div className="rounded-2xl bg-[#641331] p-4 text-white">
              <p className="text-xs text-rose-100">
                {person.position || "Collaboratrice"} · {STAFF_STATUS_LABEL[person.status]}
              </p>
              <h3 className="mt-1 text-lg font-bold">{person.displayName}</h3>
            </div>
            {/* Ne jamais couper un libellé : « WhatsApp » prend sa largeur, les voisins cèdent. */}
            <div className="flex gap-2 [overflow-wrap:normal]" data-staff-tour="team-actions">
              <Link href="/staff/?tab=planning" onClick={() => setOpenId(null)} className={action}>
                <CalendarDays size={16} aria-hidden />
                Planning
              </Link>
              {person.phone && (
                <>
                  <a href={`tel:${person.phone}`} className={action}>
                    <Phone size={16} aria-hidden />
                    Appeler
                  </a>
                  <a
                    href={whatsappHref(person.phone, person.firstName)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={action}
                  >
                    <MessageCircle size={16} aria-hidden />
                    WhatsApp
                  </a>
                </>
              )}
            </div>
            <div className="space-y-1" data-staff-tour="team-contact">
              <p>Téléphone · {person.phone || "non renseigné"}</p>
              <p>E-mail · {person.email || "non renseigné"}</p>
              <p>Arrivée · {hire || "non renseignée"}</p>
              {canCommissions && current && <p>Rémunération · {commissionRuleLabel(current.commissions)}</p>}
            </div>
            <div data-staff-tour="team-skills">
              <strong>Services autorisés</strong>
              <p className="mt-1">{skills.join(", ") || "Aucun service renseigné."}</p>
            </div>
            <p data-staff-tour="team-perf">
              <strong>Performance</strong> · {open.appointmentCount} RDV
              {showFinance && ` · ${formatMad(open.revenue)}`}
              {open.rating != null && ` · ${open.rating}/5`}
            </p>
            {canWrite && (
              <button
                type="button"
                onClick={() => {
                  setOpenId(null);
                  onEdit(open.id);
                }}
                className={cn(action, "rb-btn-accent w-full bg-[#641331] text-white")}
              >
                <Pencil size={16} aria-hidden />
                Modifier
              </button>
            )}
          </div>
        )}
      </PremiumSidePanel>
    </div>
  );
}

const action =
  "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-[#f8ebf1] text-sm font-semibold text-[#641331]";
