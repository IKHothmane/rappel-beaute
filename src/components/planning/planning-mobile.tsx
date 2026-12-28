"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  cellForStaffDay,
  coveringSpanOnDay,
  overtimeSpanOnDay,
  replacementSpanOnDay,
  type PlanningView,
} from "@/components/planning/planning-helpers";
import { cn } from "@/lib/utils";
import type { StaffAgendaContext } from "@/types/staff";

type PlanningMobileProps = {
  kpis: { label: string; value: string }[];
  periodTitle: string;
  jumpLabel: string;
  onCurrentPeriod: boolean;
  onShift: (step: number) => void;
  onToday: () => void;
  view: PlanningView;
  onViewChange: (view: PlanningView) => void;
  staff: StaffAgendaContext[];
  staffFilter: string;
  onStaffFilterChange: (id: string) => void;
  visibleStaff: StaffAgendaContext[];
  positions: Record<string, string>;
  weekDates: Date[];
  anchor: Date;
  onDayChange: (date: Date) => void;
  /** Carte en cours de modification : l'éditeur remplace sa liste de jours, sur place. */
  editingId: string | null;
  onToggleEdit: (person: StaffAgendaContext, date: Date) => void;
  renderEditor: (person: StaffAgendaContext) => ReactNode;
};

/** Ce qui s'affiche pour une employée un jour donné, avec les mêmes règles que la vue ordinateur. */
function dayLines(person: StaffAgendaContext, date: Date) {
  const cell = cellForStaffDay(person, date);
  const extra = overtimeSpanOnDay(person, date);
  const replaced = replacementSpanOnDay(person, date);
  const covering = coveringSpanOnDay(person, date);
  const lines: { text: string; tone: string }[] = [];
  if (cell.kind === "leave") lines.push({ text: cell.label, tone: "bg-rose-50 text-rose-700" });
  else if (cell.kind === "work") {
    lines.push({ text: `${cell.start} → ${cell.end}`, tone: "bg-[#fce7f1] text-[#781842]" });
  } else if (cell.kind === "overtime") {
    lines.push({ text: `HS ${cell.start} → ${cell.end}`, tone: "bg-amber-50 text-amber-900" });
  } else lines.push({ text: "Repos", tone: "bg-stone-100 text-stone-600" });
  if (extra && cell.kind === "work") {
    lines.push({ text: `HS ${extra.start} → ${extra.end}`, tone: "bg-amber-50 text-amber-900" });
  }
  if (replaced) {
    lines.push({
      text: `Remplacée par ${replaced.substituteName.split(" ")[0]} ${replaced.start} → ${replaced.end}`,
      tone: "bg-violet-50 text-violet-800",
    });
  }
  if (covering) {
    lines.push({
      text: `Remplace ${covering.absentName.split(" ")[0]} ${covering.start} → ${covering.end}`,
      tone: "bg-violet-50 text-violet-800",
    });
  }
  return lines;
}

function Lines({ person, date }: { person: StaffAgendaContext; date: Date }) {
  return (
    <span className="flex flex-col items-end gap-1">
      {dayLines(person, date).map((line) => (
        <span key={line.text} className={cn("rounded-lg px-2 py-1 text-xs font-bold", line.tone)}>
          {line.text}
        </span>
      ))}
    </span>
  );
}

const shortDay = (date: Date) => date.toLocaleDateString("fr-FR", { weekday: "short" }).replace(".", "");

