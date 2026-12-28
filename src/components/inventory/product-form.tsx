"use client";

import { ChevronDown, PackagePlus, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { limitDecimalInput, limitTitle, TITLE_MAX } from "@/lib/validation/input-limits";
import type { CreateProductInput, ProductDetail } from "@/types/inventory";

export function ProductCreateSheet(
  props: Pick<ProductFormProps, "initial" | "onSubmit" | "onCancel" | "submitting" | "error">,
) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const viewport = window.visualViewport;
    const resize = () => {
      if (!viewport || viewport.scale !== 1) return;
      dialog.style.maxHeight = `${Math.max(0, viewport.height - 12)}px`;
      dialog.style.bottom = `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`;
    };
    dialog.showModal();
    resize();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    return () => {
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="rb-product-sheet"
      onCancel={(event) => {
        event.preventDefault();
        if (!props.submitting) props.onCancel();
      }}
    >
      <header className="flex shrink-0 items-center gap-3 border-b border-[#eadde3] bg-[#fff7fa] px-4 py-3 text-[#54112f]">
        <PackagePlus aria-hidden size={23} />
        <h2 id={titleId} className="flex-1 text-lg font-bold">
          {props.initial?.id ? "Modifier le produit" : "Nouveau produit"}
        </h2>
        <button
          type="button"
          aria-label="Fermer"
          disabled={props.submitting}
          onClick={props.onCancel}
          className="grid h-11 w-11 place-items-center rounded-full bg-white"
        >
          <X size={20} aria-hidden />
        </button>
      </header>
      <ProductForm compact {...props} />
    </dialog>
  );
}

type ProductFormProps = {
  compact?: boolean;
  error?: string;
  initial?: Partial<ProductDetail>;
  submitting?: boolean;
  /** Visite guidée : le formulaire s'affiche pour la démonstration, rien n'est enregistré. */
  tutorialMode?: boolean;
  onSubmit: (data: CreateProductInput) => void;
  onCancel: () => void;
};

function sanitizeDecimal(raw: string) {
  return limitDecimalInput(raw);
}

function parseDecimal(raw: string) {
  if (!raw.trim() || raw.trim() === ",") return Number.NaN;
  const value = Number(raw.replace(",", "."));
  return Number.isFinite(value) ? value : Number.NaN;
}

function formatDecimal(value: number) {
  const rounded = Math.round(Math.max(0, value) * 1000) / 1000;
  return String(rounded).replace(".", ",");
}

function optionalDecimal(raw: string) {
  if (!raw.trim() || raw.trim() === ",") return undefined;
  const value = parseDecimal(raw);
  return Number.isFinite(value) ? value : undefined;
}

function displayAmount(value: number | null | undefined, fallback = "") {
  if (value == null || Number.isNaN(value)) return fallback;
  return formatDecimal(value);
}

