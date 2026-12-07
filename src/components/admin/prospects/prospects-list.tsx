import { ArrowUp, ArrowUpDown, ChevronDown, ChevronLeft, ChevronRight, MapPin } from "lucide-react";
import { useEffect, useRef, type MouseEvent } from "react";
import {
  PROSPECT_STATUSES,
  SOURCE_LABEL,
  STATUS_LABEL,
  type Prospect,
  type ProspectSort,
  type ProspectStatus,
} from "@/lib/admin/prospects-client";
import { districtLabel, parseProspectNotes, type ProspectNotesMeta } from "@/lib/prospects/notes-meta";
import { cn } from "@/lib/utils";
import { CategoryBadge, ProspectContactLinks, ProspectMapLink, ProspectTriageBadge, STATUS_TONE } from "./prospect-contact";

type RowHandlers = {
  savingIds: ReadonlySet<string>;
  onStatusChange: (prospect: Prospect, status: ProspectStatus) => void;
  /** Le déclencheur reçoit le focus à la fermeture du panneau. */
  onOpenDetails: (prospect: Prospect, trigger: HTMLElement) => void;
};

/** Sélection multiple (facultative) : sans `onToggle`, aucune case n'est affichée. */
type SelectionHandlers = {
  selectedIds?: ReadonlySet<string>;
  onToggle?: (prospect: Prospect) => void;
  onTogglePage?: (items: Prospect[], checked: boolean) => void;
};

const checkboxCls =
  "h-5 w-5 shrink-0 cursor-pointer rounded border-slate-300 text-[#3B63D6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3B63D6]";

function RowCheckbox({ prospect, selected, onToggle }: { prospect: Prospect; selected: boolean; onToggle: (prospect: Prospect) => void }) {
  return (
    <input
      type="checkbox"
      checked={selected}
      onChange={() => onToggle(prospect)}
      aria-label={`Sélectionner ${prospect.name}`}
      className={checkboxCls}
    />
  );
}

/** Case de l'en-tête : coche ou décoche toute la page ; état partiel affiché si seule une partie est choisie. */
function PageCheckbox({ items, selectedIds, onTogglePage }: { items: Prospect[] } & Required<Pick<SelectionHandlers, "selectedIds" | "onTogglePage">>) {
  const ref = useRef<HTMLInputElement>(null);
  const count = items.filter((p) => selectedIds.has(p.id)).length;
  const all = items.length > 0 && count === items.length;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = count > 0 && !all;
  }, [count, all]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={all}
      onChange={() => onTogglePage(items, !all)}
      aria-label={all ? "Désélectionner les prospects de cette page" : "Sélectionner tous les prospects de cette page"}
      className={checkboxCls}
    />
  );
}