export function PlanningMobile({
  kpis,
  periodTitle,
  jumpLabel,
  onCurrentPeriod,
  onShift,
  onToday,
  view,
  onViewChange,
  staff,
  staffFilter,
  onStaffFilterChange,
  visibleStaff,
  positions,
  weekDates,
  anchor,
  onDayChange,
  editingId,
  onToggleEdit,
  renderEditor,
}: PlanningMobileProps) {
  const cards = useRef(new Map<string, HTMLElement>());
  const previousEditingId = useRef<string | null>(null);

  // En ouvrant ou en fermant une carte, la hauteur de la page change : la carte touchée reste à l'écran.
  useEffect(() => {
    const id = editingId ?? previousEditingId.current;
    previousEditingId.current = editingId;
    const card = id ? cards.current.get(id) : undefined;
    if (!card) return;
    // « nearest » ne bouge pas quand la carte couvre tout l'écran (autre carte repliée au-dessus) :
    // son en-tête resterait hors champ.
    const block = card.getBoundingClientRect().top < 80 ? "start" : "nearest";
    card.scrollIntoView({ behavior: "smooth", block });
  }, [editingId]);

  return (
    <div className="rb-mobile-module flex flex-col gap-3 text-[#321d29] lg:hidden">
      <section
        data-staff-tour="pl-kpis"
        className="grid grid-cols-4 gap-1 rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-center text-white shadow-md"
      >
        {kpis.map((kpi) => (
          <div key={kpi.label} className="py-1">
            <strong className="block text-lg tabular-nums">{kpi.value}</strong>
            <span className="text-[11px] font-medium">{kpi.label}</span>
          </div>
        ))}
      </section>

      <div data-staff-tour="pl-nav" className="rounded-2xl border border-[#efdee6] bg-white p-2 shadow-sm">
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Période précédente" onClick={() => onShift(-1)} className={arrow}>
            <ChevronLeft size={18} aria-hidden />
          </button>
          <p className="min-w-0 flex-1 text-center text-sm font-bold" aria-live="polite">
            {periodTitle}
          </p>
          <button type="button" aria-label="Période suivante" onClick={() => onShift(1)} className={arrow}>
            <ChevronRight size={18} aria-hidden />
          </button>
        </div>
        {!onCurrentPeriod && (
          <button type="button" onClick={onToday} className="min-h-11 w-full text-sm font-semibold text-[#641331] underline">
            {jumpLabel}
          </button>
        )}
      </div>

      <div data-staff-tour="pl-views" className="grid grid-cols-3 gap-1 rounded-2xl border border-[#efdee6] bg-white p-1">
        {(
          [
            ["day", "Jour"],
            ["week", "Semaine"],
            ["month", "Mois"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={view === key}
            onClick={() => onViewChange(key)}
            className="min-h-11 rounded-xl text-sm font-bold text-[#74445a] aria-pressed:bg-[#641331] aria-pressed:text-white"
          >
            {label}
          </button>
        ))}
      </div>

      <div data-staff-tour="pl-filter">
        <select
          aria-label="Filtrer les employées"
          value={staffFilter}
          onChange={(e) => onStaffFilterChange(e.target.value)}
          className="h-11 w-full rounded-xl border border-[#eadde4] bg-white px-3 text-base"
        >
          <option value="ALL">Toutes les employées ({staff.length})</option>
          {staff.map((person) => (
            <option key={person.id} value={person.id}>
              {person.displayName}
            </option>
          ))}
        </select>
      </div>

      {view === "day" && (
        <div className="grid grid-cols-7 gap-1" role="group" aria-label="Jour affiché">
          {weekDates.map((date) => (
            <button
              key={date.toISOString()}
              type="button"
              aria-pressed={date.toDateString() === anchor.toDateString()}
              onClick={() => onDayChange(date)}
              className="min-h-[52px] rounded-xl border border-[#efdee6] bg-white text-[11px] font-semibold capitalize aria-pressed:border-[#641331] aria-pressed:bg-[#641331] aria-pressed:text-white"
            >
              {shortDay(date)}
              <strong className="block text-base">{date.getDate()}</strong>
            </button>
          ))}
        </div>
      )}

      {view !== "month" && (
        <section data-staff-tour="pl-calendar" className="space-y-3">
          {!visibleStaff.length && (
            <p className="rounded-2xl bg-white p-5 text-center text-sm">Aucune employée à afficher.</p>
          )}
          {visibleStaff.map((person) => {
            const editing = person.id === editingId;
            return (
              <article
                key={person.id}
                ref={(node) => {
                  if (node) cards.current.set(person.id, node);
                  else cards.current.delete(person.id);
                }}
                className={cn(
                  "scroll-mt-20 rounded-2xl border bg-white p-3 shadow-sm",
                  editing ? "border-[#641331]" : "border-[#efdee6]",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <strong className="block truncate text-base">{person.displayName}</strong>
                    <span className="text-xs text-[#725d68]">{positions[person.id] || "Collaboratrice"}</span>
                  </div>
                  <button
                    type="button"
                    aria-expanded={editing}
                    // Repère du tutoriel de première connexion (« Définissez ses horaires ») sur téléphone.
                    data-tour={editing ? undefined : "staff-schedule-edit"}
                    onClick={() => onToggleEdit(person, view === "day" ? anchor : weekDates[0])}
                    className={cn("min-h-11 shrink-0 rounded-xl bg-[#f8ebf1] px-4 text-sm font-semibold text-[#641331]", !editing && "rb-btn-accent")}
                  >
                    {editing ? "Fermer" : "Gérer"}
                  </button>
                </div>
                {editing ? (
                  renderEditor(person)
                ) : view === "day" ? (
                  <div className="mt-2 flex justify-end">
                    <Lines person={person} date={anchor} />
                  </div>
                ) : (
                  <ul className="mt-2 divide-y divide-[#f4e8ee]">
                    {weekDates.map((date) => (
                      <li key={date.toISOString()} className="flex items-center justify-between gap-2 py-1.5">
                        <span className="text-xs font-semibold capitalize text-[#725d68]">
                          {shortDay(date)} {date.getDate()}
                        </span>
                        <Lines person={person} date={date} />
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}

const arrow =
  "grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[#eadde4] bg-white text-[#641331]";