function AmountField({
  label,
  value,
  onChange,
  hint,
  tourTarget,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  /** Repère de la visite guidée (data-products-tour). */
  tourTarget?: string;
}) {
  const id = useId();
  function step(delta: number) {
    const current = parseDecimal(value);
    onChange(formatDecimal((Number.isFinite(current) ? current : 0) + delta));
  }

  return (
    <div className="min-w-0 text-sm" data-products-tour={tourTarget}>
      <label htmlFor={id} className="mb-1.5 block font-medium">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={`Diminuer ${label}`}
          onClick={() => step(-1)}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-white text-lg font-bold text-ink hover:bg-[#FFEFF8]"
        >
          −
        </button>
        <Input
          id={id}
          aria-describedby={hint ? `${id}-hint` : undefined}
          inputMode="decimal"
          className="min-w-0"
          value={value}
          onChange={(e) => onChange(sanitizeDecimal(e.target.value))}
          placeholder="0"
        />
        <button
          type="button"
          aria-label={`Augmenter ${label}`}
          onClick={() => step(1)}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-white text-lg font-bold text-ink hover:bg-[#FFEFF8]"
        >
          +
        </button>
      </div>
      {hint ? <span id={`${id}-hint`} className="mt-1 block text-xs text-ink/70">{hint}</span> : null}
    </div>
  );
}

function generateSku(name: string) {
  const slug = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "")
    .slice(0, 8)
    .toUpperCase();
  return `${slug || "PRD"}-${Date.now().toString(36).toUpperCase()}`;
}

export function ProductForm({
  compact = false,
  error,
  initial,
  submitting,
  tutorialMode = false,
  onSubmit,
  onCancel,
}: ProductFormProps) {
  const [name, setName] = useState(initial?.name ?? "");
  const [purchasePrice, setPurchasePrice] = useState(displayAmount(initial?.purchasePrice, "0"));
  const [salePrice, setSalePrice] = useState(displayAmount(initial?.salePrice));
  const [minStock, setMinStock] = useState(displayAmount(initial?.minStock, "0"));
  const [maxStock, setMaxStock] = useState(displayAmount(initial?.maxStock));
  const [supplierName, setSupplierName] = useState(initial?.supplierName ?? "");
  const [initialStock, setInitialStock] = useState("");

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (tutorialMode) return;
    const trimmed = name.trim();
    onSubmit({
      name: trimmed,
      sku: initial?.sku?.trim() || generateSku(trimmed),
      category: initial?.category ?? "CONSOMMABLE",
      brand: initial?.brand ?? undefined,
      unit: initial?.unit ?? "UNIT",
      purchasePrice: Number.isFinite(parseDecimal(purchasePrice)) ? parseDecimal(purchasePrice) : 0,
      salePrice: optionalDecimal(salePrice),
      minStock: Number.isFinite(parseDecimal(minStock)) ? parseDecimal(minStock) : 0,
      maxStock: optionalDecimal(maxStock),
      supplierName: supplierName.trim() || undefined,
      consumable: initial?.id ? (initial.consumable ?? true) : true,
      sellable: initial?.id ? (initial.sellable ?? true) : true,
      notes: initial?.notes ?? undefined,
      initialStock: !initial?.id ? optionalDecimal(initialStock) : undefined,
    });
  }

  const thresholds = (
    <div className="grid gap-4 sm:grid-cols-2">
      <AmountField label="Stock minimum" value={minStock} onChange={setMinStock} tourTarget="prd-form-min" />
      <AmountField label="Stock maximum" value={maxStock} onChange={setMaxStock} tourTarget="prd-form-max" />
    </div>
  );
  const supplier = (
    <label className="block text-sm" data-products-tour="prd-form-supplier">
      <span className="mb-1.5 block font-medium">Fournisseur</span>
      <Input
        value={supplierName}
        onChange={(e) => setSupplierName(limitTitle(e.target.value))}
        maxLength={TITLE_MAX}
      />
    </label>
  );

  return (
    <form onSubmit={handleSubmit} className={compact ? "flex min-h-0 flex-col" : "space-y-4"}>
      <div className={compact ? "min-h-0 space-y-4 overflow-y-auto overscroll-contain p-4" : "space-y-4"}>
        <label className="block text-sm" data-products-tour="prd-form-name">
          <span className="mb-1.5 block font-medium">Nom *</span>
          <Input
            value={name}
            onChange={(e) => setName(limitTitle(e.target.value))}
            maxLength={TITLE_MAX}
            required
            placeholder="Sérum 30 ml"
          />
        </label>
        <div className={compact ? "rb-product-prices grid grid-cols-2 gap-3" : "grid gap-4 sm:grid-cols-2"}>
          <AmountField
            label="Prix achat (MAD)"
            value={purchasePrice}
            onChange={setPurchasePrice}
            tourTarget="prd-form-purchase"
          />
          <AmountField
            label="Prix vente (MAD)"
            value={salePrice}
            onChange={setSalePrice}
            tourTarget="prd-form-sale"
          />
        </div>
        {!compact && thresholds}
        {!initial?.id ? (
          <AmountField
            label="Stock initial"
            value={initialStock}
            onChange={setInitialStock}
            hint="Créera un mouvement Achat."
            tourTarget="prd-form-initial"
          />
        ) : null}
        {compact ? (
          <details className="group rounded-2xl border border-[#eadde3]">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-semibold text-[#641331]">
              Seuils de stock et fournisseur
              <ChevronDown size={18} aria-hidden className="shrink-0 group-open:rotate-180" />
            </summary>
            <div className="space-y-3 px-3 pb-3">
              {thresholds}
              {supplier}
            </div>
          </details>
        ) : (
          supplier
        )}
      </div>
      {error && (
        <p role="alert" className="px-4 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
      <div
        className={
          compact
            ? "rb-product-footer flex shrink-0 gap-2 border-t border-line p-4"
            : "flex flex-col gap-2 border-t border-line pt-4 sm:flex-row"
        }
      >
        <Button
          type="button"
          variant="ghost"
          disabled={submitting}
          className={compact ? "rb-btn-secondary px-3" : "rb-btn-secondary w-full sm:flex-1"}
          onClick={onCancel}
        >
          Annuler
        </Button>
        <Button
          type="submit"
          variant="primary"
          className={compact ? "flex-1 px-2" : "w-full sm:flex-1"}
          disabled={submitting || tutorialMode}
          data-products-tour="prd-form-save"
        >
          {submitting ? "Enregistrement…" : initial?.id ? "Enregistrer" : "Créer le produit"}
        </Button>
      </div>
    </form>
  );
}
