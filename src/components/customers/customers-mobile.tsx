"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import {
  BarChart3,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Download,
  MessageCircle,
  Pencil,
  Search,
  UserPlus,
  Wallet,
  X,
} from "lucide-react";
import { SendCustomerWhatsAppButton } from "@/components/customers/send-customer-whatsapp-button";
import {
  customerInitials,
  formatRelativeVisit,
  segmentBadge,
} from "@/components/customers/customers-helpers";
import { cn } from "@/lib/utils";
import { formatMad, formatPct } from "@/modules/analytics/service";
import { formatSegmentLabel } from "@/modules/customers/service";
import type { AnalyticsOverview } from "@/types/analytics";
import type { CustomerKpis, CustomerListItem, CustomerSegment } from "@/types/customer";

const SEGMENTS: CustomerSegment[] = ["ALL", "ACTIVE", "NEW", "VIP", "AT_RISK"];

type CustomersMobileProps = {
  orgName: string;
  canSendWhatsApp: boolean;
  canBook: boolean;
  canCash: boolean;
  kpis: CustomerKpis;
  overview: AnalyticsOverview | null;
  reactivationPotential: number | null;
  financeHidden: boolean;
  canWrite: boolean;
  canExport: boolean;
  searchInput: string;
  onSearchChange: (value: string) => void;
  segment: CustomerSegment;
  onSegmentChange: (segment: CustomerSegment) => void;
  segmentCount: (segment: CustomerSegment) => number;
  rows: CustomerListItem[];
  loading: boolean;
  total: number;
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  onNewCustomer: () => void;
  onEdit: (id: string) => void;
  onExport: () => void;
  loadFailed: boolean;
  onRetry: () => void;
};

