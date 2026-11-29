import { List, Map as MapIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type ProspectsViewMode = "list" | "map";

const OPTIONS = [
  { value: "list", label: "Liste", icon: List },
  { value: "map", label: "Carte", icon: MapIcon },
] as const;

/** Bascule Liste / Carte : deux boutons, aria-pressed indique l'affichage actif. */
export function ProspectsViewToggle({ value, onChange }: { value: ProspectsViewMode; onChange: (value: ProspectsViewMode) => void }) {
  return (
    <div role="group" aria-label="Affichage des prospects" className="inline-flex gap-1 rounded-xl bg-white p-1 shadow-sm ring-1 ring-slate-200">
      {OPTIONS.map((option) => {
        const Icon = option.icon;
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex h-11 min-w-24 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3B63D6]",
              active ? "bg-[#3B63D6] text-white shadow-sm" : "text-slate-700 hover:bg-slate-100",
            )}
          >
            <Icon className="h-4 w-4" aria-hidden />
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
