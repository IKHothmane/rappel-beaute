"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CalendarClock,
  CheckCheck,
  MessageCircle,
  PackageMinus,
  Pencil,
  Phone,
  UserX,
  Wallet,
} from "lucide-react";
import { useCurrentUser } from "@/components/auth/session-provider";
import { canAccessNav } from "@/lib/rbac";
import { appointmentWhatsappMessage, whatsappHref } from "@/components/customers/customers-helpers";
import type { Appointment, AppointmentStatus, CreateAppointmentInput } from "@/types/appointment";
import type { CustomerDetail } from "@/types/customer";
import {
  APPOINTMENT_STATUS_LABEL,
  APPOINTMENT_STATUS_STYLE,
  STATUS_TRANSITIONS,
} from "@/modules/appointments/constants";
import { formatMad } from "@/modules/analytics/service";
import { getCustomer } from "@/modules/customers/service";
import { listProducts } from "@/modules/inventory/service";
import { staffColor } from "@/components/agenda/staff-colors";
import { useStaffPalette } from "@/components/agenda/staff-color-provider";
import {
  AppointmentPayBadge,
  appointmentPayDetail,
  appointmentRemaining,
} from "@/components/agenda/appointment-pay-badge";
import { cn } from "@/lib/utils";
import {
  consoFromNotes,
  extraIdsFromNotes,
  notesWithConso,
  notesWithServices,
  soinLabelsFromNotes,
  type ConsoProductLine,
} from "@/components/agenda/service-notes";
import { PRODUCT_UNIT_LABEL } from "@/types/inventory";

type ServiceChoice = { id: string; name: string; price: number; durationMin: number };
type StaffChoice = { id: string; name: string };

