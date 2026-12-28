"use client";
import { useState, useEffect, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  ArrowDownLeft,
  ScrollText,
  History,
  Lock,
  Banknote,
  Loader2,
  Wallet,
  Search,
  ReceiptText,
  Undo2,
  X,
  CreditCard,
} from "lucide-react";
import {
  type CashTab,
  closedHistoryLabel,
  formatCashDateTime,
  formatCashMad as mad,
  paymentMix,
  txnTypeChip,
} from "@/components/finance/cash-helpers";
import { cn } from "@/lib/utils";
import { CASH_TXN_LABEL, PAYMENT_METHOD_LABEL } from "@/modules/finance/service";
import type { CashSessionSummary, CashTxnItem, ClosedSessionPreview } from "@/types/finance";

type Props = {
  orgName: string;
  roleLabel: string;
  session: CashSessionSummary | null;
  isOpen: boolean;
  canWrite: boolean;
  showExpenses: boolean;
  showPayments: boolean;
  payments?: ReactNode;
  tab: CashTab;
  onTab: (t: CashTab) => void;
  search: string;
  onSearch: (v: string) => void;
  filtered: CashTxnItem[];
  recentClosed: ClosedSessionPreview[];
  float: string;
  onFloat: (v: string) => void;
  counted: string;
  onCounted: (v: string) => void;
  closeReason: string;
  onCloseReason: (v: string) => void;
  submitting: boolean;
  onOpen: () => void;
  loadingPay?: boolean;
  onPay: () => void;
  onOut: () => void;
  onClose: () => void;
  onTicket?: (paymentId: string | null) => void;
  ticketLoadingId?: string | null;
  /** La caisse n'a jamais pu être chargée : son état est inconnu. */
  failed?: boolean;
  onRetry?: () => void;
};

