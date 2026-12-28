"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import {
  BadgePercent,
  CalendarDays,
  ChevronRight,
  Copy,
  Plus,
  Receipt,
  Search,
  SlidersHorizontal,
  Zap,
} from "lucide-react";
import {
  type PromoStatusFilter,
  type PromoTab,
  type PromoTypeFilter,
  discountLabel,
  fillRatio,
  perimeterLabel,
  promoShortId,
  simulationFor,
  statusChip,
  validityLabel,
} from "@/components/promo/promo-helpers";
import { Dropdown } from "@/components/ui/dropdown";
import { PremiumSidePanel } from "@/components/ui/premium-side-panel";
import { cn, formatMad } from "@/lib/utils";
import type { CustomerListItem } from "@/types/customer";
import {
  PROMOTION_CREATABLE_TYPES,
  PROMOTION_TYPE_LABEL,
  PROMOTION_TYPES,
  type PromotionKpis,
  type PromotionListItem,
} from "@/types/promo";
import type { ServiceListItem } from "@/types/service";

type Insight = {
  headline: string;
  recommendation: string;
  conflict: string;
};

type Props = {
  orgName: string;
  kpis: PromotionKpis | null;
  kpiHints: { pos: string; revenue: string; conversion: string };
  effort: number | null;
  conversion: number | null;
  insight: Insight;
  search: string;
  onSearch: (v: string) => void;
  tab: PromoTab;
  onTab: (t: PromoTab) => void;
  counts: Record<PromoTab, number>;
  status: PromoStatusFilter;
  onStatus: (s: PromoStatusFilter) => void;
  type: PromoTypeFilter;
  onType: (t: PromoTypeFilter) => void;
  onReset: () => void;
  loading: boolean;
  loadError: boolean;
  onRetry: () => void;
  rows: PromotionListItem[];
  /** Toutes les offres chargées : la fiche ouverte y reste même si un filtre la retire de la liste. */
  allRows: PromotionListItem[];
  services: ServiceListItem[];
  simCustomer: CustomerListItem | null;
  canWrite: boolean;
  canAgenda: boolean;
  onAdd: () => void;
  onDeploy: () => void;
  onCopy: (text: string, label: string) => void;
  onToggleStatus: (p: PromotionListItem) => void;
};

const TABS: { id: PromoTab; label: string }[] = [
  { id: "all", label: "Toutes" },
  { id: "codes", label: "Codes" },
  { id: "auto", label: "Paliers" },
  { id: "audit", label: "Historique" },
];

const STATUS_OPTIONS = [
  { value: "all", label: "Tous les statuts" },
  { value: "active", label: "Actives", dotClassName: "bg-emerald-500" },
  { value: "scheduled", label: "Programmées", dotClassName: "bg-amber-500" },
  { value: "archived", label: "Archivées", dotClassName: "bg-gray-400" },
];

const fr = (n: number) => String(n).replace(".", ",");
const money = (n: number | undefined) => (n === undefined ? "—" : formatMad(n));

