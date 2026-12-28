"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnalyticsDesktop } from "@/components/analytics/analytics-desktop";
import { AnalyticsMobile } from "@/components/analytics/analytics-mobile";
import {
  avgOccupation,
  avgServiceMargin,
  buildAnalyticsInsight,
  buildHealthScore,
  buildPnlExpress,
  comparePeriodLabel,
  formatGeneratedAt,
  formatPeriodRange,
  marketingAttributed,
  peakWeekday,
  presenceRate,
  weeklyRevenueBars,
  type AnalyticsPart,
  type AnalyticsViewModel,
} from "@/components/analytics/analytics-helpers";
import { ROLE_LABEL, useCurrentUser } from "@/components/auth/session-provider";
import { useToast } from "@/components/ui/toast";
import type { AnalyticsPeriodPreset } from "@/lib/analytics/period";
import { canAccessNav, getAnalyticsScope } from "@/lib/rbac";
import { canViewExpenseFigures } from "@/lib/reports/redaction";
import {
  getAnalyticsAppointments,
  getAnalyticsCustomers,
  getAnalyticsInventory,
  getAnalyticsLoyalty,
  getAnalyticsMarketing,
  getAnalyticsOverview,
  getAnalyticsRevenue,
  getAnalyticsReviews,
  getAnalyticsServices,
  getAnalyticsStaff,
} from "@/modules/analytics/service";
import { openReportExport } from "@/modules/reports/service";
import type {
  AnalyticsOverview,
  AppointmentAnalytics,
  CustomerAnalytics,
  InventoryAnalytics,
  LoyaltyAnalytics,
  MarketingAnalyticsRow,
  ReviewAnalytics,
  RevenueAnalytics,
  ServiceAnalyticsRow,
  StaffAnalyticsRow,
} from "@/types/analytics";

