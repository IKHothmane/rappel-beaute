"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, RefreshCw } from "lucide-react";
import { AffluenceCard } from "@/components/analytics/affluence-card";
import { PnlCard } from "@/components/analytics/pnl-card";
import { AnalyticsCharts, type AnalyticsChartKey } from "@/components/analytics/analytics-charts";
import {
  ANALYTICS_PRESETS,
  initials,
  serviceMarginPct,
  type AnalyticsViewModel,
} from "@/components/analytics/analytics-helpers";
import type { AnalyticsPeriodPreset } from "@/lib/analytics/period";
import { cn } from "@/lib/utils";
import { staffColor } from "@/components/agenda/staff-colors";
import { useStaffPalette } from "@/components/agenda/staff-color-provider";
import { formatMad, formatPct } from "@/modules/analytics/service";
import type { KpiWithCompare } from "@/types/analytics";
import { AT_RISK_DAYS } from "@/types/customer";

/** Libellés courts et exacts : les périodes sont civiles (semaine, mois et année en cours), pas glissantes. */
const PERIOD_LABEL: Record<AnalyticsPeriodPreset, string> = {
  today: "Jour",
  week: "Semaine",
  month: "Mois",
  prev_month: "Mois passé",
  year: "Année",
  custom: "Période",
};

type Tab = "sales" | "appointments" | "customers" | "team";

const card = "rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm";
const segment = "grid gap-1 rounded-xl bg-[#f8ebf1] p-1";
const segmentButton =
  "min-h-11 rounded-lg font-semibold text-[#725d68] aria-pressed:bg-white aria-pressed:text-[#641331] aria-pressed:shadow-sm";
const pageLink =
  "mt-3 flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[#f8ebf1] text-sm font-semibold text-[#641331]";
const note = "mt-3 text-sm text-[#725d68]";