export function PromotionsMobile({
  orgName,
  kpis,
  kpiHints,
  effort,
  conversion,
  insight,
  search,
  onSearch,
  tab,
  onTab,
  counts,
  status,
  onStatus,
  type,
  onType,
  onReset,
  loading,
  loadError,
  onRetry,
  rows,
  allRows,
  services,
  simCustomer,
  canWrite,
  canAgenda,
  onAdd,
  onDeploy,
  onCopy,
  onToggleStatus,
}: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const open = openId ? (allRows.find((p) => p.id === openId) ?? null) : null;
  const filterCount = (status !== "all" ? 1 : 0) + (type !== "all" ? 1 : 0);
  const filtered = Boolean(search.trim()) || filterCount > 0 || tab !== "all";
  const failed = loadError && !kpis;
  const perimeter = (p: PromotionListItem) =>
    perimeterLabel(p, p.serviceId ? (services.find((s) => s.id === p.serviceId)?.name ?? "Prestation liée") : null);

  return (
    <div className="rb-mobile-module flex flex-col gap-3 text-[#321d29] lg:hidden">
      <header>
        <h1>Promotions</h1>
        <p className="mt-1 text-xs text-[#735b68]">
          {orgName || "Votre institut"}
          {!canWrite && " · Lecture seule"}
        </p>
        {canWrite && (
          <button type="button" onClick={onAdd} aria-haspopup="dialog" className="rb-mobile-fab">
            <Plus aria-hidden />
            <span className="sr-only">Nouvelle promotion</span>
          </button>
        )}
      </header>

      <section className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md">
        <div className="flex flex-wrap items-end justify-between gap-x-3 px-1">
          <p>
            <span className="block text-[11px] font-medium">CA généré ce mois</span>
            <strong className="block text-2xl tabular-nums">{money(kpis?.estimatedRevenueMonth)}</strong>
          </p>
          {kpis && <p className="pb-1 text-xs text-rose-100">{kpiHints.revenue}</p>}
        </div>
        <dl className="mt-2 grid grid-cols-3 gap-1 text-center">
          {(
            [
              ["Actives", kpis?.activeCount],
              ["Clientes", kpis?.customersTouchedMonth],
              ["Passages", kpis?.usedThisMonth],
            ] as const
          ).map(([label, n]) => (
            <div key={label} className="flex min-w-0 flex-col-reverse rounded-xl bg-white/10 py-2">
              <dt className="text-[11px] font-medium">{label}</dt>
              <dd className="text-xl font-bold tabular-nums">{n ?? (loading ? "…" : "—")}</dd>
            </div>
          ))}
        </dl>
        <details className="mt-2 border-t border-white/20 text-sm">
          <summary className="min-h-11 cursor-pointer pt-3 font-semibold">Bilan</summary>
          <div className="space-y-1 pb-2 text-rose-50">
            <p>
              Remises accordées · <strong>{money(kpis?.discountTotalMonth)}</strong>
              {effort != null ? ` (taux ${fr(effort)} %)` : ""}
            </p>
            <p>
              Utilisation des plafonds · <strong>{conversion != null ? `${fr(conversion)} %` : "—"}</strong>
            </p>
            {kpis && kpiHints.pos !== "vs mois dernier" && (
              <p>
                Passages POS · <strong>{kpiHints.pos}</strong>
              </p>
            )}
            <p>
              Archivées · <strong>{kpis?.archivedCount ?? "—"}</strong>
            </p>
            <div className="mt-2 border-t border-white/20 pt-2">
              <p className="font-semibold">Copilote</p>
              <p>{insight.headline}</p>
              <p className="mt-1 text-xs text-rose-100">{insight.recommendation}</p>
              <p className="mt-1 text-xs text-rose-100">{insight.conflict}</p>
            </div>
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
            aria-label="Rechercher une promotion, un code ou un soin"
            placeholder="Offre, code, soin"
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
        <div className="space-y-3 rounded-2xl bg-white p-3 [&_button]:min-h-11">
          <div>
            <p className="mb-1 text-xs font-semibold text-[#725d68]">Statut</p>
            <Dropdown
              ariaLabel="Statut des promotions"
              value={status}
              onChange={(v) => onStatus(v as PromoStatusFilter)}
              options={STATUS_OPTIONS}
            />
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold text-[#725d68]">Type de promotion</p>
            <Dropdown
              ariaLabel="Type de promotion"
              value={type}
              onChange={(v) => onType(v as PromoTypeFilter)}
              options={[
                { value: "all", label: "Tous les types" },
                ...PROMOTION_TYPES.filter(
                  (t) => PROMOTION_CREATABLE_TYPES.includes(t) || allRows.some((p) => p.type === t),
                ).map((t) => ({ value: t, label: PROMOTION_TYPE_LABEL[t] })),
              ]}
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-4 gap-1 rounded-2xl bg-white p-1" role="group" aria-label="Catégories d’offres">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={tab === t.id}
            onClick={() => onTab(t.id)}
            className="min-h-11 min-w-0 rounded-xl py-1 text-[13px] font-semibold text-[#765E6B] aria-pressed:bg-[#641331] aria-pressed:text-white"
          >
            {t.label}
            <span className="block text-[11px] tabular-nums">{loading ? "…" : failed ? "—" : counts[t.id]}</span>
          </button>
        ))}
      </div>

      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
        <h2 className="text-lg font-bold" aria-live="polite">
          Offres {!loading && !failed && <span className="text-sm font-medium text-[#725d68]">({rows.length})</span>}
        </h2>
        <div className="flex items-center gap-3">
          {filtered && (
            <button type="button" onClick={onReset} className="min-h-11 text-sm font-semibold text-[#641331] underline">
              Réinitialiser
            </button>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={onDeploy}
              aria-haspopup="dialog"
              className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[#641331]"
            >
              <Zap size={15} aria-hidden />
              Préparer une offre
            </button>
          )}
        </div>
      </div>

      <section className="space-y-3">
        {loading ? (
          <p role="status">Chargement…</p>
        ) : failed ? (
          <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm">
            <p>Impossible de charger les promotions.</p>
            <button type="button" onClick={onRetry} className={cn(action, "mt-3 flex-none px-4")}>
              Réessayer
            </button>
          </div>
        ) : !rows.length ? (
          <p className="rounded-2xl bg-white p-5 text-center text-sm">
            {filtered
              ? "Aucune promotion ne correspond à ces filtres."
              : canWrite
                ? "Aucune promotion pour le moment. Créez la première avec le bouton +."
                : "Aucune promotion pour le moment."}
          </p>
        ) : (
          rows.map((p) => {
            const chip = statusChip(p);
            const f = fillRatio(p);
            return (
              <article key={p.id} className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]">
                <button type="button" aria-haspopup="dialog" onClick={() => setOpenId(p.id)} className="flex w-full items-start gap-3 text-left">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#f9ecf2] text-[#781842]">
                    <BadgePercent size={20} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1">
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", chip.className)}>{chip.label}</span>
                      <span className="whitespace-nowrap rounded-full bg-[#f9ecf2] px-2 py-0.5 text-[11px] font-semibold text-[#781842]">
                        {discountLabel(p)}
                      </span>
                    </span>
                    <strong className="mt-1 block text-base leading-snug">{p.name}</strong>
                    <span className="block text-xs text-[#725d68]">
                      {p.code ? `Code ${p.code}` : "Sans code · automatique"} · {perimeter(p).primary}
                    </span>
                  </span>
                  <ChevronRight size={18} className="mt-1 shrink-0 text-[#a98b99]" aria-hidden />
                </button>
                <p className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-[#725d68]">
                  <span>
                    {f.max != null
                      ? `${f.used} / ${f.max} utilisations`
                      : `${p.usageCount} utilisation${p.usageCount > 1 ? "s" : ""}`}
                  </span>
                  <span>
                    CA du mois{" "}
                    <strong className="whitespace-nowrap text-sm text-[#641331]">
                      {p.monthRevenue > 0 ? formatMad(p.monthRevenue) : "—"}
                    </strong>
                  </span>
                </p>
                {f.max != null && (
                  <div aria-hidden className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#FCE9F4]">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${f.pct}%` }} />
                  </div>
                )}
                <div className="mt-3 flex gap-2 [overflow-wrap:normal]">
                  <button type="button" onClick={() => setOpenId(p.id)} aria-haspopup="dialog" className={action}>
                    Détails
                  </button>
                  {p.code && (
                    <button type="button" onClick={() => onCopy(p.code!, "Code copié")} className={action}>
                      <Copy size={15} className="shrink-0 max-[359px]:hidden" aria-hidden />
                      Copier le code
                    </button>
                  )}
                </div>
              </article>
            );
          })
        )}
      </section>

      <PremiumSidePanel open={!!open} onClose={() => setOpenId(null)} title="Fiche promotion" size="md">
        {open && (
          <PromoSheet
            p={open}
            perimeter={perimeter(open)}
            services={services}
            simCustomer={simCustomer}
            canWrite={canWrite}
            canAgenda={canAgenda}
            onCopy={onCopy}
            onToggleStatus={onToggleStatus}
          />
        )}
      </PremiumSidePanel>
    </div>
  );
}