export function CashRegisterMobile({
  orgName,
  roleLabel,
  session,
  isOpen,
  canWrite,
  showExpenses,
  showPayments,
  payments,
  tab,
  onTab,
  search,
  onSearch,
  filtered,
  recentClosed,
  float,
  onFloat,
  counted,
  onCounted,
  closeReason,
  onCloseReason,
  submitting,
  onOpen,
  loadingPay,
  onPay,
  onOut,
  onClose,
  onTicket,
  ticketLoadingId = null,
  failed = false,
  onRetry,
}: Props) {
  const [closing, setClosing] = useState(false);
  const [paymentsVisible, setPaymentsVisible] = useState(false);
  const mix = paymentMix(session);
  const theoretical = session?.theoreticalBalance ?? 0;
  const drawer = isOpen ? theoretical : session?.closingCounted;
  const gap = validAmount(counted)
    ? (Math.round(Number(counted) * 100) - Math.round(theoretical * 100)) / 100
    : null;
  const needsReason = gap !== null && gap !== 0;
  const history = tab === "history";
  const viewingPayments = showPayments && paymentsVisible && tab === "overview";
  const sections = [
    { id: "journal", label: "Journal", icon: ScrollText },
    ...(showPayments ? [{ id: "payments", label: "Paiements", icon: CreditCard }] : []),
    { id: "history", label: "Clôtures", icon: History },
  ];
  useEffect(() => {
    setClosing(false);
  }, [session?.id, isOpen]);

  if (failed) {
    return (
      <div className="rb-mobile-module rb-cash-module space-y-4 pb-6 text-[#321d29] lg:hidden">
        <h1>Caisse</h1>
        <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm shadow-sm">
          <p>Impossible de charger la caisse.</p>
          <button type="button" onClick={onRetry} className={cn(secondary, "mx-auto mt-3 px-4")}>
            Réessayer
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rb-mobile-module rb-cash-module space-y-4 pb-6 text-[#321d29] lg:hidden">
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1>Caisse</h1>
          <p className="mt-1 text-xs text-[#725d68]">
            {orgName} · {roleLabel}
            {!canWrite && " · Lecture seule"}
          </p>
        </div>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold",
            isOpen ? "bg-emerald-100 text-emerald-900" : "bg-stone-200 text-stone-700",
          )}
        >
          <span className="h-2 w-2 rounded-full bg-current" />
          {isOpen ? "Ouverte" : "Fermée"}
        </span>
      </header>

      {session && (
        <section className="relative isolate overflow-hidden rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-4 text-white shadow-md">
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute right-0 top-0 -z-10 h-28 w-36"
            viewBox="0 0 144 112"
            fill="none"
          >
            {Array.from({ length: 16 }, (_, i) => (
              <path
                key={i}
                d={`M${i * 5} -2 Q${85 + i * 3} ${105 - i * 5} 150 ${103 - i * 3}`}
                stroke="#ffd2b1"
                strokeOpacity=".23"
              />
            ))}
          </svg>
          <h2 className="flex items-center gap-2 text-sm font-medium text-rose-100">
            <Wallet size={17} />
            {isOpen ? "Espèces attendues" : "Dernier solde compté"}
          </h2>
          <p className="mt-1 text-[clamp(26px,8vw,36px)] font-bold leading-tight tracking-tight tabular-nums [overflow-wrap:anywhere]">
            {drawer == null ? "—" : money.format(drawer)}{" "}
            <span className="text-base font-medium tracking-normal text-rose-100">MAD</span>
          </p>
          <p className="mt-1 text-xs text-rose-100">
            {isOpen ? "Ouverture" : "Clôture"} ·{" "}
            {formatCashDateTime(isOpen ? session.openedAt : session.closedAt)}
          </p>
          {isOpen ? (
            <dl className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(96px,1fr))] gap-2 border-t border-white/20 pt-3 tabular-nums">
              {(
                [
                  ["Fond initial", session.openingFloat],
                  ["Entrées", session.cashIn],
                  ["Sorties", session.cashOut],
                ] as const
              ).map(([label, amount]) => (
                <div key={label}>
                  <dt className="text-xs text-rose-100">{label}</dt>
                  <dd className="mt-1 text-sm font-bold [overflow-wrap:anywhere]">{money.format(amount)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            session.difference != null && (
              <p className="mt-2 text-sm font-semibold">{differenceLabel(session.difference)}</p>
            )
          )}
        </section>
      )}

      {canWrite && !isOpen && (
        <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
          <h2 className="text-lg font-bold">Nouvelle session</h2>
          <AmountField label="Fond de caisse" value={float} onChange={onFloat} />
          <button
            type="button"
            className={primary}
            disabled={submitting || !validAmount(float)}
            onClick={onOpen}
          >
            <Wallet size={18} />
            {submitting ? "Ouverture…" : "Ouvrir la caisse"}
          </button>
        </section>
      )}

      {isOpen && canWrite && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={submitting || closing} className={cn(secondary, "rb-btn-accent")} onClick={onOut}>
              <ArrowUpRight size={18} />
              Sortie
            </button>
            <button
              type="button"
              className={cn(secondary, closing ? "rb-btn-secondary" : "rb-btn-accent")}
              disabled={submitting}
              aria-expanded={closing}
              aria-controls="cash-close-mobile"
              onClick={() => {
                if (closing) {
                  onCounted("");
                  onCloseReason("");
                }
                setClosing(!closing);
              }}
            >
              {closing ? <X size={17} /> : <Lock size={16} />}
              {closing ? "Annuler" : "Clôturer"}
            </button>
          </div>
          <section
            hidden={!closing}
            id="cash-close-mobile"
            className="space-y-3 rounded-2xl bg-white p-4 shadow-sm"
          >
            <h2 className="text-lg font-bold">Comptage des espèces</h2>
            <AmountField label="Espèces comptées" value={counted} onChange={onCounted} />
            <p
              aria-live="polite"
              className={cn("text-sm font-semibold", needsReason ? "text-red-800" : "text-emerald-800")}
            >
              {gap != null && differenceLabel(gap)}
            </p>
            <label className="block text-sm font-semibold">
              Motif {needsReason ? "(obligatoire)" : "(facultatif)"}
              <textarea
                className="mt-2 w-full rounded-xl border border-stone-200 p-3 text-base font-normal"
                rows={2}
                required={needsReason}
                value={closeReason}
                onChange={(e) => onCloseReason(e.target.value)}
              />
            </label>
            <button
              type="button"
              className={primary}
              disabled={submitting || gap == null || (needsReason && !closeReason.trim())}
              onClick={onClose}
            >
              <Lock size={16} />
              {submitting ? "Clôture…" : "Confirmer la clôture"}
            </button>
          </section>
        </>
      )}

      {/* Sur l'onglet Paiements, on peut encaisser même caisse fermée (carte, virement). */}
      {canWrite && !closing && (isOpen || viewingPayments) && (
        <button
          type="button"
          disabled={submitting || loadingPay}
          aria-busy={loadingPay}
          onClick={onPay}
          className="rb-mobile-fab"
          title="Encaisser"
        >
          {loadingPay ? <Loader2 aria-hidden className="motion-safe:animate-spin" /> : <Banknote aria-hidden />}
          <span className="sr-only">{loadingPay ? "Chargement…" : "Encaisser"}</span>
        </button>
      )}

      <div role="group" aria-label="Activité de caisse" className="flex rounded-2xl bg-[#f0e5ea] p-1">
        {sections.map(({ id, label, icon: Icon }) => {
          const selected = id === (history ? "history" : viewingPayments ? "payments" : "journal");
          return (
            <button
              type="button"
              key={id}
              aria-pressed={selected}
              onClick={() => {
                if (selected) return;
                setPaymentsVisible(id === "payments");
                onTab(id === "history" ? "history" : "overview");
              }}
              className={cn(
                "flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-[13px] font-semibold",
                selected ? "bg-white text-[#681537] shadow-sm" : "text-[#67505d]",
              )}
            >
              <Icon className="hidden min-[405px]:block" size={16} />
              {label}
            </button>
          );
        })}
      </div>
      {history ? (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">Historique des clôtures</h2>
          {!recentClosed.length && <p className="text-sm">Aucune clôture enregistrée.</p>}
          {recentClosed.map((row) => (
            <article key={row.id} className="space-y-2 rounded-2xl bg-white p-4 text-sm shadow-sm">
              <h3 className="font-semibold">
                {closedHistoryLabel(row)} · {row.closedByName ?? "—"}
              </h3>
              <p>
                Attendu {mad(row.expectedBalance)} · Compté {mad(row.closingCounted)}
              </p>
              {row.difference != null && (
                <p className={cn("font-bold", row.difference ? "text-red-800" : "text-emerald-800")}>
                  {differenceLabel(row.difference)}
                </p>
              )}
            </article>
          ))}
        </section>
      ) : viewingPayments ? (
        <>
          {session && (
            <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
              <h2 className="flex flex-wrap justify-between gap-2 font-bold">
                Paiements du jour <span>{mad(session.paymentsToday.total)}</span>
              </h2>
              {mix.map((m) => (
                <div key={m.key} className="flex items-center gap-2 text-sm">
                  <span className={cn("h-2 w-2 rounded-full", m.dot)} />
                  {m.label}
                  <strong className="ml-auto tabular-nums">{mad(m.amount)}</strong>
                </div>
              ))}
            </section>
          )}
          <div className="rb-cash-payments">{payments}</div>
        </>
      ) : (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold">
              Mouvements <span className="text-sm font-medium text-[#725d68]">({filtered.length})</span>
            </h2>
            {showExpenses && (
              <Link
                href="/expenses/"
                className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-[#781842]"
              >
                Dépenses
                <ArrowUpRight size={16} />
              </Link>
            )}
          </div>
          <div className="flex gap-2 text-sm">
            <label className="relative min-w-0 flex-1">
              <Search className="absolute left-3 top-3.5 text-[#725d68]" size={17} />
              <input
                type="search"
                aria-label="Rechercher un mouvement"
                value={search}
                onChange={(e) => onSearch(e.target.value)}
                placeholder="Motif, opérateur ou méthode"
                className="h-11 w-full rounded-xl border border-[#eadde4] bg-white pl-9 pr-2 text-base"
              />
            </label>
          </div>
          <div role="group" aria-label="Type de mouvement" className="flex flex-wrap gap-1.5">
            {(
              [
                ["overview", "Tous"],
                ["out", "Sorties"],
                ["refunds", "Remboursements"],
              ] as const
            ).map(([id, label]) => {
              const active = tab === id || (id === "overview" && tab === "journal");
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onTab(id)}
                  className={cn(
                    "min-h-11 flex-auto rounded-xl border px-2 text-xs font-semibold",
                    active
                      ? "border-[#641331] bg-[#641331] text-white"
                      : "border-[#eadde4] bg-white text-[#641331]",
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {!filtered.length ? (
            <div className="rounded-2xl bg-white p-5 text-center text-sm text-[#725d68] shadow-sm">
              <ScrollText className="mx-auto mb-2" size={24} />
              {search || tab === "out" || tab === "refunds" ? (
                <>
                  <p>Aucun résultat pour ces filtres.</p>
                  <button
                    type="button"
                    className="min-h-11 font-bold text-[#681537]"
                    onClick={() => {
                      onSearch("");
                      onTab("overview");
                    }}
                  >
                    Effacer les filtres
                  </button>
                </>
              ) : (
                "Aucun mouvement enregistré."
              )}
            </div>
          ) : (
            <ul className="divide-y divide-[#f2e9ee] rounded-2xl bg-white px-3 shadow-sm">
              {filtered.map((t) => {
                const Icon =
                  t.type === "REFUND_OUT"
                    ? Undo2
                    : t.type === "OPENING" || t.type === "CLOSING"
                      ? Wallet
                      : t.amount < 0
                        ? ArrowUpRight
                        : ArrowDownLeft;
                const ticket = t.paymentId && t.type === "SALE" && showPayments && onTicket;
                const loading = ticketLoadingId === t.paymentId;
                const content = (
                  <>
                    <span
                      className={cn(
                        "grid h-9 w-9 shrink-0 place-items-center rounded-full",
                        txnTypeChip(t.type),
                      )}
                    >
                      <Icon size={18} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline justify-between gap-x-1 font-bold">
                        <span>{CASH_TXN_LABEL[t.type]}</span>
                        <span
                          className={cn(
                            "tabular-nums [overflow-wrap:anywhere]",
                            t.amount < 0 ? "text-red-800" : "text-emerald-800",
                          )}
                        >
                          {t.amount > 0 ? "+" : ""}
                          {mad(t.amount)}
                        </span>
                      </span>
                      <span className="mt-1 flex flex-wrap items-center justify-between gap-1 text-xs text-[#725d68]">
                        <span>
                          {[
                            formatCashDateTime(t.createdAt),
                            t.method && PAYMENT_METHOD_LABEL[t.method],
                            t.userName,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                        {ticket && (
                          <span className="inline-flex items-center gap-1 font-semibold text-[#781842]">
                            <ReceiptText size={14} />
                            {loading ? "Chargement…" : "Ticket"}
                          </span>
                        )}
                      </span>
                      {t.reason && <span className="mt-1 block text-xs text-[#725d68]">{t.reason}</span>}
                    </span>
                  </>
                );
                const row = "flex w-full items-start gap-2.5 py-3.5 text-left text-sm";
                return (
                  <li key={t.id}>
                    {ticket ? (
                      <button
                        type="button"
                        className={row}
                        disabled={!!ticketLoadingId}
                        onClick={() => onTicket?.(t.paymentId)}
                      >
                        {content}
                      </button>
                    ) : (
                      <div className={row}>{content}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

const money = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const differenceLabel = (amount: number) =>
  amount === 0 ? "Aucun écart" : (amount < 0 ? "Manque de " : "Excédent de ") + mad(Math.abs(amount));
const validAmount = (value: string) => /^(?:\d+|\d*\.\d{1,2})$/.test(value) && Number.isFinite(Number(value));
const primary =
  "rb-btn-accent flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#641331] px-3 text-sm font-bold text-white disabled:opacity-50";
const secondary =
  "flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-[#eadde4] bg-white text-sm font-bold text-[#641331] shadow-sm disabled:opacity-50";

function AmountField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-sm font-semibold">
      {label} (MAD)
      <input
        type="text"
        inputMode="decimal"
        required
        value={value}
        placeholder="0,00"
        aria-invalid={!!value && !validAmount(value)}
        onChange={(e) => onChange(e.target.value.replace(",", "."))}
        className="mt-2 h-12 w-full rounded-xl border border-stone-200 bg-white px-3 text-lg font-bold tabular-nums"
      />
      {value && !validAmount(value) && (
        <span className="mt-1 block text-xs text-red-800">
          Saisissez un montant positif ou nul avec deux décimales au maximum.
        </span>
      )}
    </label>
  );
}
