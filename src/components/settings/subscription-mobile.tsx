"use client";

import Link from "next/link";
import { Check, Mail, Minus } from "lucide-react";
import { SITE } from "@/lib/site";
import { describeSubscription } from "@/lib/subscriptions/status-display";
import type { PlanFeatureKey, SubscriptionDto, UsageDto } from "@/types/subscription";
import { cn } from "@/lib/utils";

type Props = {
  orgName: string;
  sub: SubscriptionDto | null;
  usage: UsageDto | null;
  features: { key: PlanFeatureKey; label: string; enabled: boolean }[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
};

export function SubscriptionMobile({ orgName, sub, usage, features, loading, failed, onRetry }: Props) {
  const display = sub ? describeSubscription(sub) : null;
  const included = features.filter((f) => f.enabled);
  const excluded = features.filter((f) => !f.enabled);

  return (
    <div className="rb-mobile-module flex flex-col gap-3 pb-4 text-[#321d29] lg:hidden">
      <header className="min-w-0">
        <h1 className="font-semibold">Abonnement</h1>
        <p className="mt-1 text-sm text-[#725d68] [overflow-wrap:anywhere]">{orgName || "Votre institut"}</p>
      </header>

      {loading ? (
        <p role="status">Chargement de votre abonnement…</p>
      ) : failed ? (
        <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm">
          <p>Impossible de charger votre abonnement.</p>
          <button type="button" onClick={onRetry} className={cn(action, "mt-3 px-4")}>
            Réessayer
          </button>
        </div>
      ) : !sub ? (
        <p className="rounded-2xl bg-white p-5 text-center text-sm">Aucun abonnement trouvé.</p>
      ) : (
        <>
          <section className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-4 text-white shadow-md">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-widest text-[#F0BF5C]">{sub.planName}</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">
                  {sub.priceSnapshot.toLocaleString("fr-MA")}{" "}
                  <span className="text-sm font-semibold">{sub.currencySnapshot} / mois</span>
                </p>
              </div>
              <span
                className={cn(
                  "rounded-full px-3 py-1 text-[11px] font-extrabold",
                  display?.tone === "ok" || display?.tone === "trial" ? "bg-[#FCCA66] text-[#261900]" : "bg-white text-[#B3261E]",
                )}
              >
                {display?.badge}
              </span>
            </div>
            <p className="mt-3 text-[13px] text-rose-50">{display?.line}</p>
          </section>

          {usage ? (
            <section className="space-y-3 rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm">
              <h2 className="text-base font-bold">Utilisation</h2>
              {(
                [
                  ["Rendez-vous (période en cours)", usage.appointments],
                  ["Employées", usage.staff],
                  ["Clientes", usage.customers],
                  ["Ressources", usage.resources],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <p className="flex justify-between gap-2 text-sm">
                    <span className="min-w-0">{label}</span>
                    <strong className="shrink-0 tabular-nums">
                      {value.used} / {value.max ?? "∞"}
                    </strong>
                  </p>
                  {value.max != null && value.max > 0 ? (
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-[#f8ebf1]">
                      <div
                        className={cn("h-full rounded-full", value.used >= value.max ? "bg-[#B3261E]" : "bg-[#981C52]")}
                        style={{ width: `${Math.min(100, Math.round((value.used / value.max) * 100))}%` }}
                      />
                    </div>
                  ) : null}
                </div>
              ))}
            </section>
          ) : null}

          <section className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm">
            <h2 className="text-base font-bold">
              Fonctionnalités incluses <span className="text-sm font-medium text-[#725d68]">({included.length})</span>
            </h2>
            <ul className="mt-2 space-y-1.5">
              {included.map((f) => (
                <li key={f.key} className="flex gap-2 text-sm">
                  <Check size={16} className="mt-0.5 shrink-0 text-emerald-700" aria-hidden />
                  {f.label}
                </li>
              ))}
            </ul>
            {excluded.length > 0 && (
              <details className="mt-2 border-t border-[#efdee6]">
                <summary className="min-h-11 cursor-pointer pt-3 text-sm font-semibold">Non incluses ({excluded.length})</summary>
                <ul className="space-y-1.5">
                  {excluded.map((f) => (
                    <li key={f.key} className="flex gap-2 text-sm text-[#725d68]">
                      <Minus size={16} className="mt-0.5 shrink-0" aria-hidden />
                      {f.label}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>

          <Link href={`mailto:${SITE.email}`} className={cn(action, "w-full")}>
            <Mail size={16} aria-hidden />
            Contactez-nous
          </Link>
        </>
      )}
    </div>
  );
}

const action =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[#f8ebf1] px-2 text-center text-[13px] font-semibold text-[#641331]";
