"use client";
import { useState } from "react";
import { useCurrentUser } from "@/components/auth/session-provider";
import { usePlanFeatures } from "@/components/subscriptions/plan-features-provider";
import { canAccessNav, canReadFeature, canWriteFeatureLimited, getAnalyticsScope } from "@/lib/rbac";
import { MobileDashboardCharts } from "@/components/dashboard/mobile-dashboard-charts";
import { PwaInstallCard } from "@/components/app/pwa-provider";
import { CustomerReviews } from "@/components/dashboard/customer-reviews";
import type { ReviewKpis } from "@/types/review";
import type { ReviewAnalytics } from "@/types/analytics";
import { MetricCard } from "@/components/ui/metric-card";

import Link from "next/link";
import { CalendarCheck, CalendarDays, CalendarPlus, CheckCircle2, ChevronRight, Clock3, Coins, Headphones, Package, BarChart3, Star, Store, TrendingUp, Users, Wallet, LayoutGrid, Globe, Heart, UserRound } from "lucide-react";
import { formatMad, formatPct } from "@/modules/analytics/service";
import { APPOINTMENT_STATUS_LABEL } from "@/modules/appointments/constants";
import { cn } from "@/lib/utils";
import { staffColor } from "@/components/agenda/staff-colors";
import { useStaffPalette } from "@/components/agenda/staff-color-provider";
import type { AnalyticsPeriodPreset } from "@/lib/analytics/period";
import type { Appointment } from "@/types/appointment";
import type {
  AnalyticsOverview,
  AppointmentAnalytics,
  CustomerAnalytics,
  StaffAnalyticsRow,
  RevenueDailyPoint,
} from "@/types/analytics";
import type { CashRegisterState } from "@/types/finance";
import type { StockKpis } from "@/types/inventory";

type DashboardPeriodKey = Extract<AnalyticsPeriodPreset, "today" | "week" | "month" | "year">;

const PERIODS: { key: DashboardPeriodKey; label: string }[] = [
  { key: "today", label: "Aujourd'hui" },
  { key: "week", label: "Cette semaine" },
  { key: "month", label: "Ce mois" },
  { key: "year", label: "Cette année" },
];

type SaasDashboardMobileProps = {
  reviewKpis: ReviewKpis | null;
  reviewsAnalytics: ReviewAnalytics | null;
  firstName: string;
  orgName: string;
  todayLabel: string;
  period: DashboardPeriodKey;
  onPeriodChange: (p: DashboardPeriodKey) => void;
  loading: boolean;
  error: string | null;
  activeStaff: number;
  resourceCount: number;
  todayCount: number;
  imminent: Appointment[];
  billable: { remaining: number; count: number };
  stockAlerts: number;
  openTickets: number;
  platformReplyTickets: number;
  overview: AnalyticsOverview | null;
  customers: CustomerAnalytics | null;
  cash: CashRegisterState | null;
  appointments: Appointment[];
  staffRows: StaffAnalyticsRow[];
  stock: StockKpis | null;
  appointmentsAnalytics: AppointmentAnalytics | null;
  daily: RevenueDailyPoint[];
  revenueTotals: { periodNet: number; prevMonth: number } | null;
  /** La liste des rendez-vous du jour n'a pas pu être lue (à distinguer d'une journée vide). */
  todayFailed: boolean;
  onRetry: () => void;
};

