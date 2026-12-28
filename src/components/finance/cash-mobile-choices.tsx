"use client";

import { useState } from "react";
import { Check, ChevronRight, Search } from "lucide-react";
import { formatMad } from "@/modules/finance/service";

type Choice = { id: string; title: string; detail: string; amount: number; keywords?: string };

const normalize = (s: string) =>
  s
    .toLocaleLowerCase("fr")
    .normalize("NFD")
    .replace(/[\u0300-\u036f\s.-]/g, "");

export function CashMobileChoices({
  rows,
  label,
  empty,
  onChoose,
  selectedId,
  disabled,
}: {
  rows: Choice[];
  label: string;
  empty: string;
  onChoose: (id: string) => void;
  selectedId?: string;
  disabled: boolean;
}) {
  const [search, setSearch] = useState("");
  const query = normalize(search);
  const matches = rows.filter((row) =>
    normalize([row.title, row.detail, row.keywords].join(" ")).includes(query),
  );
  return (
    <div className="space-y-2 lg:hidden">
      {rows.length > 0 && (
        <label className="relative block">
          <Search className="absolute left-3 top-3.5 text-[#795c6c]" size={17} />
          <input
            type="search"
            value={search}
            aria-label={label}
            placeholder={label}
            onChange={(e) => setSearch(e.target.value)}
            className="h-11 w-full rounded-xl border border-[#e7d8df] pl-9 pr-2"
          />
        </label>
      )}
      <p className="text-xs font-medium text-[#715765]" role="status">
        {!rows.length
          ? empty
          : matches.length
            ? matches.length + " résultat" + (matches.length > 1 ? "s" : "")
            : "Aucun résultat. Modifiez votre recherche."}
      </p>
      {matches.length > 0 && (
        <ul className="max-h-[42dvh] divide-y divide-[#f1e6eb] overflow-y-auto overscroll-contain rounded-2xl border border-[#eadce3]">
          {matches.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChoose(row.id)}
                className="flex w-full items-center gap-2 p-3 text-left active:bg-rose-50"
              >
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <strong className="block text-sm">{row.title}</strong>
                  <span className="mt-1 block text-xs text-[#725d68]">{row.detail}</span>
                </span>
                <strong className="max-w-[42%] text-right text-sm tabular-nums text-[#641331] [overflow-wrap:anywhere]">
                  {formatMad(row.amount)}
                </strong>
                {row.id === selectedId ? (
                  <Check aria-label="Sélectionné" size={16} />
                ) : (
                  <ChevronRight className="shrink-0 text-[#895d72]" size={16} />
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
