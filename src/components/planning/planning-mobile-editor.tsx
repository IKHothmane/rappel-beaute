"use client";

import type { Dispatch, ReactNode, SetStateAction } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { formatLeaveSpan } from "@/components/planning/planning-helpers";
import { cn } from "@/lib/utils";
import type { StaffOvertimeItem, StaffReplacementItem } from "@/types/planning";
import { DAY_LABELS, LEAVE_TYPE_LABEL, type StaffLeaveItem, type StaffScheduleSlot } from "@/types/staff";

type PlanningMobileEditorProps = {
  personId: string;
  draft: StaffScheduleSlot[];
  setDraft: Dispatch<SetStateAction<StaffScheduleSlot[]>>;
  saving: boolean;
  readOnly: boolean;
  onSave: () => void;
  onCancel: () => void;
  leaves: StaffLeaveItem[];
  onAddLeave: () => void;
  onEditLeave: (leave: StaffLeaveItem) => void;
  onRemoveLeave: (id: string) => void;
  overtimes: StaffOvertimeItem[];
  onAddOvertime: () => void;
  onEditOvertime: (item: StaffOvertimeItem) => void;
  onRemoveOvertime: (id: string) => void;
  replacements: StaffReplacementItem[];
  onAddReplacement: () => void;
  onEditReplacement: (item: StaffReplacementItem) => void;
  onRemoveReplacement: (id: string) => void;
};

const stamp = (value: string) =>
  new Date(value).toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/** Contenu d'une carte du planning mobile pendant sa modification : horaires, absences, heures et remplacements. */
