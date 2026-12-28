"use client";

import { useState } from "react";
import { KeyRound, Search } from "lucide-react";
import { ROLE_LABEL } from "@/lib/rbac";
import type { OrgUserListItem } from "@/lib/db/users";

type Props = {
  orgName: string;
  users: OrgUserListItem[];
  loading: boolean;
  error: string | null;
  canReset: boolean;
  resettingId: string | null;
  onReset: (user: OrgUserListItem) => void;
  onRetry: () => void;
};

/** Les comptes WhatsApp n’ont pas d’e-mail. */
const identifier = (u: OrgUserListItem) => u.email || u.phone || "Connexion par WhatsApp";

export function UsersMobile({ orgName, users, loading, error, canReset, resettingId, onReset, onRetry }: Props) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? users.filter((u) => `${u.firstName} ${u.lastName} ${identifier(u)} ${ROLE_LABEL[u.role] ?? u.role}`.toLowerCase().includes(needle))
    : users;
  const stat = (n: number) => (loading ? "…" : error ? "—" : n);

  return (
    <div className="rb-mobile-module flex flex-col gap-3 pb-4 text-[#321d29] lg:hidden">
      <header className="min-w-0">
        <h1 className="font-semibold">Utilisateurs</h1>
        <p className="mt-1 text-sm text-[#725d68] [overflow-wrap:anywhere]">
          {orgName || "Votre institut"}
          {!canReset && " · Lecture seule"}
        </p>
      </header>

      <section className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md">
        <p className="px-1">
          <span className="block text-[11px] font-medium">Comptes de l’institut</span>
          <strong className="block text-2xl tabular-nums">{stat(users.length)}</strong>
        </p>
        <dl className="mt-2 grid grid-cols-3 gap-1 text-center">
          {(
            [
              ["Actifs", users.filter((u) => u.status === "ACTIVE").length],
              ["Désactivés", users.filter((u) => u.status === "DISABLED").length],
              ["À changer", users.filter((u) => u.mustChangePassword).length],
            ] as const
          ).map(([label, n]) => (
            <div key={label} className="flex min-w-0 flex-col-reverse rounded-xl bg-white/10 py-2">
              <dt className="text-[11px] font-medium">{label}</dt>
              <dd className="text-xl font-bold tabular-nums">{stat(n)}</dd>
            </div>
          ))}
        </dl>
      </section>

      <label className="relative block">
        <Search size={18} className="absolute left-3 top-3.5 text-[#795c6c]" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Rechercher un compte"
          placeholder="Nom, rôle, identifiant"
          className="h-11 w-full rounded-xl bg-white pl-9 pr-2 text-base"
        />
      </label>

      {loading ? (
        <p role="status">Chargement…</p>
      ) : error ? (
        <div role="alert" className="rounded-2xl bg-white p-5 text-center text-sm">
          <p>{error}</p>
          <button type="button" onClick={onRetry} className={`${action} mt-3 px-4`}>
            Réessayer
          </button>
        </div>
      ) : !shown.length ? (
        <p className="rounded-2xl bg-white p-5 text-center text-sm">
          {users.length ? "Aucun compte pour cette recherche." : "Aucun utilisateur."}
        </p>
      ) : (
        shown.map((u) => (
          <article key={u.id} className="rounded-2xl border border-[#efdee6] bg-white p-3 shadow-sm [overflow-wrap:anywhere]">
            <div className="flex items-start justify-between gap-2">
              <h2 className="min-w-0 text-base font-semibold">
                {u.firstName} {u.lastName}
              </h2>
              <span className="shrink-0 rounded-full bg-[#f8ebf1] px-2 py-0.5 text-[11px] font-bold text-[#641331]">
                {ROLE_LABEL[u.role] ?? u.role}
              </span>
            </div>
            <p className="text-[13px] text-[#725d68]">{identifier(u)}</p>
            {u.status === "DISABLED" && <p className="mt-1 text-xs font-semibold text-red-700">Désactivé</p>}
            {u.mustChangePassword && <p className="mt-1 text-xs font-semibold text-amber-800">Changement de mot de passe requis</p>}
            {canReset && u.status === "ACTIVE" && (
              <button
                type="button"
                disabled={resettingId === u.id}
                onClick={() => onReset(u)}
                className={`rb-btn-accent ${action} mt-3 w-full [overflow-wrap:normal] disabled:opacity-50`}
              >
                <KeyRound size={16} aria-hidden />
                {resettingId === u.id ? "Réinitialisation…" : "Réinitialiser le mot de passe"}
              </button>
            )}
          </article>
        ))
      )}
    </div>
  );
}

const action =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[#f8ebf1] px-2 text-center text-[13px] font-semibold text-[#641331]";
