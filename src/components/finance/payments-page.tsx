"use client";
import { MetricCard } from "@/components/ui/metric-card";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Banknote,
  CreditCard,
  Gift,
  Landmark,
  Plus,
  Search,
  Sparkles,
  Wallet,
} from "lucide-react";
import { ROLE_LABEL, useCurrentUser } from "@/components/auth/session-provider";
import { AppointmentPromoNote } from "@/components/finance/appointment-promo-note";
import { PaymentBreakdownPanel } from "@/components/finance/payment-breakdown-panel";
import { PaymentMethodPicker } from "@/components/finance/payment-method-picker";
import {
  PAYMENT_PAGE_SIZE,
  type PaymentPeriod,
  type PaymentTab,
  billableToDuePayment,
  filterPayments,
  formatPaymentDateTime,
  formatPaymentServices,
  groupPaymentsByClient,
  isUnpaidDue,
  paymentInitials,
  paymentKpis,
  paymentMix,
  paymentMethodChipClass,
  paymentOrigin,
  paymentDisplayId,
  paymentStatusChip,
  periodLabel,
  signedPaymentAmount,
  sortPaymentsNewestFirst,
  staffOptions,
  matchesPaymentTab,
  waMeLink,
  paymentWhatsappMessage,
} from "@/components/finance/payment-helpers";
import { PaymentsMobile } from "@/components/finance/payments-mobile";
import { CashPaymentsMobile, PAYMENT_TABS } from "@/components/finance/cash-payments-mobile";
import { formatCashMad } from "@/components/finance/cash-helpers";
import { PaymentTicketModal } from "@/components/finance/payment-ticket";
import {
  ProductSalePanel,
  type ProductAddonCart,
} from "@/components/finance/product-sale-panel";
import { applyAppointmentPromo } from "@/modules/appointments/service";
import {
  createPosSaleApi,
  newPosIdempotencyKey,
} from "@/modules/pos/service";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { PremiumSidePanel } from "@/components/ui/premium-side-panel";
import { Select } from "@/components/ui/select";
import { Dropdown } from "@/components/ui/dropdown";
import { listStaff } from "@/modules/staff/service";
import type { StaffListItem } from "@/types/staff";
import { assignStaffColors, staffColor } from "@/components/agenda/staff-colors";
import { useToast } from "@/components/ui/toast";
import { canAccessNav, canCreateRefund, canWriteCashRegister } from "@/lib/rbac";
import {
  limitNotes,
  limitPriceDigits,
  NOTES_MAX,
  PRICE_MAX_DIGITS,
} from "@/lib/validation/input-limits";
import { cn } from "@/lib/utils";
import {
  createPayments,
  formatMad,
  getCashRegister,
  getPaymentSummary,
  listBillableAppointments,
  listPayments,
  newIdempotencyKey,
  PAYMENT_KIND_LABEL,
  PAYMENT_METHOD_LABEL,
  refundPayment,
} from "@/modules/finance/service";
import type { AppointmentPaymentSummary, PaymentItem, PaymentMethod } from "@/types/finance";
import { PAYMENT_METHODS } from "@/types/finance";

type Billable = Awaited<ReturnType<typeof listBillableAppointments>>[number];

function MethodGlyph({ method, className }: { method: PaymentMethod; className?: string }) {
  const cls = cn("h-4 w-4", className);
  if (method === "CARD") return <CreditCard className={cls} />;
  if (method === "CASH") return <Banknote className={cls} />;
  if (method === "TRANSFER") return <Landmark className={cls} />;
  if (method === "GIFT_CARD") return <Gift className={cls} />;
  return <Wallet className={cls} />;
}

