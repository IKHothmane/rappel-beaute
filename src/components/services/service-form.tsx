"use client";

import { useEffect, useRef, useState } from "react";
import { useMobileApp } from "@/components/ui/use-mobile-sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/select";
import { ServiceResponsiveImage } from "@/components/services/service-responsive-image";
import { ServiceProductSelector, type ProductLink } from "@/components/services/service-product-selector";
import { ServiceStaffSelector } from "@/components/services/service-staff-selector";
import { DURATION_PRESETS, SERVICE_NAME_SUGGESTIONS } from "@/components/services/services-helpers";
import {
  DESCRIPTION_MAX,
  limitDescription,
  limitDurationDigits,
  limitPriceInput,
  limitTitle,
  PRICE_MAX_DIGITS,
  TITLE_MAX,
} from "@/lib/validation/input-limits";
import { cn } from "@/lib/utils";
import type { CreateServiceInput, ServiceDetail, ServiceFormOptions } from "@/types/service";

type ServiceFormProps = {
  initial?: Partial<ServiceDetail>;
  options: ServiceFormOptions;
  extraCategories?: string[];
  canEditPrice?: boolean;
  submitting?: boolean;
  error?: string;
  /** Visite guidée : le formulaire s'affiche pour la démonstration, rien n'est enregistré. */
  tutorialMode?: boolean;
  onSubmit: (data: CreateServiceInput) => void;
  onCancel: () => void;
};

function catalogImageForName(name: string, defaults: Record<string, string>): string | null {
  const exact = SERVICE_NAME_SUGGESTIONS.find((item) => item.toLowerCase() === name.trim().toLowerCase());
  if (!exact) return null;
  return defaults[exact] ?? null;
}

