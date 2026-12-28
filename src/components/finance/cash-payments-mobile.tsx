"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ChevronRight, Search, SlidersHorizontal } from "lucide-react";
import { formatCashMad } from "@/components/finance/cash-helpers";
import {
  type GroupedPaymentItem,
  type PaymentPeriod,
  type PaymentTab,
  formatPaymentDateTime,
  formatPaymentServices,
  isUnpaidDue,
  paymentDisplayId,
  paymentInitials,
  paymentKpis,
  paymentMethodChipClass,
  paymentOrigin,
  paymentStatusChip,
  periodLabel,
  signedPaymentAmount,
} from "@/components/finance/payment-helpers";
import { Dropdown, type DropdownOption } from "@/components/ui/dropdown";
import { cn } from "@/lib/utils";
import { PAYMENT_KIND_LABEL, PAYMENT_METHOD_LABEL } from "@/modules/finance/service";
import { PAYMENT_METHODS, type PaymentMethod } from "@/types/finance";

export const PAYMENT_TABS: { id: PaymentTab; label: string }[] = [
  { id: "all", label: "Tous" },
  { id: "paid", label: "Payés" },
  { id: "pending", label: "En attente" },
  { id: "deposit", label: "Acomptes" },
  { id: "refunded", label: "Remboursés" },
  { id: "failed", label: "Échoués" },
];

const PERIODS: PaymentPeriod[] = ["all", "today", "yesterday", "7d", "month"];
const STEP = 30;

type Props = {
  loading: boolean;
  /** Le dernier chargement des paiements a échoué. */
  failed: boolean;
  /** Les rendez-vous non payés n'ont pas pu être chargés. */
  unpaidFailed: boolean;
  onRetry: () => void;
  /** Des paiements ont déjà été chargés (avant filtres). */
  hasData: boolean;
  /** Le serveur n'a renvoyé que les derniers paiements. */
  capped: boolean;
  /** Lignes de l'onglet courant, regroupées. */
  rows: GroupedPaymentItem[];
  counts: Record<PaymentTab, number>;
  tab: PaymentTab;
  onTab: (tab: PaymentTab) => void;
  search: string;
  onSearch: (value: string) => void;
  period: PaymentPeriod;
  onPeriod: (period: PaymentPeriod) => void;
  method: PaymentMethod | "";
  onMethod: (method: PaymentMethod | "") => void;
  staff: string;
  onStaff: (staff: string) => void;
  teamOptions: DropdownOption[];
  kpis: ReturnType<typeof paymentKpis>;
  canWrite: boolean;
  /** La fenêtre d'encaissement est en cours d'ouverture. */
  paying: boolean;
  onOpen: (payment: GroupedPaymentItem) => void;
  onCollect: (payment: GroupedPaymentItem) => void;
  onTicket: (payment: GroupedPaymentItem) => void;
};