export function AnalyticsMobile(vm: AnalyticsViewModel) {
  const palette = useStaffPalette();
  const [selectedTab, setTab] = useState<Tab>("sales");
  const { loading, failed, overview: ov } = vm;
  const cashOnly = vm.scope === "cash_only";
  const staffSelf = vm.scope === "staff_self";
  const margin = vm.showExpenses ? ov?.margin : null;
  // La caisse ne reçoit que les encaissements : pas d'onglets pour des données jamais demandées.
  const tab: Tab = cashOnly ? "sales" : selectedTab;
  const tabs: [Tab, string][] = [
    ["sales", "Ventes"],
    ["appointments", "RDV"],
    ...(staffSelf ? [] : ([["customers", "Clientes"]] as [Tab, string][])),
    ["team", staffSelf ? "Mon activité" : "Équipe"],
  ];
  const services = [...vm.services].sort((a, b) => b.revenue - a.revenue).slice(0, 6);
  const staff = [...vm.staff].sort((a, b) => b.revenue - a.revenue).slice(0, 6);

  const num = (value: number | null | undefined) =>
    loading ? "…" : value == null ? "—" : value.toLocaleString("fr-MA", { maximumFractionDigits: 2 });
  const percent = (value: number | null | undefined) => (loading || value == null ? num(value) : `${num(value)} %`);
  // Avec une période précédente nulle ou négative, le pourcentage est absent ou de signe inversé.
  const delta = (kpi: KpiWithCompare | null | undefined) =>
    !loading && vm.compare && kpi?.changePercent != null && (kpi.previous ?? 0) > 0 ? (
      <Delta value={kpi.changePercent} />
    ) : null;

  const extras: { label: string; value: string; detail?: string }[] = [];
  if (!staffSelf && !cashOnly) {
    // Calculée sur des données partielles, la note de santé serait fausse.
    const score = failed.size > 0 ? null : vm.health.score;
    extras.push({
      label: "Santé globale",
      value: loading ? "…" : score == null ? "—" : `${score}/100`,
      detail: !loading && score != null ? vm.health.label : undefined,
    });
  }
  if (vm.showExpenses) extras.push({ label: "Taux de marge", value: percent(vm.pnl?.marginRate) });
  if (cashOnly) {
    extras.push({ label: `Clientes actives (${AT_RISK_DAYS} jours)`, value: num(ov?.customers.value) });
  } else {
    extras.push(
      { label: "Remplissage", value: percent(vm.occupation) },
      { label: "RDV terminés", value: percent(vm.presence) },
    );
  }

  const charts = (only: AnalyticsChartKey[]) => (
    <AnalyticsCharts
      only={only}
      loading={loading}
      periodLabel={vm.periodLabel}
      revenue={vm.revenue}
      appointments={vm.appointments}
      customers={vm.customers}
      services={vm.services}
      staff={vm.staff}
      compact
    />
  );

  return (
    <div className="rb-mobile-module flex flex-col gap-3 pb-4 text-[#321d29] lg:hidden">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Analytics</h1>
          <p className="text-xs text-[#725d68]">
            {loading
              ? "Chargement…"
              : failed.has("overview")
                ? "Chiffres non actualisés"
                : `Actualisé à ${vm.generatedAt} — Casablanca`}
          </p>
        </div>
        <button
          type="button"
          aria-label="Rafraîchir les données"
          disabled={loading}
          onClick={vm.onRefresh}
          className="rb-btn-accent flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#641331] text-white shadow-md disabled:opacity-60"
        >
          <RefreshCw className={cn("h-5 w-5", loading && "animate-spin")} aria-hidden />
        </button>
      </div>

      {vm.scopeNote ? (
        <p className="rounded-xl bg-[#f8ebf1] px-3 py-2 text-xs text-[#641331]">{vm.scopeNote}</p>
      ) : null}

      <div className="flex flex-col gap-2">
        <div role="group" aria-label="Période" className={cn(segment, "grid-cols-5")}>
          {ANALYTICS_PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              aria-pressed={vm.preset === preset.value}
              onClick={() => vm.onPreset(preset.value)}
              className={cn(segmentButton, "px-0.5 text-xs")}
            >
              {PERIOD_LABEL[preset.value]}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="min-w-0 text-sm font-semibold">
            {vm.periodLabel}
            {!loading && vm.compare && ov?.comparePeriod ? (
              <span className="block text-xs font-normal text-[#725d68]">{vm.compareLabel}</span>
            ) : null}
          </p>
          <button
            type="button"
            aria-pressed={vm.compare}
            onClick={vm.onCompare}
            className="min-h-11 shrink-0 rounded-full border border-[#eadde4] bg-white px-4 text-sm font-semibold text-[#641331] aria-pressed:border-[#641331] aria-pressed:bg-[#641331] aria-pressed:text-white"
          >
            Comparer
          </button>
        </div>
      </div>

      {!loading && failed.size > 0 ? (
        <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <p className="font-semibold">
            {failed.has("overview")
              ? "Impossible de charger les chiffres de cette période."
              : "Certaines données n’ont pas pu être chargées."}
          </p>
          {failed.has("overview") && vm.failureMessage ? <p className="mt-1">{vm.failureMessage}</p> : null}
          <button type="button" onClick={vm.onRefresh} className="mt-2 min-h-11 w-full rounded-xl bg-white font-semibold text-[#641331]">
            Réessayer
          </button>
        </div>
      ) : null}

      <section
        aria-label="Chiffres clés"
        aria-busy={loading}
        className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md"
      >
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-rose-100">Chiffre d’affaires</p>
          {delta(ov?.revenue)}
        </div>
        <p className="mt-1 break-words text-3xl font-bold tabular-nums">
          {num(ov?.revenue.value)} <span className="text-sm font-semibold">MAD</span>
        </p>
        {!loading && vm.compare && ov?.revenue.previous != null ? (
          <p className="text-xs text-rose-100">Période précédente : {formatMad(ov.revenue.previous)}</p>
        ) : null}

        <dl className={cn("mt-3 grid gap-2 border-t border-white/20 pt-3", vm.showExpenses ? "grid-cols-3" : "grid-cols-2")}>
          <Stat label="Rendez-vous" value={num(vm.appointments?.total ?? ov?.appointments.value)}>
            {delta(ov?.appointments)}
          </Stat>
          <Stat label="Panier moyen" value={num(ov?.averageTicket.value)} unit="MAD">
            {delta(ov?.averageTicket)}
          </Stat>
          {vm.showExpenses ? (
            <Stat label="Marge nette" value={num(margin?.value)} unit="MAD">
              {delta(margin)}
            </Stat>
          ) : null}
        </dl>

        <details className="mt-2 border-t border-white/20 text-sm">
          <summary className="min-h-11 cursor-pointer pt-3 font-semibold">Plus d’indicateurs</summary>
          <dl className="grid grid-cols-2 gap-3 pb-1">
            {extras.map((extra) => (
              <Stat key={extra.label} label={extra.label} value={extra.value}>
                {extra.detail ? <span className="text-xs text-rose-100">{extra.detail}</span> : null}
              </Stat>
            ))}
          </dl>
        </details>
      </section>

      {!cashOnly ? (
        <div role="group" aria-label="Sections analytics" className={cn(segment, "auto-cols-fr grid-flow-col")}>
          {tabs.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={tab === value}
              onClick={() => setTab(value)}
              className={cn(segmentButton, "px-1 text-sm")}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      {tab === "sales" ? (
        <>
          {failed.has("revenue") ? <Unavailable title="Encaissements" /> : charts(["revenue", "payments"])}

          {vm.showExpenses && vm.pnl ? (
            <PnlCard
              pnl={vm.pnl}
              loading={loading}
              showCommissions={!cashOnly && !failed.has("staff")}
              footnote="Résultat net = CA encaissé − charges directes."
            />
          ) : null}

          {!cashOnly ? (
            <section className={card}>
              <h2 className="text-base font-bold">Prestations</h2>
              <p className="text-xs text-[#725d68]">
                Par chiffre d’affaires
                {!loading && vm.avgMargin != null ? ` · marge moyenne ${vm.avgMargin.toLocaleString("fr-MA")} %` : ""}
              </p>
              {failed.has("services") ? (
                <p className={note}>Données indisponibles.</p>
              ) : loading ? (
                <p className={note}>Chargement…</p>
              ) : services.length === 0 ? (
                <p className={note}>Aucune prestation sur la période.</p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {services.map((service) => {
                    const rate = serviceMarginPct(service);
                    return (
                      <li key={service.serviceId}>
                        <div className="flex items-start justify-between gap-2">
                          <p className="min-w-0 break-words text-sm font-semibold">{service.serviceName}</p>
                          <span className="shrink-0 text-sm font-bold text-[#981C52]">{formatMad(service.revenue)}</span>
                        </div>
                        <p className={cn("text-xs", rate != null && rate < 0 ? "font-semibold text-red-700" : "text-[#725d68]")}>
                          {service.appointments} soin{service.appointments > 1 ? "s" : ""}
                          {rate != null ? ` · marge ${rate.toLocaleString("fr-MA")} %` : ""}
                        </p>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#F6EAF0]" aria-hidden>
                          <div
                            className="h-full rounded-full bg-[#981C52]"
                            style={{ width: `${Math.max(0, Math.min(100, rate ?? 0))}%` }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {vm.canServices ? (
                <Link href="/services/" className={pageLink}>
                  Voir le catalogue soins <ArrowRight size={16} aria-hidden />
                </Link>
              ) : null}
            </section>
          ) : null}
        </>
      ) : null}

      {tab === "appointments" ? (
        failed.has("appointments") ? (
          <Unavailable title="Affluence et statuts" />
        ) : (
          <AffluenceCard appointments={vm.appointments} occupation={vm.occupation} loading={loading} />
        )
      ) : null}

      {tab === "customers" ? (
        <>
          <dl className="grid grid-cols-2 gap-2">
            <Tile label={`Actives (${AT_RISK_DAYS} jours)`} value={num(vm.customers?.kpis.active ?? ov?.customers.value)} />
            <Tile label="Nouvelles sur la période" value={num(vm.customers?.kpis.newInPeriod)} />
            <Tile label="VIP" value={num(vm.customers?.kpis.vip)} />
            {vm.reviews || failed.has("reviews") ? (
              <Tile
                label={!loading && vm.reviews ? `Satisfaction · ${vm.reviews.recordedSatisfaction} avis` : "Satisfaction"}
                value={
                  loading || vm.reviews?.averageInternalScore == null
                    ? num(vm.reviews?.averageInternalScore)
                    : `${vm.reviews.averageInternalScore.toLocaleString("fr-MA", { maximumFractionDigits: 1 })}/5`
                }
              />
            ) : null}
          </dl>
          {failed.has("customers") ? <Unavailable title="Nouvelles clientes" /> : charts(["customers"])}
        </>
      ) : null}

      {tab === "team" ? (
        <section className={card}>
          <h2 className="text-base font-bold">{staffSelf ? "Mon activité" : "Équipe"}</h2>
          <p className="text-xs text-[#725d68]">Chiffre d’affaires, rendez-vous et commissions</p>
          {failed.has("staff") ? (
            <p className={note}>Données indisponibles.</p>
          ) : loading ? (
            <p className={note}>Chargement…</p>
          ) : staff.length === 0 ? (
            <p className={note}>Aucune donnée équipe sur la période.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {staff.map((member) => {
                const color = staffColor(member.staffId, palette);
                return (
                  <li key={member.staffId} className="flex items-center gap-3">
                    <span
                      className={cn(
                        "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xs font-bold",
                        color.soft,
                        color.text,
                      )}
                    >
                      {initials(member.staffName)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-semibold">{member.staffName}</p>
                      <p className="text-xs text-[#725d68]">
                        {member.appointments} RDV · commission {formatMad(member.commission)}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-bold">{formatMad(member.revenue)}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {vm.canStaffPage ? (
            <Link href="/staff/" className={pageLink}>
              Rapport équipe <ArrowRight size={16} aria-hidden />
            </Link>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function Delta({ value }: { value: number }) {
  return (
    <span
      className={cn(
        "inline-block rounded-full px-2 py-0.5 text-[11px] font-bold",
        value < 0 ? "bg-rose-200 text-rose-900" : "bg-emerald-100 text-emerald-800",
      )}
    >
      {formatPct(value)}
    </span>
  );
}

/** Un chiffre du bandeau bordeaux. */
function Stat({ label, value, unit, children }: { label: string; value: string; unit?: string; children?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-rose-100">{label}</dt>
      <dd className="break-words text-lg font-bold leading-tight tabular-nums">
        {/* Si la place manque, l'unité passe entière à la ligne au lieu d'être coupée. */}
        {value} {unit ? <span className="whitespace-nowrap text-[11px] font-semibold">{unit}</span> : null}
      </dd>
      {children ? <dd className="mt-1">{children}</dd> : null}
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className={cn(card, "flex flex-col-reverse justify-end")}>
      <dt className="text-xs text-[#725d68]">{label}</dt>
      <dd className="text-2xl font-bold tabular-nums text-[#641331]">{value}</dd>
    </div>
  );
}

function Unavailable({ title }: { title: string }) {
  return (
    <section className={card}>
      <h2 className="text-base font-bold">{title}</h2>
      <p className="mt-1 text-sm text-[#725d68]">Données indisponibles.</p>
    </section>
  );
}