export function AnalyticsPageView() {
  const { toast } = useToast();
  const user = useCurrentUser();
  const scope = getAnalyticsScope(user.role);
  const canMarketing = canAccessNav(user.role, "marketing");
  const canReactivation = canAccessNav(user.role, "reactivation");
  const canStock = canAccessNav(user.role, "stock") || canAccessNav(user.role, "products");
  const canGiftCards = canAccessNav(user.role, "gift-cards");
  const canReviews = canAccessNav(user.role, "reviews");
  const canLoyalty = canAccessNav(user.role, "loyalty");

  const [preset, setPreset] = useState<AnalyticsPeriodPreset>("year");
  const [compare, setCompare] = useState(true);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<ReadonlySet<AnalyticsPart>>(() => new Set());
  const [failureMessage, setFailureMessage] = useState<string | null>(null);
  const [generatedAt, setGeneratedAt] = useState("--:--");
  /** Numéro de la dernière demande : la réponse d'une période abandonnée est ignorée. */
  const requestRef = useRef(0);

  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [revenue, setRevenue] = useState<RevenueAnalytics | null>(null);
  const [customers, setCustomers] = useState<CustomerAnalytics | null>(null);
  const [appointments, setAppointments] = useState<AppointmentAnalytics | null>(null);
  const [services, setServices] = useState<ServiceAnalyticsRow[]>([]);
  const [staff, setStaff] = useState<StaffAnalyticsRow[]>([]);
  const [inventory, setInventory] = useState<InventoryAnalytics | null>(null);
  const [marketing, setMarketing] = useState<MarketingAnalyticsRow[]>([]);
  const [loyalty, setLoyalty] = useState<LoyaltyAnalytics | null>(null);
  const [reviews, setReviews] = useState<ReviewAnalytics | null>(null);

  const filters = useMemo(() => ({ preset, compare }), [preset, compare]);

  const refresh = useCallback(async () => {
    if (!scope) return;
    const request = ++requestRef.current;
    const latest = () => request === requestRef.current;
    const errors = new Set<AnalyticsPart>();
    let message: string | null = null;
    // En cas d'échec la donnée est vidée, pour ne jamais afficher celle d'une autre période.
    async function load<T>(part: AnalyticsPart, run: () => Promise<T>, apply: (value: T | null) => void) {
      try {
        const value = await run();
        if (latest()) apply(value);
      } catch (error) {
        if (!latest()) return;
        // Une panne réseau ou une réponse illisible a un autre type : son texte technique n'est pas affiché.
        if (error instanceof Error && error.constructor === Error) message ??= error.message;
        errors.add(part);
        apply(null);
      }
    }

    setLoading(true);
    setFailed(new Set());

    const tasks = [
      load("overview", () => getAnalyticsOverview(filters), setOverview),
      load("revenue", () => getAnalyticsRevenue(filters), setRevenue),
    ];
    if (scope !== "cash_only") {
      tasks.push(
        load("appointments", () => getAnalyticsAppointments(filters), setAppointments),
        load("services", () => getAnalyticsServices(filters), (r) => setServices(r?.items ?? [])),
        load("staff", () => getAnalyticsStaff(filters), (r) => setStaff(r?.items ?? [])),
      );
    }
    if (scope === "full") {
      tasks.push(
        load("customers", () => getAnalyticsCustomers(filters), setCustomers),
        load("inventory", () => getAnalyticsInventory(filters), setInventory),
      );
      if (canMarketing) {
        tasks.push(load("marketing", () => getAnalyticsMarketing(filters), (m) => setMarketing(m?.items ?? [])));
      }
      if (canReviews) tasks.push(load("reviews", () => getAnalyticsReviews(filters), setReviews));
      if (canLoyalty) tasks.push(load("loyalty", () => getAnalyticsLoyalty(filters), setLoyalty));
    }

    await Promise.all(tasks);
    if (!latest()) return;
    setFailed(errors);
    setFailureMessage(message);
    if (errors.size > 0) toast("Impossible de charger les analytics.", "error");
    if (!errors.has("overview")) setGeneratedAt(formatGeneratedAt());
    setLoading(false);
  }, [canLoyalty, canMarketing, canReviews, filters, scope, toast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function exportFile(format: "csv" | "xlsx" | "pdf") {
    openReportExport("global", format, filters);
    toast(`Export ${format.toUpperCase()} lancé.`, "success");
  }

  const firstName = user.firstName?.trim() || "là";
  const insight = useMemo(
    () =>
      buildAnalyticsInsight({
        firstName,
        overview,
        services,
        customers,
        inventory,
        appointments,
        canReactivation,
        canMarketing,
      }),
    [appointments, canMarketing, canReactivation, customers, firstName, inventory, overview, services],
  );

  const health = useMemo(
    () =>
      buildHealthScore({
        overview,
        appointments,
        customers,
        inventory,
        reviews,
        marketing,
        staff,
      }),
    [appointments, customers, inventory, marketing, overview, reviews, staff],
  );

  if (!scope) {
    return (
      <div className="rounded-2xl bg-surface-container-lowest p-8 text-center text-sm text-on-surface-variant shadow-sm">
        Vous n&apos;avez pas accès aux analytics.
      </div>
    );
  }

  const vm: AnalyticsViewModel = {
    scope,
    showExpenses: canViewExpenseFigures(user.role, scope),
    failed,
    failureMessage,
    canServices: canAccessNav(user.role, "services"),
    canStaffPage: canAccessNav(user.role, "staff"),
    orgName: user.orgName,
    roleLabel: ROLE_LABEL[user.role],
    firstName,
    loading,
    scopeNote:
      scope === "staff_self"
        ? "Vue limitée à vos prestations."
        : scope === "cash_only"
          ? "Vue caisse : indicateurs financiers uniquement."
          : null,
    periodLabel: formatPeriodRange(preset),
    compareLabel: comparePeriodLabel(overview, compare),
    compare,
    onCompare: () => setCompare((v) => !v),
    generatedAt,
    preset,
    onPreset: setPreset,
    overview,
    revenue,
    appointments,
    customers,
    services,
    staff,
    inventory,
    marketing,
    reviews,
    loyalty,
    payments: revenue?.byPaymentMethod ?? [],
    insight,
    health,
    weekly: weeklyRevenueBars(revenue?.daily),
    // Sans vue d'ensemble (échec), le PnL n'afficherait que de faux zéros.
    pnl: !loading && !overview ? null : buildPnlExpress(overview, staff),
    presence: presenceRate(appointments),
    occupation: avgOccupation(appointments),
    avgMargin: avgServiceMargin(services),
    marketingRevenue: marketingAttributed(marketing),
    peakDay: peakWeekday(appointments),
    onExport: exportFile,
    onRefresh: () => void refresh(),
    canReactivation,
    canMarketing,
    canStock,
    canGiftCards,
  };

  return (
    <>
      <AnalyticsMobile {...vm} />
      <AnalyticsDesktop vm={vm} />
    </>
  );
}