export function PlanningMobileEditor({
  personId,
  draft,
  setDraft,
  saving,
  readOnly,
  onSave,
  onCancel,
  leaves,
  onAddLeave,
  onEditLeave,
  onRemoveLeave,
  overtimes,
  onAddOvertime,
  onEditOvertime,
  onRemoveOvertime,
  replacements,
  onAddReplacement,
  onEditReplacement,
  onRemoveReplacement,
}: PlanningMobileEditorProps) {
  const days = [...draft].sort((a, b) => ((a.dayOfWeek + 6) % 7) - ((b.dayOfWeek + 6) % 7));
  const setDay = (dayOfWeek: number, patch: Partial<StaffScheduleSlot>) =>
    setDraft((current) => current.map((item) => (item.dayOfWeek === dayOfWeek ? { ...item, ...patch } : item)));
  const hidden = Math.max(0, leaves.length - 3) + Math.max(0, overtimes.length - 4) + Math.max(0, replacements.length - 4);

  return (
    // Le tutoriel de première connexion se met en retrait tant que cet éditeur est ouvert.
    <div data-tutorial-pause className="mt-3 space-y-4 border-t border-[#f4e8ee] pt-3">
      <section>
        <h3 className="text-sm font-bold">Horaires de travail</h3>
        <p className="text-xs text-[#725d68]">Ces horaires se répètent chaque semaine.</p>
        {/* Sous 360 px, le jour passe au-dessus des heures : côte à côte, « 10:00 » serait coupé. */}
        <ul className="mt-2 space-y-1.5">
          {days.map((day) => {
            const label = DAY_LABELS[day.dayOfWeek];
            return (
              <li
                key={day.dayOfWeek}
                className="grid grid-cols-2 items-center gap-x-1.5 min-[360px]:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)]"
              >
                <label
                  className={cn(
                    "flex min-h-11 items-center gap-1.5 text-[13px] font-semibold",
                    day.active && "col-span-2 min-[360px]:col-span-1",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={day.active}
                    onChange={(e) => setDay(day.dayOfWeek, { active: e.target.checked })}
                    className="h-5 w-5 shrink-0 accent-[#641331]"
                  />
                  {label}
                </label>
                {day.active ? (
                  <>
                    <input
                      type="time"
                      aria-label={`Début ${label}`}
                      value={day.startTime}
                      onChange={(e) => setDay(day.dayOfWeek, { startTime: e.target.value })}
                      className={timeField}
                    />
                    <input
                      type="time"
                      aria-label={`Fin ${label}`}
                      value={day.endTime}
                      onChange={(e) => setDay(day.dayOfWeek, { endTime: e.target.value })}
                      className={timeField}
                    />
                  </>
                ) : (
                  <span className="text-sm text-[#725d68] min-[360px]:col-span-2">Repos</span>
                )}
              </li>
            );
          })}
        </ul>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rb-btn-secondary min-h-11 rounded-xl border border-[#e8d4de] text-sm font-semibold text-[#654254]"
          >
            Annuler
          </button>
          <button
            type="button"
            disabled={saving || readOnly}
            onClick={onSave}
            className="rb-btn-accent min-h-11 rounded-xl bg-[#75133d] text-sm font-semibold text-white disabled:opacity-60"
          >
            {saving ? "Enregistrement…" : "Enregistrer"}
          </button>
        </div>
      </section>

      <section>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold">Congés &amp; absences</h3>
          <button type="button" onClick={onAddLeave} className={chip}>
            + Ajouter
          </button>
        </div>
        {leaves.length ? (
          <ul className="mt-2 space-y-2">
            {leaves.slice(0, 3).map((leave) => (
              <Row
                key={leave.id}
                tone="border-[#f0dce5] bg-[#fff5f9]"
                title={leave.reason?.trim() || LEAVE_TYPE_LABEL[leave.type]}
                detail={`Du ${formatLeaveSpan(leave.startAt, leave.endAt)}`}
                editLabel="Modifier l’absence"
                removeLabel="Supprimer l’absence"
                onEdit={() => onEditLeave(leave)}
                onRemove={() => onRemoveLeave(leave.id)}
              />
            ))}
          </ul>
        ) : (
          <Empty>Aucun congé à venir.</Empty>
        )}
      </section>

      <section>
        <h3 className="text-sm font-bold">Heures supp. &amp; remplacements</h3>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button type="button" onClick={onAddOvertime} className={chip}>
            + Heures supp.
          </button>
          <button type="button" onClick={onAddReplacement} className={chip}>
            + Remplacement
          </button>
        </div>
        {overtimes.length || replacements.length ? (
          <ul className="mt-2 space-y-2">
            {overtimes.slice(0, 4).map((item) => (
              <Row
                key={item.id}
                tone="border-amber-100 bg-amber-50/50"
                title={`HS · ${item.reason?.trim() || "Heures supplémentaires"}`}
                detail={`${stamp(item.startAt)} → ${stamp(item.endAt)}`}
                editLabel="Modifier les heures supplémentaires"
                removeLabel="Supprimer les heures supplémentaires"
                onEdit={() => onEditOvertime(item)}
                onRemove={() => onRemoveOvertime(item.id)}
              />
            ))}
            {replacements.slice(0, 4).map((item) => (
              <Row
                key={item.id}
                tone="border-violet-100 bg-violet-50/50"
                title={item.absentStaffId === personId ? `Remplacée par ${item.substituteName}` : `Remplace ${item.absentName}`}
                detail={`${stamp(item.startAt)} → ${stamp(item.endAt)}`}
                note={item.reason}
                editLabel="Modifier le remplacement"
                removeLabel="Supprimer le remplacement"
                onEdit={() => onEditReplacement(item)}
                onRemove={() => onRemoveReplacement(item.id)}
              />
            ))}
          </ul>
        ) : (
          <Empty>Aucune heure supplémentaire ni remplacement.</Empty>
        )}
        {hidden > 0 && (
          <p className="mt-2 text-xs text-[#725d68]">+ {hidden} autre(s) dans l’historique, plus bas sur la page.</p>
        )}
      </section>
    </div>
  );
}

function Row({
  tone,
  title,
  detail,
  note,
  editLabel,
  removeLabel,
  onEdit,
  onRemove,
}: {
  tone: string;
  title: string;
  detail: string;
  note?: string | null;
  editLabel: string;
  removeLabel: string;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <li className={cn("flex items-center gap-1 rounded-2xl border py-1.5 pl-3 pr-1", tone)}>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold [overflow-wrap:anywhere]">{title}</p>
        <p className="text-xs text-[#80596c]">{detail}</p>
        {note ? <p className="text-xs text-[#80596c] [overflow-wrap:anywhere]">{note}</p> : null}
      </div>
      <button type="button" aria-label={editLabel} onClick={onEdit} className={cn(iconButton, "rb-icon-accent text-[#74445a]")}>
        <Pencil size={16} aria-hidden />
      </button>
      <button type="button" aria-label={removeLabel} onClick={onRemove} className={cn(iconButton, "text-rose-700")}>
        <Trash2 size={16} aria-hidden />
      </button>
    </li>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="mt-2 rounded-2xl border border-dashed border-[#efd7e2] px-3 py-3 text-center text-xs text-[#80596c]">{children}</p>;
}

const timeField = "h-11 w-full min-w-0 rounded-xl border border-[#eadde4] bg-white px-1.5 text-base tabular-nums";
const chip = "rb-btn-accent min-h-11 rounded-xl bg-[#f8ebf1] px-3 text-sm font-semibold text-[#641331]";
const iconButton = "grid h-11 w-11 shrink-0 place-items-center rounded-xl active:bg-white";