export function ServiceForm({
  initial,
  options,
  canEditPrice = true,
  submitting,
  error,
  tutorialMode = false,
  onSubmit,
  onCancel,
}: ServiceFormProps) {
  const mobile = useMobileApp();
  const compact = mobile && !tutorialMode;
  const isCreate = !initial?.id;
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [price, setPrice] = useState(initial?.price?.toString() ?? "");
  const [durationMin, setDurationMin] = useState(initial?.durationMin?.toString() ?? "60");
  const [staffIds, setStaffIds] = useState<string[]>(initial?.staff?.map((s) => s.staffId) ?? []);
  const [products, setProducts] = useState<ProductLink[]>(
    () =>
      initial?.products?.map((p) => ({
        productId: p.productId,
        quantity: p.quantity,
        unit: p.unit,
      })) ?? [],
  );
  const [active, setActive] = useState(initial?.active ?? true);
  const [nameOpen, setNameOpen] = useState(false);
  const [catalogDefaults, setCatalogDefaults] = useState<Record<string, string>>({});
  const nameBox = useRef<HTMLDivElement>(null);
  const nameQuery = name.trim().toLowerCase();
  const nameSuggestions = SERVICE_NAME_SUGGESTIONS.filter((item) =>
    nameQuery ? item.toLowerCase().includes(nameQuery) : true,
  );
  const displayImage =
    catalogImageForName(name, catalogDefaults) ?? (!isCreate ? (initial?.imageUrl ?? null) : null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/services/catalog-defaults/", { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { defaults?: Record<string, string> };
        if (!cancelled) setCatalogDefaults(data.defaults ?? {});
      })
      .catch(() => {
        /* ignore — suggestions restent utilisables sans image */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function applySuggestedName(item: string) {
    setName(item);
    setNameOpen(false);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (tutorialMode) return;
    if (submitting) return;
    const trimmedName = name.trim();
    onSubmit({
      name: trimmedName,
      description: description.trim() || undefined,
      price: Number(price.replace(",", ".")),
      durationMin: Number(durationMin),
      imageUrl:
        catalogImageForName(trimmedName, catalogDefaults) ?? (!isCreate ? (initial?.imageUrl ?? null) : null),
      active,
      staffIds,
      products: products
        .filter((p) => p.productId && p.quantity > 0)
        .map((p) => ({
          productId: p.productId,
          quantity: p.quantity,
          unit: p.unit,
        })),
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {displayImage ? (
        <div>
          <span className="mb-1.5 block text-sm font-medium">Photo du service</span>
          <div className="relative flex max-lg:h-28 lg:aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-[20px] border border-[#EAC4D5] bg-[#FFF5F9]">
            <ServiceResponsiveImage
              imageUrl={displayImage}
              alt={name || "Photo du service"}
              variant="main"
              className="h-full w-full object-contain object-center"
            />
          </div>
          <p className="mt-1.5 text-[11px] text-ink/45">Image catalogue du soin.</p>
        </div>
      ) : null}

      <div className="block text-sm" data-services-tour="svc-form-name">
        <span className="mb-1.5 block font-medium">Nom *</span>
        <div ref={nameBox} className="relative">
          <Input
            aria-label="Nom du service"
            value={name}
            onChange={(e) => {
              setName(limitTitle(e.target.value));
              setNameOpen(true);
            }}
            onFocus={() => setNameOpen(true)}
            onBlur={(e) => {
              if (nameBox.current?.contains(e.relatedTarget as Node | null)) return;
              setNameOpen(false);
            }}
            maxLength={TITLE_MAX}
            required
            placeholder="Choisir ou saisir un soin"
            autoComplete="off"
            role="combobox"
            aria-expanded={nameOpen && nameSuggestions.length > 0}
            aria-autocomplete="list"
          />
          {nameOpen && nameSuggestions.length > 0 ? (
            <ul className="absolute z-20 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-line bg-white py-1 shadow-soft">
              {nameSuggestions.map((item) => {
                const thumb = catalogDefaults[item];
                return (
                  <li key={item}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-ink hover:bg-[#FFEFF8]"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => applySuggestedName(item)}
                    >
                      {thumb ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={thumb} alt="" className="h-8 w-8 rounded-lg bg-[#FFF5F9] object-contain" />
                      ) : (
                        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FCE9F4] text-[10px] font-bold text-primary">
                          {item.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <span>{item}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
        <p className="mt-1 text-[12px] text-ink/45">Choisissez dans la liste, ou saisissez un autre nom.</p>
      </div>

      <FormSection
        compact={compact}
        title="Description"
        count={description.trim() ? "Renseignée" : "Facultatif"}
      >
        <label className="block text-sm" data-services-tour="svc-form-description">
          <span className="mb-1.5 block font-medium">Description</span>
          <Textarea
            value={description}
            onChange={(e) => setDescription(limitDescription(e.target.value))}
            maxLength={DESCRIPTION_MAX}
            placeholder="Détails de la prestation…"
            rows={3}
          />
        </label>
      </FormSection>

      <label className="block text-sm" data-services-tour="svc-form-price">
        <span className="mb-1.5 block font-medium">Prix (MAD) *</span>
        <Input
          type="text"
          inputMode="decimal"
          pattern="[0-9]+([.,][0-9]{1,2})?"
          title="Montant en MAD, deux décimales maximum"
          value={price}
          onChange={(e) => setPrice(limitPriceInput(e.target.value))}
          maxLength={PRICE_MAX_DIGITS + 3}
          required
          disabled={!canEditPrice}
        />
      </label>

      <div className="block text-sm" data-services-tour="svc-form-duration">
        <span className="mb-1.5 block font-medium">Durée *</span>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {DURATION_PRESETS.map((min) => (
            <button
              key={min}
              aria-pressed={Number(durationMin) === min}
              type="button"
              onClick={() => setDurationMin(String(min))}
              className={cn(
                "rounded-lg px-3 py-1.5 text-[12px] font-semibold",
                Number(durationMin) === min
                  ? "bg-primary text-white shadow-sm"
                  : "bg-[#FCE9F4] text-ink hover:bg-[#F6E3EF]",
              )}
            >
              {min} min
            </button>
          ))}
        </div>
        <Input
          type="text"
          inputMode="numeric"
          aria-label="Durée en minutes"
          value={durationMin}
          onChange={(e) => setDurationMin(limitDurationDigits(e.target.value))}
          maxLength={4}
          required
        />
      </div>
      <FormSection compact={compact} title="Employées" count={String(staffIds.length)}>
        <div data-services-tour="svc-form-staff">
          <span className="mb-1.5 block text-sm font-medium">Employées</span>
          <p className="mb-2 text-[12px] leading-5 text-ink/50">
            Toutes les employées de l’institut. Cochez celles qui réalisent ce soin.
          </p>
          <ServiceStaffSelector options={options.staff} value={staffIds} onChange={setStaffIds} />
        </div>
      </FormSection>
      <FormSection
        compact={compact}
        title="Produits consommés"
        count={String(products.filter((p) => p.productId).length)}
      >
        <div data-services-tour="svc-form-products">
          <span className="mb-1.5 block text-sm font-medium">Produits consommés</span>
          <p className="mb-2 text-[12px] leading-5 text-ink/50">
            Produits habituellement utilisés. Le stock n’est déduit que lorsque vous validez la consommation
            sur le rendez-vous.
          </p>
          <ServiceProductSelector options={options.products} value={products} onChange={setProducts} />
        </div>
      </FormSection>
      <div
        className="flex items-center justify-between gap-3 rounded-xl bg-[#FFEFF8] p-3"
        data-services-tour="svc-form-status"
      >
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">Statut du service</p>
          <p className="text-[12px] font-semibold text-ink">{active ? "Actif" : "Inactif"}</p>
          <p className="mt-1 text-[12px] leading-5 text-ink/55">
            {active
              ? "Actif : le soin est proposé dans l’agenda et à la réservation. Les clientes peuvent le choisir."
              : "Inactif : le soin reste enregistré, mais il n’est plus proposé à la réservation."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={active}
          aria-label={active ? "Désactiver le service" : "Activer le service"}
          onClick={() => setActive((v) => !v)}
          className={cn(
            "inline-flex h-7 w-12 shrink-0 items-center rounded-full border-0 p-0.5 shadow-inner transition-colors",
            "appearance-none outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
            active ? "justify-end bg-emerald-600" : "justify-start bg-ink/25",
          )}
        >
          <span className="block h-6 w-6 rounded-full bg-white shadow-sm" />
        </button>
      </div>

      <div className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row">
        {compact && error && (
          <p role="alert" className="w-full text-sm text-red-800">
            {error}
          </p>
        )}
        <Button
          disabled={submitting}
          type="button"
          variant="ghost"
          className="rb-btn-secondary w-full sm:flex-1"
          onClick={onCancel}
        >
          Annuler
        </Button>
        <Button
          type="submit"
          variant="primary"
          className="w-full sm:flex-1"
          disabled={submitting || tutorialMode}
          data-services-tour="svc-form-save"
        >
          {submitting ? "Enregistrement…" : initial?.id ? "Enregistrer" : "Créer le service"}
        </Button>
      </div>
    </form>
  );
}

function FormSection({
  compact,
  title,
  count,
  children,
}: {
  compact: boolean;
  title: string;
  count: string;
  children: React.ReactNode;
}) {
  if (!compact) return <>{children}</>;
  return (
    // Un champ invalide dans une section repliée ne peut pas recevoir le focus :
    // l'envoi échouerait sans message.
    <details
      className="rounded-xl border border-[#eadde4] px-3"
      onInvalidCapture={(e) => {
        e.currentTarget.open = true;
      }}
    >
      <summary className="min-h-12 cursor-pointer py-3 text-sm font-semibold text-[#641331]">
        {title}
        <span className="float-right text-xs font-medium text-[#725d68]">{count}</span>
      </summary>
      <div className="pb-3">{children}</div>
    </details>
  );
}