export function ProspectStatusSelect({
  prospect,
  saving,
  onChange,
  className,
}: {
  prospect: Prospect;
  saving: boolean;
  onChange: (status: ProspectStatus) => void;
  className?: string;
}) {
  return (
    <div className={cn("relative", className)}>
      {/* Jamais disabled pendant l'enregistrement : le focus resterait perdu au clavier (flèches sous Windows). */}
      <select
        value={prospect.status}
        aria-busy={saving || undefined}
        aria-label={`Statut de ${prospect.name}`}
        onChange={(e) => onChange(e.target.value as ProspectStatus)}
        className={cn(
          "h-10 w-full appearance-none rounded-lg border-0 pl-3 pr-8 text-sm font-semibold outline-none ring-1 transition focus:ring-2 focus:ring-[#3B63D6] aria-busy:cursor-progress",
          STATUS_TONE[prospect.status],
        )}
      >
        {PROSPECT_STATUSES.map((s) => (
          <option key={s} value={s}>
            {STATUS_LABEL[s]}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 opacity-60" aria-hidden />
    </div>
  );
}

/** Le nom ouvre la fiche (modification, notes) : la colonne « Notes » a été retirée de la liste. */
/** Un envoi WhatsApp accepté vaut contact : « À contacter » → « Contacté » (un client ou un refus garde son statut). */
function markContactedOnWhatsapp(prospect: Prospect, onStatusChange: (p: Prospect, s: ProspectStatus) => void) {
  if (prospect.status === "TO_CONTACT") onStatusChange(prospect, "CONTACTED");
}

function NameButton({ prospect, onOpenDetails, className }: { prospect: Prospect; onOpenDetails: RowHandlers["onOpenDetails"]; className?: string }) {
  return (
    <button
      type="button"
      onClick={(e: MouseEvent<HTMLButtonElement>) => onOpenDetails(prospect, e.currentTarget)}
      aria-haspopup="dialog"
      title="Ouvrir la fiche"
      className={cn(
        "rounded-sm text-left font-bold leading-snug text-slate-900 [overflow-wrap:anywhere] hover:text-[#2F52B8] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3B63D6]",
        className,
      )}
    >
      {prospect.name}
    </button>
  );
}

function cityLine(prospect: Prospect, meta: ProspectNotesMeta) {
  return [prospect.city || "Ville inconnue", districtLabel(meta.district, prospect.city)].filter(Boolean).join(" · ");
}

function Location({ prospect, meta }: { prospect: Prospect; meta: ProspectNotesMeta }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="text-sm font-semibold text-slate-900 [overflow-wrap:anywhere]">{cityLine(prospect, meta)}</p>
      {prospect.address ? (
        <p className="line-clamp-2 text-xs text-slate-500 [overflow-wrap:anywhere]" title={prospect.address}>
          {prospect.address}
        </p>
      ) : null}
      <ProspectMapLink prospect={prospect} />
    </div>
  );
}

type SortHandlers = {
  sort?: ProspectSort;
  onSort?: (sort: ProspectSort) => void;
};

/** En-tête triable : l'API ne trie le nom et la ville que dans l'ordre croissant, il n'y a donc pas d'inversion. */
function SortableHeader({ column, label, hint, sort, onSort }: { column: "name" | "city"; label: string; hint: string } & SortHandlers) {
  const active = sort === column;
  const Icon = active ? ArrowUp : ArrowUpDown;
  return (
    <th scope="col" aria-sort={active ? "ascending" : undefined} className="px-3 py-1.5">
      {onSort ? (
        <button
          type="button"
          title={hint}
          onClick={() => {
            if (!active) onSort(column);
          }}
          className={cn(
            "-mx-1.5 inline-flex h-8 items-center gap-1.5 rounded-md px-1.5 font-bold uppercase tracking-wider transition hover:bg-slate-200/70 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B63D6]",
            active && "text-slate-900",
          )}
        >
          {label}
          <Icon className={cn("h-3.5 w-3.5", !active && "opacity-50")} aria-hidden />
        </button>
      ) : (
        label
      )}
    </th>
  );
}

/** Tableau (écrans larges, à partir de lg où la barre latérale apparaît). */
export function ProspectsTable({
  items,
  savingIds,
  onStatusChange,
  onOpenDetails,
  sort,
  onSort,
  selectedIds,
  onToggle,
  onTogglePage,
}: { items: Prospect[] } & RowHandlers & SortHandlers & SelectionHandlers) {
  const rows = items.map((prospect) => ({ prospect, meta: parseProspectNotes(prospect.notes) }));
  const selectable = Boolean(onToggle && selectedIds);
  return (
    <div className="hidden overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-100 lg:block">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] table-fixed border-collapse text-left text-sm">
          <caption className="sr-only">Liste des prospects</caption>
          <colgroup>
            {selectable ? <col className="w-12" /> : null}
            <col />
            <col />
            <col className="w-[290px]" />
            <col className="w-[164px]" />
          </colgroup>
          <thead>
            <tr className="bg-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {selectable ? (
                <th scope="col" className="px-3 py-1.5">
                  {onTogglePage ? <PageCheckbox items={items} selectedIds={selectedIds!} onTogglePage={onTogglePage} /> : <span className="sr-only">Sélection</span>}
                </th>
              ) : null}
              <SortableHeader column="name" label="Prospect" hint="Trier par nom" sort={sort} onSort={onSort} />
              <SortableHeader column="city" label="Localisation" hint="Trier par ville" sort={sort} onSort={onSort} />
              <th scope="col" className="px-3 py-1.5">Contact</th>
              <th scope="col" className="px-3 py-1.5">Statut</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ prospect: p, meta }) => (
              <tr
                key={p.id}
                className={cn(
                  "border-t border-slate-100 align-top transition-colors hover:bg-slate-50/70",
                  selectedIds?.has(p.id) && "bg-[#3B63D6]/5 hover:bg-[#3B63D6]/10",
                )}
              >
                {selectable ? (
                  <td className="px-3 py-3">
                    <RowCheckbox prospect={p} selected={selectedIds!.has(p.id)} onToggle={onToggle!} />
                  </td>
                ) : null}
                <th scope="row" className="px-3 py-2.5 text-left font-normal">
                  <NameButton prospect={p} onOpenDetails={onOpenDetails} />
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <CategoryBadge category={p.category} />
                    <ProspectTriageBadge triage={meta.triage} />
                    <span className="text-[11px] text-slate-500">{SOURCE_LABEL[p.source] ?? p.source}</span>
                  </div>
                </th>
                <td className="px-3 py-2.5">
                  <Location prospect={p} meta={meta} />
                </td>
                <td className="px-3 py-2">
                  <ProspectContactLinks prospect={p} variant="table" onWhatsappSent={() => markContactedOnWhatsapp(p, onStatusChange)} />
                </td>
                <td className="px-3 py-2">
                  <ProspectStatusSelect
                    prospect={p}
                    saving={savingIds.has(p.id)}
                    onChange={(s) => onStatusChange(p, s)}
                    className="[&_select]:h-9"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Cartes (mobile et tablette). */
export function ProspectsCards({
  items,
  savingIds,
  onStatusChange,
  onOpenDetails,
  selectedIds,
  onToggle,
}: { items: Prospect[] } & RowHandlers & Pick<SelectionHandlers, "selectedIds" | "onToggle">) {
  return (
    <ul className="grid gap-3 md:grid-cols-2 lg:hidden" aria-label="Liste des prospects">
      {items.map((p) => {
        const meta = parseProspectNotes(p.notes);
        return (
          <li key={p.id} className="flex">
            <article
              className={cn(
                "flex w-full min-w-0 flex-col rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100",
                selectedIds?.has(p.id) && "ring-2 ring-[#3B63D6]/60",
              )}
            >
              <div className="flex items-start gap-3">
                {onToggle && selectedIds ? (
                  <span className="-m-1.5 flex h-11 w-11 shrink-0 items-center justify-center">
                    <RowCheckbox prospect={p} selected={selectedIds.has(p.id)} onToggle={onToggle} />
                  </span>
                ) : null}
                <h3 className="min-w-0 flex-1 text-base leading-snug">
                  <NameButton prospect={p} onOpenDetails={onOpenDetails} className="text-base" />
                </h3>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <CategoryBadge category={p.category} />
                <ProspectTriageBadge triage={meta.triage} />
              </div>
              <p className="mt-2 flex items-start gap-1.5 text-sm text-slate-600">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-semibold text-slate-800">{cityLine(p, meta)}</span>
                  {p.address ? <span className="block text-xs text-slate-500">{p.address}</span> : null}
                </span>
              </p>
              <ProspectMapLink prospect={p} className="mt-1 min-h-11 self-start" />
              <div className="mt-2 border-t border-slate-100 pt-1">
                <ProspectContactLinks prospect={p} variant="card" onWhatsappSent={() => markContactedOnWhatsapp(p, onStatusChange)} />
              </div>
              <div className="mt-auto flex items-center gap-2 pt-3">
                <ProspectStatusSelect
                  prospect={p}
                  saving={savingIds.has(p.id)}
                  onChange={(s) => onStatusChange(p, s)}
                  className="min-w-0 flex-1 [&_select]:h-11"
                />
              </div>
              <p className="mt-2 text-[11px] text-slate-400">Source : {SOURCE_LABEL[p.source] ?? p.source}</p>
            </article>
          </li>
        );
      })}
    </ul>
  );
}

export function ProspectsPagination({
  page,
  pageSize,
  total,
  onPage,
  busy = false,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  /** Rechargement en cours : clics ignorés sans `disabled`, pour garder le focus clavier sur le bouton. */
  busy?: boolean;
}) {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  if (total <= pageSize && page <= 1) return null;
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const nf = new Intl.NumberFormat("fr-FR");
  const btn =
    "inline-flex h-11 items-center gap-1 rounded-xl bg-white px-3.5 text-sm font-bold text-slate-900 shadow-sm ring-1 ring-slate-200 transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B63D6] disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <nav aria-label="Pagination des prospects" className="flex flex-col items-center justify-between gap-3 sm:flex-row">
      <p className="text-xs text-slate-500">
        <span className="font-bold text-slate-900">{nf.format(from)}</span>–<span className="font-bold text-slate-900">{nf.format(to)}</span> sur{" "}
        <span className="font-bold text-slate-900">{nf.format(total)}</span>
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className={btn}
          disabled={page <= 1}
          aria-disabled={busy || undefined}
          onClick={() => !busy && onPage(page - 1)}
          aria-label="Page précédente"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden />
          <span className="hidden sm:inline">Précédent</span>
        </button>
        <span className="px-2 text-sm font-semibold text-slate-700">
          Page {page} / {totalPages}
        </span>
        <button
          type="button"
          className={btn}
          disabled={page >= totalPages}
          aria-disabled={busy || undefined}
          onClick={() => !busy && onPage(page + 1)}
          aria-label="Page suivante"
        >
          <span className="hidden sm:inline">Suivant</span>
          <ChevronRight className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </nav>
  );
}