const iconButton =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-[#eadde3] bg-white text-[#641331] active:bg-[#fbdce8]";

export function CustomersMobile(props: CustomersMobileProps) {
  const {
    orgName,
    canSendWhatsApp,
    canBook,
    canCash,
    kpis,
    overview,
    reactivationPotential,
    financeHidden,
    canWrite,
    canExport,
    searchInput,
    onSearchChange,
    segment,
    onSegmentChange,
    segmentCount,
    rows,
    loading,
    total,
    page,
    totalPages,
    onPageChange,
    onNewCustomer,
    onEdit,
    onExport,
    loadFailed,
    onRetry,
  } = props;
  const [showStats, setShowStats] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLHeadingElement>(null);

  function changePage(next: number) {
    onPageChange(next);
    listRef.current?.focus({ preventScroll: true });
    listRef.current?.scrollIntoView({ block: "start" });
  }

  return (
    <div className="rb-mobile-module flex flex-col lg:hidden">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="rb-mobile-page-title text-[#54112f]">Clientes</h1>
          <p className="mt-1 truncate text-sm text-[#705965]">{orgName || "Votre institut"}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            aria-label="Indicateurs de rétention"
            aria-expanded={showStats}
            aria-controls="customer-mobile-stats"
            onClick={() => setShowStats(!showStats)}
            className={cn(iconButton, "aria-expanded:bg-[#641331] aria-expanded:text-white")}
          >
            <BarChart3 size={20} aria-hidden />
          </button>
          {canExport && (
            <button
              type="button"
              aria-label="Exporter les clientes en CSV"
              onClick={onExport}
              className={iconButton}
            >
              <Download size={19} aria-hidden />
            </button>
          )}
        </div>
      </div>

      {canWrite && (
        <button
          type="button"
          aria-label="Nouvelle cliente"
          aria-haspopup="dialog"
          className="rb-mobile-fab"
          onClick={onNewCustomer}
        >
          <UserPlus aria-hidden />
        </button>
      )}

      <section id="customer-mobile-stats" hidden={!showStats} className="rb-mobile-card p-4">
        <h2 className="font-bold text-[#54112f]">Indicateurs de rétention</h2>
        <dl className="mt-2 grid grid-cols-2 gap-3 text-xs text-[#705965] [&_dd]:text-base [&_dd]:font-bold [&_dd]:text-[#54112f]">
          <div>
            <dt>Actives</dt>
            <dd>{kpis.total ? Math.round((100 * kpis.activeCount) / kpis.total) : 0} %</dd>
          </div>
          <div>
            <dt>Nouvelles sur 30 jours</dt>
            <dd>{kpis.newCount}</dd>
          </div>
          {!financeHidden && (
            <>
              <div>
                <dt>CA du mois</dt>
                <dd>{overview ? formatMad(overview.revenue.value) : "—"}</dd>
              </div>
              <div>
                <dt>Panier moyen</dt>
                <dd>{overview ? formatMad(overview.averageTicket.value) : "—"}</dd>
              </div>
              {reactivationPotential != null && (
                <div>
                  <dt>Potentiel de relance</dt>
                  <dd>{formatMad(reactivationPotential)}</dd>
                </div>
              )}
              {overview?.customers.changePercent != null && (
                <div>
                  <dt>Évolution des clientes</dt>
                  <dd>{formatPct(overview.customers.changePercent)}</dd>
                </div>
              )}
            </>
          )}
        </dl>
      </section>

      <div className="relative">
        <Search
          size={19}
          className="pointer-events-none absolute left-4 top-3.5 text-[#775968]"
          aria-hidden
        />
        <input
          ref={searchRef}
          type="text"
          inputMode="search"
          aria-label="Rechercher une cliente"
          placeholder="Nom ou téléphone"
          className="h-12 w-full rounded-2xl border border-[#eadde3] bg-white pl-11 pr-12 placeholder:text-[#806e77]"
          value={searchInput}
          onChange={(e) => onSearchChange(e.target.value)}
        />
        {searchInput && (
          <button
            type="button"
            aria-label="Effacer la recherche"
            className="absolute right-1 top-0.5 grid size-11 place-items-center text-[#641331]"
            onClick={() => {
              onSearchChange("");
              searchRef.current?.focus();
            }}
          >
            <X size={19} aria-hidden />
          </button>
        )}
      </div>

      <div
        role="group"
        aria-label="Filtrer les clientes"
        className="grid grid-cols-5 gap-1 rounded-2xl border border-[#ecdee3] bg-white p-1"
      >
        {SEGMENTS.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={segment === key}
            onClick={() => onSegmentChange(key)}
            className="flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-xl py-2 text-[#684759] aria-pressed:bg-[#641331] aria-pressed:text-white"
          >
            <span className="text-lg font-bold leading-5 tabular-nums">{loadFailed && !kpis.total ? "—" : segmentCount(key)}</span>
            <span className="text-[11px] font-medium leading-4 sm:text-sm">{formatSegmentLabel(key)}</span>
          </button>
        ))}
      </div>

      <section aria-label="Répertoire" className="space-y-3">
        <h2
          ref={listRef}
          tabIndex={-1}
          aria-live="polite"
          className="scroll-mt-28 text-sm font-semibold text-[#705965]"
        >
          {loading ? "Chargement…" : loadFailed ? "Liste indisponible" : total + " cliente" + (total > 1 ? "s" : "")}
        </h2>
        {!loading && loadFailed && (
          <div role="alert" className="rb-mobile-card flex flex-col items-center gap-2 p-5 text-center text-sm">
            <p>Impossible de charger les clientes.</p>
            <button type="button" className="rb-btn-accent min-h-11 rounded-xl bg-[#641331] px-4 font-semibold text-white" onClick={onRetry}>
              Réessayer
            </button>
          </div>
        )}
        {!loading && !loadFailed && !rows.length && (
          <div className="rb-mobile-card p-5 text-center">
            <p className="text-sm">Aucune cliente trouvée.</p>
            {(segment !== "ALL" || searchInput) && (
              <button
                type="button"
                className="mt-2 min-h-11 font-semibold text-[#641331]"
                onClick={() => {
                  onSearchChange("");
                  onSegmentChange("ALL");
                }}
              >
                Réinitialiser les filtres
              </button>
            )}
          </div>
        )}
        {!loading && !loadFailed &&
          rows.map((c) => {
            const name = (c.firstName + " " + c.lastName).trim();
            const badge = segmentBadge(c.segment);
            const id = encodeURIComponent(c.id);
            return (
              <article
                key={c.id}
                aria-label={name}
                className="rounded-2xl border border-[#ebdfe4] bg-white p-3 shadow-[0_2px_8px_#54112f08]"
              >
                <div className="flex items-center gap-2.5">
                  <span
                    aria-hidden
                    className="grid size-11 shrink-0 place-items-center rounded-full bg-[#f9ebf1] text-sm font-bold text-[#79183f]"
                  >
                    {customerInitials(c.firstName, c.lastName)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <h3 className="min-w-0 text-base font-bold leading-5 [overflow-wrap:anywhere]">
                        {name}
                      </h3>
                      <span
                        className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", badge.className)}
                      >
                        {badge.label}
                      </span>
                    </div>
                    {c.phone && <p className="mt-0.5 text-sm tabular-nums text-[#705965]">{c.phone}</p>}
                  </div>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => onEdit(c.id)}
                      aria-label={"Modifier " + name}
                      className="rb-icon-accent grid size-11 shrink-0 place-items-center rounded-full text-[#79183f] active:bg-[#f9ebf1]"
                    >
                      <Pencil size={17} aria-hidden />
                    </button>
                  )}
                </div>
                <div className="my-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#705965]">
                  <span>{c.visits} RDV</span>
                  <span aria-hidden>·</span>
                  <span>
                    <span className="sr-only">Dernière visite </span>
                    {formatRelativeVisit(c.lastVisitAt)}
                  </span>
                  {!financeHidden && (
                    <strong className="ml-auto text-[#54112f]">
                      <span className="sr-only">Chiffre d’affaires </span>
                      {formatMad(c.revenue)}
                    </strong>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {canBook && (
                    <Link
                      prefetch={false}
                      href={"/agenda/?action=new&customerId=" + id}
                      className="rb-btn-accent inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#641331] px-2 text-sm font-semibold text-white active:bg-[#470e26]"
                    >
                      <CalendarPlus size={17} aria-hidden />
                      RDV
                    </Link>
                  )}
                  {canSendWhatsApp && (
                    <SendCustomerWhatsAppButton
                      phone={c.phone}
                      firstName={c.firstName}
                      orgName={orgName}
                      className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#e6f6ef] px-2 text-[13px] font-semibold text-[#146043] disabled:opacity-50"
                    >
                      <MessageCircle size={17} aria-hidden />
                      WhatsApp
                    </SendCustomerWhatsAppButton>
                  )}
                  {canCash && (
                    <Link
                      prefetch={false}
                      href={"/cash-register/?customerId=" + id}
                      className={cn(iconButton, "rounded-xl")}
                      aria-label={"Caisse pour " + name}
                    >
                      <Wallet size={18} aria-hidden />
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        {!loadFailed && totalPages > 1 && (
          <nav aria-label="Pages des clientes" className="flex items-center justify-between text-sm">
            <button
              type="button"
              aria-label="Page précédente"
              disabled={page <= 1 || loading}
              onClick={() => changePage(page - 1)}
              className={cn(iconButton, "disabled:opacity-40")}
            >
              <ChevronLeft size={18} />
            </button>
            <span>
              Page {page} sur {totalPages}
            </span>
            <button
              type="button"
              aria-label="Page suivante"
              disabled={page >= totalPages || loading}
              onClick={() => changePage(page + 1)}
              className={cn(iconButton, "disabled:opacity-40")}
            >
              <ChevronRight size={18} />
            </button>
          </nav>
        )}
      </section>
    </div>
  );
}