type AppointmentDetailsProps = {
  appointment: Appointment;
  services: ServiceChoice[];
  staff: StaffChoice[];
  onEdit: () => void;
  onStatusChange: (status: AppointmentStatus) => void;
  onCancel: () => void;
  onChange: (
    patch: Partial<CreateAppointmentInput>,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onApplyPromo: (code: string) => Promise<{ ok: true } | { ok: false; error: string }>;
};

function durationMin(startAt: string, endAt: string) {
  return Math.max(0, Math.round((new Date(endAt).getTime() - new Date(startAt).getTime()) / 60_000));
}

export function AppointmentDetails({
  appointment,
  services,
  staff,
  onEdit,
  onStatusChange,
  onCancel,
  onChange,
  onApplyPromo,
}: AppointmentDetailsProps) {
  const palette = useStaffPalette();
  const user = useCurrentUser();
  const s = APPOINTMENT_STATUS_STYLE[appointment.status];
  const start = new Date(appointment.startAt);
  const end = new Date(appointment.endAt);
  const transitions = STATUS_TRANSITIONS[appointment.status] ?? [];
  const splitCancel = transitions.includes("NO_SHOW") && transitions.includes("CANCELLED");
  const canComplete =
    appointment.status !== "COMPLETED" &&
    appointment.status !== "CANCELLED" &&
    appointment.status !== "NO_SHOW";
  const color = staffColor(appointment.staffId, palette);
  const mins = durationMin(appointment.startAt, appointment.endAt);
  const [customer, setCustomer] = useState<CustomerDetail | null>(null);

  useEffect(() => {
    let cancelled = false;
    getCustomer(appointment.customerId, false)
      .then((res) => {
        if (!cancelled) setCustomer(res.customer);
      })
      .catch(() => {
        if (!cancelled) setCustomer(null);
      });
    return () => {
      cancelled = true;
    };
  }, [appointment.customerId]);

  const extraIds = useMemo(
    () => extraIdsFromNotes(appointment.notes, services, appointment.serviceId),
    [appointment.notes, appointment.serviceId, services],
  );
  const extraNames = useMemo(() => {
    const known = new Set(
      [appointment.serviceName, ...extraIds.map((id) => services.find((service) => service.id === id)?.name ?? "")]
        .map((name) => name.replace(/\s+/g, " ").trim().toLowerCase())
        .filter(Boolean),
    );
    return soinLabelsFromNotes(appointment.notes).filter(
      (name) => !known.has(name.replace(/\s+/g, " ").trim().toLowerCase()),
    );
  }, [appointment.notes, appointment.serviceName, extraIds, services]);
  const [staffOpen, setStaffOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [promoCode, setPromoCode] = useState("");
  const [promoError, setPromoError] = useState("");
  const [productOptions, setProductOptions] = useState<
    { id: string; name: string; unit: string; stock: number }[]
  >([]);
  const [consoLines, setConsoLines] = useState<ConsoProductLine[]>(() =>
    consoFromNotes(appointment.notes),
  );
  const [stockNote, setStockNote] = useState("");
  const [stockBusy, setStockBusy] = useState(false);

  useEffect(() => {
    setPromoCode("");
    setPromoError("");
    setConsoLines(consoFromNotes(appointment.notes));
    setStockNote("");
  }, [appointment.id, appointment.notes]);

  useEffect(() => {
    let cancelled = false;
    listProducts({ limit: 200, active: true })
      .then((res) => {
        if (cancelled) return;
        setProductOptions(
          res.data.map((p) => ({
            id: p.id,
            name: p.name,
            unit: p.unit,
            stock: p.stock,
          })),
        );
      })
      .catch(() => {
        if (!cancelled) setProductOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function saveServices(serviceId: string, nextExtras: string[]) {
    const extras = nextExtras.filter((id, index) => id !== serviceId && nextExtras.indexOf(id) === index);
    const picked = [serviceId, ...extras]
      .map((id) => services.find((service) => service.id === id))
      .filter((service): service is ServiceChoice => Boolean(service));
    const duration = picked.reduce((sum, service) => sum + service.durationMin, 0) || mins || 30;
    const price = picked.reduce((sum, service) => sum + service.price, 0);
    const endAt = new Date(new Date(appointment.startAt).getTime() + duration * 60_000).toISOString();
    setBusy(true);
    setSaveError("");
    const result = await onChange({
      serviceId,
      price,
      startAt: appointment.startAt,
      endAt,
      notes: notesWithServices(appointment.notes, services, serviceId, extras),
    });
    setBusy(false);
    if (!result.ok) setSaveError(result.error);
  }

  async function saveStaff(staffId: string | null) {
    setStaffOpen(false);
    setBusy(true);
    setSaveError("");
    const result = await onChange({ staffId });
    setBusy(false);
    if (!result.ok) setSaveError(result.error);
  }

  async function saveConso(next: ConsoProductLine[]) {
    const cleaned = next.filter((line) => line.productId && line.quantity > 0);
    setConsoLines(next);
    setBusy(true);
    setSaveError("");
    setStockNote("");
    const result = await onChange({
      notes: notesWithConso(appointment.notes, cleaned),
    });
    setBusy(false);
    if (!result.ok) setSaveError(result.error);
  }

  async function deductStock() {
    const products = consoLines.filter((line) => line.productId && line.quantity > 0);
    if (products.length === 0) {
      setStockNote("Sélectionnez au moins un produit.");
      return;
    }
    setStockBusy(true);
    setStockNote("");
    try {
      const res = await fetch(`/api/appointments/${appointment.id}/consume/`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ products }),
      });
      const body = (await res.json()) as {
        error?: string;
        message?: string;
        created?: number;
        skipped?: number;
      };
      if (!res.ok) throw new Error(body.error || "Déduction impossible.");
      setStockNote(body.message || "Stock déduit.");
    } catch (error) {
      setStockNote(error instanceof Error ? error.message : "Déduction impossible.");
    } finally {
      setStockBusy(false);
    }
  }

  const payDetail = appointmentPayDetail(appointment);
  const linkedDiscount = appointment.discount ?? 0;
  const due = appointment.amountDue ?? appointment.price;
  const invoiceAlreadyDiscounted = due + 0.009 < appointment.price;
  const reduction = invoiceAlreadyDiscounted ? Math.max(0, appointment.price - due) : linkedDiscount;
  const hasReduction = Boolean(appointment.promotionId) || reduction > 0.009;
  const shownTotal = appointment.promotionId && !invoiceAlreadyDiscounted
    ? Math.max(0, appointment.price - linkedDiscount)
    : due;
  const visibleNotes = (appointment.notes ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) =>
        line &&
        !line.startsWith("Soins:") &&
        !line.startsWith("extras:") &&
        !line.startsWith("Promo:") &&
        !line.startsWith("conso:"),
    )
    .join("\n");
  const selectedProductIds = new Set(consoLines.map((line) => line.productId).filter(Boolean));
  const canDeductStock = consoLines.some((line) => line.productId && line.quantity > 0);
  const phone = customer?.id === appointment.customerId ? customer.phone?.trim() ?? "" : "";
  const noShows = customer?.noShowCount ?? 0;
  const vip = customer?.segment === "VIP";
  const firstName = appointment.customerName.trim().split(/\s+/)[0] || "Cliente";
  const waHref = whatsappHref(
    phone,
    firstName,
    appointmentWhatsappMessage({
      firstName,
      orgName: user.orgName,
      serviceName: appointment.serviceName,
      startAt: appointment.startAt,
    }),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className={cn("h-2.5 w-2.5 rounded-full", color.bar)} />
          <span className="text-[11px] font-bold uppercase tracking-wider text-ink/45">
            Fiche rendez-vous
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", s.bg, s.text)}>
            {APPOINTMENT_STATUS_LABEL[appointment.status]}
          </span>
          <AppointmentPayBadge appointment={appointment} className="text-[11px]" />
        </div>
      </div>

      <div className="flex items-center gap-3 rounded-lg bg-[#FBF4F6] p-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-lg font-bold text-primary shadow-sm">
          {(appointment.customerName.trim() || "?").charAt(0).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-lg font-bold text-ink">{appointment.customerName}</h3>
            {vip ? (
              <span className="rounded bg-[#FFF1D6] px-1.5 text-[10px] font-bold text-gold">VIP</span>
            ) : null}
          </div>
          {phone ? (
            <a href={`tel:${phone}`} className="flex items-center gap-1 text-sm text-ink/50 hover:text-primary max-lg:min-h-11">
              <Phone size={13} />
              {phone}
            </a>
          ) : (
            <Link href={`/customers/`} className="text-sm text-ink/45">
              Fiche cliente
            </Link>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {transitions.includes("ARRIVED") ? (
          <button
            type="button"
            onClick={() => onStatusChange("ARRIVED")}
            className="rb-btn-accent flex items-center justify-center gap-1 rounded-lg bg-[#FBF4F6] py-2.5 text-sm font-semibold text-ink hover:bg-[#F0DDE9]"
          >
            <CheckCheck size={16} />
            Marquer présente
          </button>
        ) : transitions.includes("IN_PROGRESS") ? (
          <button
            type="button"
            onClick={() => onStatusChange("IN_PROGRESS")}
            className="rb-btn-accent flex items-center justify-center gap-1 rounded-lg bg-[#FBF4F6] py-2.5 text-sm font-semibold text-ink hover:bg-[#F0DDE9]"
          >
            <CheckCheck size={16} />
            Commencer
          </button>
        ) : transitions.includes("CONFIRMED") ? (
          <button
            type="button"
            onClick={() => onStatusChange("CONFIRMED")}
            className="rb-btn-accent flex items-center justify-center gap-1 rounded-lg bg-[#FBF4F6] py-2.5 text-sm font-semibold text-primary disabled:opacity-50"
          >
            Confirmer
          </button>
        ) : (
          <span />
        )}
        {appointment.paymentState === "paid" ? (
          <span className="flex items-center justify-center gap-1 rounded-lg bg-emerald-50 py-2.5 text-sm font-semibold text-emerald-800">
            Payé
          </span>
        ) : (
          <Link
            href={`/cash-register/?appointmentId=${appointment.id}`}
            className={cn("rb-btn-accent flex items-center justify-center gap-1 rounded-lg bg-[#FBF4F6] py-2.5 text-sm font-semibold text-ink hover:bg-[#F0DDE9]", !canAccessNav(user.role, "cash-register") && "max-lg:hidden")}
          >
            <Wallet size={16} />
            {appointment.paymentState === "partial"
              ? `Encaisser ${formatMad(appointmentRemaining(appointment))}`
              : "Encaisser"}
          </Link>
        )}
        {canComplete ? (
          <button
            type="button"
            onClick={() => onStatusChange("COMPLETED")}
            className="rb-btn-accent col-span-2 flex items-center justify-center gap-1 rounded-lg bg-primary py-3 text-sm font-semibold text-white shadow-sm hover:bg-primary-dark"
          >
            <CheckCheck size={16} />
            Terminer la prestation
          </button>
        ) : null}
        <button
          type="button"
          onClick={onEdit}
          className={cn(
            "rb-btn-accent flex items-center justify-center gap-1 rounded-lg bg-[#FBF4F6] py-2 text-sm font-semibold text-ink/70 hover:text-ink max-lg:min-h-11",
            splitCancel && "max-lg:col-span-2",
          )}
        >
          <Pencil size={14} />
          Modifier
        </button>
        {transitions.includes("NO_SHOW") || transitions.includes("CANCELLED") ? (
          <button
            type="button"
            onClick={transitions.includes("NO_SHOW") ? () => onStatusChange("NO_SHOW") : onCancel}
            className={cn(
              "flex items-center justify-center gap-1 rounded-lg bg-[#FBF4F6] py-2 text-sm font-semibold text-red-600 hover:bg-red-50 max-lg:min-h-11",
              splitCancel && "max-lg:hidden",
            )}
          >
            <UserX size={14} />
            {transitions.includes("NO_SHOW") ? "No-show / Annuler" : "Annuler"}
          </button>
        ) : (
          <span />
        )}
        {/* Mobile : le bouton commun marquait un no-show sans permettre d'annuler. */}
        {splitCancel ? (
          <>
            <button
              type="button"
              onClick={() => onStatusChange("NO_SHOW")}
              className="flex min-h-11 items-center justify-center gap-1 rounded-lg bg-[#FBF4F6] py-2 text-sm font-semibold text-red-600 lg:hidden"
            >
              <UserX size={14} />
              No-show
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="flex min-h-11 items-center justify-center gap-1 rounded-lg bg-[#FBF4F6] py-2 text-sm font-semibold text-red-600 lg:hidden"
            >
              Annuler le RDV
            </button>
          </>
        ) : null}
      </div>

      {noShows >= 2 ? (
        <div className="flex items-start gap-2.5 rounded-lg bg-[#FBF4F6] p-3">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-red-600" />
          <div>
            <p className="text-xs font-bold text-red-600">Risque no-show</p>
            <p className="text-[12px] leading-snug text-ink">
              {noShows} absence{noShows > 1 ? "s" : ""} recensée{noShows > 1 ? "s" : ""} sur cette
              cliente.
              {customer?.noShowRisk === "REQUIRE_DEPOSIT"
                ? " Un acompte est recommandé avant confirmation."
                : ""}
            </p>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-3 rounded-lg bg-[#FBF4F6]/70 p-3.5 text-sm">
        <div className="flex flex-col gap-1.5">
          <span className="text-ink/45">Prestations</span>
          <select
            value={appointment.serviceId}
            disabled={busy}
            onChange={(event) => void saveServices(event.target.value, extraIds)}
            className="h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-semibold text-ink outline-none focus:border-primary"
          >
            {services.some((service) => service.id === appointment.serviceId) ? null : (
              <option value={appointment.serviceId}>{appointment.serviceName}</option>
            )}
            {services.map((service) => (
              <option key={service.id} value={service.id}>
                {service.name} · {service.durationMin} min · {service.price} MAD
              </option>
            ))}
          </select>
          {extraIds.map((id) => {
            const service = services.find((item) => item.id === id);
            return (
              <div key={id} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-white px-3 py-2">
                <span className="font-semibold text-ink">{service?.name ?? "Service"}</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void saveServices(appointment.serviceId, extraIds.filter((item) => item !== id))}
                  className="text-xs font-semibold text-red-600"
                >
                  Retirer
                </button>
              </div>
            );
          })}
          {extraNames.map((name) => (
            <div key={name} className="rounded-xl border border-line bg-white px-3 py-2 font-semibold text-ink">
              {name}
            </div>
          ))}
          <select
            value=""
            disabled={busy}
            onChange={(event) => {
              const id = event.target.value;
              if (!id) return;
              void saveServices(appointment.serviceId, [...extraIds, id]);
            }}
            className="h-10 w-full rounded-xl border border-dashed border-primary/40 bg-white px-3 text-sm font-semibold text-primary outline-none"
          >
            <option value="">Ajouter un service</option>
            {services
              .filter((service) => service.id !== appointment.serviceId && !extraIds.includes(service.id))
              .map((service) => (
                <option key={service.id} value={service.id}>
                  {service.name} · {service.durationMin} min · {service.price} MAD
                </option>
              ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5 border-t border-line/60 pt-3">
          <span className="text-ink/45">Produits consommés</span>
          <p className="text-[11px] text-ink/45">
            Sélection manuelle — le stock ne baisse qu’avec le bouton ci-dessous.
          </p>
          {consoLines.map((line, index) => {
            const product = productOptions.find((p) => p.id === line.productId);
            const available = productOptions.filter(
              (p) => p.id === line.productId || !selectedProductIds.has(p.id),
            );
            return (
              <div key={`conso-${index}`} className="grid grid-cols-[1fr_72px_auto] gap-2">
                <select
                  value={line.productId}
                  disabled={busy || stockBusy}
                  onChange={(event) => {
                    const next = [...consoLines];
                    next[index] = {
                      ...line,
                      productId: event.target.value,
                    };
                    void saveConso(next);
                  }}
                  className="h-10 rounded-xl border border-line bg-white px-3 text-sm font-semibold outline-none focus:border-primary"
                >
                  <option value="">Choisir un produit…</option>
                  {available.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · stock {p.stock}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  value={line.quantity}
                  disabled={busy || stockBusy || !line.productId}
                  onChange={(event) => {
                    const quantity = Math.max(1, Math.round(Number(event.target.value) || 1));
                    const next = [...consoLines];
                    next[index] = { ...line, quantity };
                    setConsoLines(next);
                  }}
                  onBlur={() => void saveConso(consoLines)}
                  className="h-10 rounded-xl border border-line bg-white px-2 text-sm font-semibold outline-none focus:border-primary"
                  aria-label="Quantité"
                />
                <button
                  type="button"
                  disabled={busy || stockBusy}
                  onClick={() => void saveConso(consoLines.filter((_, i) => i !== index))}
                  className="text-sm font-semibold text-red-600"
                >
                  ×
                </button>
                {product ? (
                  <p className="col-span-3 -mt-1 text-[11px] text-ink/45">
                    {PRODUCT_UNIT_LABEL[product.unit as keyof typeof PRODUCT_UNIT_LABEL] ?? product.unit}
                  </p>
                ) : null}
              </div>
            );
          })}
          <button
            type="button"
            disabled={
              busy ||
              stockBusy ||
              productOptions.length === 0 ||
              consoLines.some((line) => !line.productId) ||
              selectedProductIds.size >= productOptions.length
            }
            onClick={() => setConsoLines((prev) => [...prev, { productId: "", quantity: 1 }])}
            className="rb-btn-accent h-10 rounded-xl border border-dashed border-primary/40 bg-white text-sm font-semibold text-primary disabled:opacity-40"
          >
            + Ajouter un produit
          </button>
          <button
            type="button"
            disabled={busy || stockBusy || !canDeductStock}
            onClick={() => void deductStock()}
            className="rb-btn-accent flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#FFF1F6] text-sm font-semibold text-primary disabled:opacity-40"
          >
            <PackageMinus size={15} />
            {stockBusy ? "Déduction…" : "Déduire du stock"}
          </button>
          {stockNote ? (
            <p
              className={cn(
                "text-[12px] font-medium",
                stockNote.includes("déduit") || stockNote.includes("déjà")
                  ? "text-emerald-700"
                  : "text-red-600",
              )}
            >
              {stockNote}
            </p>
          ) : null}
          {productOptions.length === 0 ? (
            <p className="text-[11px] text-ink/45">
              Aucun produit actif. Créez-en dans Stock / Produits.
            </p>
          ) : null}
        </div>

        <Row
          label="Créneau"
          value={`${start.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} → ${end.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} (${mins} min)`}
          mono
        />
        <div className="flex flex-col gap-1.5">
          <span className="text-ink/45">Praticienne</span>
          <button
            type="button"
            disabled={busy}
            onClick={() => setStaffOpen((open) => !open)}
            className="h-10 rounded-xl border border-line bg-white px-3 text-left text-sm font-semibold text-gold"
          >
            {appointment.staffId ? appointment.staffName : "Sans employée"}
          </button>
          {staffOpen ? (
            <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
              <button
                type="button"
                onClick={() => void saveStaff(null)}
                className="h-9 rounded-xl border border-line bg-white px-3 text-left text-sm"
              >
                Sans employée
              </button>
              {staff.map((member) => (
                <button
                  key={member.id}
                  type="button"
                  onClick={() => void saveStaff(member.id)}
                  className={`h-9 rounded-xl border px-3 text-left text-sm ${
                    member.id === appointment.staffId
                      ? "border-primary bg-primary-light font-semibold"
                      : "border-line bg-white"
                  }`}
                >
                  {member.name}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <Row label="Espace" value={appointment.resourceName || "—"} />
        {saveError ? <p className="rounded-xl bg-white px-3 py-2 text-sm text-red-600">{saveError}</p> : null}
        {hasReduction ? (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-white px-3 py-2">
            <span className="text-ink/55">Réduction</span>
            <span className="text-right text-sm font-semibold text-[#1B7F4E]">
              {appointment.promotionCode ? `${appointment.promotionCode} · ` : ""}
              −{formatMad(reduction)}
              <span className="mt-0.5 block text-[11px] font-medium text-ink/45">Sur {appointment.serviceName}</span>
            </span>
          </div>
        ) : (
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const code = promoCode.trim();
              if (!code) return;
              setBusy(true);
              setPromoError("");
              void onApplyPromo(code).then((result) => {
                setBusy(false);
                if (!result.ok) setPromoError(result.error);
                else setPromoCode("");
              });
            }}
          >
            <label className="text-ink/45" htmlFor="appointment-promo-code">
              Code promo
              <span className="mt-0.5 block text-[11px]">Une seule prestation : {appointment.serviceName}</span>
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="appointment-promo-code"
                value={promoCode}
                disabled={busy}
                onChange={(event) => setPromoCode(event.target.value.toUpperCase())}
                placeholder="Ex : E4FB"
                autoComplete="off"
                className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-white px-3 text-sm font-semibold uppercase tracking-wide outline-none focus:border-primary max-sm:flex-none max-lg:h-11"
              />
              <button
                type="submit"
                disabled={busy || !promoCode.trim()}
                className="rb-btn-accent h-10 shrink-0 rounded-xl bg-primary px-4 text-sm font-semibold text-white disabled:opacity-50 max-lg:h-11"
              >
                Appliquer
              </button>
            </div>
            {promoError ? <p className="text-sm text-red-600">{promoError}</p> : null}
          </form>
        )}
        <div className="mt-1 flex items-center justify-between rounded-lg bg-white p-2">
          <span className="font-bold text-ink">Total</span>
          <div className="text-right">
            <p className="text-2xl font-extrabold text-primary">{formatMad(shownTotal)}</p>
            <p className="text-[11px] text-ink/45">
              Acompte : {formatMad(appointment.deposit ?? 0)}
            </p>
            {payDetail ? (
              <p className="mt-0.5 text-[11px] font-semibold text-ink/70">{payDetail}</p>
            ) : null}
          </div>
        </div>
      </div>

      {visibleNotes ? <p className="text-sm text-ink/60">{visibleNotes}</p> : null}

      <div className="flex flex-col gap-2 rounded-lg bg-emerald-50 p-3.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
            <MessageCircle size={16} />
            Rappel WhatsApp
          </span>
          <CalendarClock size={14} className="text-emerald-700" />
        </div>
        {waHref ? (
          <a
            href={waHref}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-2 rounded-lg bg-emerald-700 py-2 text-sm font-semibold text-white hover:bg-emerald-800 max-lg:min-h-11"
          >
            Ouvrir WhatsApp
          </a>
        ) : (
          <p className="text-xs text-emerald-800">Numéro indisponible pour l’envoi manuel.</p>
        )}
      </div>
    </div>
  );
}

function Row({
  label,
  value,
  mono,
  accent,
}: {
  label: string;
  value: string;
  mono?: boolean;
  accent?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-ink/45">{label}</span>
      <span className={cn("text-right font-semibold text-ink", mono && "font-mono", accent && "text-gold")}>
        {value}
      </span>
    </div>
  );
}