export function PaymentsPageView({
  createSignal = 0,
  refreshKey = 0,
  /** Intégré dans la page Caisse : pas de double en-tête ni de lien Caisse. */
  embedded = false,
  onCashPay,
  onCashRefund,
  paying = false,
}: {
  createSignal?: number;
  refreshKey?: number;
  embedded?: boolean;
  /** Fourni par la Caisse sur mobile : affiche la version mobile et lui délègue l'encaissement. */
  onCashPay?: (appointmentId?: string) => void;
  onCashRefund?: () => void;
  paying?: boolean;
}) {
  const { toast } = useToast();
  const user = useCurrentUser();
  const canWrite = canWriteCashRegister(user.role);
  const canPos = canAccessNav(user.role, "pos");
  const canCash = canAccessNav(user.role, "cash-register");
  const canCustomers = canAccessNav(user.role, "customers");

  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<PaymentItem[]>([]);
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState<PaymentPeriod>("all");
  const [methodFilter, setMethodFilter] = useState<PaymentMethod | "">("");
  const [staff, setStaff] = useState("");
  const [team, setTeam] = useState<StaffListItem[]>([]);

  useEffect(() => {
    if (!embedded) return;
    let cancelled = false;
    async function loadTeam() {
      const members: StaffListItem[] = [];
      let page = 1;
      while (!cancelled) {
        const result = await listStaff({ page, limit: 100 });
        members.push(...result.data);
        if (page >= result.pagination.totalPages || result.data.length === 0) break;
        page += 1;
      }
      if (!cancelled) setTeam([...new Map(members.map((member) => [member.id, member])).values()]);
    }
    void loadTeam().catch(() => {
      if (!cancelled) toast("Impossible de charger toute l’équipe.", "error");
    });
    return () => { cancelled = true; };
  }, [embedded, toast]);
  const [tab, setTab] = useState<PaymentTab>("all");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<AppointmentPaymentSummary | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [unpaidError, setUnpaidError] = useState(false);
  const [capped, setCapped] = useState(false);
  // Fiche ouverte sur mobile : le solde est rechargé à chaque ouverture.
  const [sheet, setSheet] = useState<{ id: string; appointmentId: string | null } | null>(null);
  const [sheetSummary, setSheetSummary] = useState<AppointmentPaymentSummary | "error" | null>(null);

  useEffect(() => {
    setSheetSummary(null);
    if (!sheet?.appointmentId) return;
    let cancelled = false;
    getPaymentSummary(sheet.appointmentId)
      .then((summary) => {
        if (!cancelled) setSheetSummary(summary);
      })
      .catch(() => {
        if (!cancelled) setSheetSummary("error");
      });
    return () => {
      cancelled = true;
    };
  }, [sheet]);

  const [refundTarget, setRefundTarget] = useState<PaymentItem | null>(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>("CASH");
  const [refundReason, setRefundReason] = useState("");

  const [ticketPayment, setTicketPayment] = useState<PaymentItem | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [payMode, setPayMode] = useState<"service" | "products">("service");
  const [billable, setBillable] = useState<Billable[]>([]);
  const [aptId, setAptId] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<PaymentMethod>("CASH");
  const [submitting, setSubmitting] = useState(false);
  const [cashOpen, setCashOpen] = useState(true);
  const [addonCart, setAddonCart] = useState<ProductAddonCart>({
    lines: [],
    total: 0,
    discount: 0,
    promoCode: null,
  });
  const [addonReset, setAddonReset] = useState(0);

  const refresh = useCallback(async () => {
    let unpaidFailed = false;
    try {
      const [payments, unpaid] = await Promise.all([
        listPayments({ limit: 120 }),
        listBillableAppointments().catch(() => {
          unpaidFailed = true;
          return [] as Billable[];
        }),
      ]);
      setBillable(unpaid);
      const dueRows = unpaid.map(billableToDuePayment);
      setRows(sortPaymentsNewestFirst([...dueRows, ...payments]));
      setCapped(payments.length >= 120);
      setUnpaidError(unpaidFailed);
      setLoadError(false);
    } catch {
      setLoadError(true);
      toast("Impossible de charger les paiements.", "error");
    }
  }, [toast]);

  useEffect(() => {
    setLoading(true);
    refresh().finally(() => setLoading(false));
  }, [refresh]);

  useEffect(() => {
    if (refreshKey > 0) void refresh();
  }, [refreshKey, refresh]);

  const scoped = useMemo(
    () =>
      filterPayments(rows, {
        period,
        method: methodFilter,
        staff,
        search,
        tab: "all",
      }),
    [rows, period, methodFilter, staff, search],
  );

  const kpis = useMemo(() => paymentKpis(scoped), [scoped]);
  const mix = useMemo(() => paymentMix(kpis), [kpis]);
  const operators = useMemo(() => staffOptions(rows), [rows]);
  const teamOptions = useMemo(() => {
    const palette = assignStaffColors(team.map((member) => member.id));
    const members = team.filter((member) => member.status !== "ARCHIVED").map((member) => {
      const color = staffColor(member.id, palette);
      const name = member.displayName || `${member.firstName} ${member.lastName}`.trim();
      const status = member.status === "INACTIVE" ? " · Inactif" : member.status === "ON_LEAVE" ? " · En congé" : "";
      return { value: name, label: `${name}${status}`, dotClassName: color.bar, colorClassName: color.text };
    });
    return [
      { value: "", label: `Toute l’équipe (${members.length})` },
      ...members.sort((a, b) => a.label.localeCompare(b.label, "fr")),
    ];
  }, [team]);

  const filtered = useMemo(
    () => groupPaymentsByClient(scoped.filter((p) => matchesPaymentTab(p, tab))),
    [scoped, tab],
  );

  const mobile = Boolean(onCashPay);
  // La liste mobile est regroupée : les compteurs des onglets le sont aussi.
  const tabCounts = useMemo(
    () =>
      Object.fromEntries(
        PAYMENT_TABS.map(({ id }) => [
          id,
          mobile ? groupPaymentsByClient(scoped.filter((p) => matchesPaymentTab(p, id))).length : 0,
        ]),
      ) as Record<PaymentTab, number>,
    [scoped, mobile],
  );

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAYMENT_PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAYMENT_PAGE_SIZE, page * PAYMENT_PAGE_SIZE);
  const selected =
    (selectedId
      ? filtered.find((p) => p.id === selectedId || p.groupIds?.includes(selectedId))
      : undefined) ??
    paged[0] ??
    filtered[0] ??
    null;
  const selectedBillable = billable.find((b) => b.id === aptId) ?? null;

  useEffect(() => {
    setPage(1);
  }, [search, period, methodFilter, staff, tab]);

  useEffect(() => {
    if (selected && !selectedId) setSelectedId(selected.id);
  }, [selected, selectedId]);

  useEffect(() => {
    if (!selected?.appointmentId) {
      setRemaining(null);
      return;
    }
    let cancelled = false;
    getPaymentSummary(selected.appointmentId)
      .then((s) => {
        if (!cancelled) setRemaining(s);
      })
      .catch(() => {
        if (!cancelled) setRemaining(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selected?.appointmentId, selected?.id]);

  function canRefundRow(p: PaymentItem) {
    return (
      canWrite &&
      !isUnpaidDue(p) &&
      p.kind !== "REFUND" &&
      p.status === "COMPLETED" &&
      canCreateRefund(user.role, p.amount)
    );
  }

  function openRefund(p: PaymentItem) {
    setRefundTarget(p);
    setRefundAmount(String(p.amount));
    setRefundMethod(p.method);
    setRefundReason("");
  }

  async function openPay(preset?: { appointmentId?: string; amount?: number }) {
    if (onCashPay) return onCashPay(preset?.appointmentId);
    try {
      const [list, cash] = await Promise.all([
        listBillableAppointments(),
        getCashRegister().catch(() => null),
      ]);
      setCashOpen(cash?.session?.status === "OPEN");
      let next = list;
      if (
        preset?.appointmentId &&
        !list.some((b) => b.id === preset.appointmentId) &&
        selected
      ) {
        next = [
          {
            id: preset.appointmentId,
            customerId: selected.customerId ?? "",
            serviceId: null,
            customerName: selected.customerName ?? "—",
            serviceName: selected.serviceName ?? "Rendez-vous",
            price: remaining?.price ?? preset.amount ?? 0,
            remaining: preset.amount ?? remaining?.remaining ?? 0,
            discount: 0,
            promotionCode: null,
            promotionName: null,
            status: "CONFIRMED",
            startAt: selected.paidAt,
            createdAt: selected.createdAt || selected.paidAt,
            customerPhone: selected.customerPhone ?? null,
          },
          ...list,
        ];
      }
      const id = preset?.appointmentId || "";
      const selectedOnly = id ? next.filter((b) => b.id === id) : [];
      setBillable(selectedOnly);
      setAptId(id);
      setPayMode(id ? "service" : "products");
      const fromList = selectedOnly[0];
      setPayAmount(String(preset?.amount ?? fromList?.remaining ?? ""));
      setAddonCart({ lines: [], total: 0, discount: 0, promoCode: null });
      setAddonReset((n) => n + 1);
      setPayOpen(true);
    } catch {
      toast("Impossible de charger les RDV à encaisser.", "error");
    }
  }

  useEffect(() => {
    if (createSignal > 0 && canWrite) {
      void openPay();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- signal-driven open from banner
  }, [createSignal]);

  async function applyServicePromo(
    code: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    if (!aptId) return { ok: false, error: "Choisissez un rendez-vous." };
    const result = await applyAppointmentPromo(aptId, code);
    if (!result.ok) return result;
    try {
      const list = await listBillableAppointments(aptId);
      const found = list.find((item) => item.id === aptId) ?? list[0];
      if (found) {
        setBillable((prev) => {
          const others = prev.filter((item) => item.id !== found.id);
          return [found, ...others];
        });
        setPayAmount(String(found.remaining));
      }
    } catch {
      /* montant mis à jour au prochain rechargement */
    }
    toast("Code promo appliqué sur le service.", "success");
    return { ok: true };
  }

  async function handlePay() {
    if (!aptId) return;
    const serviceAmount = Number(payAmount);
    if (!serviceAmount || serviceAmount <= 0) {
      toast("Indiquez le montant du service.", "error");
      return;
    }
    if (addonCart.lines.length > 0 && payMethod === "CASH" && !cashOpen) {
      toast("Ouvrez la caisse pour encaisser des produits en espèces.", "error");
      return;
    }
    setSubmitting(true);
    const result = await createPayments({
      appointmentId: aptId,
      items: [{ amount: serviceAmount, method: payMethod }],
      idempotencyKey: newIdempotencyKey("pay"),
    });
    if (!result.ok) {
      setSubmitting(false);
      toast(result.error, "error");
      return;
    }

    let productMsg = "";
    if (addonCart.lines.length > 0) {
      const sale = await createPosSaleApi({
        lines: addonCart.lines,
        paymentMethod: payMethod,
        appointmentId: aptId,
        customerId: selectedBillable?.customerId || selected?.customerId || null,
        discountTotal: addonCart.discount > 0 ? addonCart.discount : 0,
        notes: addonCart.promoCode
          ? `Vente POS · avec service · Promo: ${addonCart.promoCode}`
          : "Vente POS · avec service",
        idempotencyKey: newPosIdempotencyKey(),
      });
      if (!sale.ok) {
        setSubmitting(false);
        toast(`Service encaissé, mais produits : ${sale.error}`, "error");
        setPayOpen(false);
        await refresh();
        return;
      }
      productMsg = ` · produits ${formatMad(sale.sale.total)}`;
    }

    setSubmitting(false);
    toast(`Paiement enregistré${productMsg}.`, "success");
    setPayOpen(false);
    setAddonCart({ lines: [], total: 0, discount: 0, promoCode: null });
    await refresh();
  }

  async function handleRefund() {
    if (!refundTarget) return;
    setSubmitting(true);
    const result = await refundPayment(refundTarget.id, {
      amount: Number(refundAmount),
      method: refundMethod,
      reason: refundReason || undefined,
      idempotencyKey: newIdempotencyKey("ref"),
    });
    setSubmitting(false);
    if (!result.ok) {
      toast(result.error, "error");
      return;
    }
    toast("Remboursement enregistré (paiement d’origine intact).", "success");
    setRefundTarget(null);
    onCashRefund?.();
    refresh();
  }

  const tabs: { id: PaymentTab; label: string; count: number; dot?: string }[] = [
    { id: "all", label: "Tous", count: kpis.count },
    { id: "paid", label: "Payés", count: kpis.paidCount, dot: "bg-emerald-600" },
    { id: "pending", label: "En attente", count: kpis.pendingCount, dot: "bg-amber-500" },
    { id: "deposit", label: "Acomptes", count: kpis.depositCount, dot: "bg-[#FCCA66]" },
    { id: "refunded", label: "Remboursés", count: kpis.refundedCount, dot: "bg-purple-500" },
    { id: "failed", label: "Échoués", count: kpis.failedCount, dot: "bg-[#BA1A1A]" },
  ];

  const refundDrawer = (
    <Drawer open={Boolean(refundTarget)} onClose={() => setRefundTarget(null)} title="Remboursement">
      {refundTarget ? (
        <div className={cn("space-y-4 text-sm", onCashPay && "rb-cash-refund")}>
          <p>
            Paiement d’origine : <span className="font-mono">{formatMad(refundTarget.amount)}</span> —{" "}
            {PAYMENT_METHOD_LABEL[refundTarget.method]}
          </p>
          <p className="text-xs text-ink/45">
            Le paiement original n’est pas modifié. Un mouvement REFUND est créé.
          </p>
          <label className="block">
            <span className="mb-1.5 block font-medium">Montant</span>
            <Input
              type="text"
              inputMode="decimal"
              value={refundAmount}
              onChange={(e) => setRefundAmount(limitPriceDigits(e.target.value))}
              maxLength={PRICE_MAX_DIGITS}
            />
          </label>
          <PaymentMethodPicker
            value={refundMethod}
            onChange={setRefundMethod}
            disabled={submitting}
          />
          <label className="block">
            <span className="mb-1.5 block font-medium">Motif</span>
            <Input
              value={refundReason}
              onChange={(e) => setRefundReason(limitNotes(e.target.value))}
              maxLength={NOTES_MAX}
            />
          </label>
          <Button
            type="button"
            variant="primary"
            className="w-full"
            disabled={submitting || !canCreateRefund(user.role, Number(refundAmount) || 0)}
            onClick={handleRefund}
          >
            {onCashPay && submitting ? "Remboursement…" : "Confirmer le remboursement"}
          </Button>
        </div>
      ) : null}
    </Drawer>
  );

  if (onCashPay) {
    const opened = sheet ? (filtered.find((p) => p.id === sheet.id) ?? null) : null;
    const summary =
      sheetSummary && sheetSummary !== "error" && sheetSummary.appointmentId === opened?.appointmentId
        ? sheetSummary
        : null;
    const collect = (p: PaymentItem) => {
      if (!p.appointmentId) return;
      setSheet(null);
      void openPay({ appointmentId: p.appointmentId, amount: p.amount });
    };

    return (
      <>
        <CashPaymentsMobile
          loading={loading}
          failed={loadError}
          unpaidFailed={unpaidError}
          onRetry={() => {
            setLoading(true);
            void refresh().finally(() => setLoading(false));
          }}
          hasData={rows.length > 0}
          capped={capped}
          rows={filtered}
          counts={tabCounts}
          tab={tab}
          onTab={setTab}
          search={search}
          onSearch={setSearch}
          period={period}
          onPeriod={setPeriod}
          method={methodFilter}
          onMethod={setMethodFilter}
          staff={staff}
          onStaff={setStaff}
          teamOptions={teamOptions}
          kpis={kpis}
          canWrite={canWrite}
          paying={paying}
          onOpen={(p) => setSheet({ id: p.id, appointmentId: p.appointmentId })}
          onCollect={collect}
          onTicket={setTicketPayment}
        />

        {ticketPayment && !isUnpaidDue(ticketPayment) ? (
          <PaymentTicketModal
            payment={ticketPayment}
            orgName={user.orgName}
            remaining={ticketPayment.id === opened?.id ? summary : null}
            onClose={() => setTicketPayment(null)}
          />
        ) : null}

        {/* La fiche s'efface le temps d'afficher le ticket, qui est placé sous elle. */}
        <PremiumSidePanel
          open={Boolean(opened) && !ticketPayment}
          onClose={() => setSheet(null)}
          title="Détails du paiement"
          size="md"
        >
          {opened ? (
            <div className="space-y-3">
              <PaymentInspect
                payment={opened}
                orgName={user.orgName}
                remaining={summary}
                format={formatCashMad}
                canWrite={canWrite}
                canCustomers={canCustomers}
                canPos={canPos}
                canCash={false}
                canRefund={canRefundRow(opened)}
                onRefund={() => {
                  setSheet(null);
                  openRefund(opened);
                }}
                onTicket={() => setTicketPayment(opened)}
                onCollect={() => collect(opened)}
              />
              {sheetSummary === "error" ? (
                <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                  Le solde du rendez-vous n’a pas pu être chargé.
                </p>
              ) : null}
            </div>
          ) : null}
        </PremiumSidePanel>
        {refundDrawer}
      </>
    );
  }

  return (
    <>
      {!embedded ? (
        <PaymentsMobile
          orgName={user.orgName}
          kpis={kpis}
          mix={mix}
          search={search}
          onSearch={setSearch}
          tab={tab}
          onTab={setTab}
          period={period}
          onPeriod={setPeriod}
          method={methodFilter}
          onMethod={setMethodFilter}
          canWrite={canWrite}
          canPos={canPos}
          canCash={canCash}
          loading={loading}
          rows={filtered}
          selected={selected}
          onSelect={setSelectedId}
          remaining={remaining}
          onNew={() => openPay()}
          onRefund={openRefund}
          onCollectRemaining={() => {
            if (!selected?.appointmentId) return;
            const amount = remaining?.remaining ?? selected.amount;
            void openPay({ appointmentId: selected.appointmentId, amount });
          }}
          canRefund={canRefundRow}
          onTicket={setTicketPayment}
        />
      ) : null}

      {ticketPayment && !isUnpaidDue(ticketPayment) ? (
        <PaymentTicketModal
          payment={ticketPayment}
          orgName={user.orgName}
          remaining={ticketPayment.id === selected?.id ? remaining : null}
          onClose={() => setTicketPayment(null)}
        />
      ) : null}

      <div className={cn("space-y-4", !embedded && "hidden lg:block")}>
        {!embedded ? (
          <section className="finance-premium__payment-actions flex flex-col justify-end gap-4 rounded-xl bg-white p-4 shadow-sm lg:flex-row lg:items-center">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <CreditCard size={22} />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-[28px] font-semibold leading-9 tracking-tight">
                    Paiements & règlements
                  </h1>
                  <span className="rounded-full bg-[#FFDEA4] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#261900]">
                    {ROLE_LABEL[user.role]}
                  </span>
                </div>
                <p className="mt-0.5 text-[13px] text-ink/55">
                  Journal des encaissements Agenda et POS · {user.orgName}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {canWrite ? (
                <button
                  type="button"
                  onClick={() => openPay()}
                  className="rb-btn-accent inline-flex h-10 items-center gap-1.5 rounded-lg bg-primary px-4 text-[14px] font-semibold text-white shadow-sm"
                >
                  <Plus size={18} />
                  Nouveau paiement
                </button>
              ) : null}
            </div>
          </section>
        ) : null}

        <section className="space-y-3 rounded-xl bg-white p-4 shadow-sm">
          <div className="grid grid-cols-1 items-center gap-2 md:grid-cols-2 lg:grid-cols-12">
            <div className={cn("relative", embedded ? (canWrite ? "md:col-span-2 lg:col-span-4" : "md:col-span-2 lg:col-span-6") : "lg:col-span-4")}>
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/35" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Rechercher un paiement"
                placeholder="Rechercher cliente, id, prestation…"
                className="h-11 w-full rounded-lg bg-[#FFEFF8] pl-10 pr-3 text-[13px] outline-none ring-primary/30 focus:bg-white focus:ring-2"
              />
            </div>
            <div className="lg:col-span-2">
              {embedded ? (
                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-ink/60">Période</span>
                  <Dropdown value={period} onChange={(value) => setPeriod(value as PaymentPeriod)} options={["all", "today", "yesterday", "7d", "month"].map((value) => ({ value, label: periodLabel(value as PaymentPeriod) }))} />
                </div>
              ) : (
              <Select
                className="h-11"
                value={period}
                onChange={(e) => setPeriod(e.target.value as PaymentPeriod)}
              >
                <option value="all">{periodLabel("all")}</option>
                <option value="today">{periodLabel("today")}</option>
                <option value="yesterday">{periodLabel("yesterday")}</option>
                <option value="7d">{periodLabel("7d")}</option>
                <option value="month">{periodLabel("month")}</option>
              </Select>
              )}
            </div>
            <div className="lg:col-span-2">
              {embedded ? (
                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-ink/60">Mode de paiement</span>
                  <Dropdown value={methodFilter} onChange={(value) => setMethodFilter(value as PaymentMethod | "")} options={[{ value: "", label: "Toutes les méthodes" }, ...PAYMENT_METHODS.map((value) => ({ value, label: PAYMENT_METHOD_LABEL[value] }))]} />
                </div>
              ) : (
              <Select
                className="h-11"
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value as PaymentMethod | "")}
              >
                <option value="">Toutes les méthodes</option>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABEL[m]}
                  </option>
                ))}
              </Select>
              )}
            </div>
            {!embedded ? (
            <div className="lg:col-span-2">
              <Select className="h-11" value={tab} onChange={(e) => setTab(e.target.value as PaymentTab)}>
                <option value="all">Tous les statuts</option>
                <option value="paid">Payé</option>
                <option value="pending">En attente</option>
                <option value="deposit">Acompte</option>
                <option value="refunded">Remboursé</option>
                <option value="failed">Échoué</option>
              </Select>
            </div>
            ) : null}
            <div className="lg:col-span-2">
              {embedded ? (
                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-ink/60">Équipe</span>
                  <Dropdown value={staff} onChange={setStaff} options={teamOptions} />
                </div>
              ) : (
              <Select className="h-11" value={staff} onChange={(e) => setStaff(e.target.value)}>
                <option value="">Toute l’équipe</option>
                {operators.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </Select>
              )}
            </div>
            {embedded && canWrite ? (
              <div className="lg:col-span-2 lg:self-end">
                <button
                  type="button"
                  onClick={() => openPay()}
                  className="rb-btn-accent inline-flex h-11 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-primary px-4 text-[14px] font-semibold text-white shadow-sm"
                >
                  <Plus size={18} />
                  Nouveau paiement
                </button>
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {tabs
              .filter((t) => t.id === "all" || t.count > 0)
              .map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={tab===t.id}
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[14px] font-semibold",
                    tab === t.id ? "bg-primary text-white shadow-sm" : "bg-[#FCE9F4] text-ink hover:bg-[#F6E3EF]",
                  )}
                >
                  {t.dot ? <span className={cn("h-2 w-2 rounded-full", t.dot)} /> : null}
                  {t.label} ({t.count})
                </button>
              ))}
          </div>
        </section>

        <section className={cn("grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6 rb-metric-row", embedded && "rb-metric-row-wrap")}>
          <Kpi
            label="Total encaissé"
            value={formatMad(kpis.inflow)}
            hint={`${kpis.count} opération${kpis.count > 1 ? "s" : ""}`}
            icon={<Wallet size={20} className="text-primary" />}
          />
          <Kpi
            label="Carte"
            value={formatMad(kpis.byMethod.CARD)}
            hint={mixPct(kpis.inflow, kpis.byMethod.CARD)}
            icon={<CreditCard size={20} className="text-[#7B5900]" />}
          />
          <Kpi
            label="Espèces"
            value={formatMad(kpis.byMethod.CASH)}
            hint={mixPct(kpis.inflow, kpis.byMethod.CASH)}
            icon={<Banknote size={20} className="text-[#7B5900]" />}
          />
          <Kpi
            label="Virements"
            value={formatMad(kpis.byMethod.TRANSFER)}
            hint={mixPct(kpis.inflow, kpis.byMethod.TRANSFER)}
            icon={<Landmark size={20} className="text-[#7B5900]" />}
          />
          {!embedded ? (
          <Kpi
            label="Remboursements"
            value={kpis.refunds ? `−${formatMad(kpis.refunds)}` : formatMad(0)}
            hint={`${kpis.refundedCount} ligne${kpis.refundedCount > 1 ? "s" : ""}`}
            negative={kpis.refunds > 0}
            icon={<Wallet size={20} className="text-[#BA1A1A]" />}
          />
          ) : null}
          <Kpi
            label="Net réalisé"
            value={formatMad(kpis.net)}
            hint="Encaissé − remboursements"
            inverse
            icon={<Sparkles size={20} className="text-[#FFDEA4]" />}
          />
        </section>

        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
          <section className="overflow-hidden rounded-2xl border border-[#EEDFE7] bg-white shadow-[0_8px_28px_rgba(60,20,40,0.06)] lg:col-span-8">
            <div className="flex items-center justify-between border-b border-[#EEDFE7] bg-gradient-to-r from-[#FFF7FB] to-[#FCE9F4] px-4 py-3.5">
              <div className="flex items-center gap-2">
                <span className="text-[17px] font-bold text-[#3A1528]">Journal · paiements & RDV non payés</span>
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#981C52] ring-1 ring-[#E8C9D6]">
                  {filtered.length} transaction{filtered.length > 1 ? "s" : ""}
                </span>
              </div>
              <span className="text-[11px] font-medium text-[#765E6B]">Filtre {periodLabel(period)}</span>
            </div>
            {loading ? (
              <p className="p-8 text-center text-[13px] text-ink/50">Chargement…</p>
            ) : filtered.length === 0 ? (
              <p className="p-8 text-center text-[13px] text-ink/50">Aucun paiement pour ces filtres.</p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="rb-payment-journal w-full min-w-[720px] text-left text-[13px]">
                    <thead>
                      <tr className="bg-[#3A1528] text-[11px] font-bold uppercase tracking-wider text-white/80">
                        <th className="px-3 py-3 first:pl-4">N° passage · date</th>
                        <th className="px-3 py-3">Cliente</th>
                        <th className="px-3 py-3">Origine</th>
                        <th className="px-3 py-3">Méthode</th>
                        <th className="px-3 py-3 text-right">Montant</th>
                        <th className="px-3 py-3 text-center">Statut</th>
                        <th className="px-3 py-3 text-center last:pr-4">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paged.map((p, index) => {
                        const chip = paymentStatusChip(p);
                        const origin = paymentOrigin(p);
                        const signed = signedPaymentAmount(p);
                        const active = selected?.id === p.id;
                        const isRefund = p.kind === "REFUND" || p.status === "REFUNDED";
                        const isDeposit = p.kind === "DEPOSIT";
                        const unpaid = isUnpaidDue(p);
                        return (
                          <tr
                            key={p.id}
                            onClick={() => setSelectedId(p.id)}
                            className={cn(
                              "cursor-pointer border-b border-[#F3E6EC] transition-colors",
                              active && "bg-[#FCE9F4] shadow-[inset_3px_0_0_#981C52]",
                              !active && isRefund && "bg-[#FFF5F4]",
                              !active && isDeposit && "bg-[#FFFBF2]",
                              !active && unpaid && "bg-[#FFFBF0]",
                              !active && !isRefund && !isDeposit && !unpaid && index % 2 === 1 && "bg-[#FFF9FB]",
                              !active && "hover:bg-[#FFF0F6]",
                            )}
                          >
                            <td className="whitespace-nowrap px-3 py-3 first:pl-4">
                              <div className={cn("font-bold", isRefund ? "text-[#BA1A1A]" : "text-[#3A1528]")}>
                                {paymentDisplayId(p)}
                              </div>
                              <div className="text-[11px] text-[#765E6B]">{formatPaymentDateTime(p.paidAt)}</div>
                            </td>
                            <td className="px-3 py-3">
                              <div className="flex items-center gap-2">
                                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#FCE9F4] text-[12px] font-bold text-[#981C52] ring-1 ring-[#E8C9D6]">
                                  {paymentInitials(p.customerName)}
                                </div>
                                <div className="min-w-0">
                                  <div className="truncate font-semibold text-[#3A1528]">{p.customerName ?? "—"}</div>
                                  {p.customerPhone ? (
                                    <div className="truncate text-[11px] text-[#765E6B]">{p.customerPhone}</div>
                                  ) : null}
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              <div className="font-semibold leading-snug text-[#3A1528]">
                                {formatPaymentServices(p.serviceName)}
                              </div>
                              {p.groupParts && p.groupParts.length > 1 ? (
                                <div className="mt-0.5 space-y-0.5 text-[11px] text-[#765E6B]">
                                  {p.groupParts.map((part, partIndex) => (
                                    <div key={`${p.id}-part-${partIndex}`}>
                                      {part.label} · {formatMad(Math.abs(part.amount))}
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="text-[11px] text-[#765E6B]">{origin.label}</div>
                              )}
                            </td>
                            <td className="px-3 py-3">
                              {unpaid ? (
                                <span className="text-[11px] font-semibold text-[#A08A95]">—</span>
                              ) : (
                                <span
                                  className={cn(
                                    "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold",
                                    paymentMethodChipClass(p.method),
                                  )}
                                >
                                  <MethodGlyph method={p.method} />
                                  {PAYMENT_METHOD_LABEL[p.method]}
                                </span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-right">
                              <div
                                className={cn(
                                  "font-bold tabular-nums",
                                  signed < 0 ? "text-[#BA1A1A]" : "text-[#3A1528]",
                                )}
                              >
                                {signed < 0 ? "−" : ""}
                                {formatMad(Math.abs(signed))}
                              </div>
                              <div className="text-[10px] uppercase tracking-wide text-[#765E6B]">
                                {unpaid ? "Reste à payer" : PAYMENT_KIND_LABEL[p.kind]}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-center">
                              <span
                                className={cn(
                                  "inline-flex rounded-full px-2.5 py-1 text-[11px] font-bold",
                                  chip.className,
                                )}
                              >
                                {chip.label}
                              </span>
                            </td>
                            <td className="px-3 py-3 text-center last:pr-4" onClick={(e) => e.stopPropagation()}>
                              <div className="flex flex-col items-center gap-1">
                                {unpaid && p.appointmentId && canWrite ? (
                                  <button
                                    type="button"
                                    className="rounded-lg bg-[#FCE9F4] px-2.5 py-1 text-[12px] font-semibold text-[#981C52] hover:bg-[#F5D6E8]"
                                    onClick={() =>
                                      void openPay({
                                        appointmentId: p.appointmentId!,
                                        amount: p.amount,
                                      })
                                    }
                                  >
                                    Encaisser
                                  </button>
                                ) : null}
                                {!unpaid ? (
                                  <button
                                    type="button"
                                    className="rounded-lg bg-[#FFF7FB] px-2.5 py-1 text-[12px] font-semibold text-[#981C52] ring-1 ring-[#E8C9D6] hover:bg-[#FCE9F4]"
                                    onClick={() => setTicketPayment(p)}
                                  >
                                    Ticket
                                  </button>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-col items-center justify-between gap-2 border-t border-[#EEDFE7] bg-[#FFF7FB] px-4 py-2.5 text-[13px] text-[#765E6B] sm:flex-row">
                  <div>
                    Affichage de {(page - 1) * PAYMENT_PAGE_SIZE + 1} à{" "}
                    {Math.min(page * PAYMENT_PAGE_SIZE, filtered.length)} sur {filtered.length}
                  </div>
                  {pageCount > 1 ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="h-8 w-8 rounded-lg bg-white text-[#981C52] ring-1 ring-[#E8C9D6] disabled:opacity-40"
                      >
                        ‹
                      </button>
                      <span className="px-2 text-[13px] font-semibold text-[#3A1528]">
                        {page}/{pageCount}
                      </span>
                      <button
                        type="button"
                        disabled={page >= pageCount}
                        onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                        className="h-8 w-8 rounded-lg bg-white text-[#981C52] ring-1 ring-[#E8C9D6] disabled:opacity-40"
                      >
                        ›
                      </button>
                    </div>
                  ) : null}
                </div>
              </>
            )}
          </section>

          <aside className="space-y-4 lg:col-span-4">
            {selected ? (
              <PaymentInspect
                payment={selected}
                orgName={user.orgName}
                remaining={remaining}
                canWrite={canWrite}
                canCustomers={canCustomers}
                canPos={canPos}
                canCash={!embedded && canCash}
                canRefund={canRefundRow(selected)}
                onRefund={() => openRefund(selected)}
                onTicket={() => setTicketPayment(selected)}
                onCollect={() => {
                  if (!selected.appointmentId) return;
                  const amount = remaining?.remaining ?? selected.amount;
                  void openPay({ appointmentId: selected.appointmentId, amount });
                }}
              />
            ) : (
              <div className="rounded-xl bg-white p-6 text-[13px] text-ink/50 shadow-sm">
                Sélectionnez un paiement pour inspecter la fiche.
              </div>
            )}

            {mix.length > 0 ? (
              <section className="space-y-3 rounded-xl bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <h2 className="text-[18px] font-semibold">Ventilation</h2>
                  <span className="text-[11px] uppercase text-ink/45">{periodLabel(period)}</span>
                </div>
                <div className="flex h-3 overflow-hidden rounded-full bg-[#F0DDE9]">
                  {mix.map((m) => (
                    <div key={m.key} className={cn("h-full", m.bar)} style={{ width: `${m.pct}%` }} />
                  ))}
                </div>
                <div className="space-y-1.5 text-[12px]">
                  {mix.map((m) => (
                    <div key={m.key} className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <span className={cn("h-2.5 w-2.5 rounded-sm", m.dot)} />
                        {m.label}
                      </span>
                      <span className="font-bold">
                        {m.pct}% ({formatMad(m.amount)})
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            <p className="rounded-xl bg-[#FFEFF8] p-3 text-[12px] leading-relaxed text-ink/55">
              Un paiement n’est jamais écrasé. Un remboursement crée une ligne REFUND distincte, dans la limite
              de votre rôle.
            </p>
          </aside>
        </div>
      </div>

      <PremiumSidePanel
        open={payOpen}
        onClose={() => setPayOpen(false)}
        title="Nouveau paiement"
        description="Encaissez un rendez-vous ou des produits."
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#FFEFF8] p-1">
            {(
              [
                ["service", "Service / RDV"],
                ["products", "Produits"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setPayMode(id)}
                className={cn(
                  "rounded-lg py-2 text-[12px] font-semibold",
                  payMode === id ? "bg-white text-ink shadow-sm" : "text-ink/55",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {aptId ? (
            <div className={cn("space-y-4", payMode !== "products" && "hidden")}>
              <div className="rounded-xl bg-[#FFEFF8] px-3 py-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-ink/45">
                  Produits pour
                </p>
                <p className="mt-1 text-[15px] font-semibold text-ink">
                  {selectedBillable?.customerName ?? "Cliente"}
                </p>
                <p className="mt-0.5 text-[13px] text-ink/55">
                  {formatPaymentServices(selectedBillable?.serviceName)} · service{" "}
                  {formatMad(Number(payAmount) || 0)}
                </p>
              </div>
              <ProductSalePanel
                embedded
                startExpanded
                resetToken={addonReset}
                disabled={!canWrite || submitting}
                cashOpen={cashOpen}
                onError={(message) => toast(message, "error")}
                onCartChange={setAddonCart}
              />
              <Button
                type="button"
                variant="primary"
                className="w-full"
                onClick={() => setPayMode("service")}
              >
                {addonCart.lines.length > 0
                  ? `Retour au service · ${addonCart.lines.length} produit${addonCart.lines.length > 1 ? "s" : ""}`
                  : "Retour au service"}
              </Button>
            </div>
          ) : null}

          {payMode === "products" && !aptId ? (
            <ProductSalePanel
              disabled={!canWrite || submitting}
              cashOpen={cashOpen}
              onError={(message) => toast(message, "error")}
              onSold={(sale) => {
                toast(`Vente produits · ${formatMad(sale.total)}`, "success");
                setPayOpen(false);
                setTab("all");
                setPeriod("all");
                setSearch("");
                if (sale.paymentId) setSelectedId(sale.paymentId);
                void refresh().then(() => {
                  if (sale.paymentId) setSelectedId(sale.paymentId);
                });
              }}
            />
          ) : null}

          {payMode === "service" ? (
            <>
              <p className="text-[13px] text-ink/55">
                Encaissez le rendez-vous. Pour ajouter des produits, passez sur l’onglet Produits.
              </p>
              {selectedBillable ? (
                <div className="rounded-xl bg-[#FFEFF8] px-3 py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-ink/45">
                    Rendez-vous
                  </p>
                  <p className="mt-1 text-[15px] font-semibold text-ink">
                    {selectedBillable.customerName}
                  </p>
                  <p className="mt-0.5 text-[13px] text-ink/55">
                    {formatPaymentServices(selectedBillable.serviceName)} · reste{" "}
                    {formatMad(selectedBillable.remaining)}
                  </p>
                </div>
              ) : (
                <p className="rounded-xl bg-[#FFEFF8] px-3 py-3 text-[13px] text-ink/60">
                  Aucun rendez-vous sélectionné. Choisissez-en un dans la liste.
                </p>
              )}
              <AppointmentPromoNote
                promotionCode={selectedBillable?.promotionCode}
                promotionName={selectedBillable?.promotionName}
                discount={selectedBillable?.discount}
                canApply={Boolean(aptId)}
                disabled={!canWrite || submitting}
                serviceId={selectedBillable?.serviceId}
                onApply={applyServicePromo}
              />
              <label className="block text-sm">
                <span className="mb-1.5 block font-medium">Montant service</span>
                <Input
                  type="text"
                  inputMode="decimal"
                  value={payAmount}
                  onChange={(e) => setPayAmount(limitPriceDigits(e.target.value))}
                  maxLength={PRICE_MAX_DIGITS}
                />
              </label>
              <PaymentMethodPicker
                value={payMethod}
                onChange={setPayMethod}
                disabled={submitting}
              />

              {aptId ? (
                <button
                  type="button"
                  disabled={!canWrite || submitting}
                  onClick={() => setPayMode("products")}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-primary/35 bg-white text-[13px] font-semibold text-primary transition hover:bg-primary/5 disabled:opacity-40"
                >
                  {addonCart.lines.length > 0
                    ? `Produits ajoutés (${addonCart.lines.length}) · modifier`
                    : "Ajouter des produits"}
                </button>
              ) : null}

              {addonCart.lines.length > 0 ? (
                <div className="space-y-2 rounded-xl bg-[#FFEFF8] px-3 py-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-ink/45">
                    Produits ajoutés
                  </p>
                  <ul className="space-y-1.5">
                    {addonCart.lines.map((line) => (
                      <li
                        key={line.productId}
                        className="flex items-center justify-between gap-2 text-[13px]"
                      >
                        <span className="min-w-0 truncate font-medium text-ink">
                          {line.name}
                          <span className="text-ink/45"> × {line.quantity}</span>
                        </span>
                        <span className="shrink-0 font-semibold text-ink">
                          {formatMad(line.unitPrice * line.quantity)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {addonCart.discount > 0 ? (
                    <p className="text-[12px] text-primary">
                      Remise
                      {addonCart.promoCode ? ` (${addonCart.promoCode})` : ""} −
                      {formatMad(addonCart.discount)}
                    </p>
                  ) : null}
                  <p className="border-t border-primary/10 pt-2 text-[12px] text-ink/60">
                    Total à encaisser : service {formatMad(Number(payAmount) || 0)} + produits{" "}
                    {formatMad(addonCart.total)} ={" "}
                    <strong className="text-ink">
                      {formatMad((Number(payAmount) || 0) + addonCart.total)}
                    </strong>
                  </p>
                </div>
              ) : null}

              <Button
                type="button"
                variant="primary"
                className="w-full"
                disabled={submitting || !aptId}
                onClick={() => void handlePay()}
              >
                {submitting
                  ? "Encaissement…"
                  : addonCart.lines.length > 0
                    ? `Encaisser service + produits · ${formatMad((Number(payAmount) || 0) + addonCart.total)}`
                    : "Encaisser le service"}
              </Button>
            </>
          ) : null}
        </div>
      </PremiumSidePanel>

      {refundDrawer}
    </>
  );
}

function mixPct(total: number, part: number) {
  if (total <= 0 || part <= 0) return "0 % du volume";
  return `${Math.round((part / total) * 100)} % du volume`;
}

function Kpi({
  label,
  value,
  hint,
  icon,
  inverse,
  negative,
}: {
  label: string;
  value: string;
  hint: string;
  icon: ReactNode;
  inverse?: boolean;
  negative?: boolean;
}) {
  return <MetricCard title={label} value={value} icon={icon} hint={hint} negative={negative}></MetricCard>;
}

function PaymentInspect({
  payment,
  orgName,
  remaining,
  canWrite,
  canCustomers,
  canPos,
  canCash,
  canRefund,
  onRefund,
  onTicket,
  onCollect,
  format = formatMad,
}: {
  payment: PaymentItem;
  orgName: string;
  remaining: AppointmentPaymentSummary | null;
  canWrite: boolean;
  canCustomers: boolean;
  canPos: boolean;
  canCash: boolean;
  canRefund: boolean;
  onRefund: () => void;
  onTicket: () => void;
  onCollect: () => void;
  format?: (amount: number) => string;
}) {
  const chip = paymentStatusChip(payment);
  const signed = signedPaymentAmount(payment);
  const wa = waMeLink(payment.customerPhone, paymentWhatsappMessage(payment, orgName));
  const origin = paymentOrigin(payment);
  const due = isUnpaidDue(payment);

  return (
    <section className="relative space-y-4 overflow-hidden rounded-xl bg-white p-4 shadow-sm max-lg:rounded-none max-lg:p-0 max-lg:shadow-none">
      <div className="flex items-start justify-between gap-2 max-lg:flex-wrap">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#7B5900]">
            {due ? "Rendez-vous à encaisser" : "Fiche règlement"}
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-2">
            <h3 className="text-[22px] font-bold">{paymentDisplayId(payment)}</h3>
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-bold", chip.className)}>{chip.label}</span>
          </div>
        </div>
        <div className="text-right max-lg:ml-auto">
          <p className={cn("text-[22px] font-extrabold text-primary max-lg:whitespace-nowrap", signed < 0 && "text-[#BA1A1A]")}>
            {signed < 0 ? "−" : ""}
            {format(Math.abs(signed))}
          </p>
          <p className="text-[11px] text-ink/45">{due ? "Reste à payer" : PAYMENT_KIND_LABEL[payment.kind]}</p>
        </div>
      </div>

      <dl className="space-y-1.5 rounded-xl bg-[#FFEFF8] p-3 text-[13px]">
        <InspectRow
          label="Cliente"
          value={
            canCustomers && payment.customerId ? (
              <Link href="/customers/" className="font-semibold text-primary hover:underline max-lg:-my-3 max-lg:inline-block max-lg:py-3">
                {payment.customerName ?? "—"}
              </Link>
            ) : (
              payment.customerName ?? "—"
            )
          }
        />
        {payment.customerPhone ? <InspectRow label="Téléphone" value={payment.customerPhone} /> : null}
        <InspectRow label="Origine" value={origin.label} />
        <InspectRow label="Date" value={formatPaymentDateTime(payment.paidAt)} />
        {!due ? <InspectRow label="Opérateur" value={payment.userName ?? "—"} /> : null}
        {!due ? <InspectRow label="Méthode" value={PAYMENT_METHOD_LABEL[payment.method]} /> : null}
        {payment.notes && !due ? <InspectRow label="Notes" value={payment.notes} /> : null}
      </dl>

      <PaymentBreakdownPanel payment={payment} format={format} />

      {due && canWrite ? (
        <button
          type="button"
          onClick={onCollect}
          className="rb-btn-accent flex h-11 w-full items-center justify-center rounded-lg bg-primary text-[14px] font-semibold text-white"
        >
          Encaisser {format(payment.amount)}
        </button>
      ) : null}

      {!due && remaining && remaining.remaining > 0 ? (
        <div className="space-y-2 rounded-xl bg-amber-500/10 p-3">
          <p className="text-[11px] font-bold uppercase tracking-wider text-amber-900">Solde du rendez-vous</p>
          <p className="text-[13px] text-amber-950">
            Payé {format(remaining.netPaid)} / {format(remaining.price)} · reste{" "}
            <strong>{format(remaining.remaining)}</strong>
          </p>
          <div className="h-2 overflow-hidden rounded-full bg-amber-200">
            <div
              className="h-full rounded-full bg-amber-700"
              style={{
                width: `${remaining.price > 0 ? Math.min(100, Math.round((remaining.netPaid / remaining.price) * 100)) : 0}%`,
              }}
            />
          </div>
          {canWrite ? (
            <button
              type="button"
              onClick={onCollect}
              className="flex h-10 w-full items-center justify-center rounded-lg bg-amber-800 text-[14px] font-semibold text-white max-lg:h-11"
            >
              Encaisser le solde ({format(remaining.remaining)})
            </button>
          ) : null}
        </div>
      ) : !due && remaining && remaining.remaining === 0 && payment.appointmentId ? (
        <p className="rounded-lg bg-emerald-50 p-2 text-[12px] text-emerald-800">RDV soldé · {format(remaining.netPaid)}</p>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        {!due ? (
          <button
            type="button"
            onClick={onTicket}
            className="flex h-10 items-center justify-center rounded-lg bg-[#F6E3EF] text-[13px] font-semibold max-lg:h-11 max-lg:text-[#641331]"
          >
            Ticket
          </button>
        ) : null}
        {wa ? (
          <a
            href={wa}
            target="_blank"
            rel="noreferrer"
            className="flex h-10 items-center justify-center rounded-lg bg-emerald-700 text-[13px] font-semibold text-white max-lg:h-11"
          >
            WhatsApp
          </a>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2 text-[12px]">
        {canCash ? (
          <Link href="/cash-register/" className="font-semibold text-primary hover:underline">
            Caisse →
          </Link>
        ) : null}
      </div>
    </section>
  );
}

function InspectRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-0.5">
      <span className="text-ink/50 max-lg:shrink-0">{label}</span>
      <span className="text-right font-medium max-lg:min-w-0">{value}</span>
    </div>
  );
}