export function SaasDashboardMobile(props: SaasDashboardMobileProps) {
  const [view, setView] = useState<"today" | "activity" | "manage">("activity");
  const palette = useStaffPalette();
  const user = useCurrentUser();
  const { isNavBlocked, isNavEnabled } = usePlanFeatures();
  const allowed = (key: string) => canAccessNav(user.role, key) && !isNavBlocked(key) && isNavEnabled(key);
  const canCreateAppointment = canWriteFeatureLimited(user.role, "agenda") && !isNavBlocked("agenda");
  const {
    firstName,
    orgName,
    todayLabel,
    period,
    onPeriodChange,
    loading,
    error,
    activeStaff,
    resourceCount,
    todayCount,
    imminent,
    billable,
    stockAlerts,
    openTickets,
    platformReplyTickets,
    overview,
    customers,
    cash,
    appointments,
    staffRows,
    stock,
    appointmentsAnalytics,
    revenueTotals,
    daily,
    todayFailed,
    onRetry,
  } = props;

  // Une carte dont la page est refusée au rôle n'est pas proposée.
  const showAgenda = canAccessNav(user.role, "agenda");
  const showCash = canAccessNav(user.role, "cash-register");
  const showStock = canAccessNav(user.role, "products");
  const showSupport = canAccessNav(user.role, "support");
  const showReviews = canReadFeature(user.role, "reviews");
  const cashOnly = getAnalyticsScope(user.role) === "cash_only";
  const noToday = todayFailed || Boolean(error);
  const cashValue = (amount: number | undefined) => (cash ? formatMad(amount ?? 0) : "—");

  const actionCount = [
    showAgenda && todayCount > 0,
    showAgenda && imminent.length > 0,
    showCash && billable.count > 0,
    showStock && stockAlerts > 0,
    showSupport && openTickets > 0,
  ].filter(Boolean).length;
  const session = cash?.session;
  const payments = session?.paymentsToday;
  const maxStaffRev = Math.max(1, ...staffRows.map((s) => s.revenue));
  const normalStock = stock
    ? Math.max(0, stock.activeCount - stock.lowStockCount - stock.outOfStockCount)
    : 0;
  const totalStock = Math.max(1, stock?.activeCount ?? 1);
  const peak = peakWeekday(appointmentsAnalytics);
  const periodRevenue = revenueTotals?.periodNet ?? overview?.revenue.value ?? 0;
  const periodAppointments = appointmentsAnalytics?.total ?? overview?.appointments.value ?? 0;
  const periodCustomers = customers?.kpis.active ?? overview?.customers.value ?? 0;
  const periodTicket =
    periodAppointments > 0 && periodRevenue > 0
      ? Math.round(periodRevenue / periodAppointments)
      : Math.round(overview?.averageTicket.value ?? 0);
  const pct = overview?.revenue.changePercent;
  const stockWarn = (stock?.outOfStockCount ?? 0) + (stock?.lowStockCount ?? 0);

  return (
    <div className="rb-mobile-dashboard rb-native-home flex flex-col lg:hidden">
      {canCreateAppointment ? (
        <Link href="/agenda/?action=new" className="rb-mobile-fab">
          <CalendarPlus size={22} aria-hidden />
          <span className="sr-only">Nouveau rendez-vous</span>
        </Link>
      ) : null}
      <section className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="rb-mobile-page-title text-ink">
              Bonjour, {firstName}
            </h1>
            <p className="mt-1 flex items-center gap-1.5 text-[13px] capitalize text-ink/65">
              <CalendarDays size={14} />
              {todayLabel}
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#FBF4F6] px-2.5 py-1 text-[11px] font-bold text-gold shadow-sm">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-gold" />
            Direct
          </span>
        </div>

        {!loading && (error || (showAgenda && todayFailed)) ? (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">
            <span className="min-w-0 [overflow-wrap:anywhere]">{error ?? "Les rendez-vous du jour n’ont pas pu être chargés."}</span>
            <button type="button" onClick={onRetry} className="min-h-11 shrink-0 rounded-xl bg-white px-3 text-sm font-semibold text-[#641331]">Réessayer</button>
          </div>
        ) : null}
        <nav className="rb-native-tabs" aria-label="Sections de l’accueil">
          {([{ id: "today", label: "Aujourd’hui", icon: CalendarDays }, { id: "activity", label: "Activité", icon: BarChart3 }, { id: "manage", label: "Gestion", icon: LayoutGrid }] as const).map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>
              <Icon size={19} aria-hidden /><span>{label}</span>
            </button>
          ))}
        </nav>
      </section>
      {view === "today" ? <div className="rb-native-panel" role="region" aria-label="Aujourd’hui">
        {showAgenda || showCash ? <section className="rb-native-glance" aria-label="Votre journée">
          {showAgenda ? <div className="only:col-span-2">
            <span>Rendez-vous aujourd’hui</span>
            <strong>{loading ? "…" : noToday ? "—" : todayCount}</strong>
            <small>{loading ? "Chargement" : noToday ? "Indisponible" : `${imminent.length} dans les 2 h`}</small>
          </div> : null}
          {showCash ? <div className="only:col-span-2">
            <span>Encaissements du jour</span>
            <strong>{loading || !cash ? "—" : formatMad(payments?.total ?? 0)}</strong>
            <small>{session?.status === "OPEN" ? "Caisse ouverte" : "Caisse du jour"}</small>
          </div> : null}
        </section> : null}

      <section className="rb-native-tools" aria-label="Accès rapides">
        <h2 className="rb-native-heading">Mon institut</h2>
        <div className="rb-native-tool-grid">
          {[
            {key:"settings", href:"/settings/#site-institut", label:"Mon site web", sub:"Adresse et site", icon:Globe},
            {key:"agenda", href:"/agenda/", label:"Rendez-vous", sub:"Agenda et planning", icon:CalendarDays},
            {key:"staff", href:"/staff/", label:"Mon équipe", sub:"Personnel et horaires", icon:Users},
            {key:"reviews", href:"/reviews/#avis-google", label:"Avis Google", sub:"Fiche et lien d’avis", icon:Star},
            {key:"customers", href:"/customers/", label:"Clientes", sub:"Fiches et historique", icon:UserRound},
            {key:"loyalty", href:"/loyalty/", label:"Fidélité", sub:"Cartes et récompenses", icon:Heart},
          ].filter(tool => allowed(tool.key)).map(({key,href,label,sub,icon:Icon}) => (
            <Link className="rb-native-tool" key={key} href={href}>
              <span className="rb-native-tool-icon"><Icon size={22} aria-hidden /></span>
              <span className="rb-native-tool-copy"><strong>{label}</strong><small>{sub}</small></span>
              <ChevronRight size={15} className="rb-native-tool-arrow" aria-hidden />
            </Link>
          ))}
        </div>
      </section>
      {showAgenda ? <section className="rb-upcoming-section" aria-label="Prochains rendez-vous">
        <div className="rb-mobile-section-heading">
          <h2>Prochains rendez-vous</h2>
          <Link href="/agenda/" className="rb-heading-link" aria-label="Agenda complet"><ChevronRight size={21} aria-hidden /></Link>
        </div>
        {loading ? <p className="rb-appointment-empty">Chargement…</p> : noToday ? <p className="rb-appointment-empty">Rendez-vous indisponibles.</p> : appointments.length === 0 ? (
          <div className="rb-appointment-empty"><CalendarDays size={22} aria-hidden /><span>Aucun rendez-vous prévu aujourd&apos;hui.</span></div>
        ) : (
          <div className="rb-upcoming-list">
            {appointments.slice(0, 3).map((apt) => {
              const time = new Date(apt.startAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Casablanca" });
              const color = staffColor(apt.staffId, palette);
              const status = apt.status;
              const confirmed = status === "CONFIRMED" || status === "ARRIVED";
              return (
                <Link key={apt.id} href="/agenda/" className="rb-upcoming-row">
                  <span className="rb-upcoming-time">{time}</span>
                  <span className={cn("rb-upcoming-bar", color.bar)} aria-hidden />
                  <span className="rb-upcoming-name"><strong>{apt.customerName.trim() || "Cliente"}</strong><small>{apt.serviceName || "Prestation"}</small></span>
                  <span className={cn("rb-upcoming-status", confirmed ? "rb-status-confirmed" : status === "IN_PROGRESS" || status === "PENDING" ? "rb-status-waiting" : "rb-status-neutral")}>
                    {confirmed ? <CheckCircle2 size={13} aria-hidden /> : <Clock3 size={13} aria-hidden />}
                    {APPOINTMENT_STATUS_LABEL[status]}
                  </span>
                </Link>
              );
            })}
          </div>
        )}

      </section> : null}

      {showAgenda || showCash || showStock || showSupport ? <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-ink">Raccourcis</h2>
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">
            {loading ? "…" : `${actionCount} action${actionCount > 1 ? "s" : ""}`}
          </span>
        </div>
        <div className="rb-native-action-list">
          {showAgenda ? <>
          <MobileActionCard
            href="/agenda/"
            kicker="Planning"
            title={loading ? "…" : noToday ? "—" : `${todayCount} RDV`}
            subtitle="Prévus pour la journée"
            cta="Voir planning"
            icon={CalendarCheck}
          />
          <MobileActionCard
            href="/agenda/"
            kicker="< 2h"
            title={loading ? "…" : noToday ? "—" : `${imminent.length} soin${imminent.length > 1 ? "s" : ""}`}
            subtitle="Cabines à préparer"
            cta="Préparer"
            icon={Clock3}
          />
          </> : null}
          {showCash ? <MobileActionCard
            href="/cash-register/"
            kicker={`${billable.count} solde${billable.count > 1 ? "s" : ""}`}
            title={loading ? "…" : formatMad(billable.remaining)}
            subtitle="En attente paiement"
            cta="Encaisser"
            icon={Wallet}
          /> : null}
          {showStock ? <MobileActionCard
            href="/inventory/"
            kicker={stockAlerts > 0 ? "Urgent" : "Stock"}
            kickerDanger={stockAlerts > 0}
            title={loading ? "…" : `${stockAlerts} produit${stockAlerts > 1 ? "s" : ""}`}
            subtitle="Stock sous seuil min."
            cta="Commander"
            icon={Package}
          /> : null}
          {showSupport ? <MobileActionCard
            href="/support/"
            kicker="VIP"
            title={loading ? "…" : `${openTickets} ticket${openTickets > 1 ? "s" : ""}`}
            subtitle={platformReplyTickets > 0 ? "Réponse reçue" : "Support"}
            cta={platformReplyTickets > 0 ? "Répondre" : "Ouvrir"}
            icon={Headphones}
          /> : null}
        </div>
      </section> : null}

      <PwaInstallCard />
      {allowed("analytics") ? (
        <MobileDashboardCharts period={period} onPeriodChange={onPeriodChange} loading={loading} error={error} daily={daily} revenuePeriod={overview?.period} appointments={appointmentsAnalytics} staffRows={staffRows} revenueOnly={cashOnly} />
      ) : null}
      </div> : null}
      {view === "activity" ? <div className="rb-native-panel" role="region" aria-label="Activité">
        <div role="group" aria-label="Période des statistiques" className="rb-mobile-segment grid grid-cols-4 gap-1 p-1">
          {PERIODS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => onPeriodChange(p.key)}
              aria-pressed={period === p.key}
              aria-label={p.label}
              className={cn(
                "rb-mobile-segment-button min-h-11 min-w-0 rounded-xl px-1 py-2 text-xs font-semibold transition",
                period === p.key
                  ? "rb-mobile-segment-active text-white shadow-sm"
                  : "text-ink/65 hover:text-primary",
              )}
            >
              {{today:"Jour",week:"Semaine",month:"Mois",year:"Année"}[p.key]}
            </button>
          ))}
        </div>
      <section className="rb-mobile-summary" aria-label="Résumé de la période">
        <h2 className="rb-summary-heading">{period === "today" ? "Votre journée" : PERIODS.find((p) => p.key === period)?.label}</h2>
        <div className="rb-summary-metrics">
          <div className="rb-summary-revenue">
            <p className="rb-summary-label"><Coins size={19} className="rb-summary-coins" aria-hidden /> Chiffre d&apos;affaires</p>
            <p className="rb-summary-value">{loading || !overview && !revenueTotals ? "—" : formatMad(periodRevenue).replace("MAD", "DH")}</p>
          </div>
          <div className="rb-summary-stat"><CalendarDays size={20} aria-hidden /><strong>{loading || !appointmentsAnalytics && !overview ? "—" : periodAppointments}</strong><span>Rendez-vous</span></div>
          <div className="rb-summary-stat"><Users size={20} aria-hidden /><strong>{loading || !customers && !overview ? "—" : periodCustomers}</strong><span>Clientes actives</span></div>
        </div>
        {!loading && daily.length > 1 ? (
          <div className="rb-summary-trend">
            <RevenueTrend values={daily.map((d) => d.revenue)} />
            {pct != null && Number.isFinite(pct) ? <span className={cn("rb-summary-change", pct < 0 && "rb-summary-change-negative")}>{formatPct(pct)}</span> : null}
          </div>
        ) : !loading && pct != null && Number.isFinite(pct) ? (
          <div className="rb-summary-comparison"><span className={cn("rb-summary-change", pct < 0 && "rb-summary-change-negative")}>{formatPct(pct)}</span><span>vs période précédente</span></div>
        ) : null}
      </section>

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-ink">Indicateurs clés</h2>
          <span className="text-[11px] text-ink/45">
            {period === "today"
              ? "Aujourd'hui"
              : period === "week"
                ? "Cette semaine"
                : period === "year"
                  ? "Cette année"
                  : "Mois en cours"}
          </span>
        </div>
        <div className="rb-metric-row rb-native-metrics">
          <MobileKpi
            label="Nouvelles clientes"
            value={loading || !customers ? "—" : String(customers.kpis.newInPeriod)}
            unit="profils"
            change={formatPct(overview?.customers.changePercent ?? null)}
          />
          <MobileKpi
            label="Panier moyen"
            value={loading ? "…" : periodTicket.toLocaleString("fr-MA")}
            unit="MAD"
            change={formatPct(overview?.averageTicket.changePercent ?? null)}
          />
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <div className="flex items-center gap-1.5">
          <BarChart3 size={16} className="text-gold" />
          <h2 className="text-lg font-semibold text-ink">Indicateurs &amp; conseils</h2>
        </div>
        <div className="flex flex-col gap-2.5">
          {pct != null ? (
            <InsightCard
              label="Croissance"
              text={
                pct > 0
                  ? `Votre CA a augmenté de ${pct.toFixed(1)} % par rapport à la période précédente.`
                  : pct < 0
                    ? `Votre CA est en baisse de ${Math.abs(pct).toFixed(1)} % par rapport à la période précédente.`
                    : "Votre CA est stable par rapport à la période précédente."
              }
            />
          ) : (
            <InsightCard label="Pilotage" text="Suivez l’activité de votre institut en temps réel." />
          )}
          {peak ? (
            <InsightCard
              label="Journée star"
              gold
              text={`Le ${peak.label} est votre jour le plus chargé (${peak.count} RDV sur la période).`}
            />
          ) : null}
          {stockWarn > 0 ? (
            <InsightCard
              label="Alerte stock"
              danger
              text={`${stockWarn} produit${stockWarn > 1 ? "s" : ""} sous seuil ou en rupture.`}
            />
          ) : null}
          {customers?.retention.retentionRate != null ? (
            <InsightCard
              label="Fidélité"
              text={`${customers.retention.returning} clientes récurrentes (${customers.retention.retentionRate} % de rétention).`}
            />
          ) : null}
        </div>
      </section>

      {cashOnly ? null : <section className="flex flex-col gap-3 rounded-xl bg-white p-4 shadow-sm">
        <div>
          <h2 className="text-lg font-semibold text-ink">Performance de l&apos;équipe</h2>
          <p className="text-[11px] text-ink/45">Chiffre généré et commissions</p>
        </div>
        {staffRows.length === 0 ? (
          <p className="text-sm text-ink/45">Pas encore de performance sur la période.</p>
        ) : (
          <div className="flex flex-col gap-4">
            {staffRows.map((row) => {
              const color = staffColor(row.staffId, palette);
              return (
              <div key={row.staffId} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-bold",
                        color.soft,
                        color.text,
                      )}
                    >
                      {row.staffName.charAt(0)}
                    </span>
                    <span className="text-sm font-semibold text-ink">{row.staffName}</span>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-bold text-ink">{formatMad(row.revenue)}</p>
                    <p className="text-[11px] text-gold">Com. {formatMad(row.commission)}</p>
                  </div>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[#FBF4F6]">
                  <div
                    className={cn("h-full rounded-full", color.bar)}
                    style={{ width: `${Math.round((row.revenue / maxStaffRev) * 100)}%` }}
                  />
                </div>
              </div>
              );
            })}
          </div>
        )}
      </section>}

      {cashOnly ? null : <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 rounded-xl bg-[#FFF1F6] p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold text-ink">Rétention &amp; no-show</h2>
              <p className="text-[11px] text-ink/45">Rappels WhatsApp</p>
            </div>
            <span className="text-sm font-bold text-primary">
              {appointmentsAnalytics?.noShow.rate != null ? `${appointmentsAnalytics.noShow.rate} %` : "—"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-lg bg-white p-3 shadow-sm">
            <div>
              <p className="text-[11px] text-ink/45">Clientes actives</p>
              <p className="text-xl font-bold text-primary">{customers?.kpis.active ?? "—"}</p>
            </div>
            <div className="h-8 w-px bg-line" />
            <div className="text-right">
              <p className="text-[11px] text-ink/45">Absences recensées</p>
              <p className="text-xl font-semibold text-ink">{appointmentsAnalytics?.noShow.count ?? "—"}</p>
            </div>
          </div>
          <p className="flex items-center gap-1.5 text-[13px] text-ink/55">
            <CheckCircle2 size={14} className="text-gold" />
            {customers?.retention.retentionRate != null
              ? `Taux de rétention ${customers.retention.retentionRate} %.`
              : "Les rappels WhatsApp réduisent les absences."}
          </p>
        </div>
      </section>}
      {showReviews ? <CustomerReviews kpis={props.reviewKpis} analytics={props.reviewsAnalytics} loading={loading} /> : null}
      </div> : null}
      {view === "manage" ? <div className="rb-native-panel" role="region" aria-label="Gestion">
        <h2 className="rb-native-heading">Gérer mon institut</h2>
      {showCash ? <section className="flex flex-col gap-3 rounded-xl bg-[#FFF1F6] p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-primary shadow-sm">
              <Wallet size={16} />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-ink">Caisse du jour</h2>
              <p className="text-[11px] text-ink/45">
                {!cash ? (loading ? "Chargement…" : "Caisse indisponible") : session?.status === "OPEN" ? "Session ouverte" : "Aucune session ouverte"}
              </p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-xl font-bold text-primary">{cashValue(payments?.total)}</p>
            <p className="text-[11px] text-ink/45">Total encaissé</p>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <PayChip label="Espèces" value={cashValue(payments?.cash)} />
          <PayChip label="Carte" value={cashValue(payments?.card)} />
          <PayChip label="Virement" value={cashValue(payments?.transfer)} />
        </div>
        <div className="flex items-center justify-between rounded-lg bg-white/80 px-2.5 py-2 text-[13px]">
          <span className="text-red-600">Dépenses : −{cashValue(session?.cashOut)}</span>
          <span className="font-semibold text-ink">
            Tiroir : <span className="font-bold text-primary">{cashValue(session?.theoreticalBalance)}</span>
          </span>
        </div>
        <Link
          href="/cash-register/"
          className="flex items-center justify-center rounded-lg bg-white py-2.5 text-sm font-semibold text-ink"
        >
          Gérer la caisse / Clôture
        </Link>
      </section> : null}

      {showStock ? <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 rounded-xl bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-ink">Santé du stock</h2>
            <span className="text-[11px] text-ink/45">{stock ? `${stock.productCount} références` : "—"}</span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-[#FBF4F6] p-2">
              <p className="text-xl font-bold text-ink">{stock ? normalStock : "—"}</p>
              <p className="mt-0.5 text-[11px] text-ink/50">Normaux</p>
            </div>
            <div className="rounded-lg bg-[#FFF1D6]/70 p-2">
              <p className="text-xl font-bold text-gold">{stock?.lowStockCount ?? "—"}</p>
              <p className="mt-0.5 text-[11px] text-gold">Faibles</p>
            </div>
            <div className="rounded-lg bg-red-50 p-2">
              <p className="text-xl font-bold text-red-600">{stock?.outOfStockCount ?? "—"}</p>
              <p className="mt-0.5 text-[11px] text-red-600">Critiques</p>
            </div>
          </div>
          <div className="flex h-2 overflow-hidden rounded-full bg-[#FBF4F6]">
            <div className="h-full bg-[#E4BDC2]" style={{ width: `${(normalStock / totalStock) * 100}%` }} />
            <div className="h-full bg-gold" style={{ width: `${((stock?.lowStockCount ?? 0) / totalStock) * 100}%` }} />
            <div className="h-full bg-primary" style={{ width: `${((stock?.outOfStockCount ?? 0) / totalStock) * 100}%` }} />
          </div>
        </div>

      </section> : null}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between rounded-xl bg-[#FFF1F6] p-3 shadow-sm">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-primary">
              <Store size={14} />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">
                {resourceCount > 0
                  ? `${resourceCount} ressource${resourceCount > 1 ? "s" : ""} active${resourceCount > 1 ? "s" : ""}`
                  : orgName}
              </p>
              <p className="truncate text-[11px] text-ink/50">
                {loading ? "Chargement de l’équipe…" : activeStaff + " praticienne" + (activeStaff > 1 ? "s actives" : " active")}
              </p>
            </div>
          </div>
          <Star size={14} className="shrink-0 fill-gold text-gold" />
        </div>

      </section>

      </div> : null}
    </div>
  );
}

function RevenueTrend({ values }: { values: number[] }) {
  const valid = values.filter(Number.isFinite);
  if (valid.length < 2) return null;
  const min = Math.min(0, ...valid);
  const max = Math.max(...valid, min + 1);
  const points = valid.map((value, i) => [i / (valid.length - 1) * 240, 42 - (value - min) / (max - min) * 36]);
  const line = points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  const last = points[points.length - 1];
  return <svg viewBox="0 0 240 48" role="img" aria-label="Évolution réelle du chiffre d’affaires sur la période" className="rb-summary-chart">
    <polygon points={`0,48 ${line} 240,48`} fill="#ff77ad" opacity=".12" />
    <polyline points={line} fill="none" stroke="#ff82b1" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    <circle cx={last[0]} cy={last[1]} r="3.5" fill="white" stroke="#ff5d9c" strokeWidth="2" />
  </svg>;
}

function peakWeekday(analytics: AppointmentAnalytics | null) {
  if (!analytics?.heatmap.length) return null;
  const days = [
    { dow: 0, label: "dimanche" },
    { dow: 1, label: "lundi" },
    { dow: 2, label: "mardi" },
    { dow: 3, label: "mercredi" },
    { dow: 4, label: "jeudi" },
    { dow: 5, label: "vendredi" },
    { dow: 6, label: "samedi" },
  ];
  const totals = days.map((d) => ({
    ...d,
    count: analytics.heatmap.filter((c) => c.weekday === d.dow).reduce((s, c) => s + c.count, 0),
  }));
  const best = totals.reduce((a, b) => (b.count > a.count ? b : a));
  return best.count > 0 ? best : null;
}

function MobileActionCard({
  href,
  kicker,
  title,
  subtitle,
  cta,
  icon: Icon,
  kickerDanger,
}: {
  href: string;
  kicker: string;
  title: string;
  subtitle: string;
  cta: string;
  icon: typeof CalendarCheck;
  kickerDanger?: boolean;
}) {
  return (
    <Link href={href} className={cn("rb-native-action", kickerDanger && "rb-native-action-alert")}>
      <span className="rb-native-action-icon"><Icon size={20} aria-hidden /></span>
      <span className="rb-native-action-copy"><strong>{cta}</strong><small>{subtitle}</small></span>
      <span className="rb-native-action-value"><strong>{title}</strong><small>{kicker}</small></span>
      <ChevronRight size={17} aria-hidden />
    </Link>
  );
}

function MobileKpi({ label, value, unit, change }: { label: string; value: string; unit: string; change: string }) {
  return <MetricCard title={label} value={value} unit={unit} delta={change}></MetricCard>;
}

function PayChip({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-white p-2.5 text-center shadow-sm">
      <span className="block text-[11px] text-ink/45">{label}</span>
      <span className="text-sm font-semibold text-ink">{value}</span>
    </div>
  );
}

function InsightCard({
  label,
  text,
  gold,
  danger,
}: {
  label: string;
  text: string;
  gold?: boolean;
  danger?: boolean;
}) {
  return (
    <div className="flex items-start gap-3 rounded-xl bg-white p-3.5 shadow-sm">
      <div
        className={cn(
          "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
          danger ? "bg-red-50 text-red-600" : gold ? "bg-[#FFF1D6] text-gold" : "bg-[#FBF4F6] text-primary",
        )}
      >
        {danger ? <Package size={14} /> : gold ? <Star size={14} /> : <TrendingUp size={14} />}
      </div>
      <div className="min-w-0 flex-1">
        <span
          className={cn(
            "inline-block rounded px-2 py-0.5 text-[11px] font-bold",
            danger ? "bg-red-50 text-red-600" : gold ? "bg-[#FFF1D6] text-gold" : "bg-primary/10 text-primary",
          )}
        >
          {label}
        </span>
        <p className="mt-1 text-[13px] leading-5 text-ink">{text}</p>
      </div>
    </div>
  );
}
