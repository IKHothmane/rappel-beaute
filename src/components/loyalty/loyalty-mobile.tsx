"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Search } from "lucide-react";
import { memberInitials } from "@/components/loyalty/loyalty-helpers";
import { cn } from "@/lib/utils";

export type LoyaltyMobileTab = "visit" | "clients" | "card";

export type LoyaltyMobileRow = {
  id: string;
  customerId: string;
  name: string;
  phone: string;
  anonymous: boolean;
  code: string;
  promoCode: string | null;
  cycle: number;
  visitsPerReward: number;
  lastVisit: string | null;
  status: { label: string; className: string };
};

const TABS: [LoyaltyMobileTab, string][] = [
  ["visit", "Passage"],
  ["clients", "Clientes"],
  ["card", "Carte"],
];

/** En-tête mobile : titre, chiffres clés et onglets. Le desktop garde son propre en-tête. */
export function LoyaltyMobileHeader({
  loading,
  failed,
  onRetry,
  active,
  threshold,
  stats,
  loadedNote,
  tab,
  onTabChange,
}: {
  loading: boolean;
  /** Premier chargement en échec : on n'affiche ni chiffres ni état du programme. */
  failed: boolean;
  onRetry: () => void;
  active: boolean;
  threshold: number | null;
  stats: { label: string; value: string }[];
  /** Précise que certains chiffres ne portent que sur les cartes chargées. */
  loadedNote: string | null;
  tab: LoyaltyMobileTab;
  onTabChange: (tab: LoyaltyMobileTab) => void;
}) {
  return (
    <div className="rb-mobile-module flex flex-col gap-3 text-[#321d29] lg:hidden">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">Fidélité</h1>
        {!loading && !failed && (
          <span
            className={cn(
              "rounded-full px-3 py-1 text-xs font-bold",
              active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600",
            )}
          >
            {active ? "Programme actif" : "Programme inactif"}
          </span>
        )}
      </div>

      {failed && (
        <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <p className="font-semibold">Impossible de charger la fidélité.</p>
          <button type="button" onClick={onRetry} className="mt-2 min-h-11 w-full rounded-xl bg-white font-semibold text-[#641331]">
            Réessayer
          </button>
        </div>
      )}

      <section
        hidden={failed}
        aria-label="Chiffres de la fidélité"
        className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md"
      >
        <dl className="grid grid-cols-4 gap-1 text-center">
          {stats.map((stat) => (
            <div key={stat.label} className="flex flex-col-reverse p-1">
              <dt className="text-[11px] font-medium leading-tight">{stat.label}</dt>
              <dd className="text-xl font-bold tabular-nums">{loading ? "…" : stat.value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 border-t border-white/20 pt-2 text-xs text-rose-100">
          {threshold ? `Récompense tous les ${threshold} passages` : "Programme à configurer"}
          {loadedNote ? ` · ${loadedNote}` : ""}
        </p>
      </section>

      <div role="group" aria-label="Sections fidélité" className="grid grid-cols-3 gap-1 rounded-xl bg-[#f8ebf1] p-1">
        {TABS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={tab === value}
            onClick={() => onTabChange(value)}
            className="min-h-11 rounded-lg text-sm font-semibold text-[#725d68] aria-pressed:bg-white aria-pressed:text-[#641331] aria-pressed:shadow-sm"
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

type Filter = "all" | "reward" | "nophone";

const normalize = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("fr");

const action =
  "inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#f8ebf1] px-2 text-sm font-semibold text-[#641331]";

/** Liste mobile des clientes fidélité : remplace le tableau desktop (défilement latéral, double-clic). */
export function LoyaltyMobileClients({
  rows,
  loading,
  failed,
  canOpenProfile,
  hasMore,
  canAddVisit,
  selectedId,
  onAddVisit,
  onShowCard,
}: {
  rows: LoyaltyMobileRow[];
  loading: boolean;
  failed: boolean;
  canOpenProfile: boolean;
  /** D'autres cartes peuvent être chargées avec « Afficher plus ». */
  hasMore: boolean;
  canAddVisit: boolean;
  selectedId: string | null;
  onAddVisit: (customerId: string) => void;
  onShowCard: (customerId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const needle = normalize(query.trim());
  const filtered = rows.filter((row) => {
    if (filter === "reward" && !row.promoCode) return false;
    if (filter === "nophone" && !row.anonymous) return false;
    return !needle || normalize(`${row.name} ${row.phone} ${row.code} ${row.promoCode ?? ""}`).includes(needle);
  });

  return (
    <div className="rb-mobile-module flex flex-col gap-3 pt-3 text-[#321d29] lg:hidden">
      <label className="relative block">
        <Search size={18} className="absolute left-3 top-3.5 text-[#795c6c]" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Rechercher une cliente fidélité"
          placeholder="Nom, téléphone ou code"
          className="h-11 w-full rounded-xl border border-[#eadde4] bg-white pl-9 pr-2 text-base"
        />
      </label>

      <div role="group" aria-label="Filtrer les clientes" className="flex flex-wrap gap-2">
        {(
          [
            ["all", "Toutes"],
            ["reward", "Récompense"],
            ["nophone", "Sans téléphone"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
            className="min-h-11 rounded-full border border-[#eadde4] bg-white px-3 text-sm font-semibold text-[#641331] aria-pressed:border-[#641331] aria-pressed:bg-[#641331] aria-pressed:text-white"
          >
            {label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <p role="status" className="py-4 text-center text-sm text-[#725d68]">
          {loading
            ? "Chargement…"
            : failed
              ? "Liste indisponible."
            : rows.length === 0
              ? "Aucune cliente pour le moment."
              : hasMore
                ? "Aucun résultat parmi les cartes chargées. Utilisez « Afficher plus »."
                : "Aucun résultat."}
        </p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Clientes fidélité">
          {filtered.map((row) => (
            <li
              key={row.id}
              className={cn(
                "rounded-2xl border bg-white p-3 shadow-sm",
                selectedId === row.customerId ? "border-[#981C52]" : "border-[#efdee6]",
              )}
            >
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F7D9E6] text-xs font-bold text-[#8D2452]">
                  {memberInitials(row.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold">{row.name}</p>
                  <p className="truncate text-sm text-[#725d68]">{row.phone}</p>
                </div>
                <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold", row.status.className)}>
                  {row.status.label}
                </span>
              </div>

              <div className="mt-3 flex items-center gap-3">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#F6EAF0]" aria-hidden>
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#C95483] to-[#981C52]"
                    style={{
                      width: `${row.promoCode ? 100 : Math.min(100, Math.round((row.cycle / Math.max(1, row.visitsPerReward)) * 100))}%`,
                    }}
                  />
                </div>
                <p className="text-sm font-bold text-[#981C52]">
                  {row.promoCode ?? `${row.cycle}/${row.visitsPerReward} passages`}
                </p>
              </div>
              <p className="mt-1 text-xs text-[#725d68]">
                {row.lastVisit ? `Dernier passage ${row.lastVisit}` : "Aucun passage daté"}
              </p>

              <div className="mt-3 flex gap-2">
                {canAddVisit && (
                  <button type="button" onClick={() => onAddVisit(row.customerId)} className={`rb-btn-accent ${action} !flex-[1.6]`}>
                    <Plus size={16} aria-hidden />
                    Passage
                    <span className="sr-only"> pour {row.name}</span>
                  </button>
                )}
                <button type="button" onClick={() => onShowCard(row.customerId)} className={action}>
                  Carte
                  <span className="sr-only"> de {row.name}</span>
                </button>
                {canOpenProfile && (
                  <Link href={`/customers/${row.customerId}/`} className={action}>
                    Fiche
                    <span className="sr-only"> de {row.name}</span>
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