function PromoSheet({
  p,
  perimeter,
  services,
  simCustomer,
  canWrite,
  canAgenda,
  onCopy,
  onToggleStatus,
}: {
  p: PromotionListItem;
  perimeter: { primary: string; secondary: string };
  services: ServiceListItem[];
  simCustomer: CustomerListItem | null;
  canWrite: boolean;
  canAgenda: boolean;
  onCopy: (text: string, label: string) => void;
  onToggleStatus: (p: PromotionListItem) => void;
}) {
  const chip = statusChip(p);
  const validity = validityLabel(p);
  const f = fillRatio(p);
  const { lines, sim } = simulationFor(p, services);

  return (
    <div className="space-y-4 text-sm [overflow-wrap:anywhere]">
      <div>
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-bold text-[#781842]">{promoShortId(p.id)}</span>
          <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", chip.className)}>{chip.label}</span>
        </p>
        <p className="mt-1 text-2xl font-bold text-[#641331]">{p.code ?? p.name}</p>
        {p.code && <p className="mt-1 font-semibold">{p.name}</p>}
      </div>
      <dl className="space-y-2 rounded-2xl bg-[#FFF0F6] p-3">
        <Row label="Remise" value={discountLabel(p)} />
        <Row label="Cible" value={`${perimeter.primary} · ${perimeter.secondary}`} />
        <Row label="Validité" value={`${validity.primary} · ${validity.secondary}`} />
        <Row
          label="Utilisations"
          value={f.max != null ? `${f.used} / ${f.max} (${f.pct} %)` : `${p.usageCount} · sans plafond`}
        />
        <Row label="Par cliente" value={p.maxUsesPerCustomer === 1 ? "Une seule fois" : "Plusieurs fois"} />
        <Row label="CA du mois" value={p.monthRevenue > 0 ? formatMad(p.monthRevenue) : "—"} />
      </dl>
      <div className="space-y-2 rounded-2xl border border-[#efdee6] p-3">
        <p className="flex items-center gap-1.5 font-semibold">
          <Receipt size={16} className="text-[#781842]" aria-hidden />
          Simulation ticket
        </p>
        <p className="text-xs text-[#725d68]">
          {simCustomer
            ? `Cliente : ${simCustomer.firstName} ${simCustomer.lastName}`
            : "Testez le code au POS pour le ticket réel."}
        </p>
        <dl className="space-y-1">
          {lines.map((l) => (
            <div key={l.name} className="flex items-start justify-between gap-3">
              <dt className="min-w-0">{l.name}</dt>
              <dd className="shrink-0 whitespace-nowrap font-semibold">{formatMad(l.price)}</dd>
            </div>
          ))}
          <Row label="Sous-total" value={formatMad(sim.subtotal)} />
          <Row label="Remise" value={`-${formatMad(sim.discount)}`} />
        </dl>
        <p className="flex justify-between gap-3 border-t border-[#efdee6] pt-2 text-lg font-bold">
          <span>Net</span>
          <span className="whitespace-nowrap text-[#641331]">{formatMad(sim.net)}</span>
        </p>
        <ul className="space-y-1 text-xs">
          {sim.checks.map((c) => (
            <li key={c.label} className={c.ok ? "text-emerald-800" : "text-amber-800"}>
              {c.ok ? "✓" : "!"} {c.label}
            </li>
          ))}
        </ul>
      </div>
      {(p.code || canAgenda) && (
        <div className="flex gap-2 [overflow-wrap:normal]">
          {p.code && (
            <button type="button" onClick={() => onCopy(p.code!, "Code copié")} className={action}>
              <Copy size={15} className="shrink-0 max-[359px]:hidden" aria-hidden />
              Copier le code
            </button>
          )}
          {canAgenda && (
            <Link href="/agenda/" className={action}>
              <CalendarDays size={15} className="shrink-0 max-[359px]:hidden" aria-hidden />
              Agenda
            </Link>
          )}
        </div>
      )}
      {canWrite && (
        <button
          type="button"
          onClick={() => onToggleStatus(p)}
          className={cn(action, "w-full flex-none", p.status === "ACTIVE" ? "bg-red-50 text-red-800" : "rb-btn-accent bg-[#641331] text-white")}
        >
          {p.status === "ACTIVE" ? "Désactiver" : "Activer"}
        </button>
      )}
    </div>
  );
}

const action =
  "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl bg-[#f8ebf1] px-1 text-center text-[13px] font-semibold text-[#641331]";

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="shrink-0 text-[#725d68]">{label}</dt>
      <dd className="min-w-0 text-right font-semibold">{value}</dd>
    </div>
  );
}
