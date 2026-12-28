"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ArrowUpRight, Loader2, Phone, Search } from "lucide-react";
import { useCurrentUser } from "@/components/auth/session-provider";
import { RatingStars, formatReviewDate, initials, type Review } from "@/components/reviews/review-helpers";
import { canWriteFeature } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import type { StaffReviewScore } from "@/types/review";

export type ModerationAction = "publish" | "reject" | "report";

type Props = {
  items: Review[];
  filtered: Review[];
  search: string;
  onSearch: (value: string) => void;
  loading: boolean;
  error: string;
  busyId: string | null;
  onModerate: (reviewId: string, action: ModerationAction, reason?: string) => Promise<boolean>;
  onRetry: () => void;
  total: number;
  pending: number;
  thisMonth: number;
  growthPct: number | null;
  distribution: { stars: number; count: number; width: string }[];
  internal: { internalCount: number; positiveCount: number; pendingRequests: number } | null;
  internalFailed: boolean;
  staffScores: StaffReviewScore[];
  /** Carte « Avis Google », propre au mobile. */
  google?: ReactNode;
};

const STATUS: Record<string, { label: string; className: string }> = {
  PENDING: { label: "À modérer", className: "bg-amber-50 text-amber-800" },
  PUBLISHED: { label: "Publié", className: "bg-emerald-50 text-emerald-800" },
  REJECTED: { label: "Rejeté", className: "bg-stone-100 text-stone-700" },
  REPORTED: { label: "Signalé", className: "bg-red-50 text-red-800" },
};