/** Section « Paiements » de la page Caisse sur mobile. */
export function CashPaymentsMobile({
  loading,
  failed,
  unpaidFailed,
  onRetry,
  hasData,
  capped,
  rows,
  counts,
  tab,
  onTab,
  search,
  onSearch,
  period,
  onPeriod,
  method,
  onMethod,
  staff,
  onStaff,
  teamOptions,
  kpis,
  canWrite,
  paying,
  onOpen,
  onCollect,
  onTicket,
}: Props) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [visible, setVisible] = useState(STEP);
  const filterCount = [period !== "all", Boolean(method), Boolean(staff)].filter(Boolean).length;
  const filtered = Boolean(search) || filterCount > 0 || tab !== "all";
  const blank = failed && !hasData;
  const ready = !loading && !blank;
  const methods = (Object.keys(kpis.byMethod) as PaymentMethod[]).filter(
    (m) => (PAYMENT_METHODS as readonly string[]).includes(m) || kpis.byMethod[m] > 0,
  );

  useEffect(() => setVisible(STEP), [search, period, method, staff, tab]);

  function reset() {
    onSearch("");
    onPeriod("all");
    onMethod("");
    onStaff("");
    onTab("all");
  }

  return (
    <div className="space-y-3">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
        <h2 className="text-lg font-bold" aria-live="polite">
          Paiements {ready && <span className="text-sm font-medium text-[#725d68]">({rows.length})</span>}
        </h2>
        {filtered && (
          <button type="button" onClick={reset} className="text-sm font-semibold text-[#641331] underline">
            Réinitialiser
          </button>
        )}
      </div>

      {failed && (
        <div role="alert" className="rounded-2xl bg-white p-4 text-center text-sm shadow-sm">
          <p>{hasData ? "La liste des paiements n’a pas pu être actualisée." : "Impossible de charger les paiements."}</p>
          <button type="button" onClick={onRetry} className={cn(action, "mt-2 px-4")}>
            Réessayer
          </button>
        </div>
      )}
      {!failed && unpaidFailed && (
        <div role="alert" className="rounded-2xl bg-amber-50 p-4 text-center text-sm text-amber-900">
          <p>Les rendez-vous non payés n’ont pas pu être chargés.</p>
          <button type="button" onClick={onRetry} className={cn(action, "mt-2 px-4")}>
            Réessayer
          </button>
        </div>
      )}

      {!blank && (
        <>
          <div className="flex gap-2">
            <label className="relative block min-w-0 flex-1">
              <Search className="absolute left-3 top-3.5 text-[#725d68]" size={17} aria-hidden />
              <input
                type="search"
                aria-label="Rechercher un paiement"
                value={search}
                onChange={(e) => onSearch(e.target.value)}
                placeholder="Cliente, n°, soin"
                className="h-11 w-full rounded-xl border border-[#eadde4] bg-white pl-9 pr-2 text-base"
              />
            </label>
            <button
              type="button"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((open) => !open)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#eadde4] bg-white px-3 text-sm font-semibold text-[#641331]"
            >
              <SlidersHorizontal size={16} aria-hidden />
              Filtres{filterCount ? ` (${filterCount})` : ""}
            </button>
          </div>

          {filtersOpen && (
            <div className="space-y-2 rounded-2xl bg-white p-3 shadow-sm">
              <Filter label="Période">
                <Dropdown
                  ariaLabel={`Période : ${periodLabel(period)}`}
                  value={period}
                  onChange={(value) => onPeriod(value as PaymentPeriod)}
                  options={PERIODS.map((value) => ({ value, label: periodLabel(value) }))}
                />
              </Filter>
              <Filter label="Mode de paiement">
                <Dropdown
                  ariaLabel={`Mode de paiement : ${method ? PAYMENT_METHOD_LABEL[method] : "Toutes les méthodes"}`}
                  value={method}
                  onChange={(value) => onMethod(value as PaymentMethod | "")}
                  options={[
                    { value: "", label: "Toutes les méthodes" },
                    ...PAYMENT_METHODS.map((value) => ({ value, label: PAYMENT_METHOD_LABEL[value] })),
                  ]}
                />
              </Filter>
              <Filter label="Équipe">
                <Dropdown
                  ariaLabel={`Équipe : ${staff || "Toute l’équipe"}`}
                  value={staff}
                  onChange={onStaff}
                  options={teamOptions}
                />
              </Filter>
            </div>
          )}

          <div role="group" aria-label="Statut des paiements" className="flex flex-wrap gap-1.5">
            {PAYMENT_TABS.filter((t) => t.id === "all" || t.id === tab || counts[t.id] > 0).map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={tab === t.id}
                onClick={() => onTab(t.id)}
                className={cn(
                  "flex-auto rounded-xl border px-2 text-xs font-semibold",
                  tab === t.id ? "border-[#641331] bg-[#641331] text-white" : "border-[#eadde4] bg-white text-[#641331]",
                )}
              >
                {t.label} {!loading && <span className="tabular-nums">({counts[t.id]})</span>}
              </button>
            ))}
          </div>
        </>
      )}

      {ready && (
        <details className="rounded-2xl bg-white px-3 text-sm shadow-sm">
          <summary className="min-h-11 cursor-pointer py-3 font-semibold">
            Bilan · Net réalisé <strong className="whitespace-nowrap tabular-nums">{formatCashMad(kpis.net)}</strong>
          </summary>
          <dl className="space-y-1.5 border-t border-[#f2e9ee] py-3">
            <Line label="Total encaissé" value={formatCashMad(kpis.inflow)} />
            {methods.map((m) => (
              <Line
                key={m}
                label={PAYMENT_METHOD_LABEL[m]}
                value={formatCashMad(kpis.byMethod[m])}
                hint={kpis.inflow > 0 ? `${Math.round((kpis.byMethod[m] / kpis.inflow) * 100)} %` : undefined}
              />
            ))}
            {kpis.refunds > 0 && <Line label="Remboursements" value={`−${formatCashMad(kpis.refunds)}`} />}
            <Line label="Net réalisé" value={formatCashMad(kpis.net)} />
          </dl>
          <p className="pb-3 text-xs text-[#725d68]">
            {periodLabel(period)} · montants selon la recherche et les filtres. Un paiement n’est jamais écrasé : un
            remboursement crée une ligne distincte.
          </p>
        </details>
      )}
      {ready && capped && (
        <p className="text-xs text-[#725d68]">Liste et totaux limités aux 120 derniers paiements enregistrés.</p>
      )}

      {loading ? (
        <p role="status" className="rounded-2xl bg-white p-5 text-center text-sm">
          Chargement…
        </p>
      ) : blank ? null : !rows.length ? (
        <p className="rounded-2xl bg-white p-5 text-center text-sm">
          {filtered ? "Aucun paiement ne correspond à ces filtres." : "Aucun paiement enregistré."}
        </p>
      ) : (
        rows.slice(0, visible).map((p) => {
          const chip = paymentStatusChip(p);
          const signed = signedPaymentAmount(p);
          const due = isUnpaidDue(p);
          const parts = p.groupParts && p.groupParts.length > 1 ? p.groupParts : null;
          return (
            <article key={p.id} className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]">
              <button type="button" aria-haspopup="dialog" onClick={() => onOpen(p)} className="flex w-full items-start gap-3 text-left">
                <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#f9ecf2] text-xs font-bold text-[#781842]">
                  {paymentInitials(p.customerName)}
                </span>
                <span className="min-w-0 flex-1">
                  <strong className="block text-base leading-snug">{p.customerName ?? "—"}</strong>
                  {p.customerPhone && <span className="block text-xs text-[#725d68]">{p.customerPhone}</span>}
                  <span className="mt-0.5 block text-sm leading-snug">{formatPaymentServices(p.serviceName)}</span>
                  {!parts ? (
                    <span className="block text-xs text-[#725d68]">{paymentOrigin(p).label}</span>
                  ) : parts.length > 3 ? (
                    <span className="block text-xs text-[#725d68]">{parts.length} encaissements regroupés</span>
                  ) : (
                    parts.map((part, index) => (
                      <span key={index} className="block text-xs text-[#725d68]">
                        {part.label} · {formatCashMad(Math.abs(part.amount))}
                      </span>
                    ))
                  )}
                </span>
                <ChevronRight size={18} className="mt-1 shrink-0 text-[#a98b99]" aria-hidden />
              </button>
              <div className="mt-2 flex flex-wrap items-end justify-between gap-2">
                <span className="min-w-0">
                  <span className="flex flex-wrap gap-1">
                    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", chip.className)}>{chip.label}</span>
                    {!due && (
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", paymentMethodChipClass(p.method))}>
                        {PAYMENT_METHOD_LABEL[p.method]}
                      </span>
                    )}
                  </span>
                  <span className="mt-1 block text-xs text-[#725d68]">
                    {paymentDisplayId(p)} · {formatPaymentDateTime(p.paidAt)}
                  </span>
                </span>
                <span className="ml-auto text-right">
                  <strong className={cn("block whitespace-nowrap text-lg tabular-nums", signed < 0 ? "text-red-800" : "text-[#641331]")}>
                    {signed < 0 ? "−" : ""}
                    {formatCashMad(Math.abs(signed))}
                  </strong>
                  <span className="block text-[11px] font-semibold uppercase text-[#725d68]">
                    {due ? "Reste à payer" : PAYMENT_KIND_LABEL[p.kind]}
                  </span>
                </span>
              </div>
              <div className="mt-2 flex gap-2">
                <button type="button" aria-haspopup="dialog" onClick={() => onOpen(p)} className={action}>
                  Détails
                </button>
                {due && p.appointmentId && canWrite && (
                  <button
                    type="button"
                    disabled={paying}
                    onClick={() => onCollect(p)}
                    className={cn(action, "rb-btn-accent bg-[#641331] text-white disabled:opacity-50")}
                  >
                    Encaisser
                  </button>
                )}
                {!due && (
                  <button type="button" onClick={() => onTicket(p)} className={action}>
                    Ticket
                  </button>
                )}
              </div>
            </article>
          );
        })
      )}

      {!loading && rows.length > visible && (
        <button type="button" onClick={() => setVisible((n) => n + STEP)} className={cn(action, "w-full")}>
          Afficher plus ({visible} sur {rows.length})
        </button>
      )}
    </div>
  );
}

const action =
  "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl bg-[#f8ebf1] px-1 text-center text-[13px] font-semibold text-[#641331]";

function Filter({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <span className="block text-xs font-semibold text-[#725d68]">{label}</span>
      {children}
    </div>
  );
}

function Line({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <dt className="text-[#725d68]">
        {label}
        {hint && <span className="ml-1 text-xs">({hint})</span>}
      </dt>
      <dd className="ml-auto whitespace-nowrap font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