export function ReviewsMobile({
  items,
  filtered,
  search,
  onSearch,
  loading,
  error,
  busyId,
  onModerate,
  onRetry,
  total,
  pending,
  thisMonth,
  growthPct,
  distribution,
  internal,
  internalFailed,
  staffScores,
  google,
}: Props) {
  const user = useCurrentUser();
  // La modération demande l'écriture : sans elle, les boutons ne feraient qu'échouer.
  const canWrite = canWriteFeature(user.role, "reviews");
  const [pendingOnly, setPendingOnly] = useState(false);
  const [reportingId, setReportingId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const rows = pendingOnly ? filtered.filter((r) => r.status === "PENDING") : filtered;
  const failed = !loading && Boolean(error) && !items.length;
  const stat = (n: number | undefined) => n ?? (internalFailed ? "—" : "…");
  const count = (n: number) => (loading ? "…" : failed ? "—" : n);

  async function report(event: React.FormEvent, id: string) {
    event.preventDefault();
    if (await onModerate(id, "report", reason.trim())) {
      setReportingId(null);
      setReason("");
    }
  }

  return (
    <div className="rb-mobile-module flex flex-col gap-3 text-[#321d29] lg:hidden">
      <header>
        <h1>Avis clientes</h1>
        <p className="mt-1 text-xs text-[#735b68]">
          {user.orgName || "Votre institut"}
          {!canWrite && " · Lecture seule"}
        </p>
      </header>

      <section className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md">
        <dl className="grid grid-cols-3 gap-1 text-center">
          {(
            [
              ["Publics", count(total)],
              ["Internes", stat(internal?.internalCount)],
              ["Positifs", stat(internal?.positiveCount)],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex min-w-0 flex-col-reverse rounded-xl bg-white/10 py-2">
              <dt className="text-[11px] font-medium">{label}</dt>
              <dd className="text-xl font-bold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {!loading && !failed && (
          <p className="mt-2 px-1 text-xs text-rose-100">
            {growthPct != null
              ? `Avis publics : ${growthPct > 0 ? "+" : ""}${growthPct} % vs mois dernier`
              : `${thisMonth} avis public${thisMonth > 1 ? "s" : ""} ce mois`}
          </p>
        )}
        <details className="mt-2 border-t border-white/20 text-sm">
          <summary className="min-h-11 cursor-pointer pt-3 font-semibold">Bilan</summary>
          <div className="space-y-3 pb-2 text-rose-50">
            <div>
              <p className="font-semibold">Répartition des avis</p>
              <ul className="mt-1 space-y-1">
                {[...distribution].reverse().map((row) => (
                  <li key={row.stars} className="flex items-center gap-2 text-xs">
                    <span className="w-6">{row.stars}★</span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/20">
                      <span className="block h-full rounded-full bg-amber-300" style={{ width: row.width }} />
                    </span>
                    <span className="w-6 text-right tabular-nums">{row.count}</span>
                  </li>
                ))}
              </ul>
            </div>
            <p>
              Demandes après rendez-vous ·{" "}
              <strong>{internal ? `${internal.pendingRequests} en attente` : internalFailed ? "—" : "…"}</strong>
              <span className="block text-xs text-rose-100">Envoi WhatsApp manuel</span>
            </p>
            <div>
              <p className="font-semibold">Réputation par équipe</p>
              {staffScores.length ? (
                <ul className="mt-1 space-y-1">
                  {staffScores.slice(0, 4).map((s) => (
                    <li key={s.staffId} className="flex justify-between gap-3 text-xs">
                      <span className="min-w-0">{s.staffName}</span>
                      <strong className="shrink-0">
                        {s.averageScore != null ? `${String(s.averageScore).replace(".", ",")} / 5` : "—"} · {s.reviewCount}
                      </strong>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-rose-100">Notes nominatives par praticienne</p>
              )}
              <Link href="/staff/" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold underline">
                Voir l’équipe
                <ArrowUpRight size={15} aria-hidden />
              </Link>
            </div>
          </div>
        </details>
      </section>

      {google}

      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-white p-1" role="group" aria-label="Filtrer les avis">
        {(
          [
            [false, "Tous", total],
            [true, "À modérer", pending],
          ] as const
        ).map(([value, label, n]) => (
          <button
            key={label}
            type="button"
            aria-pressed={pendingOnly === value}
            onClick={() => setPendingOnly(value)}
            className="min-h-11 min-w-0 rounded-xl text-sm font-semibold text-[#765E6B] aria-pressed:bg-[#641331] aria-pressed:text-white"
          >
            {label} <span className="tabular-nums">({count(n)})</span>
          </button>
        ))}
      </div>

      <label className="relative block">
        <Search size={18} className="absolute left-3 top-3.5 text-[#795c6c]" aria-hidden />
        <input
          type="search"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          aria-label="Rechercher une cliente, une prestation ou un commentaire"
          placeholder="Cliente, prestation, avis"
          className="h-11 w-full rounded-xl bg-white pl-9 pr-2 text-base"
        />
      </label>

      <h2 className="text-lg font-bold" aria-live="polite">
        Avis des clientes {!loading && !failed && <span className="text-sm font-medium text-[#725d68]">({rows.length})</span>}
      </h2>

      {error && !failed && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}

      <section className="space-y-3">
        {loading ? (
          <p role="status">Chargement…</p>
        ) : failed ? (
          <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm">
            <p>{error}</p>
            <button type="button" onClick={onRetry} className={cn(action, "mt-3 flex-none px-4")}>
              Réessayer
            </button>
          </div>
        ) : !rows.length ? (
          <p className="rounded-2xl bg-white p-5 text-center text-sm">
            {!items.length
              ? "Aucun avis pour le moment."
              : pendingOnly && !search.trim()
                ? "Aucun avis à modérer."
                : "Aucun avis ne correspond à cette recherche."}
          </p>
        ) : (
          rows.map((item) => {
            const status = STATUS[item.status] ?? STATUS.PENDING!;
            const busy = busyId === item.id;
            return (
              <article key={item.id} className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]">
                <div className="flex items-start gap-3">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#F7D9E6] to-[#EBC1D4] text-sm font-bold text-[#8D2452]">
                    {initials(item.customerName)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <span className={cn("inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold", status.className)}>
                      {status.label}
                    </span>
                    <strong className="mt-1 block text-base leading-snug">{item.customerName}</strong>
                    <span className="block text-xs text-[#725d68]">
                      {formatReviewDate(item.createdAt)} · {item.serviceName}
                    </span>
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-2 text-xs font-semibold text-slate-500">
                  {item.rating != null ? (
                    <>
                      <RatingStars rating={item.rating} />
                      {item.rating}/5
                    </>
                  ) : (
                    "Sans note"
                  )}
                </div>
                <p className="mt-2 text-sm leading-relaxed text-[#594650]">{item.comment || "Aucun commentaire."}</p>
                {item.status === "REPORTED" && item.reportReason && (
                  <p className="mt-2 rounded-xl bg-red-50 p-2 text-xs text-red-800">Motif du signalement : {item.reportReason}</p>
                )}
                {item.phone && (
                  <a href={`tel:${item.phone.replace(/\s/g, "")}`} className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[#641331]">
                    <Phone size={15} aria-hidden />
                    {item.phone}
                  </a>
                )}
                {canWrite && reportingId !== item.id && (
                  <div className="mt-2 flex gap-2 [overflow-wrap:normal]">
                    {item.status !== "PUBLISHED" && (
                      <button type="button" disabled={busy} onClick={() => void onModerate(item.id, "publish")} className={cn(action, "rb-btn-accent bg-[#641331] text-white")}>
                        Publier
                      </button>
                    )}
                    {item.status !== "REJECTED" && (
                      <button type="button" disabled={busy} onClick={() => void onModerate(item.id, "reject")} className={action}>
                        Rejeter
                      </button>
                    )}
                    {item.status !== "REPORTED" && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setReportingId(item.id);
                          setReason("");
                        }}
                        className={cn(action, "bg-amber-50 text-amber-900")}
                      >
                        Signaler
                      </button>
                    )}
                    {busy && <Loader2 size={18} className="animate-spin self-center text-[#641331]" aria-label="Envoi en cours" />}
                  </div>
                )}
                {canWrite && reportingId === item.id && (
                  <form onSubmit={(event) => void report(event, item.id)} className="mt-2 space-y-2">
                    <label className="block text-xs font-semibold text-[#725d68]">
                      Motif du signalement
                      <textarea
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        required
                        minLength={3}
                        maxLength={300}
                        rows={3}
                        autoFocus
                        className="mt-1 w-full rounded-xl border border-[#efdee6] bg-white p-2 text-base font-normal text-[#321d29]"
                      />
                    </label>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setReportingId(null)} className={action}>
                        Annuler
                      </button>
                      <button type="submit" disabled={busy || reason.trim().length < 3} className={cn(action, "rb-btn-accent bg-[#641331] text-white disabled:opacity-50")}>
                        Envoyer le signalement
                      </button>
                    </div>
                  </form>
                )}
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}

const action =
  "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl bg-[#f8ebf1] px-1 text-center text-[13px] font-semibold text-[#641331]";
